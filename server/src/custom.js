import { getSetting } from './db.js';
import { createOpenAICompatProvider } from './openaiCompat.js';

/** 管理员在设置页填写的显示名，会出现在创作台 / 画布 / 导演的 Provider 下拉里。 */
export function displayName() {
  return String(getSetting('customName') || '').trim() || '自定义端点';
}

const provider = createOpenAICompatProvider({
  prefix: 'custom',
  label: displayName,
  // 通用端点不预置模型：管理员通过「测试连接并加载模型」选择，或手工填写。
  fallbackText: [],
  fallbackImage: [],
  // 本地推理服务（Ollama / LM Studio / vLLM）通常无鉴权，Key 可选。
  requireApiKey: false,
  timeouts: { request: 10 * 60 * 1000, text: 5 * 60 * 1000, models: 30_000 },
  imageModelPattern: /image|dall[.-]?e|imagen|flux|stable|sd[.-]?xl|diffusion|qwen[-_. ]?image/i,
  // 通用端点不携带 chatgpt2api 专属字段；参数被拒绝时按最小 payload 重试
  imagePayloadFallbacks: true,
  // 支持异步图片协议（魔搭 ModelScope /v1/tasks/{id} 轮询）
  asyncImageMode: true,
});

export const FALLBACK_TEXT_MODELS = [];
export const FALLBACK_IMAGE_MODELS = [];
export const normalizeBaseUrl = provider.normalizeBaseUrl;
export const isEnabled = provider.isEnabled;
export const listModels = provider.listModels;
export const generateText = provider.generateText;
export const analyzeImages = provider.analyzeImages;
export const generateImage = provider.generateImage;
