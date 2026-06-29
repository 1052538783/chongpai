import type { GenerationRecord } from '../../services/database';
import { getImageResultSrc } from '../../services/imageUtils';
import { formatAspectRatioLabel, formatDuration, getModelLabel } from '../../services/displayFormat';

interface RecordStats {
  succeeded: number;
  failed: number;
  running: number;
}

interface RecordsViewProps {
  records: GenerationRecord[];
  filteredRecords: GenerationRecord[];
  recordStats: RecordStats;
  recordSearch: string;
  expandedRecordId: string | null;
  onRecordSearchChange: (value: string) => void;
  onToggleExpand: (id: string | null) => void;
  onClearRecords: () => void;
  onClose: () => void;
  onRegenerate: () => void;
  onDeleteRecord: (id: string) => void;
  onOpenLightbox: (src: string) => void;
}

export default function RecordsView({
  records,
  filteredRecords,
  recordStats,
  recordSearch,
  expandedRecordId,
  onRecordSearchChange,
  onToggleExpand,
  onClearRecords,
  onClose,
  onRegenerate,
  onDeleteRecord,
  onOpenLightbox,
}: RecordsViewProps) {
  return (
    <main className="studio-page studio-records-page">
      <section className="studio-page-card">
        <div className="studio-page-header">
          <div><h1>生成记录</h1><span>共 {records.length} 条</span></div>
          <div className="studio-page-tools">
            <input placeholder="搜索任务类型、模型或尺寸" value={recordSearch} onChange={event => onRecordSearchChange(event.target.value)} />
            <button className="studio-mini-btn" onClick={onClearRecords} disabled={records.length === 0}>清空记录</button>
            <button className="studio-mini-btn" onClick={onClose}>关闭</button>
          </div>
        </div>
        <div className="metric-grid records-metrics">
          <div><span className="metric-ok">✓</span><small>生成成功</small><strong>{recordStats.succeeded}</strong></div>
          <div><span className="metric-bad">×</span><small>生成失败</small><strong>{recordStats.failed}</strong></div>
          <div><span className="metric-warn">◷</span><small>生成中</small><strong>{recordStats.running}</strong></div>
          <div><span className="metric-blue">⌁</span><small>最近记录</small><strong>{records.length}</strong></div>
        </div>
        <div className="records-table">
          <div className="records-row records-head"><span>状态</span><span>预览图</span><span>生成时间</span><span>模型</span><span>比例</span><span>尺寸</span><span>提示词</span><span>操作</span></div>
          {filteredRecords.length === 0 ? <div className="page-empty">{records.length === 0 ? '暂无生成记录' : '没有匹配的生成记录'}</div> : filteredRecords.map(record => {
            const src = getImageResultSrc(record.resultThumbnail || record.resultImage, record.resultThumbnailMimeType || record.resultMimeType);
            const expanded = expandedRecordId === record.id;
            const recordSuccess = record.apiLog?.success !== false;
            return (
              <article key={record.id} className={`records-row-wrap ${expanded ? 'expanded' : ''}`}>
                <button className="records-row" onClick={() => onToggleExpand(expanded ? null : record.id)}>
                  <span className={recordSuccess ? 'status-pill ok' : 'status-pill bad'}>{recordSuccess ? '成功' : '失败'}</span>
                  <span><img src={src} alt="生成记录预览" /></span>
                  <span>{new Date(record.createdAt).toLocaleString('zh-CN')}</span>
                  <span>{getModelLabel(record.generationModel)}</span>
                  <span>{formatAspectRatioLabel(record.aspectRatio)}</span>
                  <span>{record.imageSize}</span>
                  <span className="prompt-snippet">{record.prompt || 'product_retake'}</span>
                  <span>{expanded ? '收起' : '展开'}</span>
                </button>
                {expanded && (
                  <div className="record-expanded">
                    <button onClick={() => onOpenLightbox(getImageResultSrc(record.resultImage, record.resultMimeType))}><img src={getImageResultSrc(record.resultImage, record.resultMimeType)} alt="生成结果大图" /></button>
                    <div>
                      <h3>最终提示词</h3>
                      <p>{record.prompt || 'product_retake'}</p>
                      <div className="record-tags"><span>格式：{record.outputFormat?.toUpperCase() || 'PNG'}</span><span>耗时：{record.apiLog ? formatDuration(record.apiLog.durationMs) : '-'}</span><span>状态：{recordSuccess ? '成功' : '失败'}</span></div>
                      <div className="record-actions"><button onClick={onRegenerate}>重新生成</button><button className="danger" onClick={() => onDeleteRecord(record.id)}>删除记录</button></div>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
