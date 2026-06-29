import { useEffect, useMemo, useState } from 'react';
import { abbreviateBase64, clearDevLogs, exportDevLogsJson, formatBytes, subscribeDevLogs, type DevLogEntry } from './devLog';

const styles: Record<string, React.CSSProperties> = {
  toolbar: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  list: { display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto', flex: 1 },
  card: { border: '1px solid #2a2f3a', borderRadius: 10, background: '#11141b', overflow: 'hidden' },
  head: { display: 'flex', gap: 10, alignItems: 'center', padding: '10px 12px', cursor: 'pointer', fontSize: 12 },
  pill: { padding: '1px 8px', borderRadius: 999, fontSize: 11, fontWeight: 700 },
  metaGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 8, padding: '0 12px 10px' },
  metaItem: { fontSize: 11, color: '#9aa4b2' },
  metaVal: { color: '#e6e9ef', fontWeight: 600 },
  pre: { margin: '0 12px 12px', padding: 10, background: '#0b0d12', border: '1px solid #232833', borderRadius: 8, color: '#cdd3dc', fontSize: 11, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 320, overflow: 'auto', fontFamily: 'ui-monospace, Menlo, Consolas, monospace' },
  sectionLabel: { padding: '8px 12px 4px', fontSize: 11, fontWeight: 700, color: '#7c869a', textTransform: 'uppercase', letterSpacing: 0.5 },
};

function statusColor(status: DevLogEntry['status']): React.CSSProperties {
  if (status === 'success') return { background: 'rgba(34,197,94,0.15)', color: '#4ade80' };
  if (status === 'failed') return { background: 'rgba(239,68,68,0.15)', color: '#f87171' };
  return { background: 'rgba(234,179,8,0.15)', color: '#facc15' };
}

function Meta({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div style={styles.metaItem}>{label}<br /><span style={styles.metaVal}>{value}</span></div>
  );
}

function downloadLogs() {
  const blob = new Blob([exportDevLogsJson()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `api-logs-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function LogPanel() {
  const [logs, setLogs] = useState<DevLogEntry[]>([]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => subscribeDevLogs(setLogs), []);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return logs;
    return logs.filter(log => [log.model, log.host, log.provider, log.upstreamModel, log.upstreamUrl, log.prompt, log.error, log.finishReason, log.rawRequest, log.rawResponse]
      .some(value => String(value || '').toLowerCase().includes(keyword)));
  }, [logs, query]);

  const btnStyle: React.CSSProperties = { background: '#1d212b', border: '1px solid #2a2f3a', color: '#cdd3dc', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', fontSize: 12 };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div style={styles.toolbar}>
        <span style={{ color: '#9aa4b2', fontSize: 12 }}>{filtered.length}/{logs.length} 条 · 数据全部由前端从真实请求/响应派生 · 刷新不丢</span>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜索 模型/渠道/提示词/报错…" style={{ background: '#0b0d12', border: '1px solid #2a2f3a', color: '#e6e9ef', borderRadius: 6, padding: '4px 8px', fontSize: 12, width: 220 }} />
          <button type="button" style={btnStyle} onClick={downloadLogs} disabled={logs.length === 0}>导出 JSON</button>
          <button type="button" style={btnStyle} onClick={clearDevLogs} disabled={logs.length === 0}>清空</button>
        </div>
      </div>
      <div style={styles.list}>
        {filtered.length === 0 ? (
          <div style={{ color: '#6b7280', fontSize: 13, padding: 24, textAlign: 'center' }}>{logs.length === 0 ? '暂无请求记录，去生成一张图即可看到完整调试信息。' : '没有匹配的记录。'}</div>
        ) : filtered.map(log => {
          const open = expanded === log.id;
          return (
            <div key={log.id} style={styles.card}>
              <div style={styles.head} onClick={() => setExpanded(open ? null : log.id)}>
                <span style={{ ...styles.pill, ...statusColor(log.status) }}>{log.status === 'success' ? '成功' : log.status === 'failed' ? '失败' : '进行中'}</span>
                <span style={{ color: '#e6e9ef', fontWeight: 700 }}>{log.model || '—'}</span>
                <span style={{ color: '#9aa4b2' }}>{log.refImages.length} 张参考图</span>
                <span style={{ color: '#9aa4b2' }}>{log.durationMs != null ? `${(log.durationMs / 1000).toFixed(1)}s` : '—'}</span>
                <span style={{ color: '#9aa4b2' }}>{new Date(log.timestamp).toLocaleTimeString('zh-CN')}</span>
                {log.overridePrompt && <span style={{ ...styles.pill, background: 'rgba(59,130,246,0.15)', color: '#60a5fa' }}>覆盖提示词</span>}
                <span style={{ marginLeft: 'auto', color: '#6b7280' }}>{open ? '收起 ▲' : '展开 ▼'}</span>
              </div>

              {open && (
                <>
                  <div style={styles.sectionLabel}>参考图输入（顺序 / 分辨率 / 大小）</div>
                  <div style={styles.metaGrid}>
                    {log.refImages.length === 0 ? <span style={styles.metaItem}>无</span> : log.refImages.map(img => (
                      <Meta key={img.order} label={`#${img.order} ${img.mimeType}`} value={`${img.width && img.height ? `${img.width}×${img.height}` : '尺寸未知'} · ${formatBytes(img.sizeBytes)}`} />
                    ))}
                  </div>

                  <div style={styles.sectionLabel}>实际命中（核对用：与设置里的渠道意图比对）</div>
                  <div style={styles.metaGrid}>
                    <Meta label="实际渠道 host" value={log.host || '—'} />
                    <Meta label="provider" value={log.provider || '—'} />
                    <Meta label="上游模型" value={log.upstreamModel || '—'} />
                    <Meta label="通道(channel)" value={log.channel || '—'} />
                  </div>

                  <div style={styles.sectionLabel}>用量与状态</div>
                  <div style={styles.metaGrid}>
                    <Meta label="估算输入 Token" value={log.estInputTokens != null ? `≈ ${log.estInputTokens}` : '—'} />
                    <Meta label="实际输入 Token" value={log.inputTokens ?? '—'} />
                    <Meta label="输出 Token" value={log.outputTokens ?? '—'} />
                    <Meta label="总消耗 Token" value={log.totalTokens ?? '—'} />
                    <Meta label="HTTP 状态" value={log.statusCode ?? '—'} />
                    <Meta label="完成理由" value={log.finishReason || '—'} />
                    <Meta label="耗时" value={log.durationMs != null ? `${(log.durationMs / 1000).toFixed(2)}s` : '—'} />
                    <Meta label="上游" value={log.upstreamMethod && log.upstreamUrl ? `${log.upstreamMethod} ${log.upstreamUrl}` : '—'} />
                  </div>

                  {log.error && (<><div style={styles.sectionLabel}>失败原因（原始）</div><pre style={{ ...styles.pre, color: '#fca5a5' }}>{log.error}</pre></>)}

                  <div style={styles.sectionLabel}>最终提示词（提示工程拼接后）</div>
                  <pre style={styles.pre}>{log.prompt || '（未捕获）'}</pre>

                  <div style={styles.sectionLabel}>真实上游请求（Base64 已省写为体积）</div>
                  <pre style={styles.pre}>{abbreviateBase64(log.rawRequest) || '（未捕获）'}</pre>

                  {log.rawMetadata && (<><div style={styles.sectionLabel}>调用元数据</div><pre style={styles.pre}>{abbreviateBase64(log.rawMetadata)}</pre></>)}

                  <div style={styles.sectionLabel}>真实上游返回（完整原始）</div>
                  <pre style={styles.pre}>{abbreviateBase64(log.rawResponse) || '（未捕获）'}</pre>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
