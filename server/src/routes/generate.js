import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { requireAuth } from '../auth.js';
import { CFG, MEDIA_DIR } from '../config.js';
import {
  db, uid, now, createJob, getJob, updateJob, listJobs, addCredits, priceOf, getSettings,
} from '../db.js';
import * as muse from '../muse.js';
import * as gemini from '../gemini.js';
import * as antigravity from '../antigravity.js';
import * as chatgpt2api from '../chatgpt2api.js';
import * as custom from '../custom.js';
import { applyRealism, realismEnabled } from '../realism.js';
import { listVideoEngines, sanitizeVideoPrompt, submitVideoTask } from '../videoProvider.js';

const r = Router();

const UPLOAD_DIR = path.join(CFG.dataDir, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
      cb(null, `${uid('up_')}${ext}`);
    },
  }),
  limits: { fileSize: 40 * 1024 * 1024, files: 10 },
  fileFilter: (_req, file, cb) => {
    const ok = /^(image|video|audio)\//.test(file.mimetype) || file.mimetype === 'application/pdf';
    cb(ok ? null : new Error('仅支持图片 / 视频 / 音频 / PDF 参考素材'), ok);
  },
});

const MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gif': 'image/gif', '.heic': 'image/heic', '.avif': 'image/avif',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4',
  '.pdf': 'application/pdf',
};

function toDataUrl(localUrl) {
  const name = path.basename(String(localUrl));
  const root = String(localUrl).startsWith('/media/') ? MEDIA_DIR : UPLOAD_DIR;
  const file = path.join(root, name);
  if (!fs.existsSync(file)) return null;
  const ext = path.extname(file).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const b64 = fs.readFileSync(file).toString('base64');
  return `data:${mime};base64,${b64}`;
}

/**
 * 非 Muse 图片生成的后台执行器。
 * 自定义端点可能是异步任务型（如魔搭 ModelScope），单个请求可能持续数分钟，
 * 同步等待会一直挂住前端请求，也可能被反向代理超时切断，因此统一先返回任务再后台完成。
 */
async function runProviderImageJob({ target, job, payload, userId }) {
  try {
    const out = await target.generateImage(payload);
    updateJob(job.id, {
      status: 'completed', progress: 100, media_file: out.fileName,
      result: JSON.stringify({
        url: out.url, localUrl: out.url, bytes: out.bytes, mime: out.mime,
        model: out.model, note: out.note, usage: out.usage,
      }),
      finished_at: Date.now(),
    });
  } catch (e) {
    updateJob(job.id, { status: 'failed', error: String(e?.message || e).slice(0, 500), finished_at: Date.now() });
    try {
      addCredits(userId, job.cost, '任务失败退还', job.id);
      updateJob(job.id, { refunded: 1 });
    } catch (err) {
      console.error('[images] 退款失败', job.id, err.message);
    }
  }
}

function normalizeRefs(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') {
      if (item.startsWith('/uploads/') || item.startsWith('/media/')) {
        const d = toDataUrl(item);
        if (d) out.push({ url: d });
      } else if (/^(https?:|data:)/i.test(item)) {
        out.push({ url: item });
      }
    } else if (item.url) {
      out.push(item);
    }
  }
  return out;
}

/* ------------------------------ 项目夹 ------------------------------ */
r.get('/projects', requireAuth, (req, res) => {
  const rows = db.prepare(
    `SELECT p.*, (SELECT COUNT(*) FROM jobs j WHERE j.user_id = p.user_id AND j.project_id = p.id) AS job_count
     FROM projects p WHERE p.user_id = ? ORDER BY p.updated_at DESC`
  ).all(req.user.id);
  res.json({
    projects: rows.map((row) => ({
      id: row.id,
      name: row.name,
      color: row.color,
      jobCount: row.job_count || 0,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
  });
});

r.post('/projects', requireAuth, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: '请输入项目名称' });
  const color = /^#[0-9a-f]{6}$/i.test(String(req.body?.color || '')) ? req.body.color : '#4fe3c1';
  const id = uid('prj_');
  const ts = now();
  db.prepare('INSERT INTO projects(id, user_id, name, color, created_at, updated_at) VALUES(?,?,?,?,?,?)')
    .run(id, req.user.id, name, color, ts, ts);
  res.status(201).json({
    project: { id, name, color, jobCount: 0, createdAt: ts, updatedAt: ts },
  });
});

r.patch('/projects/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ error: '项目不存在' });
  const name = String(req.body?.name ?? row.name).trim().slice(0, 60) || row.name;
  const color = /^#[0-9a-f]{6}$/i.test(String(req.body?.color || '')) ? req.body.color : row.color;
  db.prepare('UPDATE projects SET name = ?, color = ?, updated_at = ? WHERE id = ?')
    .run(name, color, now(), row.id);
  res.json({ project: { id: row.id, name, color, createdAt: row.created_at, updatedAt: now() } });
});

r.delete('/projects/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!row) return res.status(404).json({ error: '项目不存在' });
  db.prepare('UPDATE jobs SET project_id = NULL WHERE user_id = ? AND project_id = ?').run(req.user.id, row.id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(row.id);
  res.json({ deleted: true, id: row.id });
});

/* ------------------------------ 上传 ------------------------------ */
r.post('/upload', requireAuth, upload.array('files', 10), (req, res) => {
  const files = (req.files || []).map((f) => {
    db.prepare('INSERT INTO uploads(id, user_id, filename, mime, bytes, created_at) VALUES(?,?,?,?,?,?)')
      .run(uid('u_'), req.user.id, f.filename, f.mimetype, f.size, now());
    return { url: `/uploads/${f.filename}`, name: f.originalname, bytes: f.size, mime: f.mimetype };
  });
  if (!files.length) return res.status(400).json({ error: '没有收到文件' });
  res.json({ files });
});

/* ------------------------------ 视频 ------------------------------ */
r.post('/videos', requireAuth, async (req, res) => {
  const {
    prompt, duration = 5, size = '16:9', images = [], model = 'muse-video', extra = null, projectId = null,
  } = req.body || {};
  const cleanPrompt = sanitizeVideoPrompt(prompt);
  if (!cleanPrompt || cleanPrompt.length < 2) {
    return res.status(400).json({ error: '请填写画面描述' });
  }
  const dur = CFG.videoDurations.includes(Number(duration)) ? Number(duration) : 5;
  const engines = listVideoEngines();
  const chosenEngine = engines.find((e) => e.id === model) || engines[0];
  const params = {
    duration: dur,
    size: CFG.sizes.includes(size) ? size : '16:9',
    images,
    extra,
    model: chosenEngine.id,
    videoProvider: chosenEngine.provider,
    projectId: projectId || null,
    realism: realismEnabled(),
  };
  const cost = priceOf('video', params);

  const fresh = db.prepare('SELECT credits FROM users WHERE id = ?').get(req.user.id);
  if (fresh.credits < cost) {
    return res.status(402).json({ error: `积分不足，本次需要 ${cost}，当前 ${fresh.credits}` });
  }

  const job = createJob(req.user.id, 'video', cleanPrompt, params, cost, projectId);
  addCredits(req.user.id, -cost, '创建视频任务', job.id);

  try {
    const refs = normalizeRefs(images);
    const payload = {
      prompt: applyRealism(cleanPrompt, 'video'),
      model: chosenEngine.id,
      provider: chosenEngine.provider,
      duration: dur,
      size: params.size,
    };
    if (refs.length) payload.images = refs;
    if (extra) payload.extra = String(extra).slice(0, 500);

    const out = await submitVideoTask(payload);
    const upstreamId = out?.id || out?.task_id;
    if (!upstreamId) throw new Error('上游未返回任务 ID');
    updateJob(job.id, { upstream_id: upstreamId, status: 'processing', progress: 15 });
    res.json({ job: getJob(job.id) });
  } catch (e) {
    updateJob(job.id, { status: 'failed', error: e.message, finished_at: Date.now() });
    addCredits(req.user.id, cost, '任务创建失败退还', job.id);
    updateJob(job.id, { refunded: 1 });
    res.status(502).json({ error: `创建任务失败：${e.message}`, refunded: true });
  }
});

/* ------------------------------ 图片 ------------------------------ */
r.post('/images', requireAuth, async (req, res) => {
  const {
    prompt, size = '1:1', images = [], provider = 'muse', model = null, resolution = '1K', projectId = null,
  } = req.body || {};
  const cleanPrompt = sanitizeVideoPrompt(prompt);
  if (!cleanPrompt || cleanPrompt.length < 2) {
    return res.status(400).json({ error: '请填写提示词' });
  }
  const params = {
    size: CFG.sizes.includes(size) ? size : '1:1', images,
    provider: ['gemini', 'antigravity', 'chatgpt2api', 'custom'].includes(provider) ? provider : 'muse', model, resolution,
    projectId: projectId || null,
    realism: realismEnabled(),
  };
  const cost = priceOf('image', params);

  const fresh = db.prepare('SELECT credits FROM users WHERE id = ?').get(req.user.id);
  if (fresh.credits < cost) {
    return res.status(402).json({ error: `积分不足，本次需要 ${cost}，当前 ${fresh.credits}` });
  }

  const job = createJob(req.user.id, 'image', cleanPrompt, params, cost, projectId);
  addCredits(req.user.id, -cost, '创建图片任务', job.id);

  try {
    const refs = normalizeRefs(images);
    if (['gemini', 'antigravity', 'chatgpt2api', 'custom'].includes(params.provider)) {
      const targets = { gemini, antigravity, chatgpt2api, custom };
      const target = targets[params.provider];
      const payload = {
        prompt: applyRealism(cleanPrompt, 'image'), model, size: params.size, resolution, images: refs, jobId: job.id,
      };
      // wait=true 保留同步语义（画布节点、AI 创作台需要立即拿到图片 URL）
      if (req.body?.wait === true) {
        const out = await target.generateImage(payload);
        updateJob(job.id, {
          status: 'completed', progress: 100, media_file: out.fileName,
          result: JSON.stringify({
            url: out.url, localUrl: out.url, bytes: out.bytes, mime: out.mime,
            model: out.model, note: out.note, usage: out.usage,
          }),
          finished_at: Date.now(),
        });
        return res.json({ job: getJob(job.id) });
      }
      // 默认先回任务，再后台调用：前端立即拿到 job 并轮询进度，避免长耗时同步请求挂死
      updateJob(job.id, { status: 'processing', progress: 15 });
      res.json({ job: getJob(job.id) });
      void runProviderImageJob({ target, job, payload, userId: req.user.id });
      return;
    }
    const payload = { prompt: applyRealism(cleanPrompt, 'image'), model: 'muse-image', size: params.size };
    if (refs.length) payload.images = refs;

    const out = await muse.createImageTask(payload);
    const upstreamId = out?.id || out?.task_id;
    if (!upstreamId) throw new Error('上游未返回任务 ID');
    updateJob(job.id, { upstream_id: upstreamId, status: 'processing', progress: 10 });
    res.json({ job: getJob(job.id) });
  } catch (e) {
    updateJob(job.id, { status: 'failed', error: e.message, finished_at: Date.now() });
    addCredits(req.user.id, cost, '任务创建失败退还', job.id);
    updateJob(job.id, { refunded: 1 });
    res.status(502).json({ error: `创建任务失败：${e.message}`, refunded: true });
  }
});

/* ------------------------------ 任务 ------------------------------ */
r.get('/jobs', requireAuth, (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.min(60, Math.max(1, Number(req.query.pageSize) || 24));
  const out = listJobs({
    userId: req.user.role === 'admin' && req.query.all === '1' ? null : req.user.id,
    type: req.query.type || null,
    status: req.query.status || null,
    projectId: req.query.projectId || null,
    q: req.query.q || null,
    page,
    pageSize,
  });
  res.json(out);
});

r.get('/jobs/:id', requireAuth, (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  if (job.userId !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权查看' });
  }
  res.json({ job });
});

r.patch('/jobs/:id', requireAuth, (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  if (job.userId !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权修改' });
  }
  const projectId = req.body?.projectId === null ? null : String(req.body?.projectId || '').trim() || null;
  updateJob(job.id, { project_id: projectId, params: { ...(job.params || {}), projectId } });
  res.json({ job: getJob(job.id) });
});

r.delete('/jobs/:id', requireAuth, (req, res) => {
  const job = getJob(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  if (job.userId !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: '无权删除' });
  }
  if (job.mediaFile) {
    const mediaPath = path.join(CFG.dataDir, 'media', job.mediaFile);
    const posterPath = mediaPath.replace(/\.[^.]+$/, '.poster.webp');
    try { fs.unlinkSync(mediaPath); } catch { /* ignore */ }
    try { fs.unlinkSync(posterPath); } catch { /* ignore */ }
  }
  db.prepare('DELETE FROM jobs WHERE id = ?').run(job.id);
  res.json({ ok: true });
});

/* --------------------------- 元信息 / 定价 --------------------------- */
r.get('/meta', requireAuth, (_req, res) => {
  const s = getSettings();
  res.json({
    siteName: s.siteName,
    notice: s.notice,
    realismEnabled: s.realismEnabled === '1',
    durations: CFG.videoDurations,
    sizes: CFG.sizes,
    videoEngines: listVideoEngines(),
    price: {
      videoBase: Number(s.priceVideoBase),
      videoPerSecond: Number(s.priceVideoPerSecond),
      image: Number(s.priceImage),
    },
  });
});

export default r;
