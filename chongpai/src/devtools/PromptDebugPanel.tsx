import { useEffect, useState } from 'react';
import { fetchPromptPreview, pollGenerationTask, submitGenerationTask } from '../services/taskApi';
import { compressImage, createThumbnail, getImageResultSrc, readImageDimensions } from '../services/imageUtils';
import type { EmbeddedApiLog, GenerationModel, OutputFormat, SelectedReference } from '../services/database';
import { abbreviateBase64 } from './devLog';

const MODELS: GenerationModel[] = ['image2', 'banana2', 'banana2pro'];
const SIZES = ['1K', '2K', '4K'];
const RATIOS = ['smart', '1:1', '3:4', '4:3', '16:9'];

const s: Record<string, React.CSSProperties> = {
  wrap: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, height: '100%', minHeight: 0 },
  col: { display: 'flex', flexDirection: 'column', gap: 8, minHeight: 0, border: '1px solid #2a2f3a', borderRadius: 10, background: '#11141b', padding: 12, overflow: 'auto' },
  title: { fontSize: 12, fontWeight: 700, color: '#9aa4b2', textTransform: 'uppercase', letterSpacing: 0.5 },
  textarea: { width: '100%', minHeight: 220, flex: 1, background: '#0b0d12', color: '#e6e9ef', border: '1px solid #232833', borderRadius: 8, padding: 10, fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: 12, lineHeight: 1.6, resize: 'vertical' },
  pre: { margin: 0, padding: 10, background: '#0b0d12', border: '1px solid #232833', borderRadius: 8, color: '#cdd3dc', fontSize: 11, lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', overflow: 'auto', fontFamily: 'ui-monospace, Menlo, Consolas, monospace' },
  row: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' },
  select: { background: '#0b0d12', color: '#e6e9ef', border: '1px solid #232833', borderRadius: 6, padding: '4px 6px', fontSize: 12 },
  btn: { background: '#2563eb', color: '#fff', border: 'none', borderRadius: 6, padding: '6px 14px', cursor: 'pointer', fontSize: 12, fontWeight: 600 },
  ghost: { background: '#1d212b', color: '#cdd3dc', border: '1px solid #2a2f3a', borderRadius: 6, padding: '6px 10px', cursor: 'pointer', fontSize: 12 },
  label: { fontSize: 11, color: '#7c869a' },
  thumbs: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  thumb: { width: 44, height: 44, objectFit: 'cover', borderRadius: 6, border: '1px solid #2a2f3a' },
};

export default function PromptDebugPanel() {
  const [refs, setRefs] = useState<SelectedReference[]>([]);
  const [prompt, setPrompt] = useState('');
  const [model, setModel] = useState<GenerationModel>('banana2');
  const [imageSize, setImageSize] = useState('2K');
  const [aspectRatio, setAspectRatio] = useState('smart');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [result, setResult] = useState<{ image?: string; prompt?: string; apiLog?: EmbeddedApiLog } | null>(null);

  useEffect(() => {
    fetchPromptPreview({ mode: 'simple', promptKey: 'product_retake.simple', optionKeys: {} })
      .then(text => setPrompt(prev => prev || text))
      .catch(() => undefined);
  }, []);

  const onUpload = async (fileList: FileList | null) => {
    const files = Array.from(fileList || []);
    for (const file of files) {
      try {
        const dims = await readImageDimensions(file);
        const compressed = await compressImage(file, 1600, 0.88);
        const thumbnail = await createThumbnail(compressed.base64, compressed.mimeType, 120);
        setRefs(prev => [...prev, {
          id: `dbg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          base64: compressed.base64,
          mimeType: compressed.mimeType,
          thumbnail,
          sourceWidth: dims.width,
          sourceHeight: dims.height,
        }]);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : '图片处理失败');
      }
    }
  };

  const onGenerate = async () => {
    if (refs.length === 0) { setStatus('请先上传至少一张参考图'); return; }
    setBusy(true);
    setStatus('提交中…');
    setResult(null);
    try {
      const submitted = await submitGenerationTask({
        taskType: 'product_retake',
        mode: 'simple',
        promptKey: 'product_retake.simple',
        prompt: prompt.trim() || undefined,
        model,
        images: { ecommerce: refs },
        aspectRatio,
        imageSize,
        resolution: 'auto',
        outputFormat: 'png' as OutputFormat,
      });
      setStatus(`已提交 ${submitted.taskId}，生成中…`);
      const task = await pollGenerationTask(submitted.taskId);
      const first = task.results?.[0];
      const image = first ? `data:${first.mimeType};base64,${first.base64}` : task.images?.[0];
      setResult({ image, prompt: task.prompt || undefined, apiLog: task.apiLog || undefined });
      setStatus('生成完成');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={s.wrap}>
      <div style={s.col}>
        <div style={s.title}>窗口一 · 修改提示词并直接生图</div>
        <div style={s.row}>
          <label style={s.ghost}>上传参考图<input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={e => { void onUpload(e.target.files); e.currentTarget.value = ''; }} /></label>
          {refs.length > 0 && <button type="button" style={s.ghost} onClick={() => setRefs([])}>清空（{refs.length}）</button>}
        </div>
        {refs.length > 0 && <div style={s.thumbs}>{refs.map(r => <img key={r.id} style={s.thumb} src={`data:${r.mimeType};base64,${r.thumbnail || r.base64}`} alt="ref" />)}</div>}
        <textarea style={s.textarea} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="编辑提示词后点生成…" spellCheck={false} />
        <div style={s.row}>
          <span style={s.label}>模型</span>
          <select style={s.select} value={model} onChange={e => setModel(e.target.value as GenerationModel)}>{MODELS.map(m => <option key={m} value={m}>{m}</option>)}</select>
          <span style={s.label}>尺寸</span>
          <select style={s.select} value={imageSize} onChange={e => setImageSize(e.target.value)}>{SIZES.map(v => <option key={v} value={v}>{v}</option>)}</select>
          <span style={s.label}>比例</span>
          <select style={s.select} value={aspectRatio} onChange={e => setAspectRatio(e.target.value)}>{RATIOS.map(v => <option key={v} value={v}>{v}</option>)}</select>
          <button type="button" style={{ ...s.btn, opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => void onGenerate()}>{busy ? '生成中…' : '生成'}</button>
        </div>
        {status && <div style={{ ...s.label, color: '#9aa4b2' }}>{status}</div>}
        {result?.image && <img src={getImageResultSrc(result.image, 'image/png')} alt="result" style={{ width: '100%', borderRadius: 8, border: '1px solid #2a2f3a' }} />}
      </div>

      <div style={s.col}>
        <div style={s.title}>窗口二 · 真实向模型 API 发送的原始请求</div>
        <div style={s.label}>上游接口（实际发往的地址）</div>
        <pre style={s.pre}>{result?.apiLog?.url ? `${result.apiLog.method || 'POST'} ${result.apiLog.url}` : '（生成后展示）'}</pre>
        <div style={s.label}>提示工程拼接后的最终提示词</div>
        <pre style={s.pre}>{result?.prompt || '（生成后展示）'}</pre>
        <div style={s.label}>真实上游请求体（Base64 已省写为体积；JSON 已格式化）</div>
        <pre style={{ ...s.pre, flex: 1 }}>{result?.apiLog?.requestBody ? abbreviateBase64(result.apiLog.requestBody) : '（生成后展示，用于确认最终发送内容与设计一致）'}</pre>
        {result?.apiLog?.metadata && (<><div style={s.label}>调用元数据</div><pre style={s.pre}>{abbreviateBase64(result.apiLog.metadata)}</pre></>)}
      </div>
    </div>
  );
}
