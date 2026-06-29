import type { GenerationModel } from './database';

export const MODEL_OPTIONS: Array<{ value: GenerationModel; label: string }> = [
  { value: 'image2', label: 'Image2' },
  { value: 'banana2', label: 'Banana2' },
  { value: 'banana2pro', label: 'Banana Pro' },
];

export function getModelLabel(model?: GenerationModel): string {
  return MODEL_OPTIONS.find(item => item.value === model)?.label || 'Image2';
}

export function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs}ms`;
  const seconds = Math.round(durationMs / 1000);
  return seconds < 60 ? `${seconds}秒` : `${Math.floor(seconds / 60)}分${String(seconds % 60).padStart(2, '0')}秒`;
}

export function formatAspectRatioLabel(value: string): string {
  return value === 'smart' || value === 'auto' ? '智能比例（跟随参考图）' : value;
}

export function formatResolutionLabel(value: string): string {
  return value === 'auto' ? '自动' : value;
}
