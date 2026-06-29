/**
 * DevWorkbench — 仅开发环境挂载的调试工作台（Prompt 调试 + 日志大浮层）。
 * 整个 src/devtools/ 目录与正式业务零耦合；生产 build 时由 NODE_ENV 门控被 DCE 剥离。
 */
import { useEffect, useState } from 'react';
import { installDevLogInterceptor } from './devLog';
import LogPanel from './LogPanel';
import PromptDebugPanel from './PromptDebugPanel';

type Tab = 'prompt' | 'logs';

const s: Record<string, React.CSSProperties> = {
  launcher: { position: 'fixed', right: 16, bottom: 16, zIndex: 99998, background: '#111827', color: '#fff', border: '1px solid #374151', borderRadius: 999, padding: '8px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 700, boxShadow: '0 6px 20px rgba(0,0,0,0.35)' },
  overlay: { position: 'fixed', inset: 0, zIndex: 99999, background: 'rgba(8,10,14,0.6)', backdropFilter: 'blur(2px)', display: 'flex', flexDirection: 'column', padding: 24 },
  shell: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: '#0d0f14', border: '1px solid #2a2f3a', borderRadius: 14, overflow: 'hidden', boxShadow: '0 24px 80px rgba(0,0,0,0.5)' },
  header: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', borderBottom: '1px solid #2a2f3a' },
  badge: { fontSize: 10, fontWeight: 800, color: '#f59e0b', border: '1px solid #f59e0b', borderRadius: 6, padding: '1px 6px' },
  close: { marginLeft: 'auto', background: 'transparent', border: '1px solid #2a2f3a', color: '#cdd3dc', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12 },
  body: { flex: 1, minHeight: 0, padding: 16 },
};

function tabStyle(active: boolean): React.CSSProperties {
  return { padding: '6px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 700, border: '1px solid', borderColor: active ? '#2563eb' : '#2a2f3a', background: active ? 'rgba(37,99,235,0.15)' : 'transparent', color: active ? '#60a5fa' : '#9aa4b2' };
}

export default function DevWorkbench() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('prompt');

  useEffect(() => { installDevLogInterceptor(); }, []);

  if (!open) {
    return <button type="button" style={s.launcher} onClick={() => setOpen(true)}>🛠 DEV 调试台</button>;
  }

  return (
    <div style={s.overlay} onClick={() => setOpen(false)}>
      <div style={s.shell} onClick={e => e.stopPropagation()}>
        <div style={s.header}>
          <span style={s.badge}>DEV ONLY</span>
          <button type="button" style={tabStyle(tab === 'prompt')} onClick={() => setTab('prompt')}>Prompt 调试</button>
          <button type="button" style={tabStyle(tab === 'logs')} onClick={() => setTab('logs')}>日志</button>
          <button type="button" style={s.close} onClick={() => setOpen(false)}>关闭 ✕</button>
        </div>
        <div style={s.body}>
          {tab === 'prompt' ? <PromptDebugPanel /> : <LogPanel />}
        </div>
      </div>
    </div>
  );
}
