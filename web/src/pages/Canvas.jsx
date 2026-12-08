import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Background, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow,
  addEdge, getOutgoers, useEdgesState, useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Box, Film, Image as ImageIcon, LayoutGrid, Loader2, Play, Plus, RefreshCw,
  Save, Sparkles, Trash2, Type, Upload, X, Bot, Wand2, Download, SkipBack, SkipForward,
  ChevronUp, ChevronDown, Music, Undo2, Redo2, Square, Zap,
} from 'lucide-react';
import { clsx } from 'clsx';
import { api } from '../lib/api.js';
import { useAuth } from '../store/auth.jsx';
import { useToast } from '../components/ui.jsx';
import { IdeaButton, useIdeaWriter } from '../components/IdeaButton.jsx';

const LEGACY_KEY = 'xm_canvas_v1';
const IMPORT_KEY = 'reelgraph_canvas_import';
const ACTIVE = new Set(['queued', 'submitting', 'waiting', 'processing']);
const LINK_RULES = new Set([
  'text:text>video:prompt',
  'image:image>video:ref',
  'geminiImage:image>video:ref',
  'character:images>video:ref',
  'image:image>character:image',
  'geminiImage:image>character:image',
  'text:text>geminiImage:prompt',
  'geminiPrompt:text>geminiImage:prompt',
  'geminiPrompt:text>video:prompt',
  'image:image>geminiImage:ref',
  'geminiImage:image>geminiImage:ref',
  'video:video>video:continuation',
  'video:video>storyboard:clip',
]);

let seq = 0;
const newId = (prefix = 'n_') => `${prefix}${Date.now().toString(36)}_${(++seq).toString(36)}`;

function initialDoc() {
  const textId = newId();
  const videoId = newId();
  return {
    version: 3,
    nodes: [
      { id: textId, type: 'text', position: { x: 120, y: 160 }, data: { label: '镜头提示词', content: '在这里输入画面描述' } },
      { id: videoId, type: 'video', position: { x: 510, y: 145 }, data: { label: '视频生成', prompt: '', duration: 5, size: '16:9' } },
    ],
    edges: [{
      id: newId('e_'), source: textId, sourceHandle: 'text', target: videoId, targetHandle: 'prompt',
      markerEnd: { type: MarkerType.ArrowClosed },
    }],
    viewport: { x: 0, y: 0, zoom: 1 },
  };
}

function legacyDoc(raw) {
  if (!raw?.nodes?.length) return initialDoc();
  const nodes = raw.nodes.map((node, index) => ({
    id: node.id || newId(),
    type: ['text', 'image', 'video'].includes(node.type) ? node.type : 'text',
    position: node.position || { x: Number(node.x) || 140 + index * 260, y: Number(node.y) || 160 },
    data: node.type === 'text'
      ? { label: node.label || '文本', content: node.text || '' }
      : node.type === 'image'
        ? { label: node.label || '图片', url: node.mediaUrl || '' }
        : { label: node.label || '视频', prompt: node.text || '', duration: 5, size: '16:9' },
  }));
  return { version: 3, nodes, edges: [], viewport: { x: 0, y: 0, zoom: 1 } };
}

function cleanNode(node) {
  const { selected, dragging, resizing, width, height, measured, __runtime, ...rest } = node;
  return { ...rest, data: { ...(node.data || {}) } };
}

function nodeTitle(data, fallback) {
  return String(data?.label || fallback);
}

function Status({ runtime }) {
  if (!runtime) return null;
  const tone = runtime.status === 'completed'
    ? 'text-emerald-300 bg-emerald-500/10'
    : runtime.status === 'failed'
      ? 'text-rose-300 bg-rose-500/10'
      : 'text-brand-300 bg-brand-500/10';
  return (
    <span className={clsx('rounded px-1.5 py-0.5 text-[9px]', tone)}>
      {runtime.cached ? '缓存' : runtime.status === 'completed' ? '完成' : runtime.status === 'failed' ? '失败' : runtime.status === 'waiting' ? '等待上一段' : `${runtime.progress || 0}%`}
    </span>
  );
}

function Card({ children, tone = 'brand' }) {
  const border = tone === 'violet'
    ? 'border-violet-500/45 shadow-violet-950/30'
    : tone === 'sky'
      ? 'border-sky-400/45 shadow-sky-950/30'
      : 'border-brand-500/40 shadow-emerald-950/30';
  return (
    <div className={clsx('w-[248px] max-w-[248px] overflow-hidden rounded-2xl border bg-ink-850/95 shadow-2xl backdrop-blur-md', border)}>
      {children}
    </div>
  );
}

function Header({ icon: Icon, title, tag, runtime }) {
  return (
    <div className="flex items-center gap-2 border-b border-ink-700/80 bg-ink-900/50 px-3 py-2">
      <Icon size={13} className="text-brand-300" />
      <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-mist-100">{title}</span>
      <Status runtime={runtime} />
      <span className="font-mono text-[8.5px] text-mist-400">{tag}</span>
    </div>
  );
}

function TextNode({ data }) {
  return (
    <Card>
      <Header icon={Type} title={nodeTitle(data, '文本')} tag="TEXT" />
      <p className="nodrag nowheel h-24 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2.5 text-[10px] leading-relaxed text-mist-300 [overflow-wrap:anywhere]">
        {data.content || '空文本'}
      </p>
      <Handle type="source" id="text" position={Position.Right} className="!h-2.5 !w-2.5 !border-brand-300 !bg-brand-500" />
    </Card>
  );
}

function ImageNode({ data }) {
  return (
    <Card tone="sky">
      <Header icon={ImageIcon} title={nodeTitle(data, '参考图')} tag="IMAGE" />
      {data.url
        ? <img src={data.url} alt="参考图" className="nodrag h-32 w-full object-cover" />
        : <div className="grid h-28 place-items-center text-[10px] text-mist-400">在右侧上传图片</div>}
      <Handle type="source" id="image" position={Position.Right} className="!h-2.5 !w-2.5 !border-sky-400 !bg-sky-400" />
    </Card>
  );
}

function GeminiPromptNode({ data }) {
  const runtime = data.__runtime;
  return (
    <Card tone="violet">
      <Header icon={Wand2} title={nodeTitle(data, 'AI 提示词')} tag="AI · TEXT" runtime={runtime} />
      <p className="nodrag nowheel h-24 overflow-y-auto whitespace-pre-wrap break-words px-3 py-2.5 text-[10px] leading-relaxed text-mist-300 [overflow-wrap:anywhere]">
        {runtime?.content || data.content || data.keywords || '在右侧输入关键词并生成'}
      </p>
      <Handle type="source" id="text" position={Position.Right} className="!h-2.5 !w-2.5 !border-violet-300 !bg-violet-500" />
    </Card>
  );
}

function GeminiImageNode({ data }) {
  const runtime = data.__runtime;
  const imageUrl = runtime?.mediaUrl || data.url;
  return (
    <Card tone="sky">
      <Header icon={Bot} title={nodeTitle(data, 'AI 人物图')} tag="AI · IMAGE" runtime={runtime} />
      {imageUrl
        ? <img src={imageUrl} alt="AI 人物图" className="nodrag h-36 w-full object-cover" />
        : <div className="grid h-28 place-items-center px-3 text-center text-[10px] text-mist-400">连接提示词和参考图后，可运行节点或整张工作流</div>}
      <div className="px-3 py-2 font-mono text-[9px] text-mist-400">{data.size || '9:16'} · {data.resolution || '1K'}</div>
      <Handle type="target" id="prompt" position={Position.Left} style={{ top: '34%' }} className="!h-2.5 !w-2.5 !border-violet-300 !bg-violet-500" />
      <Handle type="target" id="ref" position={Position.Left} style={{ top: '70%' }} className="!h-2.5 !w-2.5 !border-sky-300 !bg-sky-500" />
      <Handle type="source" id="image" position={Position.Right} className="!h-2.5 !w-2.5 !border-sky-300 !bg-sky-500" />
    </Card>
  );
}

function CharacterNode({ data }) {
  const count = Number(data.__identityRefCount || 0);
  return (
    <Card tone="violet">
      <Header icon={Box} title={nodeTitle(data, '人物身份锚点')} tag="IDENTITY" />
      <div className="px-3 py-3 text-[10px] leading-relaxed text-mist-300">
        <p>接入 1–4 张同一人物图片，锁定脸、发型、服装与身材。</p>
        <p className={clsx('mt-2 font-mono', count ? 'text-violet-300' : 'text-amber-300')}>已接入 {count}/4 张 · 自动贯穿续集链</p>
      </div>
      <Handle type="target" id="image" position={Position.Left} className="!h-2.5 !w-2.5 !border-sky-400 !bg-sky-400" />
      <Handle type="source" id="images" position={Position.Right} className="!h-2.5 !w-2.5 !border-violet-400 !bg-violet-500" />
    </Card>
  );
}

function VideoNode({ data }) {
  const runtime = data.__runtime;
  return (
    <Card>
      <Header icon={Film} title={nodeTitle(data, '视频生成')} tag="VIDEO" runtime={runtime} />
      {runtime?.mediaUrl ? (
        <video src={runtime.mediaUrl} controls playsInline className="nodrag nowheel h-36 w-full bg-black object-contain" />
      ) : (
        <div className="grid h-28 place-items-center bg-black/20 text-center text-[10px] text-mist-400">
          {runtime && ACTIVE.has(runtime.status)
            ? <span><Loader2 size={16} className="mx-auto mb-2 animate-spin text-brand-400" />{runtime.status === 'waiting' ? '等待上一段生成完成' : `正在生成 ${runtime.progress || 0}%`}</span>
            : runtime?.error || '连接提示词与参考图后运行'}
        </div>
      )}
      <div className="flex items-center justify-between px-3 py-2 font-mono text-[9px] text-mist-400">
        <span>{data.duration || 5}s</span>
        {runtime?.quality?.score != null && <span className={runtime.quality.passed ? 'text-emerald-300' : 'text-amber-300'}>质检 {runtime.quality.score}</span>}
        <span>{data.size || '16:9'}</span>
      </div>
      <Handle type="target" id="prompt" position={Position.Left} style={{ top: '24%' }} className="!h-2.5 !w-2.5 !border-brand-300 !bg-brand-500" title="提示词" />
      <Handle type="target" id="ref" position={Position.Left} style={{ top: '53%' }} className="!h-2.5 !w-2.5 !border-sky-400 !bg-sky-400" title="参考图" />
      <Handle type="target" id="continuation" position={Position.Left} style={{ top: '82%' }} className="!h-3 !w-3 !border-amber-300 !bg-amber-500" title="续集参考：连接上一段视频" />
      <Handle type="source" id="video" position={Position.Right} className="!h-2.5 !w-2.5 !border-brand-300 !bg-brand-500" />
    </Card>
  );
}

function StoryboardNode({ data }) {
  const clips = data.__clips || [];
  return (
    <Card tone="violet">
      <Header icon={LayoutGrid} title={nodeTitle(data, '分镜板')} tag="BOARD" />
      <div className="px-3 py-3 text-[10px] leading-relaxed text-mist-300">
        已按连线顺序归集 {clips.length} 个可用片段，可在右侧连续预览、拼接并导出。
      </div>
      {data.exportUrl && <video src={data.exportUrl} controls playsInline className="nodrag nowheel h-28 w-full bg-black object-contain" />}
      <Handle type="target" id="clip" position={Position.Left} className="!h-2.5 !w-2.5 !border-violet-400 !bg-violet-500" />
    </Card>
  );
}

const nodeTypes = {
  text: TextNode, image: ImageNode, geminiPrompt: GeminiPromptNode, geminiImage: GeminiImageNode,
  character: CharacterNode, video: VideoNode, storyboard: StoryboardNode,
};

function StoryboardPreview({ clips }) {
  const [index, setIndex] = useState(0);
  useEffect(() => { setIndex(0); }, [clips.length, clips.map((clip) => clip.url).join('|')]);
  if (!clips.length) return <p className="rounded-lg border border-dashed border-ink-600 px-3 py-5 text-center text-[10px] text-mist-400">把已有成片的视频节点连接到分镜板后，可按顺序预览。</p>;
  const current = clips[Math.min(index, clips.length - 1)];
  return (
    <div className="overflow-hidden rounded-lg border border-ink-600 bg-black/40">
      <video
        key={current.url}
        src={current.url}
        controls
        autoPlay
        playsInline
        onEnded={() => setIndex((value) => Math.min(value + 1, clips.length - 1))}
        className="aspect-video w-full bg-black object-contain"
      />
      <div className="flex items-center justify-between gap-2 px-2 py-2 text-[10px] text-mist-300">
        <button onClick={() => setIndex((value) => Math.max(0, value - 1))} disabled={index === 0} className="rounded p-1 hover:bg-white/10 disabled:opacity-30"><SkipBack size={13} /></button>
        <span className="truncate">{index + 1}/{clips.length} · {current.label}</span>
        <button onClick={() => setIndex((value) => Math.min(clips.length - 1, value + 1))} disabled={index >= clips.length - 1} className="rounded p-1 hover:bg-white/10 disabled:opacity-30"><SkipForward size={13} /></button>
      </div>
    </div>
  );
}

function Inspector({
  node, updateNode, removeNode, uploadBusy, onUpload, onUploadAudio, onRun, runBusy,
  onRunAi, aiBusy, geminiMeta, onExportStoryboard, exportBusy, onUpdateClip, onMoveClip, upstreamText,
}) {
  const { busy: ideaBusy, write: writeIdea } = useIdeaWriter();
  if (!node) {
    return (
      <div className="px-4 py-6 text-[12px] leading-relaxed text-mist-400">
        选择一个节点后可在这里编辑。先用左侧工具添加节点，再从节点圆点拖线建立工作流。
      </div>
    );
  }
  const data = node.data || {};
  const patch = (next) => updateNode(node.id, next);
  const provider = data.provider || geminiMeta?.defaultProvider || 'gemini';
  const providerInfo = geminiMeta?.providers?.[provider] || geminiMeta;
  const providers = Object.values(geminiMeta?.providers || {}).filter((item) => item.enabled);
  // 上游节点文本 + 节点自身内容都是有效上下文；默认占位文案不算用户输入
  const upstream = typeof upstreamText === 'function' ? upstreamText(node.id) : '';
  const textOf = (value) => {
    const text = String(value || '').trim();
    return text === '在这里输入画面描述' ? '' : text;
  };
  const switchProvider = (next) => {
    const info = geminiMeta?.providers?.[next];
    const kind = node.type === 'geminiImage' ? 'image' : 'text';
    patch({ provider: next, model: info?.defaults?.[kind] || info?.models?.[kind]?.[0]?.id || '' });
  };
  return (
    <div className="space-y-4 px-4 py-4">
      <label className="block text-[11px] text-mist-300">
        节点名称
        <input value={data.label || ''} onChange={(e) => patch({ label: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] outline-none focus:border-brand-500" />
      </label>
      {node.type === 'text' && (
        <div className="block text-[11px] text-mist-300">
          <div className="flex items-center justify-between gap-2">
            <span>提示词</span>
            <IdeaButton
              kind="videoPrompt"
              busy={ideaBusy}
              onRun={() => writeIdea('videoPrompt', {
                existing: textOf(data.content),
                hint: upstream,
                aspect: data.size,
                duration: data.duration,
                apply: (text) => patch({ content: text }),
              })}
            />
          </div>
          <textarea value={data.content || ''} onChange={(e) => patch({ content: e.target.value })} rows={12} className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] leading-relaxed outline-none focus:border-brand-500" />
        </div>
      )}
      {node.type === 'image' && (
        <div>
          <p className="mb-1.5 text-[11px] text-mist-300">参考图片</p>
          {data.url && <img src={data.url} alt="参考图" className="mb-2 max-h-40 w-full rounded-lg object-contain bg-black/30" />}
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-ink-500 px-3 py-3 text-[11px] text-mist-300 hover:border-brand-500 hover:text-brand-300">
            {uploadBusy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
            {data.url ? '替换图片' : '上传图片'}
            <input type="file" accept="image/*" className="hidden" disabled={uploadBusy} onChange={(e) => onUpload(node.id, e.target.files?.[0])} />
          </label>
        </div>
      )}
      {node.type === 'geminiPrompt' && (
        <>
          <label className="block text-[11px] text-mist-300">生成服务
            <select value={provider} onChange={(e) => switchProvider(e.target.value)} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          </label>
          <div className="block text-[11px] text-mist-300">
            <div className="flex items-center justify-between gap-2">
              <span>关键词 / 需求</span>
              <IdeaButton
                kind="theme"
                busy={ideaBusy}
                onRun={() => writeIdea('theme', {
                  existing: textOf(data.keywords),
                  hint: upstream,
                  provider,
                  aspect: data.size,
                  duration: data.duration,
                  apply: (text) => patch({ keywords: text }),
                })}
              />
            </div>
            <textarea value={data.keywords || ''} onChange={(e) => patch({ keywords: e.target.value })} rows={6} className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] leading-relaxed outline-none focus:border-brand-500" placeholder="人物、场景、动作、风格…" />
          </div>
          <label className="block text-[11px] text-mist-300">参考模板（可选）
            <textarea value={data.template || ''} onChange={(e) => patch({ template: e.target.value })} rows={5} className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] leading-relaxed outline-none focus:border-brand-500" />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-mist-300">时长
              <select value={data.duration || 10} onChange={(e) => patch({ duration: Number(e.target.value) })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{[5, 8, 10, 15].map((n) => <option key={n} value={n}>{n} 秒</option>)}</select>
            </label>
            <label className="text-[11px] text-mist-300">比例
              <select value={data.size || '9:16'} onChange={(e) => patch({ size: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{['9:16', '16:9', '1:1', '3:4', '4:3'].map((s) => <option key={s}>{s}</option>)}</select>
            </label>
          </div>
          <label className="block text-[11px] text-mist-300">文本模型
            {provider === 'custom' || !(providerInfo?.models?.text || []).length ? (
              <input value={data.model || providerInfo?.defaults?.text || ''} onChange={(e) => patch({ model: e.target.value })} placeholder="手动填写模型 ID" className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]" />
            ) : (
              <select value={data.model || providerInfo?.defaults?.text || ''} onChange={(e) => patch({ model: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{(providerInfo?.models?.text || []).map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}</select>
            )}
          </label>
          {data.content && <label className="block text-[11px] text-mist-300">生成结果<textarea value={data.content} onChange={(e) => patch({ content: e.target.value })} rows={10} className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] leading-relaxed outline-none focus:border-brand-500" /></label>}
          <button onClick={() => onRunAi(node)} disabled={aiBusy || !geminiMeta?.enabled} className="flex w-full items-center justify-center gap-2 rounded-lg brand-gradient px-3 py-2 text-[12px] font-medium text-white disabled:opacity-50">{aiBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} 生成提示词</button>
        </>
      )}
      {node.type === 'geminiImage' && (
        <>
          <label className="block text-[11px] text-mist-300">生成服务
            <select value={provider} onChange={(e) => switchProvider(e.target.value)} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
          </label>
          <div className="block text-[11px] text-mist-300">
            <div className="flex items-center justify-between gap-2">
              <span>节点内补充描述（可选）</span>
              <IdeaButton
                kind="imagePrompt"
                busy={ideaBusy}
                onRun={() => writeIdea('imagePrompt', {
                  existing: textOf(data.prompt),
                  hint: upstream,
                  provider,
                  aspect: data.size,
                  apply: (text) => patch({ prompt: text }),
                })}
              />
            </div>
            <textarea value={data.prompt || ''} onChange={(e) => patch({ prompt: e.target.value })} rows={5} className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] leading-relaxed outline-none focus:border-brand-500" placeholder="可连接文本节点，也可以在这里补充" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-mist-300">比例<select value={data.size || '9:16'} onChange={(e) => patch({ size: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{['9:16', '16:9', '1:1', '3:4', '4:3'].map((s) => <option key={s}>{s}</option>)}</select></label>
            <label className="text-[11px] text-mist-300">清晰度<select value={data.resolution || '1K'} onChange={(e) => patch({ resolution: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{['1K', '2K', '4K'].map((s) => <option key={s}>{s}</option>)}</select></label>
          </div>
          <label className="block text-[11px] text-mist-300">图片模型
            {provider === 'custom' || !(providerInfo?.models?.image || []).length ? (
              <input value={data.model || providerInfo?.defaults?.image || ''} onChange={(e) => patch({ model: e.target.value })} placeholder="手动填写模型 ID" className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]" />
            ) : (
              <select value={data.model || providerInfo?.defaults?.image || ''} onChange={(e) => patch({ model: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">{(providerInfo?.models?.image || []).map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}</select>
            )}
          </label>
          {data.url && <img src={data.url} alt="生成结果" className="max-h-52 w-full rounded-lg bg-black/30 object-contain" />}
          <button onClick={() => onRunAi(node)} disabled={aiBusy || !geminiMeta?.enabled} className="flex w-full items-center justify-center gap-2 rounded-lg brand-gradient px-3 py-2 text-[12px] font-medium text-white disabled:opacity-50">{aiBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} 生成人物图</button>
          <p className="text-[10px] leading-relaxed text-mist-400">将文本连到上方端口、参考图连到下方端口。生成结果可继续连接“人物身份锚点”或“视频生成”。</p>
        </>
      )}
      {node.type === 'character' && (
        <>
          <div className="rounded-lg border border-violet-500/25 bg-violet-500/10 px-3 py-3 text-[10px] leading-relaxed text-violet-100">
            <p>接入 1–4 张同一人物的正脸、半身或不同角度图片，再把右侧输出连接到续集链中的任意一个视频节点。</p>
            <p className="mt-2 text-violet-300">当前 {data.__identityRefCount || 0}/4 张。身份会自动传播到整条连续视频链；同一条链只能使用一个身份锚点。</p>
          </div>
          <div className="block text-[11px] text-mist-300">
            <div className="flex items-center justify-between gap-2">
              <span>身份与造型补充（可选）</span>
              <IdeaButton
                kind="identity"
                busy={ideaBusy}
                onRun={() => writeIdea('identity', {
                  existing: textOf(data.description),
                  hint: upstream,
                  apply: (text) => patch({ description: text }),
                })}
              />
            </div>
            <textarea value={data.description || ''} maxLength={300} onChange={(e) => patch({ description: e.target.value })} rows={5} className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] leading-relaxed outline-none focus:border-violet-500" placeholder="例如：锁定左侧人物的脸；服装以全身图为准；所有镜头保持同一发型。" />
          </div>
        </>
      )}
      {node.type === 'video' && (
        <>
          <div className="block text-[11px] text-mist-300">
            <div className="flex items-center justify-between gap-2">
              <span>节点内补充提示词（可选）</span>
              <IdeaButton
                kind="videoPrompt"
                busy={ideaBusy}
                onRun={() => writeIdea('videoPrompt', {
                  existing: textOf(data.prompt),
                  hint: upstream,
                  aspect: data.size,
                  duration: data.duration,
                  apply: (text) => patch({ prompt: text }),
                })}
              />
            </div>
            <textarea value={data.prompt || ''} onChange={(e) => patch({ prompt: e.target.value })} rows={5} className="mt-1.5 w-full resize-y rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] leading-relaxed outline-none focus:border-brand-500" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-mist-300">时长
              <select value={data.duration || 5} onChange={(e) => patch({ duration: Number(e.target.value) })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">
                {[5, 6, 8, 10].map((n) => <option key={n} value={n}>{n} 秒</option>)}
              </select>
            </label>
            <label className="text-[11px] text-mist-300">比例
              <select value={data.size || '16:9'} onChange={(e) => patch({ size: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]">
                {['16:9', '9:16', '1:1', '4:3', '3:4'].map((s) => <option key={s}>{s}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-[11px] text-mist-300">
            烧录字幕文案（可选）
            <input value={data.subtitle || ''} onChange={(e) => patch({ subtitle: e.target.value })} placeholder="分镜板导出时自动烧录到底部" className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-3 py-2 text-[12px] outline-none focus:border-brand-500" />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-lg border border-ink-600 bg-ink-900/60 px-3 py-2 text-[11px] text-mist-200">
            <span>首帧关键帧优先（接入 AI 图作为第0帧）</span>
            <input type="checkbox" checked={!!data.keyframePriority} onChange={(e) => patch({ keyframePriority: e.target.checked })} className="accent-brand-400" />
          </label>
          <div className="rounded-lg border border-ink-600 bg-ink-900/60 p-3">
            <label className="flex items-center justify-between gap-3 text-[11px] text-mist-200">
              <span>生成后自动质检</span>
              <input type="checkbox" checked={data.qualityControl !== false} onChange={(e) => patch({ qualityControl: e.target.checked })} />
            </label>
            {data.qualityControl !== false && (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <label className="text-[10px] text-mist-400">通过分数
                  <input type="number" min="50" max="95" value={data.qualityThreshold || 75} onChange={(e) => patch({ qualityThreshold: Number(e.target.value) })} className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1.5 text-[11px]" />
                </label>
                <label className="text-[10px] text-mist-400">自动重试
                  <select value={data.qualityMaxRetries ?? 1} onChange={(e) => patch({ qualityMaxRetries: Number(e.target.value) })} className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1.5 text-[11px]">
                    {[0, 1, 2].map((value) => <option key={value} value={value}>{value} 次</option>)}
                  </select>
                </label>
              </div>
            )}
            {data.__runtime?.quality && (
              <div className="mt-3 rounded border border-white/5 px-2 py-2 text-[10px] leading-relaxed text-mist-300">
                <div className="flex justify-between"><span>最近质检</span><span className={data.__runtime.quality.passed ? 'text-emerald-300' : 'text-amber-300'}>{data.__runtime.quality.score} 分</span></div>
                {!!data.__runtime.quality.issues?.length && <p className="mt-1 text-mist-400">{data.__runtime.quality.issues.join('；')}</p>}
                {data.__runtime.quality.identity?.faceSimilarity != null && <p className="mt-1 text-violet-300">人脸相似度 {data.__runtime.quality.identity.faceSimilarity} · {data.__runtime.quality.identity.identityDrift ? '检测到身份漂移' : '身份稳定'}</p>}
              </div>
            )}
            {(data.__runtime?.qualityHistory || []).length > 1 && (
              <div className="mt-2 space-y-1 text-[9px] text-mist-400">
                <p>质检尝试记录</p>
                {data.__runtime.qualityHistory.map((attempt) => (
                  <a key={attempt.attempt} href={attempt.mediaUrl || '#'} target="_blank" rel="noreferrer" className="flex justify-between rounded border border-white/5 px-2 py-1 hover:text-white">
                    <span>第 {attempt.attempt} 版</span><span>{attempt.quality?.score ?? '—'} 分</span>
                  </a>
                ))}
              </div>
            )}
            <p className="mt-2 text-[9px] leading-relaxed text-mist-500">接入人物身份锚点后，会抽取视频帧交给已配置的视觉 Provider 做人脸相似度检测；不达标时按上限自动重试并保留历史版本。</p>
          </div>
          <button onClick={() => onRun([node.id], false)} disabled={runBusy} className="flex w-full items-center justify-center gap-2 rounded-lg brand-gradient px-3 py-2 text-[12px] font-medium text-white disabled:opacity-50">
            {runBusy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />} 运行此节点
          </button>
          <p className="text-[10px] leading-relaxed text-mist-400">左侧橙色端口是“续集参考”。系统会按顺序传入上一段完整视频、最后一帧和 2 张尾部运动关键帧；人物身份锚点会自动贯穿整条续集链。</p>
        </>
      )}
      {node.type === 'storyboard' && (
        <>
          <div>
            <p className="mb-2 text-[11px] text-mist-300">顺序预览</p>
            <StoryboardPreview clips={(data.__clips || []).filter((clip) => clip.url)} />
          </div>
          <div className="space-y-2">
            {(data.__clips || []).map((clip, index) => (
              <div key={clip.edgeId} className="rounded-lg border border-ink-600 bg-ink-900/60 p-2.5">
                <div className="mb-2 flex items-center gap-2 text-[10px] text-mist-200">
                  <span className="min-w-0 flex-1 truncate">{index + 1}. {clip.label}</span>
                  <button onClick={() => onMoveClip(node.id, clip.edgeId, -1)} disabled={index === 0} className="rounded p-1 hover:bg-white/10 disabled:opacity-25"><ChevronUp size={12} /></button>
                  <button onClick={() => onMoveClip(node.id, clip.edgeId, 1)} disabled={index === data.__clips.length - 1} className="rounded p-1 hover:bg-white/10 disabled:opacity-25"><ChevronDown size={12} /></button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[9px] text-mist-400">片头裁剪(秒)<input type="number" min="0" step="0.1" value={clip.trimStart || 0} onChange={(e) => onUpdateClip(clip.edgeId, { trimStart: Number(e.target.value) })} className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1" /></label>
                  <label className="text-[9px] text-mist-400">片尾裁剪(秒)<input type="number" min="0" step="0.1" value={clip.trimEnd || 0} onChange={(e) => onUpdateClip(clip.edgeId, { trimEnd: Number(e.target.value) })} className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1" /></label>
                  <label className="text-[9px] text-mist-400">原声音量<input type="number" min="0" max="2" step="0.1" value={clip.volume ?? 1} onChange={(e) => onUpdateClip(clip.edgeId, { volume: Number(e.target.value) })} className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1" /></label>
                  <label className="text-[9px] text-mist-400">转场<select value={clip.transition || 'cut'} onChange={(e) => onUpdateClip(clip.edgeId, { transition: e.target.value })} className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1"><option value="cut">硬切</option><option value="fade">淡化</option></select></label>
                </div>
                {clip.transition === 'fade' && <label className="mt-2 block text-[9px] text-mist-400">转场时长(秒)<input type="number" min="0.1" max="1.5" step="0.05" value={clip.transitionDuration || 0.35} onChange={(e) => onUpdateClip(clip.edgeId, { transitionDuration: Number(e.target.value) })} className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1" /></label>}
                <label className="mt-2 block text-[9px] text-mist-400">片段字幕<input value={clip.subtitle || ''} onChange={(e) => onUpdateClip(clip.edgeId, { subtitle: e.target.value })} placeholder="可选：本段底部字幕" className="mt-1 w-full rounded border border-ink-600 bg-ink-950 px-2 py-1 text-[11px]" /></label>
              </div>
            ))}
          </div>
          <label className="flex items-center justify-between gap-2 rounded-lg border border-ink-600 bg-ink-900/60 px-3 py-2 text-[11px] text-mist-200">
            <span>导出时烧录片段字幕</span>
            <input type="checkbox" checked={data.burnSubtitles !== false} onChange={(e) => patch({ burnSubtitles: e.target.checked })} className="accent-brand-400" />
          </label>
          <label className="block text-[11px] text-mist-300">导出画幅
            <select value={data.outputSize || 'source'} onChange={(e) => patch({ outputSize: e.target.value })} className="mt-1.5 w-full rounded-lg border border-ink-600 bg-ink-900 px-2 py-2 text-[12px]"><option value="source">跟随首个片段</option><option value="16:9">16:9 横屏</option><option value="9:16">9:16 竖屏</option><option value="1:1">1:1 方形</option></select>
          </label>
          <div>
            <p className="mb-1.5 text-[11px] text-mist-300">背景音乐（可选）</p>
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-ink-500 px-3 py-2.5 text-[11px] text-mist-300 hover:border-brand-500 hover:text-brand-300">
              {uploadBusy ? <Loader2 size={13} className="animate-spin" /> : <Music size={13} />}{data.bgmUrl ? '替换背景音乐' : '上传背景音乐'}
              <input type="file" accept="audio/*" className="hidden" disabled={uploadBusy} onChange={(e) => onUploadAudio(node.id, e.target.files?.[0])} />
            </label>
            {data.bgmUrl && <label className="mt-2 block text-[10px] text-mist-400">背景音乐音量<input type="range" min="0" max="1" step="0.05" value={data.bgmVolume ?? 0.25} onChange={(e) => patch({ bgmVolume: Number(e.target.value) })} className="mt-1 w-full" /></label>}
          </div>
          <button onClick={() => onExportStoryboard(node)} disabled={exportBusy || !(data.__clips || []).length} className="flex w-full items-center justify-center gap-2 rounded-lg brand-gradient px-3 py-2 text-[12px] font-medium text-white disabled:opacity-50">
            {exportBusy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />} 拼接并导出 MP4
          </button>
          {data.exportUrl && (
            <a href={data.exportUrl} download className="flex w-full items-center justify-center gap-2 rounded-lg border border-brand-500/35 px-3 py-2 text-[11px] text-brand-300 hover:bg-brand-500/10">
              <Download size={12} /> 下载已导出的成片
            </a>
          )}
          <p className="text-[10px] leading-relaxed text-mist-400">支持顺序调整、片头片尾裁剪、原声音量、淡化转场、统一画幅与背景音乐混音。</p>
        </>
      )}
      <button onClick={() => removeNode(node.id)} className="flex w-full items-center justify-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300 hover:bg-rose-500/20">
        <Trash2 size={12} /> 删除节点
      </button>
    </div>
  );
}

export default function Canvas() {
  const { refresh } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [canvases, setCanvases] = useState([]);
  const [canvas, setCanvas] = useState(null);
  const [name, setName] = useState('默认画布');
  const [selectedIds, setSelectedIds] = useState([]);
  const [latestRun, setLatestRun] = useState(null);
  const [nodeHistory, setNodeHistory] = useState([]);
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [geminiMeta, setGeminiMeta] = useState(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const flowRef = useRef(null);
  const revRef = useRef(1);
  const lastSavedRef = useRef('');
  const saveTimerRef = useRef(null);
  const saveChainRef = useRef(Promise.resolve());
  const undoStackRef = useRef([]);
  const redoStackRef = useRef([]);
  const latestRef = useRef({ nodes: [], edges: [], name: '默认画布', viewport: { x: 0, y: 0, zoom: 1 } });

  const recordUndoSnapshot = useCallback(() => {
    const snap = {
      nodes: latestRef.current.nodes.map(cleanNode),
      edges: latestRef.current.edges.map((e) => ({ ...e })),
    };
    undoStackRef.current = [...undoStackRef.current.slice(-29), snap];
    redoStackRef.current = [];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(0);
  }, []);

  const handleUndo = useCallback(() => {
    if (!undoStackRef.current.length) return;
    const prev = undoStackRef.current.pop();
    redoStackRef.current.push({
      nodes: latestRef.current.nodes.map(cleanNode),
      edges: latestRef.current.edges.map((e) => ({ ...e })),
    });
    setNodes(prev.nodes);
    setEdges(prev.edges);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
  }, [setEdges, setNodes]);

  const handleRedo = useCallback(() => {
    if (!redoStackRef.current.length) return;
    const next = redoStackRef.current.pop();
    undoStackRef.current.push({
      nodes: latestRef.current.nodes.map(cleanNode),
      edges: latestRef.current.edges.map((e) => ({ ...e })),
    });
    setNodes(next.nodes);
    setEdges(next.edges);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
  }, [setEdges, setNodes]);

  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRedo, handleUndo]);

  const runtime = useMemo(() => new Map([
    ...nodeHistory.map((item) => [item.nodeId, item]),
    ...(latestRun?.nodeRuns || []).map((item) => [item.nodeId, item]),
  ]), [latestRun, nodeHistory]);
  const storyboardClips = useMemo(() => {
    const result = new Map();
    for (const board of nodes.filter((node) => node.type === 'storyboard')) {
      const incoming = edges
        .filter((edge) => edge.target === board.id && edge.targetHandle === 'clip')
        .sort((a, b) => Number(a.data?.order || 0) - Number(b.data?.order || 0));
      const clips = incoming.map((edge) => {
        const source = nodes.find((node) => node.id === edge.source);
        const state = runtime.get(edge.source);
        return {
          edgeId: edge.id,
          nodeId: edge.source,
          label: source?.data?.label || '视频片段',
          url: state?.mediaUrl || '',
          trimStart: Number(edge.data?.trimStart) || 0,
          trimEnd: Number(edge.data?.trimEnd) || 0,
          volume: Number.isFinite(Number(edge.data?.volume)) ? Number(edge.data.volume) : 1,
          transition: edge.data?.transition === 'fade' ? 'fade' : 'cut',
          transitionDuration: Number(edge.data?.transitionDuration) || 0.35,
          subtitle: edge.data?.subtitle || source?.data?.subtitle || '',
        };
      });
      result.set(board.id, clips);
    }
    return result;
  }, [edges, nodes, runtime]);
  const characterRefCounts = useMemo(() => {
    const result = new Map();
    for (const character of nodes.filter((node) => node.type === 'character')) {
      const refs = new Set((character.data?.refs || []).filter(Boolean));
      for (const edge of edges.filter((edge) => edge.target === character.id && edge.targetHandle === 'image')) {
        const source = nodes.find((node) => node.id === edge.source);
        const sourceUrl = runtime.get(edge.source)?.mediaUrl || source?.data?.url;
        if (sourceUrl) refs.add(sourceUrl);
        else if (source?.type === 'geminiImage') refs.add(`pending:${source.id}`);
      }
      result.set(character.id, refs.size);
    }
    return result;
  }, [edges, nodes, runtime]);
  const displayNodes = useMemo(() => nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      __runtime: runtime.get(node.id) || null,
      ...(node.type === 'storyboard' ? { __clips: storyboardClips.get(node.id) || [] } : {}),
      ...(node.type === 'character' ? { __identityRefCount: characterRefCounts.get(node.id) || 0 } : {}),
    },
  })), [characterRefCounts, nodes, runtime, storyboardClips]);
  const selectedNode = displayNodes.find((node) => selectedIds.includes(node.id)) || null;

  const snapshot = useCallback(() => ({
    version: 3,
    nodes: latestRef.current.nodes.map(cleanNode),
    edges: latestRef.current.edges.map((edge) => ({ ...edge, selected: undefined })),
    viewport: flowRef.current?.getViewport?.() || latestRef.current.viewport || { x: 0, y: 0, zoom: 1 },
  }), []);

  const persist = useCallback((targetId = canvas?.id) => {
    if (!targetId) return Promise.resolve();
    const doc = snapshot();
    const targetName = String(latestRef.current.name || '默认画布').trim() || '默认画布';
    const encoded = JSON.stringify({ name: targetName, doc });
    if (encoded === lastSavedRef.current) return saveChainRef.current;
    setSaving(true);
    const task = saveChainRef.current.then(async () => {
      if (encoded === lastSavedRef.current) return;
      const out = await api.saveCanvas(targetId, { name: targetName, doc, rev: revRef.current });
      revRef.current = out.canvas.rev;
      lastSavedRef.current = encoded;
      setCanvas(out.canvas);
      setCanvases((items) => items.map((item) => item.id === targetId
        ? { ...item, name: out.canvas.name, rev: out.canvas.rev, updatedAt: out.canvas.updatedAt }
        : item));
    });
    saveChainRef.current = task.catch((error) => {
      toast(error.message, 'error');
      throw error;
    }).finally(() => setSaving(false));
    return saveChainRef.current;
  }, [canvas?.id, snapshot, toast]);

  const hydrate = useCallback((record, run = null, history = []) => {
    const doc = record.doc || initialDoc();
    const hydratedEdges = (doc.edges || []).map((edge) => ({
      ...edge,
      markerEnd: edge.markerEnd || { type: MarkerType.ArrowClosed },
    }));
    setCanvas(record);
    setName(record.name);
    setNodes(doc.nodes || []);
    setEdges(hydratedEdges);
    setLatestRun(run);
    setNodeHistory(history);
    setViewport(doc.viewport || { x: 0, y: 0, zoom: 1 });
    setSelectedIds([]);
    undoStackRef.current = [];
    redoStackRef.current = [];
    setUndoCount(0);
    setRedoCount(0);
    revRef.current = record.rev;
    latestRef.current = { nodes: doc.nodes || [], edges: hydratedEdges, name: record.name, viewport: doc.viewport };
    lastSavedRef.current = JSON.stringify({ name: record.name, doc: { ...doc, edges: hydratedEdges } });
  }, [setEdges, setNodes]);

  const openCanvas = useCallback(async (id) => {
    setLoading(true);
    try {
      const out = await api.canvas(id);
      hydrate(out.canvas, out.latestRun, out.nodeState || []);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [hydrate, toast]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let list = (await api.canvases()).canvases || [];
        if (!list.length) {
          let doc = initialDoc();
          try {
            const old = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null');
            if (old) doc = legacyDoc(old);
          } catch { /* ignore malformed old local data */ }
          const created = (await api.createCanvas({ name: '默认画布', doc })).canvas;
          list = [created];
          localStorage.removeItem(LEGACY_KEY);
        }
        if (cancelled) return;
        setCanvases(list);
        const queryCanvasId = searchParams.get('canvas');
        const targetId = list.some((c) => c.id === queryCanvasId) ? queryCanvasId : list[0].id;
        if (queryCanvasId) {
          searchParams.delete('canvas');
          setSearchParams(searchParams, { replace: true });
        }
        await openCanvas(targetId);
      } catch (error) {
        if (!cancelled) toast(error.message, 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [openCanvas, toast]);

  useEffect(() => {
    api.geminiMeta().then(setGeminiMeta).catch(() => setGeminiMeta({ enabled: false, models: { text: [], image: [] }, defaults: {} }));
  }, []);

  useEffect(() => {
    if (!canvas?.id || loading) return;
    try {
      const imported = JSON.parse(localStorage.getItem(IMPORT_KEY) || 'null');
      if (!imported?.url) return;
      localStorage.removeItem(IMPORT_KEY);
      const node = {
        id: newId(), type: 'geminiImage', position: { x: 280, y: 180 },
        data: {
          label: 'AI 人物图', url: imported.url, prompt: imported.prompt || '', size: '9:16', resolution: '1K',
          provider: imported.provider || geminiMeta?.defaultProvider || 'gemini',
          model: geminiMeta?.providers?.[imported.provider || geminiMeta?.defaultProvider]?.defaults?.image || geminiMeta?.defaults?.image || '',
        },
      };
      setNodes((current) => [...current, node]);
      setSelectedIds([node.id]);
      toast('人物图已放入当前画布', 'ok');
    } catch { localStorage.removeItem(IMPORT_KEY); }
  }, [canvas?.id, loading, geminiMeta?.defaults?.image, setNodes, toast]);

  latestRef.current = {
    nodes, edges, name,
    viewport,
  };

  useEffect(() => {
    if (!canvas?.id || loading) return undefined;
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => persist(), 700);
    return () => clearTimeout(saveTimerRef.current);
  }, [nodes, edges, name, viewport, canvas?.id, loading, persist]);

  useEffect(() => {
    if (!latestRun?.id || !ACTIVE.has(latestRun.status)) return undefined;
    let stopped = false;
    const poll = async () => {
      try {
        const out = await api.canvasRun(latestRun.id);
        if (stopped) return;
        setLatestRun(out.run);
        if (ACTIVE.has(out.run.status)) setTimeout(poll, 2500);
        else {
          setNodeHistory((items) => {
            const merged = new Map(items.map((item) => [item.nodeId, item]));
            for (const item of out.run.nodeRuns || []) merged.set(item.nodeId, item);
            return [...merged.values()];
          });
          refresh();
          toast(out.run.status === 'failed' ? '画布运行失败' : '画布运行完成', out.run.status === 'failed' ? 'error' : 'ok');
        }
      } catch (error) {
        if (!stopped) setTimeout(poll, 4000);
      }
    };
    const timer = setTimeout(poll, 1800);
    return () => { stopped = true; clearTimeout(timer); };
  }, [latestRun?.id, latestRun?.status, refresh, toast]);

  const isValidConnection = useCallback((connection) => {
    const source = nodes.find((node) => node.id === connection.source);
    const target = nodes.find((node) => node.id === connection.target);
    const sig = `${source?.type}:${connection.sourceHandle}>${target?.type}:${connection.targetHandle}`;
    if (!LINK_RULES.has(sig) || connection.source === connection.target) return false;
    if (connection.targetHandle === 'continuation' && edges.some((edge) => edge.target === connection.target && edge.targetHandle === 'continuation')) return false;
    const graphNodes = nodes.map((node) => node.id === connection.source ? { ...node, data: { ...node.data } } : node);
    const outgoing = getOutgoers(source, graphNodes, [...edges, connection]);
    const seen = new Set();
    const reachesSource = (node) => {
      if (!node || seen.has(node.id)) return false;
      if (node.id === source.id) return true;
      seen.add(node.id);
      return getOutgoers(node, graphNodes, [...edges, connection]).some(reachesSource);
    };
    return !outgoing.some(reachesSource);
  }, [edges, nodes]);

  const onConnect = useCallback((connection) => {
    if (!isValidConnection(connection)) return toast('这两个端口不能连接，或连线会形成循环', 'error');
    recordUndoSnapshot();
    setEdges((current) => {
      const order = connection.targetHandle === 'clip'
        ? current
          .filter((edge) => edge.target === connection.target && edge.targetHandle === 'clip')
          .reduce((max, edge) => Math.max(max, Number(edge.data?.order ?? -1)), -1) + 1
        : undefined;
      return addEdge({
        ...connection,
        id: newId('e_'),
        markerEnd: { type: MarkerType.ArrowClosed },
        ...(order === undefined ? {} : { data: { order } }),
      }, current);
    });
  }, [isValidConnection, setEdges, toast]);

  const addNodeOf = (type) => {
    const point = flowRef.current?.screenToFlowPosition?.({ x: window.innerWidth / 2, y: window.innerHeight / 2 }) || { x: 320, y: 220 };
    const defaults = {
      text: { label: '文本提示词', content: '' },
      image: { label: '参考图片', url: '' },
      geminiPrompt: { label: 'AI 提示词', keywords: '', template: '', content: '', duration: 10, size: '9:16', provider: geminiMeta?.defaultProvider || 'gemini', model: geminiMeta?.defaults?.text || '' },
      geminiImage: { label: 'AI 人物图', prompt: '', url: '', size: '9:16', resolution: '1K', provider: geminiMeta?.defaultProvider || 'gemini', model: geminiMeta?.defaults?.image || '' },
      character: { label: '人物身份锚点', description: '' },
      video: { label: '视频生成', prompt: '', duration: 5, size: '16:9', qualityControl: true, qualityThreshold: 75, qualityMaxRetries: 1 },
      storyboard: { label: '分镜板', outputSize: 'source', bgmUrl: '', bgmVolume: 0.25 },
    };
    const node = { id: newId(), type, position: { x: point.x - 115, y: point.y - 70 }, data: defaults[type] };
    recordUndoSnapshot();
    setNodes((current) => [...current, node]);
    setSelectedIds([node.id]);
  };

  const updateNode = (id, data) => setNodes((items) => items.map((node) => node.id === id ? { ...node, data: { ...node.data, ...data } } : node));

  // 汇总连到某节点上的文本，作为 AI 写作的上下文，避免凭空发挥
  const upstreamText = useCallback((nodeId) => {
    if (!nodeId) return '';
    return edges
      .filter((edge) => edge.target === nodeId)
      .map((edge) => {
        const source = nodes.find((item) => item.id === edge.source);
        return String(source?.data?.content || source?.data?.prompt || '').trim();
      })
      .filter(Boolean)
      .join('；')
      .slice(0, 600);
  }, [edges, nodes]);

  const updateClip = (edgeId, data) => setEdges((items) => items.map((edge) => edge.id === edgeId
    ? { ...edge, data: { ...(edge.data || {}), ...data } }
    : edge));
  const moveClip = (boardId, edgeId, direction) => setEdges((items) => {
    const ordered = items
      .filter((edge) => edge.target === boardId && edge.targetHandle === 'clip')
      .sort((a, b) => Number(a.data?.order || 0) - Number(b.data?.order || 0));
    const index = ordered.findIndex((edge) => edge.id === edgeId);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= ordered.length) return items;
    [ordered[index], ordered[target]] = [ordered[target], ordered[index]];
    const orderById = new Map(ordered.map((edge, order) => [edge.id, order]));
    return items.map((edge) => orderById.has(edge.id)
      ? { ...edge, data: { ...(edge.data || {}), order: orderById.get(edge.id) } }
      : edge);
  });
  const removeNode = (id) => {
    recordUndoSnapshot();
    setNodes((items) => items.filter((node) => node.id !== id));
    setEdges((items) => items.filter((edge) => edge.source !== id && edge.target !== id));
    setSelectedIds((ids) => ids.filter((item) => item !== id));
  };

  const uploadImage = async (id, file) => {
    if (!file) return;
    setUploadBusy(true);
    try {
      const out = await api.upload([file]);
      const uploaded = out.files?.[0];
      if (!uploaded?.url) throw new Error('上传未返回图片地址');
      updateNode(id, { url: uploaded.url, fileName: uploaded.name });
      toast('图片已上传', 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setUploadBusy(false);
    }
  };

  const uploadAudio = async (id, file) => {
    if (!file) return;
    setUploadBusy(true);
    try {
      const out = await api.upload([file]);
      const uploaded = out.files?.[0];
      if (!uploaded?.url || !uploaded?.mime?.startsWith('audio/')) throw new Error('上传未返回有效音频');
      updateNode(id, { bgmUrl: uploaded.url, bgmName: uploaded.name });
      toast('背景音乐已上传', 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setUploadBusy(false);
    }
  };

  const runAiNode = async (node) => {
    if (!geminiMeta?.enabled) return toast('请管理员先配置并启用 AI Provider', 'error');
    setAiBusy(true);
    try {
      const provider = node.data?.provider || geminiMeta.defaultProvider || 'gemini';
      const providerInfo = geminiMeta.providers?.[provider] || geminiMeta;
      if (!providerInfo?.enabled && geminiMeta.providers) throw new Error('当前节点选择的 Provider 未启用');
      if (node.type === 'geminiPrompt') {
        const out = await api.generatePrompt({
          provider,
          keywords: node.data?.keywords,
          template: node.data?.template,
          duration: node.data?.duration || 10,
          aspectRatio: node.data?.size || '9:16',
          style: node.data?.style || '写实真人质感，真实物理光学表现',
          model: node.data?.model || providerInfo.defaults?.text,
        });
        updateNode(node.id, { content: out.content, model: out.model, provider });
        toast(`${providerInfo.name || 'AI'} 提示词已生成`, 'ok');
        return;
      }
      if (node.type === 'geminiImage') {
        const incoming = edges.filter((edge) => edge.target === node.id);
        const promptParts = incoming.filter((edge) => edge.targetHandle === 'prompt').map((edge) => {
          const source = nodes.find((item) => item.id === edge.source);
          return String(source?.data?.content || '').trim();
        }).filter(Boolean);
        if (String(node.data?.prompt || '').trim()) promptParts.push(String(node.data.prompt).trim());
        const prompt = promptParts.join('\n\n').trim();
        if (prompt.length < 2) throw new Error('请连接提示词节点，或填写节点内补充描述');
        const images = incoming.filter((edge) => edge.targetHandle === 'ref').map((edge) => {
          const source = nodes.find((item) => item.id === edge.source);
          return source?.data?.url;
        }).filter(Boolean);
        if (!window.confirm(`将调用 ${providerInfo.name || 'AI'} 生成 1 张 ${node.data?.resolution || '1K'} 人物图，并扣除图片积分。继续吗？`)) return;
        const out = await api.createImage({
          provider, model: node.data?.model || providerInfo.defaults?.image,
          prompt, images, size: node.data?.size || '9:16', resolution: node.data?.resolution || '1K',
          wait: true,
        });
        updateNode(node.id, { url: out.job?.mediaUrl, jobId: out.job?.id, prompt, provider, model: out.job?.params?.model || node.data?.model });
        refresh();
        toast(`${providerInfo.name || 'AI'} 人物图已生成`, 'ok');
      }
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const run = async (targetNodeIds = [], force = false) => {
    if (!canvas?.id || runBusy || ACTIVE.has(latestRun?.status)) return;
    setRunBusy(true);
    try {
      clearTimeout(saveTimerRef.current);
      await persist();
      const body = { targetNodeIds, force };
      const { preview } = await api.previewCanvasRun(canvas.id, body);
      const cacheText = preview.cached ? `，其中 ${preview.cached} 个命中缓存` : '';
      const identityText = preview.identityAnchored
        ? `\n身份锁定覆盖 ${preview.identityAnchored} 个节点，其中 ${preview.inheritedIdentityAnchors || 0} 个由续集链自动继承。`
        : '\n未检测到人物身份锚点，本次只依赖普通参考素材。';
      const counts = preview.typeCounts || {};
      const workflowText = [
        counts.geminiPrompt ? `${counts.geminiPrompt} 个 AI 提示词` : '',
        counts.geminiImage ? `${counts.geminiImage} 个 AI 图片` : '',
        counts.video ? `${counts.video} 个视频` : '',
      ].filter(Boolean).join('、');
      const retryText = preview.maxRetryCost ? `\n若质量检测触发全部自动重试，最多额外消耗 ${preview.maxRetryCost} 积分。` : '';
      if (preview.estimatedCost > 0 && !window.confirm(`将按依赖顺序执行 ${workflowText || `${preview.toGenerate} 个节点`}${cacheText}，基础预计消耗 ${preview.estimatedCost} 积分。${identityText}${retryText}\n继续吗？`)) return;
      const out = await api.runCanvas(canvas.id, body);
      setLatestRun(out.run);
      if (!ACTIVE.has(out.run.status)) {
        setNodeHistory((items) => {
          const merged = new Map(items.map((item) => [item.nodeId, item]));
          for (const item of out.run.nodeRuns || []) merged.set(item.nodeId, item);
          return [...merged.values()];
        });
      }
      refresh();
      toast(preview.toGenerate ? '画布任务已提交' : '已直接复用缓存结果', 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setRunBusy(false);
    }
  };

  const cancelRun = async () => {
    if (!latestRun?.id || !ACTIVE.has(latestRun.status)) return;
    if (!window.confirm('确认取消当前正在运行的画布任务？未完成节点的积分会自动退还。')) return;
    try {
      const out = await api.cancelCanvasRun(latestRun.id);
      setLatestRun(out.run);
      refresh();
      toast('工作流已取消，未消耗积分已退回', 'info');
    } catch (error) {
      toast(error.message, 'error');
    }
  };

  const retryFailedNodes = async () => {
    if (!canvas?.id || runBusy || ACTIVE.has(latestRun?.status)) return;
    setRunBusy(true);
    try {
      await persist();
      const out = await api.retryFailedCanvasRun(canvas.id);
      setLatestRun(out.run);
      refresh();
      toast('已提交失败节点重跑，已完成节点直接复用缓存', 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setRunBusy(false);
    }
  };

  const exportStoryboard = async (node) => {
    if (!canvas?.id || exportBusy) return;
    setExportBusy(true);
    try {
      clearTimeout(saveTimerRef.current);
      await persist();
      const out = await api.exportStoryboard(canvas.id, node.id);
      updateNode(node.id, {
        exportUrl: out.export?.url,
        exportFilename: out.export?.filename,
        exportClipCount: out.export?.clips?.length || 0,
      });
      toast(`已按顺序拼接 ${out.export?.clips?.length || 0} 个视频片段`, 'ok');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const createCanvas = async () => {
    const input = window.prompt('新画布名称', `画布 ${canvases.length + 1}`);
    if (input == null) return;
    try {
      await persist();
      const created = (await api.createCanvas({ name: input.trim() || '未命名画布', doc: initialDoc() })).canvas;
      setCanvases((items) => [created, ...items]);
      await openCanvas(created.id);
    } catch (error) { toast(error.message, 'error'); }
  };

  const switchCanvas = async (id) => {
    if (id === canvas?.id) return;
    try { await persist(); await openCanvas(id); } catch (error) { toast(error.message, 'error'); }
  };

  const deleteCurrent = async () => {
    if (!canvas?.id || !window.confirm(`确定删除画布“${name}”及其运行记录吗？生成的视频任务不会被删除。`)) return;
    try {
      await api.deleteCanvas(canvas.id);
      const next = canvases.filter((item) => item.id !== canvas.id);
      setCanvases(next);
      if (next.length) await openCanvas(next[0].id);
      else {
        const created = (await api.createCanvas({ name: '默认画布', doc: initialDoc() })).canvas;
        setCanvases([created]);
        await openCanvas(created.id);
      }
      toast('画布已删除', 'ok');
    } catch (error) { toast(error.message, 'error'); }
  };

  const hasFailedNodes = useMemo(
    () => (latestRun?.nodeRuns || []).some((nr) => nr.status === 'failed'),
    [latestRun],
  );

  if (loading && !canvas) return <div className="grid h-full place-items-center text-brand-400"><Loader2 className="animate-spin" /></div>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-ink-700/80 glass px-5 py-2.5">
        <div className="mr-2">
          <p className="eyebrow">Canvas · DAG Workbench</p>
          <h1 className="mt-0.5 text-[17px] font-semibold text-mist-100">无限画布</h1>
        </div>
        <select value={canvas?.id || ''} onChange={(e) => switchCanvas(e.target.value)} className="min-w-38 rounded-xl border border-ink-600 bg-ink-900 px-3 py-1.5 text-[12px] text-mist-200 outline-none focus:border-brand-500">
          {canvases.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} className="w-40 rounded-xl border border-ink-600 bg-ink-900 px-3 py-1.5 text-[12px] text-mist-200 outline-none focus:border-brand-500" />
        <button onClick={createCanvas} className="flex items-center gap-1 rounded-xl border border-ink-600 bg-ink-850 px-2.5 py-1.5 text-[11.5px] text-mist-200 transition hover:border-brand-500/50 hover:text-mist-100"><Plus size={12} /> 新画布</button>
        <button onClick={deleteCurrent} title="删除当前画布" className="grid h-8 w-8 place-items-center rounded-xl border border-rose-500/25 text-rose-300 transition hover:bg-rose-500/12"><Trash2 size={13} /></button>

        {/* 撤销 / 重做 */}
        <div className="flex items-center gap-0.5 rounded-xl border border-ink-700 bg-ink-900/70 p-0.5">
          <button onClick={handleUndo} disabled={!undoCount} title="撤销 (⌘Z)" className="rounded-lg p-1.5 text-mist-300 transition hover:bg-ink-750 disabled:opacity-30"><Undo2 size={13} /></button>
          <button onClick={handleRedo} disabled={!redoCount} title="重做 (⌘⇧Z)" className="rounded-lg p-1.5 text-mist-300 transition hover:bg-ink-750 disabled:opacity-30"><Redo2 size={13} /></button>
        </div>

        <span className="flex items-center gap-1 text-[10.5px] text-mist-400">{saving ? <Loader2 size={11} className="animate-spin text-brand-400" /> : <Save size={11} />}{saving ? '同步中' : '已自动保存'}</span>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {ACTIVE.has(latestRun?.status) && (
            <button onClick={cancelRun} className="flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/12 px-3 py-1.5 text-[11.5px] font-medium text-rose-300 transition hover:bg-rose-500/22">
              <Square size={11} /> 取消运行
            </button>
          )}
          {!ACTIVE.has(latestRun?.status) && hasFailedNodes && (
            <button onClick={retryFailedNodes} disabled={runBusy} className="flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/12 px-3 py-1.5 text-[11.5px] font-medium text-amber-300 transition hover:bg-amber-500/22">
              <Zap size={12} /> 仅重跑失败节点
            </button>
          )}
          <button onClick={() => run([], true)} disabled={runBusy || ACTIVE.has(latestRun?.status)} title="忽略历史缓存，重新生成新的变体" className="flex items-center gap-1.5 rounded-xl border border-ink-600 bg-ink-850 px-3 py-1.5 text-[11.5px] text-mist-300 transition hover:border-brand-500/40 hover:text-mist-100 disabled:opacity-40"><RefreshCw size={12} /> 强制新变体</button>
          <button onClick={() => run([], false)} disabled={runBusy || ACTIVE.has(latestRun?.status)} className="flex items-center gap-1.5 rounded-xl brand-gradient px-4 py-1.5 text-[12.5px] font-medium text-white disabled:opacity-45">
            {runBusy || ACTIVE.has(latestRun?.status) ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            {ACTIVE.has(latestRun?.status) ? '工作流执行中…' : '运行整张工作流'}
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <aside className="z-10 flex w-[68px] shrink-0 flex-col items-center gap-1.5 border-r border-ink-700/80 bg-ink-850/90 py-3">
          {[
            ['text', Type, '文本'], ['image', ImageIcon, '参考图'], ['geminiPrompt', Wand2, 'AI写词'],
            ['geminiImage', Bot, 'AI首帧'], ['character', Box, '身份锚'],
            ['video', Film, '生视频'], ['storyboard', LayoutGrid, '分镜板'],
          ].map(([type, Icon, label]) => (
            <button
              key={type}
              onClick={() => addNodeOf(type)}
              title={`添加${label}节点`}
              className="group flex w-13 flex-col items-center gap-1 rounded-xl border border-transparent py-2 text-mist-400 transition hover:border-brand-500/40 hover:bg-brand-500/10 hover:text-brand-300"
            >
              <Icon size={15} />
              <span className="text-[9.5px] font-medium">{label}</span>
            </button>
          ))}
        </aside>

        <main className="relative min-w-0 flex-1 bg-[#080b12]">
          <ReactFlow
            key={canvas?.id}
            nodes={displayNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onInit={(instance) => { flowRef.current = instance; }}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onMoveEnd={(_, nextViewport) => setViewport(nextViewport)}
            isValidConnection={isValidConnection}
            onSelectionChange={({ nodes: selected }) => setSelectedIds(selected.map((node) => node.id))}
            onNodesDelete={(removed) => {
              const ids = new Set(removed.map((node) => node.id));
              setEdges((items) => items.filter((edge) => !ids.has(edge.source) && !ids.has(edge.target)));
            }}
            defaultViewport={canvas?.doc?.viewport || { x: 0, y: 0, zoom: 1 }}
            minZoom={0.2}
            maxZoom={2.5}
            fitView={!canvas?.doc?.viewport}
            snapToGrid
            snapGrid={[12, 12]}
            deleteKeyCode={['Backspace', 'Delete']}
            colorMode="dark"
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1} color="#252c3a" />
            <MiniMap pannable zoomable nodeColor={(node) => node.type === 'video' ? '#0fa98a' : node.type === 'image' ? '#38c8f0' : '#8b5cf6'} maskColor="rgba(5,8,14,.75)" />
            <Controls showInteractive={false} />
          </ReactFlow>
          <div className="pointer-events-none absolute left-4 top-3 rounded-lg border border-ink-700 bg-ink-900/80 px-3 py-2 text-[10px] text-mist-400 backdrop-blur">
            从节点圆点拖线连接 · 滚轮缩放 · 拖动空白处移动 · Delete 删除
          </div>
        </main>

        <aside className="w-72 shrink-0 overflow-y-auto border-l border-ink-700 bg-ink-850">
          <div className="flex items-center justify-between border-b border-ink-700 px-4 py-3">
            <span className="text-[12px] font-medium text-white">节点设置</span>
            {selectedNode && <button onClick={() => setSelectedIds([])} className="text-mist-400 hover:text-white"><X size={13} /></button>}
          </div>
          <Inspector
            node={selectedNode} updateNode={updateNode} removeNode={removeNode}
            uploadBusy={uploadBusy} onUpload={uploadImage} onUploadAudio={uploadAudio}
            onRun={run} runBusy={runBusy} onRunAi={runAiNode} aiBusy={aiBusy}
            geminiMeta={geminiMeta} onExportStoryboard={exportStoryboard} exportBusy={exportBusy}
            onUpdateClip={updateClip} onMoveClip={moveClip} upstreamText={upstreamText}
          />
          {latestRun && (
            <div className="mx-4 mb-4 rounded-xl border border-ink-600 bg-ink-900 p-3 text-[10px] text-mist-300">
              <div className="mb-2 flex items-center justify-between"><span>最近运行</span><span className={ACTIVE.has(latestRun.status) ? 'text-brand-300' : latestRun.status === 'failed' ? 'text-rose-300' : 'text-emerald-300'}>{latestRun.status}</span></div>
              <div className="flex justify-between text-mist-400"><span>实际费用</span><span>{latestRun.actualCost || 0} 积分</span></div>
              <div className="mt-1 flex justify-between text-mist-400"><span>节点</span><span>{latestRun.nodeRuns?.length || 0}</span></div>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
