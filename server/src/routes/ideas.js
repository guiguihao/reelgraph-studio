import { Router } from 'express';
import { requireAuth } from '../auth.js';
import { pickCanvasProvider } from '../canvasAI.js';

const r = Router();

const ANGLES = [
  '城市日常', '乡镇生活', '职场压力', '校园记忆', '独自旅行',
  '深夜独处', '久别重逢', '告别与放手', '清晨通勤', '雨天等待',
];

const KINDS = {
  theme: {
    system: `你是 ReelGraph Studio 的短视频创意策划。只输出一条中文短片创作方向，20-40 个汉字，写清人物身份、场景和核心事件，真实生活质感，情绪克制，可直接开拍。
不要序号、引号、解释、Markdown，也不要出现“镜头”“画面”“视频”“分镜”“运镜”等制作术语。`,
    user: ({ existing, angle }) => [
      '写一条全新的故事主题 / 创作方向。',
      angle ? `本次尽量贴近这个生活切面：${angle}。` : '',
      existing ? `不要重复或改写下面这条：${existing}` : '',
    ].filter(Boolean).join('\n'),
  },
  keywords: {
    system: `你是短视频视觉策划。只输出 4-6 个核心意象关键词，用中文逗号分隔，不要序号、解释、引号或 Markdown。
每个关键词 2-6 个字，必须是画面里看得见的具体物件、光线、材质或动作。`,
    user: ({ hint, existing }) => `创作方向：${hint || existing || '真实生活流短片'}\n给出关键词。`,
  },
  character: {
    system: `你是选角与造型指导。只输出一段中文人物外观描述，25-60 个汉字，包含年龄感、气质、发型、服装材质和一个生活化细节。
真实自然，不要明星、不要过度美化、不要解释或 Markdown。`,
    user: ({ hint, existing }) => `短片创作方向：${hint || existing || '真实生活流短片'}\n给出一位主角的外观描述。`,
  },
  style: {
    system: `你是摄影指导。只输出一句中文摄影风格描述，25-50 个汉字，包含机位视角、光线来源、景深与色调，真实拍摄质感。不要解释或 Markdown。`,
    user: ({ hint, existing }) => `短片创作方向：${hint || existing || '真实生活流短片'}\n给出一句摄影风格描述。`,
  },
};

function cleanText(value) {
  return String(value || '')
    .replace(/^```[a-z]*\s*/i, '')
    .replace(/```$/, '')
    .replace(/^["“”'']+|["“”'']+$/g, '')
    .trim();
}

r.post('/ideas', requireAuth, async (req, res) => {
  const kind = String(req.body?.kind || 'theme');
  const spec = KINDS[kind] || KINDS.theme;
  const existing = String(req.body?.existing || '').slice(0, 800);
  const hint = String(req.body?.hint || '').slice(0, 800);
  const angle = kind === 'theme' ? ANGLES[Math.floor(Math.random() * ANGLES.length)] : '';
  try {
    const selected = pickCanvasProvider(req.body?.provider);
    const out = await selected.target.generateText({
      messages: [
        { role: 'system', content: spec.system },
        { role: 'user', content: spec.user({ existing, hint, angle }) },
      ],
      temperature: 0.95,
      maxOutputTokens: 400,
    });
    const text = cleanText(out?.content);
    if (text.length < 2) throw Object.assign(new Error('AI 没有返回可用内容'), { status: 502 });
    res.json({ text: text.slice(0, 800), provider: selected.id, model: out?.model || null });
  } catch (error) {
    res.status(error.status || 502).json({ error: `AI 生成失败：${error.message}` });
  }
});

export default r;
