import { createOpenAICompatProvider } from './openaiCompat.js';

export const FALLBACK_TEXT_MODELS = [
  { id: 'gpt-5-6-mini', name: 'GPT 5.6 Mini', kind: 'text' },
  { id: 'gpt-5-6', name: 'GPT 5.6', kind: 'text' },
];

export const FALLBACK_IMAGE_MODELS = [
  { id: 'gpt-image-2', name: 'GPT Image 2', kind: 'image' },
];

const provider = createOpenAICompatProvider({
  prefix: 'chatgpt2api',
  label: 'ChatGPT2API',
  fallbackText: FALLBACK_TEXT_MODELS,
  fallbackImage: FALLBACK_IMAGE_MODELS,
  requireApiKey: true,
  timeouts: { request: 10 * 60 * 1000, text: 5 * 60 * 1000, models: 30_000 },
  imageModelPattern: /image|dall[.-]?e/i,
  historyDisabled: true,
});

export const normalizeBaseUrl = provider.normalizeBaseUrl;
export const isEnabled = provider.isEnabled;
export const listModels = provider.listModels;
export const generateText = provider.generateText;
export const analyzeImages = provider.analyzeImages;
export const generateImage = provider.generateImage;
