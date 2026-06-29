/**
 * recordsApi.ts — 生成记录的服务端文件夹持久化客户端封装。
 * 记录落盘到服务端文件夹（见 generationRecordStore），不限条数、跨刷新保留；
 * 纯本地存储，不产生 token 消耗。
 */

export interface ServerRecordMeta {
  id: string;
  createdAt: number;
  prompt: string;
  model: string;
  aspectRatio: string;
  imageSize: string;
  outputFormat: string;
  mimeType: string;
  hasFile: boolean;
  remoteUrl?: string;
  thumbnailBase64?: string;
  thumbnailMimeType?: string;
}

export interface SaveRecordInput {
  prompt?: string;
  model?: string;
  aspectRatio?: string;
  imageSize?: string;
  outputFormat?: string;
  imageBase64?: string;
  mimeType?: string;
  remoteUrl?: string;
  thumbnailBase64?: string;
  thumbnailMimeType?: string;
}

async function parse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.code !== 0) throw new Error(data?.message || `记录接口失败 (${response.status})`);
  return data.data as T;
}

/** 完整结果图的访问地址（由服务端按需读取文件流式返回）。 */
export function recordImageUrl(id: string): string {
  return `/api/records/${encodeURIComponent(id)}`;
}

export async function listServerRecords(limit?: number): Promise<ServerRecordMeta[]> {
  const query = typeof limit === 'number' && limit > 0 ? `?limit=${limit}` : '';
  const response = await fetch(`/api/records${query}`);
  const data = await parse<{ records: ServerRecordMeta[] }>(response);
  return data.records || [];
}

export async function saveServerRecord(input: SaveRecordInput): Promise<ServerRecordMeta> {
  const response = await fetch('/api/records', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parse<{ record: ServerRecordMeta }>(response);
  return data.record;
}

export async function deleteServerRecord(id: string): Promise<void> {
  await fetch(`/api/records?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function clearServerRecords(): Promise<void> {
  await fetch('/api/records', { method: 'DELETE' });
}
