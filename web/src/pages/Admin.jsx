import { useCallback, useEffect, useState } from 'react';
import {
  Users, Film, CheckCircle2, XCircle, Loader2, Cpu, Wallet, Settings2,
  RefreshCw, Search, Plus, Minus, ShieldOff, ShieldCheck, Save, Zap, MessageSquare, Trash2, TrendingUp,
  KeyRound, Sparkles, Plug, X, UserPlus,
} from 'lucide-react';
import { clsx } from 'clsx';
import { api, fmtAgo, fmtTime } from '../lib/api.js';
import { Badge, Button, Field, Input, Select, useToast, Spinner, Empty } from '../components/ui.jsx';

const TABS = [
  ['overview', '运行监控', Cpu],
  ['users', '用户与积分', Users],
  ['settings', '模型路由与设置', Settings2],
];

export default function Admin() {
  const [tab, setTab] = useState('overview');
  return (
    <div className="mx-auto max-w-6xl p-5 lg:p-7">
      <header className="mb-5">
        <p className="eyebrow">System · Administration</p>
        <h1 className="mt-1 text-2xl font-semibold text-mist-100">系统管理中心</h1>
        <p className="mt-1 text-[12.5px] text-mist-400">管理多路 AI Provider 路由、真实拍摄模式、用户额度与上游引擎运行状态。</p>
      </header>
      <div className="mb-5 flex w-fit gap-1 rounded-2xl border border-ink-700 bg-ink-850/90 p-1">
        {TABS.map(([k, label, Icon]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={clsx(
              'flex items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-medium transition',
              tab === k ? 'bg-ink-750 text-mist-100 shadow-sm' : 'text-mist-400 hover:text-mist-200'
            )}
          >
            <Icon size={14} className={tab === k ? 'text-brand-400' : ''} /> {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && <Overview />}
      {tab === 'users' && <UsersPanel />}
      {tab === 'orders' && <OrdersPanel />}
      {tab === 'posts' && <PostsPanel />}
      {tab === 'settings' && <SettingsPanel />}
    </div>
  );
}

/* ------------------------------- 概览 ------------------------------- */
function Overview() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [sys, setSys] = useState(null);
  const [trend, setTrend] = useState([]);
  const [loading, setLoading] = useState(true);
  const [ka, setKa] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, s] = await Promise.all([api.adminOverview(), api.adminSystem().catch((e) => ({ error: e.message }))]);
      setData(ov);
      setSys(s);
      api.adminTrend().then((t) => setTrend(t.days || [])).catch(() => {});
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const keepalive = async () => {
    setKa(true);
    try {
      const out = await api.adminKeepalive();
      const okN = out.results.filter((r) => r.ok).length;
      toast(`保活完成：${okN}/${out.results.length} 成功`, okN ? 'ok' : 'error');
      load();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setKa(false);
    }
  };

  if (loading && !data) {
    return <div className="grid place-items-center py-24 text-brand-400"><Spinner size={22} /></div>;
  }

  const s = data?.stats || {};
  const cards = [
    ['用户', s.users, Users, 'text-brand-300'],
    ['任务总数', s.jobs, Film, 'text-mist-200'],
    ['已完成', s.done, CheckCircle2, 'text-emerald-300'],
    ['失败', s.failed, XCircle, 'text-rose-300'],
    ['进行中', s.running, Loader2, 'text-amber-300'],
    ['账号数', s.accounts, ShieldCheck, 'text-violet-300'],
  ];

  const up = sys?.upstream;
  const st = up?.stats || {};

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {cards.map(([label, val, Icon, color]) => (
          <div key={label} className="card p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] text-mist-400">{label}</span>
              <Icon size={13} className={color} />
            </div>
            <p className="mt-1.5 text-xl font-semibold tabular-nums text-white">{val ?? 0}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* 上游状态 */}
        <div className="card p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
              <Cpu size={14} className="text-brand-400" /> 上游引擎 muse2api
            </h3>
            <Button variant="outline" size="sm" onClick={load} loading={loading}>
              <RefreshCw size={12} /> 刷新
            </Button>
          </div>

          {sys?.error ? (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-300">
              连不上上游：{sys.error}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 text-[12px]">
                <Row label="浏览器进程" value={up?.browser_running ? '运行中' : '空闲'} tone={up?.browser_running ? 'ok' : 'neutral'} />
                <Row label="账号可用" value={`${st.healthy ?? 0} / ${st.total ?? 0}`} />
                <Row label="异常账号" value={st.error ?? 0} tone={st.error ? 'error' : 'neutral'} />
                <Row label="媒体文件" value={up?.media_count ?? 0} />
              </div>
              <div className="mt-3 rounded-lg bg-ink-900 px-3 py-2 text-[11.5px] text-mist-400">
                <p>视频超时 {up?.config?.video_timeout}s · 图片超时 {up?.config?.image_timeout}s</p>
                <p className="mt-0.5">CDP 端口 {up?.config?.cdp_port}</p>
              </div>
              <Button
                variant="soft"
                size="sm"
                className="mt-3 w-full"
                loading={ka}
                onClick={keepalive}
              >
                <Zap size={12} /> 全池保活（延长会话）
              </Button>
            </>
          )}
        </div>

        {/* 最近任务 */}
        <div className="card p-4">
          <h3 className="mb-3 flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
            <Wallet size={14} className="text-brand-400" /> 最近任务
          </h3>
          <div className="space-y-1.5">
            {(data?.recent || []).length === 0 && (
              <p className="py-6 text-center text-[12.5px] text-ink-500">还没有任务</p>
            )}
            {(data?.recent || []).map((j) => (
              <div key={j.id} className="flex items-center justify-between gap-2 rounded-lg bg-ink-900 px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate text-[12px] text-mist-300">{j.prompt}</span>
                <Badge
                  tone={j.status === 'completed' ? 'ok' : j.status === 'failed' ? 'error' : 'brand'}
                >
                  {j.status === 'completed' ? '完成' : j.status === 'failed' ? '失败' : '进行'}
                </Badge>
                <span className="shrink-0 text-[10.5px] text-ink-500">{fmtAgo(j.created_at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MiniStat label="生成视频" value={s.videos ?? 0} />
        <MiniStat label="生成图片" value={s.images ?? 0} />
        <MiniStat label="用户积分总额" value={s.credits ?? 0} />
        <MiniStat label="累计消耗" value={s.consumed ?? 0} />
      </div>

      {/* 近 7 天趋势 */}
      <div className="card p-4">
        <h3 className="mb-3 flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
          <TrendingUp size={14} className="text-brand-400" /> 近 7 天
        </h3>
        {trend.length === 0 ? (
          <p className="py-6 text-center text-[12px] text-ink-500">暂无数据</p>
        ) : (
          <div className="flex items-end justify-between gap-2">
            {trend.map((d) => {
              const max = Math.max(1, ...trend.map((x) => x.jobs));
              const h = Math.max(4, Math.round((d.jobs / max) * 72));
              return (
                <div key={d.date} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className="font-mono text-[10px] text-mist-300">{d.jobs || ''}</span>
                  <div
                    className="w-full max-w-[34px] rounded-t-md bg-gradient-to-t from-brand-600/40 to-brand-400 transition-all"
                    style={{ height: `${h}px` }}
                    title={`${d.jobs} 个任务 · ${d.credits} 积分`}
                  />
                  <span className="font-mono text-[9.5px] text-ink-500">{d.date}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value, tone = 'neutral' }) {
  return (
    <div className="flex items-center justify-between rounded-lg bg-ink-900 px-2.5 py-1.5">
      <span className="text-ink-500">{label}</span>
      {tone === 'neutral' ? (
        <span className="font-medium text-mist-200">{value}</span>
      ) : (
        <Badge tone={tone}>{value}</Badge>
      )}
    </div>
  );
}

function MiniStat({ label, value }) {
  return (
    <div className="card px-3.5 py-3">
      <p className="text-[11px] text-mist-400">{label}</p>
      <p className="mt-1 text-[17px] font-semibold tabular-nums text-white">{value.toLocaleString()}</p>
    </div>
  );
}

/* ------------------------------- 用户 ------------------------------- */
function UsersPanel() {
  const toast = useToast();
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ email: '', password: '', name: '', role: 'user', credits: '' });

  const load = useCallback(async (query) => {
    setLoading(true);
    try {
      const out = await api.adminUsers(query);
      setUsers(out.users);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(''); }, [load]);

  const patch = async (id, body, msg) => {
    try {
      const out = await api.adminPatchUser(id, body);
      setUsers((l) => l.map((u) => (u.id === id ? out.user : u)));
      toast(msg, 'ok');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const recharge = (u) => {
    const v = prompt(`给 ${u.email} 增减积分（负数扣减）`, '100');
    if (!v) return;
    const n = Number(v);
    if (!Number.isFinite(n) || n === 0) return toast('请输入非零数字', 'error');
    patch(u.id, { credits: n }, n > 0 ? `已充值 ${n}` : `已扣减 ${-n}`);
  };

  const setField = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const createUser = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const out = await api.adminCreateUser({
        email: form.email.trim(),
        password: form.password,
        name: form.name.trim() || undefined,
        role: form.role,
        credits: form.credits === '' ? undefined : Number(form.credits),
      });
      setUsers((l) => [out.user, ...l]);
      setForm({ email: '', password: '', name: '', role: 'user', credits: '' });
      setAdding(false);
      toast(`账号 ${out.user.email} 已创建`, 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 max-w-sm">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-500" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && load(q)}
            placeholder="搜索邮箱…"
            className="pl-9"
          />
        </div>
        <Button variant="outline" size="md" onClick={() => load(q)} loading={loading}>搜索</Button>
        <Button size="md" className="ml-auto" onClick={() => setAdding((v) => !v)}>
          <UserPlus size={14} /> 新建用户
        </Button>
      </div>

      {adding && (
        <form onSubmit={createUser} className="card space-y-3 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[13px] font-semibold text-mist-100">新建用户</h3>
            <button type="button" onClick={() => setAdding(false)} className="text-mist-400 hover:text-mist-100">
              <X size={14} />
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="邮箱">
              <Input type="email" required value={form.email} onChange={setField('email')} placeholder="user@example.com" />
            </Field>
            <Field label="初始密码" hint="至少 6 位，建议提醒对方首次登录后修改">
              <Input type="text" required minLength={6} value={form.password} onChange={setField('password')} placeholder="至少 6 位" />
            </Field>
            <Field label="昵称（可选）">
              <Input value={form.name} onChange={setField('name')} placeholder="留空则取邮箱前缀风格" />
            </Field>
            <Field label="角色">
              <Select value={form.role} onChange={setField('role')}>
                <option value="user">普通用户</option>
                <option value="admin">管理员</option>
              </Select>
            </Field>
            <Field label="初始积分" hint="留空按站点「注册赠送」发放；填 0 则不给">
              <Input type="number" min="0" value={form.credits} onChange={setField('credits')} placeholder="留空" />
            </Field>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink-700/70 pt-3">
            <p className="text-[11px] text-mist-400">关闭开放注册后，这里是唯一的开号入口。</p>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>取消</Button>
              <Button type="submit" loading={saving}>创建账号</Button>
            </div>
          </div>
        </form>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="border-b border-ink-700 text-[11px] uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">用户</th>
                <th className="px-3 py-2.5 font-medium">角色</th>
                <th className="px-3 py-2.5 font-medium">状态</th>
                <th className="px-3 py-2.5 text-right font-medium">积分</th>
                <th className="px-3 py-2.5 font-medium">注册</th>
                <th className="px-4 py-2.5 text-right font-medium">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-ink-800/40">
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-mist-200">{u.name}</p>
                    <p className="text-[11px] text-ink-500">{u.email}</p>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={u.role === 'admin' ? 'brand' : 'neutral'}>{u.role === 'admin' ? '管理员' : '用户'}</Badge>
                  </td>
                  <td className="px-3 py-2.5">
                    <Badge tone={u.status === 'active' ? 'ok' : 'error'}>{u.status === 'active' ? '正常' : '封禁'}</Badge>
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-amber-300">{u.credits}</td>
                  <td className="px-3 py-2.5 text-[11px] text-ink-500">{fmtTime(u.createdAt)}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        onClick={() => recharge(u)}
                        className="rounded-md border border-ink-600 p-1.5 text-mist-300 hover:border-brand-500/60 hover:text-brand-300"
                        title="增减积分"
                      >
                        <Plus size={12} />
                      </button>
                      <button
                        onClick={() => patch(u.id, { status: u.status === 'active' ? 'banned' : 'active' }, u.status === 'active' ? '已封禁' : '已解封')}
                        className={clsx(
                          'rounded-md border p-1.5',
                          u.status === 'active'
                            ? 'border-ink-600 text-mist-300 hover:border-rose-500/60 hover:text-rose-300'
                            : 'border-ink-600 text-rose-300 hover:border-emerald-500/60 hover:text-emerald-300'
                        )}
                        title={u.status === 'active' ? '封禁' : '解封'}
                      >
                        {u.status === 'active' ? <ShieldOff size={12} /> : <ShieldCheck size={12} />}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {users.length === 0 && !loading && <Empty icon={Users} title="没有用户" />}
      </div>
    </div>
  );
}

/* ------------------------------- 订单 ------------------------------- */
function OrdersPanel() {
  const toast = useToast();
  const [orders, setOrders] = useState([]);
  const [kind, setKind] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (k) => {
    setLoading(true);
    try {
      const out = await api.adminOrders(k);
      setOrders(out.orders || []);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(''); }, [load]);

  const total = orders.filter((o) => o.status === 'paid').reduce((s, o) => s + (o.amount || 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {[['', '全部'], ['recharge', '充值'], ['membership', '订阅']].map(([k, label]) => (
          <button
            key={k}
            onClick={() => { setKind(k); load(k); }}
            className={clsx(
              'rounded-full border px-3 py-1.5 text-[12px] transition',
              kind === k ? 'border-brand-500/50 bg-brand-500/10 text-brand-300' : 'border-[#1e2432] text-mist-300 hover:text-white'
            )}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-[12px] text-mist-400">
          已支付合计 <span className="font-mono text-gold-400">¥{total.toFixed(2)}</span>
        </span>
      </div>

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12.5px]">
            <thead className="border-b border-ink-700 text-[11px] uppercase tracking-wide text-ink-500">
              <tr>
                <th className="px-4 py-2.5 font-medium">订单号</th>
                <th className="px-3 py-2.5 font-medium">用户</th>
                <th className="px-3 py-2.5 font-medium">类型</th>
                <th className="px-3 py-2.5 text-right font-medium">金额</th>
                <th className="px-3 py-2.5 text-right font-medium">积分</th>
                <th className="px-3 py-2.5 font-medium">状态</th>
                <th className="px-4 py-2.5 font-medium">时间</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-800">
              {orders.map((o) => (
                <tr key={o.id} className="hover:bg-ink-800/40">
                  <td className="px-4 py-2.5 font-mono text-[11px] text-mist-300">{o.id}</td>
                  <td className="px-3 py-2.5 text-[11.5px] text-mist-300">{o.email || '—'}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={o.kind === 'recharge' ? 'brand' : 'warn'}>
                      {o.kind === 'recharge' ? '充值' : '订阅'}
                    </Badge>
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-mist-100">¥{o.amount}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-gold-400">+{o.credits}</td>
                  <td className="px-3 py-2.5">
                    <Badge tone={o.status === 'paid' ? 'ok' : 'neutral'}>
                      {o.status === 'paid' ? '已支付' : o.status}
                    </Badge>
                  </td>
                  <td className="px-4 py-2.5 text-[11px] text-ink-500">{fmtTime(o.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {orders.length === 0 && !loading && <Empty icon={Wallet} title="暂无订单" />}
      </div>
    </div>
  );
}

/* ------------------------------- 社区 ------------------------------- */
function PostsPanel() {
  const toast = useToast();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const out = await api.adminPosts();
      setPosts(out.posts || []);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const remove = async (p) => {
    if (!confirm(`删除帖子「${p.title}」？`)) return;
    try {
      await api.adminDeletePost(p.id);
      setPosts((l) => l.filter((x) => x.id !== p.id));
      toast('已删除', 'ok');
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  return (
    <div className="card overflow-hidden">
      <div className="border-b border-ink-700 px-4 py-3">
        <h3 className="text-[13px] font-semibold text-mist-200">社区帖子（{posts.length}）</h3>
      </div>
      {loading ? (
        <div className="grid place-items-center py-16 text-brand-400"><Spinner size={18} /></div>
      ) : posts.length === 0 ? (
        <Empty icon={MessageSquare} title="暂无帖子" />
      ) : (
        <div className="divide-y divide-ink-800">
          {posts.map((p) => (
            <div key={p.id} className="flex items-start justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-mist-200">{p.title}</p>
                <p className="mt-0.5 line-clamp-1 text-[11.5px] text-mist-400">{p.content}</p>
                <p className="mt-1 font-mono text-[10px] text-ink-500">
                  {p.email} · {p.category} · ♥{p.likes} · {p.reply_count} 回复 · {fmtTime(p.created_at)}
                </p>
              </div>
              <button onClick={() => remove(p)} className="shrink-0 rounded p-1.5 text-mist-400 hover:text-rose-400">
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------- 设置 ------------------------------- */
function SettingsPanel() {
  const toast = useToast();
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiModels, setGeminiModels] = useState(null);
  const [testingAntigravity, setTestingAntigravity] = useState(false);
  const [antigravityModels, setAntigravityModels] = useState(null);
  const [testingChatgpt2api, setTestingChatgpt2api] = useState(false);
  const [chatgpt2apiModels, setChatgpt2apiModels] = useState(null);
  const [testingCustom, setTestingCustom] = useState(false);

  useEffect(() => {
    api.adminSettings().then((r) => setSettings(r.settings)).catch((e) => toast(e.message, 'error'));
  }, [toast]);

  const set = (k) => (e) => setSettings((s) => ({ ...s, [k]: e.target.value }));

  const save = async () => {
    setSaving(true);
    try {
      const out = await api.adminSaveSettings(settings);
      setSettings(out.settings);
      toast('已保存', 'ok');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const testGemini = async () => {
    setTestingGemini(true);
    try {
      const saved = await api.adminSaveSettings(settings);
      setSettings(saved.settings);
      const out = await api.adminTestGemini();
      setGeminiModels(out.models);
      toast(`连接成功：${out.counts.text} 个文本模型，${out.counts.image} 个图片模型`, 'ok');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setTestingGemini(false);
    }
  };

  const testAntigravity = async () => {
    setTestingAntigravity(true);
    try {
      const saved = await api.adminSaveSettings(settings);
      setSettings(saved.settings);
      const out = await api.adminTestAntigravity();
      setAntigravityModels(out.models);
      toast(`Antigravity 连接成功：${out.counts.text} 个文本模型，${out.counts.image} 个图片模型`, 'ok');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setTestingAntigravity(false);
    }
  };

  const testChatgpt2api = async () => {
    setTestingChatgpt2api(true);
    try {
      const saved = await api.adminSaveSettings(settings);
      setSettings(saved.settings);
      const out = await api.adminTestChatgpt2api();
      setChatgpt2apiModels(out.models);
      toast(`ChatGPT2API 连接成功：${out.counts.text} 个文本模型，${out.counts.image} 个图片模型`, 'ok');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setTestingChatgpt2api(false);
    }
  };

  const testCustom = async () => {
    setTestingCustom(true);
    try {
      const saved = await api.adminSaveSettings(settings);
      setSettings(saved.settings);
      const out = await api.adminTestCustom();
      toast(out.note || '自定义端点连接成功', 'ok');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setTestingCustom(false);
    }
  };

  if (!settings) return <div className="grid place-items-center py-24 text-brand-400"><Spinner size={20} /></div>;

  return (
    <div className="max-w-2xl space-y-4">
      <div className="card p-5">
        <h3 className="mb-4 text-[13.5px] font-semibold text-mist-200">站点</h3>
        <div className="space-y-3.5">
          <Field label="站点名称">
            <Input value={settings.siteName} onChange={set('siteName')} />
          </Field>
          <Field label="首页公告" hint="留空则不显示">
            <Input value={settings.notice} onChange={set('notice')} placeholder="例如：新用户注册送 100 积分" />
          </Field>
          <Field label="开放注册">
            <Select value={settings.allowRegister} onChange={set('allowRegister')}>
              <option value="1">允许自助注册</option>
              <option value="0">关闭注册（仅管理员建号）</option>
            </Select>
          </Field>
          <Field label="注册赠送积分">
            <Input type="number" value={settings.signupCredits} onChange={set('signupCredits')} />
          </Field>
        </div>
      </div>

      <div className="card p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
              <KeyRound size={14} className="text-emerald-400" /> ChatGPT2API Provider
            </h3>
            <p className="mt-1 text-[11.5px] leading-5 text-ink-500">
              连接 chatgpt2api 的 OpenAI 兼容接口。文生图使用 /v1/images/generations，参考图编辑使用 /v1/images/edits。
            </p>
          </div>
          <Badge tone={settings.chatgpt2apiApiKeyConfigured ? 'ok' : 'warn'}>
            {settings.chatgpt2apiApiKeyConfigured ? 'Key 已配置' : '未配置'}
          </Badge>
        </div>
        <div className="space-y-3.5">
          <Field label="启用 ChatGPT2API">
            <Select value={settings.chatgpt2apiEnabled || '0'} onChange={set('chatgpt2apiEnabled')}>
              <option value="1">启用</option>
              <option value="0">停用</option>
            </Select>
          </Field>
          <Field
            label="服务地址"
            hint="填写 ReelGraph 服务端可访问的 chatgpt2api 地址；末尾有无 /v1 都可以。"
          >
            <Input
              value={settings.chatgpt2apiBaseUrl || ''}
              onChange={set('chatgpt2apiBaseUrl')}
              placeholder="例如：https://43.130.43.32:13000"
            />
          </Field>
          <Field label="ChatGPT2API Key" hint={settings.chatgpt2apiApiKeyConfigured ? '留空表示保留当前 Key；输入新 Key 会覆盖。' : '填写 chatgpt2api 管理端配置的 Bearer Key。'}>
            <Input
              type="password"
              autoComplete="new-password"
              value={settings.chatgpt2apiApiKey || ''}
              onChange={(e) => setSettings((s) => ({ ...s, chatgpt2apiApiKey: e.target.value, clearChatgpt2apiApiKey: false }))}
              placeholder={settings.chatgpt2apiApiKeyConfigured ? '••••••••••••（已保存）' : 'sk-...'}
            />
          </Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="默认提示词模型">
              {chatgpt2apiModels?.text?.length ? (
                <Select value={settings.chatgpt2apiTextModel} onChange={set('chatgpt2apiTextModel')}>
                  {chatgpt2apiModels.text.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
                </Select>
              ) : <Input value={settings.chatgpt2apiTextModel || ''} onChange={set('chatgpt2apiTextModel')} />}
            </Field>
            <Field label="默认图片模型">
              {chatgpt2apiModels?.image?.length ? (
                <Select value={settings.chatgpt2apiImageModel} onChange={set('chatgpt2apiImageModel')}>
                  {chatgpt2apiModels.image.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
                </Select>
              ) : <Input value={settings.chatgpt2apiImageModel || ''} onChange={set('chatgpt2apiImageModel')} />}
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" loading={testingChatgpt2api} onClick={testChatgpt2api}>
              <RefreshCw size={13} /> 测试连接并加载模型
            </Button>
            {settings.chatgpt2apiApiKeyConfigured && (
              <Button
                variant="danger"
                onClick={() => setSettings((s) => ({ ...s, clearChatgpt2apiApiKey: true, chatgpt2apiApiKey: '', chatgpt2apiApiKeyConfigured: false }))}
              >
                清除 Key
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
              <Zap size={14} className="text-violet-400" /> Antigravity Provider
            </h3>
            <p className="mt-1 text-[11.5px] leading-5 text-ink-500">
              连接 Antigravity Manager 的 OpenAI 兼容接口。Key 只加密保存在服务端，普通用户无法查看。
            </p>
          </div>
          <Badge tone={settings.antigravityApiKeyConfigured ? 'ok' : 'warn'}>
            {settings.antigravityApiKeyConfigured ? 'Key 已配置' : '未配置'}
          </Badge>
        </div>
        <div className="space-y-3.5">
          <Field label="启用 Antigravity">
            <Select value={settings.antigravityEnabled || '0'} onChange={set('antigravityEnabled')}>
              <option value="1">启用</option>
              <option value="0">停用</option>
            </Select>
          </Field>
          <Field
            label="服务地址"
            hint="填写 Antigravity Manager 可被 ReelGraph 服务器访问的地址；末尾有无 /v1 都可以。若 Antigravity 在你本机，公网服务器不能使用 localhost。"
          >
            <Input
              value={settings.antigravityBaseUrl || ''}
              onChange={set('antigravityBaseUrl')}
              placeholder="例如：https://antigravity.example.com 或 http://host.docker.internal:8045"
            />
          </Field>
          <Field label="Antigravity API Key" hint={settings.antigravityApiKeyConfigured ? '留空表示保留当前 Key；输入新 Key 会覆盖。' : '填写 Antigravity Manager 中配置的 API Key。'}>
            <Input
              type="password"
              autoComplete="new-password"
              value={settings.antigravityApiKey || ''}
              onChange={(e) => setSettings((s) => ({ ...s, antigravityApiKey: e.target.value, clearAntigravityApiKey: false }))}
              placeholder={settings.antigravityApiKeyConfigured ? '••••••••••••（已保存）' : 'sk-...'}
            />
          </Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="默认提示词模型">
              {antigravityModels?.text?.length ? (
                <Select value={settings.antigravityTextModel} onChange={set('antigravityTextModel')}>
                  {antigravityModels.text.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
                </Select>
              ) : <Input value={settings.antigravityTextModel || ''} onChange={set('antigravityTextModel')} />}
            </Field>
            <Field label="默认人物图模型">
              {antigravityModels?.image?.length ? (
                <Select value={settings.antigravityImageModel} onChange={set('antigravityImageModel')}>
                  {antigravityModels.image.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
                </Select>
              ) : <Input value={settings.antigravityImageModel || ''} onChange={set('antigravityImageModel')} />}
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" loading={testingAntigravity} onClick={testAntigravity}>
              <RefreshCw size={13} /> 测试连接并加载模型
            </Button>
            {settings.antigravityApiKeyConfigured && (
              <Button
                variant="danger"
                onClick={() => setSettings((s) => ({ ...s, clearAntigravityApiKey: true, antigravityApiKey: '', antigravityApiKeyConfigured: false }))}
              >
                清除 Key
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
              <Sparkles size={14} className="text-brand-400" /> 全局生成风格
            </h3>
            <p className="mt-1 text-[11.5px] leading-5 text-ink-500">
              开启后，服务端会为提示词、图片和视频统一补充真实光线、人体结构、材质、镜头与时序约束。
            </p>
          </div>
          <Badge tone={(settings.realismEnabled ?? '1') === '1' ? 'ok' : 'neutral'}>
            {(settings.realismEnabled ?? '1') === '1' ? '已开启' : '已关闭'}
          </Badge>
        </div>
        <Field label="真实拍摄 / 去 AI 感" hint="作用于 Gemini、Antigravity、ChatGPT2API、自定义端点的提示词和图片，以及 Muse 图片与视频、无限画布和自动队列。">
          <Select value={settings.realismEnabled ?? '1'} onChange={set('realismEnabled')}>
            <option value="1">开启：自动附加真实拍摄约束</option>
            <option value="0">关闭：完全使用用户原始提示词</option>
          </Select>
        </Field>
      </div>

      <div className="card p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
              <KeyRound size={14} className="text-brand-400" /> Gemini 官方 API
            </h3>
            <p className="mt-1 text-[11.5px] text-ink-500">API Key 只保存在服务端，加密写入数据库；普通用户无法查看。</p>
          </div>
          <Badge tone={settings.geminiApiKeyConfigured ? 'ok' : 'warn'}>
            {settings.geminiApiKeyConfigured ? 'Key 已配置' : '未配置'}
          </Badge>
        </div>
        <div className="space-y-3.5">
          <Field label="启用 Gemini">
            <Select value={settings.geminiEnabled || '0'} onChange={set('geminiEnabled')}>
              <option value="1">启用</option>
              <option value="0">停用</option>
            </Select>
          </Field>
          <Field label="Gemini API Key" hint={settings.geminiApiKeyConfigured ? '留空表示保留当前 Key；输入新 Key 会覆盖。' : '从 Google AI Studio 创建。'}>
            <Input
              type="password"
              autoComplete="new-password"
              value={settings.geminiApiKey || ''}
              onChange={(e) => setSettings((s) => ({ ...s, geminiApiKey: e.target.value, clearGeminiApiKey: false }))}
              placeholder={settings.geminiApiKeyConfigured ? '••••••••••••（已保存）' : 'AIza...'}
            />
          </Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="默认提示词模型">
              {geminiModels?.text?.length ? (
                <Select value={settings.geminiTextModel} onChange={set('geminiTextModel')}>
                  {geminiModels.text.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
                </Select>
              ) : <Input value={settings.geminiTextModel || ''} onChange={set('geminiTextModel')} />}
            </Field>
            <Field label="默认人物图模型">
              {geminiModels?.image?.length ? (
                <Select value={settings.geminiImageModel} onChange={set('geminiImageModel')}>
                  {geminiModels.image.map((m) => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}
                </Select>
              ) : <Input value={settings.geminiImageModel || ''} onChange={set('geminiImageModel')} />}
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" loading={testingGemini} onClick={testGemini}>
              <RefreshCw size={13} /> 测试连接并加载模型
            </Button>
            {settings.geminiApiKeyConfigured && (
              <Button
                variant="danger"
                onClick={() => setSettings((s) => ({ ...s, clearGeminiApiKey: true, geminiApiKey: '', geminiApiKeyConfigured: false }))}
              >
                清除 Key
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="card p-5">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[13.5px] font-semibold text-mist-200">
              <Plug size={14} className="text-amber-400" /> 自定义端点
            </h3>
            <p className="mt-1 text-[11.5px] leading-5 text-ink-500">
              接入任意 OpenAI 兼容服务（中转、Ollama、LM Studio、vLLM 等）。启用后会出现在模型路由和全部创作入口中。
            </p>
          </div>
          <Badge tone={settings.customApiKeyConfigured ? 'ok' : 'neutral'}>
            {settings.customApiKeyConfigured ? 'Key 已配置' : '未配置 Key（可选）'}
          </Badge>
        </div>
        <div className="space-y-3.5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="显示名" hint="会显示在创作台、画布和自动导演的 Provider 下拉里。">
              <Input
                value={settings.customName || ''}
                onChange={set('customName')}
                placeholder="例如：我的中转"
              />
            </Field>
            <Field label="启用">
              <Select value={settings.customEnabled || '0'} onChange={set('customEnabled')}>
                <option value="1">启用</option>
                <option value="0">停用</option>
              </Select>
            </Field>
          </div>
          <Field label="服务地址" hint="OpenAI 兼容端点，末尾有无 /v1 都可以；必须是 ReelGraph 服务端能访问到的地址。">
            <Input
              value={settings.customBaseUrl || ''}
              onChange={set('customBaseUrl')}
              placeholder="例如：https://api.example.com/v1 或 http://127.0.0.1:11434"
            />
          </Field>
          <Field
            label="API Key"
            hint={settings.customApiKeyConfigured ? '留空表示保留当前 Key；输入新 Key 会覆盖。' : '没有鉴权的本地端点可以留空。'}
          >
            <Input
              type="password"
              autoComplete="new-password"
              value={settings.customApiKey || ''}
              onChange={(e) => setSettings((s) => ({ ...s, customApiKey: e.target.value, clearCustomApiKey: false }))}
              placeholder={settings.customApiKeyConfigured ? '••••••••••••（已保存）' : 'sk-...（可留空）'}
            />
          </Field>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="默认提示词模型" hint="直接填写模型 ID，例如 gpt-4o-mini；不依赖模型列表。">
              <Input
                value={settings.customTextModel || ''}
                onChange={set('customTextModel')}
                placeholder="手动填写模型 ID"
              />
            </Field>
            <Field label="默认图片模型" hint="直接填写模型 ID，例如 Qwen/Qwen-Image；不依赖模型列表。">
              <Input
                value={settings.customImageModel || ''}
                onChange={set('customImageModel')}
                placeholder="手动填写模型 ID"
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" loading={testingCustom} onClick={testCustom}>
              <RefreshCw size={13} /> 测试连接
            </Button>
            {settings.customApiKeyConfigured && (
              <Button
                variant="danger"
                onClick={() => setSettings((s) => ({ ...s, clearCustomApiKey: true, customApiKey: '', customApiKeyConfigured: false }))}
              >
                清除 Key
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="card p-5">
        <h3 className="mb-1 text-[13.5px] font-semibold text-mist-200">定价（积分）</h3>
        <p className="mb-4 text-[11.5px] text-ink-500">视频消耗 = 基础价 + 每秒单价 × 时长；例：10 + 2×5s = 20</p>
        <div className="grid gap-3.5 sm:grid-cols-3">
          <Field label="视频基础价">
            <Input type="number" value={settings.priceVideoBase} onChange={set('priceVideoBase')} />
          </Field>
          <Field label="视频每秒单价">
            <Input type="number" value={settings.priceVideoPerSecond} onChange={set('priceVideoPerSecond')} />
          </Field>
          <Field label="图片单价">
            <Input type="number" value={settings.priceImage} onChange={set('priceImage')} />
          </Field>
        </div>
      </div>

      <Button loading={saving} onClick={save}>
        <Save size={14} /> 保存设置
      </Button>
    </div>
  );
}
