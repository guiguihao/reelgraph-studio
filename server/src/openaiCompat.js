import fs from 'node:fs';
import path from 'node:path';
import { MEDIA_DIR } from './config.js';
import { getSetting, getSecretSetting } from './db.js';

const MAX_REFERENCE_BYTES = 20 * 1024 * 1024;
const MODEL_CACHE_MS = 10 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 通用 OpenAI 兼容 Provider 工厂。
 *
 * 设置键通过 prefix 推导：`${prefix}Enabled` / `${prefix}BaseUrl` / `${prefix}ApiKey`
 * / `${prefix}TextModel` / `${prefix}ImageModel`。
 *
 * 模型缓存与请求状态都放在闭包里，每个实例互相独立。
 */
export function createOpenAICompatProvider({
  prefix,
  label = 'OpenAI 兼容端点',
  fallbackText = [],
  fallbackImage = [],
  requireApiKey = true,
  timeouts = {},
  imageModelPattern = /image|dall[.-]?e/i,
  // chatgpt2api 专属字段，通用端点不能带（严格 schema 会 400）
  historyDisabled = false,
  // 图片接口参数被上游拒绝时，按更保守的 payload 重试
  imagePayloadFallbacks = false,
  // 异步图片协议（魔搭 ModelScope 等）：先提交任务，再轮询任务状态
  asyncImageMode = false,
  pollIntervalMs = 5000,
  pollTimeoutMs = 10 * 60 * 1000,
} = {}) {
  if (!prefix) throw new Error('createOpenAICompatProvider 需要 prefix');

  const providerName = () => {
    const value = typeof label === 'function' ? label() : label;
    return String(value || '').trim() || 'OpenAI 兼容端点';
  };

  const keys = {
    enabled: `${prefix}Enabled`,
    baseUrl: `${prefix}BaseUrl`,
    apiKey: `${prefix}ApiKey`,
    textModel: `${prefix}TextModel`,
    imageModel: `${prefix}ImageModel`,
  };

  const requestTimeout = Number(timeouts.request) || 10 * 60 * 1000;
  const textTimeout = Number(timeouts.text) || 5 * 60 * 1000;
  const modelsTimeout = Number(timeouts.models) || 30_000;

  let modelCache = null;
  let modelCacheAt = 0;

  function normalizeBaseUrl(value) {
    const raw = String(value || '').trim().replace(/\/+$/, '');
    if (!raw) throw Object.assign(new Error(`管理员还没有配置 ${providerName()} 服务地址`), { status: 503 });
    let url;
    try { url = new URL(raw); } catch {
      throw Object.assign(new Error(`${providerName()} 服务地址格式无效`), { status: 400 });
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw Object.assign(new Error(`${providerName()} 服务地址只支持 HTTP 或 HTTPS`), { status: 400 });
    }
    url.pathname = url.pathname
      .replace(/\/+$/, '')
      .replace(/\/v1(?:\/.*)?$/i, '')
      .replace(/\/(?:chat\/completions|images\/generations|images\/edits|models)$/i, '') || '/';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/+$/, '');
  }

  function isEnabled() {
    if (getSetting(keys.enabled) !== '1') return false;
    if (!getSetting(keys.baseUrl)) return false;
    if (requireApiKey && !getSecretSetting(keys.apiKey)) return false;
    return true;
  }

  function credentials() {
    const key = getSecretSetting(keys.apiKey);
    if (!key && requireApiKey) {
      throw Object.assign(new Error(`管理员还没有配置 ${providerName()} API Key`), { status: 503 });
    }
    if (getSetting(keys.enabled) !== '1') {
      throw Object.assign(new Error(`${providerName()} Provider 尚未启用`), { status: 503 });
    }
    return { key, base: normalizeBaseUrl(getSetting(keys.baseUrl)) };
  }

  async function request(endpoint, options = {}, timeoutMs = requestTimeout) {
    const { key, base } = credentials();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${base}/v1${endpoint}`, {
        ...options,
        headers: {
          ...(key ? { Authorization: `Bearer ${key}` } : {}),
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
        signal: controller.signal,
      });
      const text = await response.text();
      let data;
      try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
      if (!response.ok) {
        const raw = typeof data?.raw === 'string' ? data.raw.trim() : '';
        const fallbackDetail = data?.code != null
          ? [data.code, data.msg || data.message].filter(Boolean).join(' ')
          : '';
        const detail = data?.error?.message || data?.error?.detail || data?.error
          || data?.detail?.error || data?.detail || data?.message
          || fallbackDetail || raw || `HTTP ${response.status}`;
        const detailText = String(typeof detail === 'string' ? detail : JSON.stringify(detail))
          .trim().slice(0, 300);
        // 上游常见只返回 {code, message} 或纯文本，统一附上状态码便于定位
        const message = detailText.includes(String(response.status))
          ? detailText
          : `${detailText}（HTTP ${response.status}）`;
        throw Object.assign(new Error(message), { status: response.status, data });
      }
      return data;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error(`${providerName()} 请求超时`);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function listModels({ force = false } = {}) {
    if (!force && modelCache && Date.now() - modelCacheAt < MODEL_CACHE_MS) return modelCache;
    const data = await request('/models', { method: 'GET' }, modelsTimeout);
    const rows = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
    const models = rows.map((item) => {
      const id = String(item?.id || item?.name || '').replace(/^models\//, '');
      const displayName = String(item?.display_name || item?.displayName || item?.name || id);
      const kind = imageModelPattern.test(`${id} ${displayName}`) ? 'image' : 'text';
      return { id, name: displayName, kind };
    }).filter((item) => item.id);
    modelCache = {
      text: models.filter((item) => item.kind === 'text'),
      image: models.filter((item) => item.kind === 'image'),
    };
    if (!modelCache.text.length && fallbackText.length) modelCache.text = fallbackText;
    if (!modelCache.image.length && fallbackImage.length) modelCache.image = fallbackImage;
    modelCacheAt = Date.now();
    return modelCache;
  }

  function contentText(content) {
    if (typeof content === 'string') return content.trim();
    if (!Array.isArray(content)) return '';
    return content.map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean).join('\n').trim();
  }

  function textModelOf(model) {
    const selected = model || getSetting(keys.textModel) || fallbackText[0]?.id || '';
    if (!selected) throw new Error(`${providerName()} 还没有选择默认文本模型`);
    return selected;
  }

  function imageModelOf(model) {
    const selected = model || getSetting(keys.imageModel) || fallbackImage[0]?.id || '';
    if (!selected) throw new Error(`${providerName()} 还没有选择默认图片模型`);
    return selected;
  }

  async function generateText({ messages, model, temperature = 0.75, maxOutputTokens = 8192, jsonMode = false, images = [] }) {
    const selected = textModelOf(model);
    const clean = (messages || [])
      .filter((item) => item && ['system', 'user', 'assistant'].includes(item.role))
      .map((item) => ({ role: item.role, content: String(item.content || '').slice(0, 30000) }))
      .filter((item) => item.content);
    if (!clean.length) throw new Error(`${providerName()} 文本请求缺少用户内容`);
    const vision = Array.isArray(images) ? images.filter(Boolean).slice(0, 6) : [];
    if (vision.length) {
      const last = clean[clean.length - 1];
      if (last.role !== 'user') throw new Error(`${providerName()} 多模态请求缺少用户消息`);
      const parts = [{ type: 'text', text: last.content }];
      for (const image of vision) {
        parts.push({ type: 'image_url', image_url: { url: await sourceToDataUrl(image) } });
      }
      clean[clean.length - 1] = { role: 'user', content: parts };
    }
    const baseBody = {
      model: selected,
      messages: clean,
      temperature,
      max_tokens: maxOutputTokens,
      stream: false,
    };
    let data;
    if (jsonMode) {
      try {
        data = await request('/chat/completions', {
          method: 'POST',
          body: JSON.stringify({ ...baseBody, response_format: { type: 'json_object' } }),
        }, textTimeout);
      } catch (err) {
        if (err?.status === 400 || err?.status === 422) {
          data = await request('/chat/completions', { method: 'POST', body: JSON.stringify(baseBody) }, textTimeout);
        } else {
          throw err;
        }
      }
    } else {
      data = await request('/chat/completions', {
        method: 'POST',
        body: JSON.stringify(baseBody),
      }, textTimeout);
    }
    const content = contentText(data?.choices?.[0]?.message?.content);
    if (!content) throw new Error(`${providerName()} 未返回文本内容`);
    return { content, model: data?.model || selected, usage: data?.usage || null };
  }

  function parseDataUrl(value) {
    const match = String(value || '').match(/^data:([^;,]+);base64,(.+)$/s);
    return match ? { mime: match[1], data: match[2] } : null;
  }

  function imageExtension(mime) {
    if (mime === 'image/jpeg') return '.jpg';
    if (mime === 'image/webp') return '.webp';
    if (mime === 'image/gif') return '.gif';
    return '.png';
  }

  function detectMime(bytes, fallback = 'image/png') {
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
    if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
    return fallback;
  }

  async function sourceToDataUrl(source) {
    const value = typeof source === 'string' ? source : source?.url;
    const inline = parseDataUrl(value);
    if (inline) return String(value);
    if (!/^https?:\/\//i.test(String(value || ''))) throw new Error(`${providerName()} 参考图格式无效`);
    const response = await fetch(value, { headers: { Accept: 'image/*,*/*;q=0.8' } });
    if (!response.ok) throw new Error(`参考图下载失败：HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (!bytes.length) throw new Error('参考图内容为空');
    if (bytes.length > MAX_REFERENCE_BYTES) throw new Error('单张参考图不能超过 20MB');
    const mime = response.headers.get('content-type') || detectMime(bytes);
    return `data:${mime};base64,${bytes.toString('base64')}`;
  }

  async function analyzeImages({ prompt, images = [], model }) {
    const selected = textModelOf(model);
    const content = [{ type: 'text', text: String(prompt || '').trim() }];
    for (const image of images.slice(0, 12)) {
      content.push({ type: 'image_url', image_url: { url: await sourceToDataUrl(image) } });
    }
    const body = {
      model: selected, messages: [{ role: 'user', content }], temperature: 0.1,
      max_tokens: 2048, response_format: { type: 'json_object' }, stream: false,
    };
    let data;
    try {
      data = await request('/chat/completions', { method: 'POST', body: JSON.stringify(body) });
    } catch (err) {
      if (err?.status !== 400 && err?.status !== 422) throw err;
      const { response_format: _ignored, ...fallbackBody } = body;
      data = await request('/chat/completions', { method: 'POST', body: JSON.stringify(fallbackBody) });
    }
    const result = contentText(data?.choices?.[0]?.message?.content);
    if (!result) throw new Error(`${providerName()} 视觉质检未返回结果`);
    return { content: result, model: data?.model || selected, usage: data?.usage || null };
  }

  function sizePixels(size) {
    const value = String(size || '').trim();
    // 上游原生支持比例字符串与显式像素，不再压缩成三档
    if (/^\d{2,4}x\d{2,4}$/i.test(value)) return value;
    if (/^\d{1,2}:\d{1,2}$/.test(value)) return value;
    return '1:1';
  }

  /** 比例 + 清晰度换算成像素尺寸，供只接受 1024x1024 这类写法的端点使用。 */
  function pixelSize(size, resolution) {
    const value = String(size || '1:1').trim();
    if (/^\d{2,4}x\d{2,4}$/i.test(value)) return value;
    const base = {
      '1:1': [1024, 1024],
      '16:9': [1536, 864],
      '9:16': [864, 1536],
      '4:3': [1152, 864],
      '3:4': [864, 1152],
    }[value] || [1024, 1024];
    const scale = resolution === '4K' ? 4 : resolution === '2K' ? 2 : 1;
    let width = base[0] * scale;
    let height = base[1] * scale;
    // 多数端点长边上限 4096，超出时等比缩回，避免直接 400
    const overflow = Math.max(width, height) / 4096;
    if (overflow > 1) {
      width = Math.round(width / overflow / 2) * 2;
      height = Math.round(height / overflow / 2) * 2;
    }
    return `${width}x${height}`;
  }

  function qualityOf(resolution) {
    if (resolution === '4K') return 'high';
    if (resolution === '2K') return 'medium';
    return 'low';
  }

  async function imageBytes(value) {
    const inline = parseDataUrl(value);
    if (inline) {
      const bytes = Buffer.from(inline.data, 'base64');
      return { bytes, mime: detectMime(bytes, inline.mime) };
    }
    if (typeof value === 'string' && /^[A-Za-z0-9+/=\s]+$/.test(value)) {
      const bytes = Buffer.from(value.replace(/\s/g, ''), 'base64');
      return { bytes, mime: detectMime(bytes) };
    }
    if (/^https?:\/\//i.test(String(value || ''))) {
      const { key, base } = credentials();
      const target = new URL(value);
      const headers = key && target.origin === new URL(base).origin ? { Authorization: `Bearer ${key}` } : {};
      const response = await fetch(value, { headers });
      if (!response.ok) throw new Error(`${providerName()} 图片下载失败：HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      return { bytes, mime: detectMime(bytes, response.headers.get('content-type') || 'image/png') };
    }
    throw new Error(`${providerName()} 返回了无法识别的图片格式`);
  }

  function imageValueFrom(node, depth = 0) {
    if (depth > 5 || node == null) return '';
    if (typeof node === 'string') {
      const text = node.trim();
      if (/^(https?:\/\/|data:image\/)/i.test(text)) return text;
      // 裸 base64（部分端点不返回 data URL 前缀）
      if (text.length > 64 && /^[A-Za-z0-9+/=\s]+$/.test(text)) return text;
      return '';
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = imageValueFrom(item, depth + 1);
        if (found) return found;
      }
      return '';
    }
    if (typeof node !== 'object') return '';
    const keys = [
      'b64_json', 'b64Json', 'b64', 'base64', 'image_base64',
      'url', 'image_url', 'data', 'result', 'results', 'output', 'output_images', 'image', 'images',
    ];
    for (const key of keys) {
      if (key in node) {
        const found = imageValueFrom(node[key], depth + 1);
        if (found) return found;
      }
    }
    return '';
  }

  function pickImageResult(data) {
    const value = imageValueFrom(data);
    const candidates = [
      Array.isArray(data?.data) ? data.data[0] : null,
      Array.isArray(data?.images) ? data.images[0] : null,
      data?.output && typeof data.output === 'object' ? data.output : null,
      data?.result && typeof data.result === 'object' ? data.result : null,
    ].filter((item) => item && typeof item === 'object');
    const note = String(
      candidates.map((item) => item.revised_prompt).find(Boolean) || data?.revised_prompt || '',
    ).slice(0, 4000);
    return { value, note };
  }

  /** 有些端点用 200 返回业务错误（{code,message} / {error}） */
  function bodyErrorMessage(data) {
    if (!data || typeof data !== 'object') return '';
    const err = data.error;
    if (err) {
      if (typeof err === 'string') return err;
      if (typeof err.message === 'string') return err.message;
      try { return JSON.stringify(err); } catch { return ''; }
    }
    const code = data.code ?? data.status_code ?? data.error_code;
    if (code != null && ![0, 200, '0', '200', 'ok', 'OK', 'success', 'SUCCESS'].includes(code)) {
      return [code, data.message || data.msg || data.detail || data.error_msg].filter(Boolean).join(' ');
    }
    return '';
  }

  /** 异步任务型端点：只返回任务 ID，不会同步给图片 */
  function asyncTaskHint(data) {
    if (!data || typeof data !== 'object') return '';
    const id = data.task_id || data.taskId || data.request_id || data.id;
    const status = String(data.status || data.state || '').toLowerCase();
    if (!id) return '';
    if (['queued', 'pending', 'processing', 'running', 'in_progress', 'submitted'].includes(status)) {
      return `上游返回异步任务（id=${id}，状态 ${status}），该端点不同步返回图片，当前不支持自动轮询`;
    }
    return '';
  }

  function previewBody(data) {
    let text;
    try { text = JSON.stringify(data); } catch { text = String(data); }
    text = String(text || '');
    return text.length > 300 ? `${text.slice(0, 300)}…` : text;
  }

  function noImageError(data) {
    const detail = bodyErrorMessage(data)
      || asyncTaskHint(data)
      || `响应中没有图片字段：${previewBody(data)}`;
    return Object.assign(new Error(`${providerName()} ${detail}`), { status: 502, data });
  }

  function taskIdOf(data) {
    if (!data || typeof data !== 'object') return '';
    const explicit = data.task_id || data.taskId || data.request_id;
    if (explicit != null) return String(explicit);
    // 裸 id 只在带状态字段时才当作任务 id，避免把普通图片 id 误判为任务
    if (data.id != null && (data.task_status || data.status || data.state)) return String(data.id);
    return '';
  }

  function taskStatusOf(data) {
    return String(data?.task_status || data?.status || data?.state || '').toLowerCase();
  }

  const SUCCESS_STATES = ['succeed', 'succeeded', 'success', 'completed', 'done', 'finished'];
  const FAILED_STATES = ['failed', 'error', 'canceled', 'cancelled', 'timeout'];

  /**
   * 轮询异步图片任务。
   * 默认兼容魔搭 ModelScope：GET /v1/tasks/{id} + X-ModelScope-Task-Type 头，
   * 若返回 404 再尝试 /v1/images/tasks/{id}。
   */
  async function waitForImageTask(id) {
    const encoded = encodeURIComponent(id);
    let pollPath = `/tasks/${encoded}`;
    const deadline = Date.now() + pollTimeoutMs;
    let lastStatus = '';
    while (Date.now() < deadline) {
      let data;
      try {
        data = await request(pollPath, {
          method: 'GET',
          headers: { 'X-ModelScope-Task-Type': 'image_generation' },
        }, 60_000);
      } catch (error) {
        if (error?.status === 404 && pollPath === `/tasks/${encoded}`) {
          pollPath = `/images/tasks/${encoded}`;
          continue;
        }
        throw error;
      }
      const status = taskStatusOf(data);
      if (status) lastStatus = status;
      if (SUCCESS_STATES.includes(status)) return data;
      if (FAILED_STATES.includes(status)) {
        const reason = bodyErrorMessage(data) || data?.message || data?.fail_reason || status;
        throw new Error(`${providerName()} 图片任务失败：${reason}（任务 ${id}）`);
      }
      await sleep(pollIntervalMs);
    }
    throw new Error(`${providerName()} 图片任务超时（任务 ${id}${lastStatus ? `，状态 ${lastStatus}` : ''}）`);
  }

  async function generateImage({ prompt, model, size = '1:1', resolution = '1K', images = [], jobId }) {
    const selected = imageModelOf(model);
    const trimmed = String(prompt).trim();
    const basePayload = {
      model: selected,
      prompt: trimmed,
      n: 1,
      size: sizePixels(size),
      quality: qualityOf(resolution),
      response_format: 'b64_json',
    };
    let data;
    if (images.length) {
      const refs = [];
      for (const image of images.slice(0, 4)) refs.push(await sourceToDataUrl(image));
      const body = { ...basePayload, images: refs };
      try {
        data = await request('/images/edits', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        if (!pickImageResult(data).value) throw noImageError(data);
      } catch (error) {
        // 带参考图时同样允许换成像素尺寸重试一次
        const retryable = (error?.status === 400 || error?.status === 422) && imagePayloadFallbacks;
        const px = pixelSize(size, resolution);
        if (!retryable || px === basePayload.size) throw error;
        data = await request('/images/edits', {
          method: 'POST',
          body: JSON.stringify({ ...body, size: px }),
        });
        if (!pickImageResult(data).value) throw noImageError(data);
      }
    } else {
      const variants = [{ ...basePayload }];
      if (historyDisabled) variants[0].history_disabled = true;
      if (imagePayloadFallbacks) {
        // 部分中转只接受 OpenAI 最小字段，甚至不允许 n/size/response_format
        const withoutQuality = { ...basePayload };
        delete withoutQuality.quality;
        variants.push(withoutQuality);
        // 只接受像素尺寸的端点：用比例 + 清晰度换算出的像素再试，避免直接丢掉用户选择
        const px = pixelSize(size, resolution);
        if (px !== basePayload.size) {
          variants.push({ ...basePayload, size: px });
          variants.push({ ...basePayload, size: px.replace('x', '*') });
          const pxNoQuality = { ...basePayload, size: px };
          delete pxNoQuality.quality;
          variants.push(pxNoQuality);
        }
        variants.push({ model: selected, prompt: trimmed });
      }
      // 魔搭等异步端点必须显式声明，否则不会返回 task_id
      const postHeaders = asyncImageMode ? { 'X-ModelScope-Async-Mode': 'true' } : {};
      let taskId = '';
      let lastError = null;
      for (let index = 0; index < variants.length; index += 1) {
        const isLast = index === variants.length - 1;
        let response;
        try {
          response = await request('/images/generations', {
            method: 'POST',
            headers: postHeaders,
            body: JSON.stringify(variants[index]),
          });
        } catch (error) {
          const retryable = error?.status === 400 || error?.status === 422;
          if (!retryable || isLast) throw error;
          lastError = error;
          continue;
        }
        if (pickImageResult(response).value) {
          data = response;
          break;
        }
        const embedded = bodyErrorMessage(response);
        const asyncId = embedded ? '' : taskIdOf(response);
        if (asyncId && asyncImageMode) {
          // 任务已创建，不能再重发（会产生重复任务），直接进入轮询
          taskId = asyncId;
          break;
        }
        // 2xx 但响应体是业务错误或没有图片：可能字段不被接受，继续降级重试
        const error = noImageError(response);
        lastError = error;
        if (isLast) throw error;
      }
      if (taskId) data = await waitForImageTask(taskId);
      else if (!data) throw lastError || new Error(`${providerName()} 未返回图片`);
    }
    const { value, note } = pickImageResult(data);
    if (!value) throw noImageError(data);
    const output = await imageBytes(value);
    const fileName = `${jobId || `${prefix}_${Date.now()}`}${imageExtension(output.mime)}`;
    fs.mkdirSync(MEDIA_DIR, { recursive: true });
    fs.writeFileSync(path.join(MEDIA_DIR, fileName), output.bytes);
    return {
      fileName,
      bytes: output.bytes.length,
      mime: output.mime,
      note,
      model: data?.model || selected,
      usage: data?.usage || null,
      url: `/media/${fileName}`,
    };
  }

  return {
    prefix,
    providerName,
    normalizeBaseUrl,
    isEnabled,
    listModels,
    generateText,
    analyzeImages,
    generateImage,
  };
}
