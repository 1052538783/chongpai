/**
 * devLog.ts — DEV 工作台专用日志数据层（仅开发环境）。
 *
 * 设计约束：本目录所有代码仅在 process.env.NODE_ENV !== 'production' 时挂载，
 * 生产 build 经 DCE / tree-shaking 完全剥离；与正式业务、OpenAPI 接口零耦合。
 * 数据全部从既有 /task/submit 请求体与 /task/query 响应（含 apiLog）客户端派生，
 * 不需要服务端任何改动。
 */

import { openDB, type IDBPDatabase } from 'idb';
import { parseImageDimensionsFromBase64 } from '../services/imageDimensions';

interface DevRefImage {
  order: number;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
}

export interface DevLogEntry {
  id: string;
  taskId: string;
  timestamp: number;
  status: 'pending' | 'success' | 'failed';
  model?: string;
  refImages: DevRefImage[];
  overridePrompt: boolean;
  prompt?: string;
  estInputTokens?: number;
  upstreamUrl?: string;
  upstreamMethod?: string;
  host?: string;
  provider?: string;
  channel?: string;
  upstreamModel?: string;
  rawRequest?: string;
  rawMetadata?: string;
  rawResponse?: string;
  statusCode?: number | null;
  finishReason?: string;
  durationMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  error?: string;
}

type Listener = (entries: DevLogEntry[]) => void;

const entries: DevLogEntry[] = [];
const listeners = new Set<Listener>();
const MAX_ENTRIES = 300;

// ---- IndexedDB 持久化（仅 DEV，刷新不丢；与生产业务库分离）----
const LOG_DB_NAME = 'devtools-api-logs';
const LOG_STORE = 'logs';
let logDbPromise: Promise<IDBPDatabase> | null = null;

function getLogDb(): Promise<IDBPDatabase> {
  if (!logDbPromise) {
    logDbPromise = openDB(LOG_DB_NAME, 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(LOG_STORE)) {
          const store = db.createObjectStore(LOG_STORE, { keyPath: 'id' });
          store.createIndex('by-time', 'timestamp');
        }
      },
    });
  }
  return logDbPromise;
}

function persistEntry(entry: DevLogEntry) {
  getLogDb().then(db => db.put(LOG_STORE, { ...entry })).catch(() => undefined);
}

function deletePersisted(id: string) {
  getLogDb().then(db => db.delete(LOG_STORE, id)).catch(() => undefined);
}

async function loadPersisted() {
  try {
    const db = await getLogDb();
    const all = (await db.getAllFromIndex(LOG_STORE, 'by-time')) as DevLogEntry[];
    const recent = all.reverse().slice(0, MAX_ENTRIES);
    entries.splice(0, entries.length, ...recent);
    emit();
  } catch {
    // 忽略：持久化不可用时退化为内存态
  }
}

function emit() {
  const snapshot = [...entries];
  listeners.forEach(fn => fn(snapshot));
}

/** 导出当前全部日志为格式化 JSON 文本，供「导出」按钮下载。 */
export function exportDevLogsJson(): string {
  return JSON.stringify(entries, null, 2);
}

export function subscribeDevLogs(listener: Listener): () => void {
  listeners.add(listener);
  listener([...entries]);
  return () => { listeners.delete(listener); };
}

export function clearDevLogs() {
  entries.length = 0;
  emit();
  getLogDb().then(db => db.clear(LOG_STORE)).catch(() => undefined);
}

function upsert(taskId: string, patch: Partial<DevLogEntry>) {
  const existing = entries.find(item => item.taskId === taskId);
  if (existing) {
    Object.assign(existing, patch);
    persistEntry(existing);
  } else {
    const entry: DevLogEntry = {
      id: `dev-${taskId}`,
      taskId,
      timestamp: Date.now(),
      status: 'pending',
      refImages: [],
      overridePrompt: false,
      ...patch,
    };
    entries.unshift(entry);
    persistEntry(entry);
    if (entries.length > MAX_ENTRIES) {
      const removed = entries.pop();
      if (removed) deletePersisted(removed.id);
    }
  }
  emit();
}

function base64Bytes(base64: string): number {
  const clean = (base64 || '').replace(/\s/g, '').replace(/^data:[^,]+,/, '');
  return Math.floor(clean.length * 3 / 4);
}

/** 粗略估算输入 Token：文本按字符数/2，每张图按 258（视觉特征近似）。仅供调试参考。 */
function estimateInputTokens(prompt: string | undefined, imageCount: number): number {
  const text = prompt || '';
  return Math.ceil([...text].length / 2) + imageCount * 258;
}

interface SubmitMeta {
  model?: string;
  overridePrompt: boolean;
  refImages: DevRefImage[];
}

function parseSubmitBody(rawBody: string): SubmitMeta | null {
  try {
    const body = JSON.parse(rawBody) as Record<string, unknown>;
    const images = (body.images as { ecommerce?: Array<Record<string, unknown>> } | undefined)?.ecommerce || [];
    const refImages: DevRefImage[] = images.map((image, index) => {
      const base64 = typeof image.base64 === 'string' ? image.base64 : '';
      const mimeType = typeof image.mimeType === 'string' ? image.mimeType : 'image/png';
      const known = typeof image.sourceWidth === 'number' && typeof image.sourceHeight === 'number'
        ? { width: image.sourceWidth as number, height: image.sourceHeight as number }
        : parseImageDimensionsFromBase64(base64, mimeType);
      return { order: index + 1, mimeType, sizeBytes: base64Bytes(base64), width: known?.width, height: known?.height };
    });
    return {
      model: typeof body.model === 'string' ? body.model : undefined,
      overridePrompt: typeof body.prompt === 'string' && body.prompt.trim().length > 0,
      refImages,
    };
  } catch {
    return null;
  }
}

/** 从真实上游 URL 解析 host；兜底链 "A -> B" 取最终命中的那段，便于核对实际渠道。 */
function deriveHost(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const candidate = url.includes('->') ? url.split('->').pop()!.trim() : url;
  try { return new URL(candidate).host; } catch { return candidate; }
}

function parseMeta(metadata: string | undefined): { provider?: string; upstreamModel?: string; channel?: string } {
  if (!metadata) return {};
  try {
    const m = JSON.parse(metadata) as Record<string, unknown>;
    return {
      provider: typeof m.provider === 'string' ? m.provider : undefined,
      upstreamModel: typeof m.upstreamModel === 'string' ? m.upstreamModel : undefined,
      channel: typeof m.channel === 'string' ? m.channel : undefined,
    };
  } catch {
    return {};
  }
}

function parseFinishReason(rawResponse: string | undefined): string | undefined {
  if (!rawResponse) return undefined;
  try {
    const data = JSON.parse(rawResponse);
    return data?.candidates?.[0]?.finishReason
      || data?.choices?.[0]?.finish_reason
      || (Array.isArray(data?.data) && data.data.length ? 'IMAGE_RETURNED' : undefined);
  } catch {
    return undefined;
  }
}

interface QueryData {
  taskId?: string;
  status?: string;
  prompt?: string | null;
  error?: { code?: string; message?: string } | string | null;
  usages?: Array<{ inputTokens?: number; outputTokens?: number }> | null;
  apiLog?: {
    url?: string; method?: string; requestBody?: string; metadata?: string;
    responseBody?: string; statusCode?: number | null; durationMs?: number; error?: string;
  } | null;
}

function finalizeFromQuery(data: QueryData) {
  if (!data.taskId) return;
  const apiLog = data.apiLog || undefined;
  const usage = data.usages?.[0];
  const inputTokens = usage?.inputTokens;
  const outputTokens = usage?.outputTokens;
  const errorText = typeof data.error === 'string' ? data.error : data.error?.message;
  const meta = parseMeta(apiLog?.metadata);
  upsert(data.taskId, {
    status: data.status === 'success' ? 'success' : 'failed',
    prompt: data.prompt || undefined,
    estInputTokens: estimateInputTokens(data.prompt || undefined, refImageCount(data.taskId)),
    upstreamUrl: apiLog?.url,
    upstreamMethod: apiLog?.method,
    host: deriveHost(apiLog?.url),
    provider: meta.provider,
    channel: meta.channel,
    upstreamModel: meta.upstreamModel,
    rawRequest: apiLog?.requestBody,
    rawMetadata: apiLog?.metadata,
    rawResponse: apiLog?.responseBody,
    statusCode: apiLog?.statusCode ?? null,
    finishReason: parseFinishReason(apiLog?.responseBody),
    durationMs: apiLog?.durationMs,
    inputTokens,
    outputTokens,
    totalTokens: (inputTokens || 0) + (outputTokens || 0) || undefined,
    error: errorText || apiLog?.error,
  });
}

function refImageCount(taskId: string): number {
  return entries.find(item => item.taskId === taskId)?.refImages.length || 0;
}

let installed = false;

/** 安装 DEV fetch 拦截器：配对 /task/submit 与 /task/query，派生全部调试字段。 */
export function installDevLogInterceptor() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  void loadPersisted();
  const originalFetch = window.fetch;

  window.fetch = async function devInterceptedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = typeof input === 'string' ? input : (input instanceof URL ? input.toString() : input.url);
    const method = (init?.method || 'GET').toUpperCase();
    const isSubmit = url.includes('/task/submit') && method === 'POST';
    const isQuery = url.includes('/task/query');
    const submitMeta = isSubmit && typeof init?.body === 'string' ? parseSubmitBody(init.body) : null;

    const response = await originalFetch.call(window, input, init);

    if (isSubmit && submitMeta) {
      response.clone().json().then((data: { data?: { taskId?: string } }) => {
        const taskId = data?.data?.taskId;
        if (taskId) upsert(taskId, { model: submitMeta.model, overridePrompt: submitMeta.overridePrompt, refImages: submitMeta.refImages });
      }).catch(() => undefined);
    }
    if (isQuery) {
      response.clone().json().then((data: { data?: QueryData }) => {
        const d = data?.data;
        if (d?.taskId && (d.status === 'success' || d.status === 'failed')) finalizeFromQuery(d);
      }).catch(() => undefined);
    }
    return response;
  } as typeof window.fetch;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

/** 把可能含 base64 的原始文本进一步缩写为「Base64+体积」，避免日志膨胀。 */
export function abbreviateBase64(text: string | undefined): string {
  if (!text) return '';
  return text
    .replace(/data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]{200,})/g,
      (_m, mime: string, data: string) => `data:${mime};base64,[Base64 ${formatBytes(base64Bytes(data))}]`)
    .replace(/"([A-Za-z0-9+/\r\n]{400,}={0,2})"/g,
      (_m, data: string) => `"[Base64 ${formatBytes(base64Bytes(data))}]"`);
}
