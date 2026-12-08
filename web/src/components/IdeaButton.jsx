import { useCallback, useState } from 'react';
import { clsx } from 'clsx';
import { Loader2, Wand2 } from 'lucide-react';
import { api } from '../lib/api.js';
import { useToast } from './ui.jsx';

/** AI 就地写作的字段类型，与 server/src/routes/ideas.js 的 KINDS 对应。 */
export const IDEA_LABEL = {
  theme: '创作方向',
  keywords: '意象关键词',
  character: '人物外观',
  style: '摄影风格',
  videoPrompt: '视频提示词',
  imagePrompt: '画面提示词',
  identity: '身份约束',
  enhance: '增强提示词',
};

/** 共享的 AI 写作状态：一次只跑一个字段，成功后交给调用方写回表单。 */
export function useIdeaWriter() {
  const toast = useToast();
  const [busy, setBusy] = useState('');

  const write = useCallback(
    async (kind, { apply, hint = '', existing = '', provider, duration, aspect, mode, images } = {}) => {
      if (busy) return;
      setBusy(kind);
      try {
        const out = await api.generateIdea({ kind, hint, existing, provider, duration, aspect, mode, images });
        const text = String(out?.text || '').trim();
        if (!text) throw new Error('AI 没有返回内容');
        apply?.(text);
        toast(`AI 已写出${IDEA_LABEL[kind] || '内容'}`, 'ok');
        if (out?.skipped) toast(`${out.skipped} 张参考图读取失败或体积过大，已跳过`, 'info');
      } catch (error) {
        toast(error.message || 'AI 生成失败', 'error');
      } finally {
        setBusy('');
      }
    },
    [busy, toast],
  );

  return { busy, write };
}

/** 输入框旁的 AI 写作按钮：加载中显示转圈，其余字段运行期间禁用。 */
export function IdeaButton({ kind, busy, label = 'AI 生成', onRun, title, className, icon: Icon = Wand2 }) {
  const loading = busy === kind;
  return (
    <button
      type="button"
      onClick={onRun}
      disabled={!!busy}
      title={title || `让 AI 写出${IDEA_LABEL[kind] || '内容'}`}
      className={clsx(
        'inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-medium transition',
        loading
          ? 'border-brand-400/60 bg-brand-500/15 text-brand-300'
          : 'border-ink-600/80 bg-ink-900/50 text-mist-300 hover:border-brand-500/50 hover:text-brand-300',
        busy && !loading && 'cursor-not-allowed opacity-45',
        className,
      )}
    >
      {loading ? <Loader2 size={11} className="animate-spin" /> : <Icon size={11} />}
      {loading ? '生成中' : label}
    </button>
  );
}
