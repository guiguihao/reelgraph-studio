import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { canvasProvider } from '../canvasAI.js';
import { CFG, MEDIA_DIR } from '../config.js';

const r = Router();

// 视觉请求会把图片转成 base64，体积过大会拖慢或撑爆上游
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_IMAGE_BYTES = 16 * 1024 * 1024;

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * 只接受站内参考图（/media、/uploads）与 data URL。
 * 不接受任意外部 http(s) 地址：那等于让服务端替调用方抓取任意 URL。
 */
async function toImageSource(source) {
  const value = String(source || '').trim();
  if (!value) return '';
  if (/^data:image\/[a-z0-9.+-]+;base64,/i.test(value)) return value;
  if (!value.startsWith('/media/') && !value.startsWith('/uploads/')) return '';
  const isUpload = value.startsWith('/uploads/');
  const name = path.basename(decodeURIComponent(value.split('?')[0]));
  const file = path.join(isUpload ? path.join(CFG.dataDir, 'uploads') : MEDIA_DIR, name);
  try {
    const stat = await fs.promises.stat(file);
    if (!stat.isFile()) return '';
    const mime = MIME_BY_EXT[path.extname(name).toLowerCase()] || 'image/png';
    const bytes = await fs.promises.readFile(file);
    return `data:${mime};base64,${bytes.toString('base64')}`;
  } catch {
    return '';
  }
}

/** data URL 的原始字节数估算，用于体积上限判断。 */
function sourceBytes(value) {
  const comma = String(value).indexOf(',');
  return comma < 0 ? 0 : Math.floor((value.length - comma - 1) * 0.75);
}

const ANGLES = [
  '城市日常', '乡镇生活', '职场压力', '校园记忆', '独自旅行',
  '深夜独处', '久别重逢', '告别与放手', '清晨通勤', '雨天等待',
];

const ASPECTS = new Set(['9:16', '16:9', '1:1', '3:4', '4:3']);

const KINDS = {
  theme: {
    max: 60,
    temperature: 0.95,
    system: `你是 ReelGraph Studio 的短视频创意策划。只输出一条中文短片创作方向，20-40 个汉字，写清人物身份、场景和核心事件，真实生活质感，情绪克制，可直接开拍。
不要序号、引号、解释、Markdown，也不要出现“镜头”“画面”“视频”“分镜”“运镜”等制作术语。`,
    user: ({ existing, angle }) => [
      '写一条全新的故事主题 / 创作方向。',
      angle ? `本次尽量贴近这个生活切面：${angle}。` : '',
      existing ? `不要重复或改写下面这条：${existing}` : '',
    ].filter(Boolean).join('\n'),
  },
  keywords: {
    max: 80,
    temperature: 0.85,
    system: `你是短视频视觉策划。只输出 4-6 个核心意象关键词，用中文逗号分隔，不要序号、解释、引号或 Markdown。
每个关键词 2-6 个字，必须是画面里看得见的具体物件、光线、材质或动作。`,
    user: ({ hint, existing }) => `创作方向：${hint || existing || '真实生活流短片'}\n给出关键词。`,
  },
  character: {
    max: 90,
    temperature: 0.8,
    system: `你是选角与造型指导。只输出一段中文人物外观描述，25-60 个汉字，包含年龄感、气质、发型、服装材质和一个生活化细节。
真实自然，不要明星、不要过度美化、不要解释或 Markdown。`,
    user: ({ hint, existing }) => `短片创作方向：${hint || existing || '真实生活流短片'}\n给出一位主角的外观描述。`,
  },
  style: {
    max: 70,
    temperature: 0.8,
    system: `你是摄影指导。只输出一句中文摄影风格描述，25-50 个汉字，包含机位视角、光线来源、景深与色调，真实拍摄质感。不要解释或 Markdown。`,
    user: ({ hint, existing }) => `短片创作方向：${hint || existing || '真实生活流短片'}\n给出一句摄影风格描述。`,
  },
  videoPrompt: {
    max: 160,
    temperature: 0.75,
    system: `你是短视频提示词导演。只输出一段中文视频生成提示词，50-120 个汉字，单段不分行，按「主体与动作 → 环境与时间 → 光线 → 镜头与运镜 → 画质质感」自然串联。
动作、运镜必须在给定时长内可完成，真实生活质感，不要塞入无法完成的复杂动作。不要序号、分镜列表、解释、引号、Markdown，也不要参数键值对（如 --ar 16:9）。`,
    user: ({ hint, existing, duration, aspect }) => [
      '写一条全新的视频提示词。',
      hint ? `参考方向：${hint}` : '',
      duration ? `成片时长 ${duration} 秒，动作与运镜要在这个时长内自然完成。` : '',
      aspect ? `画幅比例 ${aspect}。` : '',
      existing ? `不要重复或改写下面这条：${existing}` : '',
    ].filter(Boolean).join('\n'),
  },
  imagePrompt: {
    max: 140,
    temperature: 0.75,
    system: `你是 AI 生图提示词导演。只输出一段中文画面提示词，40-100 个汉字，单段不分行，写清主体外貌与服装、动作或姿态、环境、光线方向、构图与画质质感。
真实自然、五官清晰，不要明星姓名或品牌。不要序号、解释、引号、Markdown，也不要参数键值对。`,
    user: ({ hint, existing, aspect }) => [
      '写一条全新的生图提示词。',
      hint ? `参考方向：${hint}` : '',
      aspect ? `画幅比例 ${aspect}。` : '',
      existing ? `不要重复或改写下面这条：${existing}` : '',
    ].filter(Boolean).join('\n'),
  },
  identity: {
    max: 150,
    temperature: 0.7,
    system: `你是角色一致性指导。只输出 2-3 条中文约束短句，用「；」分隔，用于在多镜头中锁定同一人物的脸型五官、发型、服装与体型。
每条 8-20 个字，具体可执行。不要解释、编号、引号或 Markdown。`,
    user: ({ hint, existing }) => `人物设定：${hint || existing || '真实生活流短片主角'}\n写出身份锁定约束。`,
  },
  enhance: {
    max: 200,
    temperature: 0.6,
    system: `你是提示词增强器。用户会给一条自己写的提示词，你必须在这条提示词的基础上补全、收紧和润色，不得改变原始主体、场景与意图，也不得替换成另一个方向。
保留用户已写的所有有效信息，补上缺失的光线、镜头、构图与画质质感，删掉空泛词和重复表达。只输出增强后的一条中文提示词，单段不分行，不要序号、解释、引号、Markdown，也不要参数键值对。`,
    user: ({ existing, hint, duration, aspect, mode }) => [
      `原始提示词：${existing}`,
      mode === 'image' ? '目标用途：静态画面（定妆图或分镜首帧）。' : '目标用途：视频片段，动作与运镜要控制在给定时长内。',
      duration ? `时长：${duration} 秒。` : '',
      aspect ? `画幅：${aspect}。` : '',
      hint ? `可参考的补充方向：${hint}` : '',
      '请在此基础上增强，保留原意，输出一条更完整可用的提示词。',
    ].filter(Boolean).join('\n'),
  },
};

/** 清掉模型常见的前缀、列表符号、Markdown 与参数串，并压成单行。 */
function cleanText(value) {
  const text = String(value || '')
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```$/, '')
    .replace(/^\s*(?:提示词|画面|描述|创作方向|关键词|结果|答案)\s*[:：]\s*/i, '')
    .replace(/^\s*(?:[-*•]|\d+[.、)])\s+/gm, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*|__/g, '')
    .replace(/\s*--[a-z]+\s+[^\s，。；]+/gi, '')
    .replace(/^["“”'']+|["“”'']+$/g, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return text;
}

/** 超出上限时优先在句末标点收尾，其次在逗号处断开，避免把句子拦腰截断。 */
function clipText(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const stop = Math.max(...['。', '；', '！', '？'].map((p) => cut.lastIndexOf(p)));
  if (stop >= Math.floor(max * 0.5)) return cut.slice(0, stop + 1);
  const soft = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('、'));
  const head = soft >= Math.floor(max * 0.6) ? cut.slice(0, soft) : cut.slice(0, max);
  return head.replace(/[，、,]+$/, '');
}

function normalizeDuration(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(60, Math.max(3, Math.round(n))) : 0;
}

r.post('/ideas', requireAuth, async (req, res) => {
  const kind = String(req.body?.kind || 'theme');
  const spec = KINDS[kind] || KINDS.theme;
  // 增强要完整读到用户原文，其他类型只是避免重复，800 字足够
  const existing = String(req.body?.existing || '').slice(0, kind === 'enhance' ? 1200 : 800).trim();
  const hint = String(req.body?.hint || '').slice(0, 800);
  const mode = req.body?.mode === 'image' ? 'image' : 'video';
  const aspect = ASPECTS.has(String(req.body?.aspect || '')) ? String(req.body.aspect) : '';
  const duration = normalizeDuration(req.body?.duration);
  const angle = kind === 'theme' ? ANGLES[Math.floor(Math.random() * ANGLES.length)] : '';
  // 参考图：只读站内文件，单张 8MB、总量 16MB 上限，最多 4 张
  const images = [];
  let imageBytes = 0;
  let skipped = 0;
  for (const raw of (Array.isArray(req.body?.images) ? req.body.images : []).slice(0, 4)) {
    const source = await toImageSource(raw);
    if (!source) { skipped += 1; continue; }
    const bytes = sourceBytes(source);
    if (bytes > MAX_IMAGE_BYTES || imageBytes + bytes > MAX_TOTAL_IMAGE_BYTES) {
      skipped += 1;
      continue;
    }
    imageBytes += bytes;
    images.push(source);
  }
  // 增强要有原文可依据，且输出不应短于原文
  if (kind === 'enhance' && existing.length < 2) {
    return res.status(400).json({ error: '先在输入框写点内容，再点提示词增强' });
  }
  const max = kind === 'enhance' ? Math.min(1200, Math.max(160, existing.length + 80)) : spec.max;
  const visionNote = images.length
    ? '\n已附带参考图：人物外貌、发型、服装、场景与色调必须与图一致，不要新增图中不存在的人物或道具。'
    : '';
  try {
    // 带图时按启用顺序回退：某个文本模型不支持读图时换下一个，而不是直接失败
    const ids = ['antigravity', 'chatgpt2api', 'gemini', 'custom'];
    const preferred = String(req.body?.provider || '');
    const order = ids.includes(preferred) ? [preferred, ...ids.filter((id) => id !== preferred)] : ids;
    const chain = [];
    for (const id of order) {
      try { chain.push(canvasProvider(id)); } catch { /* 未启用 */ }
    }
    if (!chain.length) {
      throw Object.assign(new Error('没有可用的 AI Provider，请先在管理后台启用并配置一个模型端点'), { status: 503 });
    }
    const payload = {
      messages: [
        { role: 'system', content: spec.system },
        { role: 'user', content: `${spec.user({ existing, hint, angle, aspect, duration, mode })}${visionNote}` },
      ],
      images,
      temperature: spec.temperature,
      maxOutputTokens: kind === 'enhance' ? 1600 : 400,
    };
    const tries = images.length ? chain : [chain[0]];
    let selected = chain[0];
    let out;
    let lastError;
    for (const candidate of tries) {
      try {
        out = await candidate.target.generateText(payload);
        selected = candidate;
        break;
      } catch (error) {
        lastError = error;
        // 参考图本身读不到时，换 Provider 也无济于事
        if (/参考图|下载失败|image/i.test(String(error?.message || ''))) break;
      }
    }
    if (!out) throw lastError || new Error('AI 没有返回可用内容');
    const text = clipText(cleanText(out?.content), max);
    if (text.length < 2) throw Object.assign(new Error('AI 没有返回可用内容'), { status: 502 });
    res.json({ text, kind, provider: selected.id, model: out?.model || null, images: images.length, skipped });
  } catch (error) {
    res.status(error.status || 502).json({ error: `AI 生成失败：${error.message}` });
  }
});

export default r;
