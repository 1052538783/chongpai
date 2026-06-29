import type { Banana2Provider, CategorizedImages, EmbeddedApiLog, GenerationModel, GptImage2Channel, GptImage2Provider, OutputFormat } from './database';

export type TaskStatus = 'pending' | 'processing' | 'success' | 'failed' | 'expired';

interface GenerationTaskRequest {
  model: GenerationModel;
  images: CategorizedImages;
  aspectRatio: string;
  imageSize: string;
  resolution?: string;
  outputFormat: OutputFormat;
  taskType?: string;
  mode?: 'simple' | 'pro';
  promptKey?: string;
  /** 用户在前端预览面板手改后的完整提示词覆盖；为空则由服务端按选项拼装。 */
  prompt?: string;
  optionKeys?: Record<string, string | string[]>;
  productStyle?: string;
  material?: string[];
  photoStyle?: string;
  shootingAngle?: string[];
  shotDistance?: string;
  wrinkleLevel?: string;
  gptImage2Channel?: GptImage2Channel;
  gptImage2Provider?: GptImage2Provider;
  banana2Provider?: Banana2Provider;
  bananaRouterBanana2Model?: string;
  bananaRouterBanana2ProModel?: string;
}

interface TaskSubmitData {
  taskId?: string;
}

export interface TaskQueryResponse {
  taskId?: string | null;
  status: TaskStatus;
  progress?: number;
  result?: {
    mimeType: string;
    fileName: string;
    base64: string;
    width?: number;
    height?: number;
    sizeBytes: number;
  } | null;
  results?: Array<{
    mimeType: string;
    fileName: string;
    base64: string;
    width?: number;
    height?: number;
    sizeBytes: number;
  }> | null;
  images?: string[] | null;
  usages?: Array<{
    channel?: string | null;
    model?: string | null;
    inputTokens?: number;
    outputTokens?: number;
  }> | null;
  apiLog?: EmbeddedApiLog | null;
  promptKey?: string | null;
  prompt?: string | null;
  error?: { code?: string; message?: string } | string | null;
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `任务接口请求失败 (${response.status})`);
  if (typeof data?.code === 'number') {
    if (data.code !== 0) throw new Error(data.message || `任务接口返回错误 (${data.code})`);
    return data.data as T;
  }
  return data as T;
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

function toRequestReference(reference: CategorizedImages['ecommerce'][number]) {
  return {
    id: reference.id,
    base64: reference.base64,
    mimeType: reference.mimeType,
    thumbnail: reference.thumbnail,
    sourceWidth: reference.sourceWidth,
    sourceHeight: reference.sourceHeight,
  };
}

function toRequestImages(images: CategorizedImages): CategorizedImages {
  return { ecommerce: images.ecommerce.map(toRequestReference) };
}

interface PromptPreviewInput {
  mode?: 'simple' | 'pro';
  promptKey?: string;
  optionKeys?: Record<string, string[]>;
}

/** 按当前选项向服务端请求拼装后的最终提示词，用于前端可编辑预览面板。 */
export async function fetchPromptPreview(input: PromptPreviewInput): Promise<string> {
  const response = await fetch('/api/prompts/build', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ taskType: 'product_retake', ...input }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.code !== 0) {
    throw new Error(data?.message || `提示词预览失败 (${response.status})`);
  }
  return (data.data?.prompt as string) || '';
}

export async function submitGenerationTask(request: GenerationTaskRequest): Promise<{ taskId: string; status: TaskStatus }> {
  const payload = {
    taskType: request.taskType || 'product_retake',
    mode: request.mode,
    promptKey: request.promptKey,
    prompt: request.prompt,
    optionKeys: request.optionKeys,
    model: request.model,
    images: toRequestImages(request.images),
    aspectRatio: request.aspectRatio,
    imageSize: request.imageSize,
    resolution: request.resolution || 'auto',
    outputFormat: request.outputFormat,
    productStyle: request.productStyle,
    material: request.material,
    photoStyle: request.photoStyle,
    shootingAngle: request.shootingAngle,
    shotDistance: request.shotDistance,
    wrinkleLevel: request.wrinkleLevel,
    gptImage2Channel: request.gptImage2Channel,
    gptImage2Provider: request.gptImage2Provider,
    banana2Provider: request.banana2Provider,
    bananaRouterBanana2Model: request.bananaRouterBanana2Model,
    bananaRouterBanana2ProModel: request.bananaRouterBanana2ProModel,
  };
  const response = await fetch('/task/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<TaskSubmitData>(response);
  if (!data.taskId) throw new Error('任务提交失败，未返回 taskId');
  return { taskId: data.taskId, status: 'pending' };
}

export async function queryGenerationTask(taskId: string): Promise<TaskQueryResponse> {
  const response = await fetch(`/task/query?taskId=${encodeURIComponent(taskId)}`);
  return parseJsonResponse<TaskQueryResponse>(response);
}

export async function pollGenerationTask(taskId: string, intervalMs = 3500, timeoutMs = 12 * 60 * 1000): Promise<TaskQueryResponse> {
  const startedAt = Date.now();
  let immediate = true;
  for (;;) {
    if (!immediate) await wait(intervalMs);
    immediate = false;
    const task = await queryGenerationTask(taskId);
    if (task.status === 'success') return task;
    if (task.status === 'failed' || task.status === 'expired') {
      throw new Error((typeof task.error === 'string' ? task.error : task.error?.message) || (task.status === 'expired' ? '任务不存在或已过期' : '任务生成失败'));
    }
    if (Date.now() - startedAt > timeoutMs) {
      throw new Error('任务查询超时，请稍后在服务端日志中检查结果。');
    }
  }
}
