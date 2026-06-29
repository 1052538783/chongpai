import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { DEFAULT_TASK_TYPE, FILE_RULES, TASK_CLEANUP_INTERVAL_MS, TASK_TTL_MS, getMaxUploadBytes, readJsonConfigFile, readPromptForTaskType, resolveResolution, resolutionToImageSize, type StandaloneTaskStatus } from './standaloneApiConfig';
import { generateContentFromParts, type ContentPart, type GenerationResult, type ModelAuth } from '../services/geminiApi';
import { parseImageDimensionsFromBase64 } from '../services/imageDimensions';
import type { CategorizedImages, EmbeddedApiLog, GenerationModel, OutputFormat, SelectedReference } from '../services/database';

export type TaskStatus = StandaloneTaskStatus;

interface TaskAuthInput extends Partial<ModelAuth> {
  apiYiApiKey?: string;
  apiyiApiKey?: string;
}

interface TaskSubmitBody {
  taskType?: string;
  task_type?: string;
  requestId?: string;
  request_id?: string;
  mode?: 'simple' | 'pro' | string;
  promptKey?: string;
  prompt_key?: string;
  optionKeys?: Record<string, unknown>;
  option_keys?: Record<string, unknown>;
  model?: GenerationModel;
  images?: Partial<CategorizedImages>;
  aspectRatio?: string;
  aspect_ratio?: string;
  resolution?: string;
  imageSize?: string;
  image_size?: string;
  outputFormat?: OutputFormat;
  output_format?: OutputFormat;
  gptImage2Channel?: string;
  gptImage2Provider?: string;
  banana2Provider?: string;
  bananaRouterBanana2Model?: string;
  bananaRouterBanana2ProModel?: string;
  fixedPrompt?: string;
  fixed_prompt?: string;
  prompt?: string;
  productStyle?: string;
  product_style?: string;
  material?: string[] | string;
  photoStyle?: string;
  photo_style?: string;
  shootingAngle?: string[] | string;
  shooting_angle?: string[] | string;
  shotDistance?: string;
  shot_distance?: string;
  wrinkleLevel?: string;
  wrinkle_level?: string;
  auth?: TaskAuthInput;
  apiKey?: string;
  apiYiApiKey?: string;
  apiyiApiKey?: string;
  bananaRouterApiKey?: string;
  bananaRouter1kApiKey?: string;
  mtuoApiKey?: string;
}

interface ToolboxUsage {
  channel: string | null;
  model: string | null;
  inputTokens: number;
  outputTokens: number;
}

interface StoredTask {
  taskId: string;
  status: TaskStatus;
  progress: number;
  createdAt: number;
  updatedAt: number;
  model: GenerationModel;
  requestId?: string;
  taskType: string;
  promptKey: string;
  prompt?: string;
  result?: GenerationResult;
  memoryResults?: MemoryImageResult[];
  usage?: GenerationResult['usage'];
  error?: string;
  errorCode?: string;
  apiLog?: EmbeddedApiLog;
}

const taskErrorContext = new AsyncLocalStorage<{ taskId: string }>();

interface MemoryImageResult {
  mimeType: string;
  fileName: string;
  base64: string;
  width?: number;
  height?: number;
  sizeBytes: number;
}

export interface TaskQueryResponse {
  taskId: string;
  status: TaskStatus;
  progress: number;
  result?: MemoryImageResult | null;
  results?: MemoryImageResult[] | null;
  images?: string[] | null;
  usages?: ToolboxUsage[] | null;
  apiLog?: EmbeddedApiLog | null;
  promptKey?: string | null;
  prompt?: string | null;
  error?: { code: string; message: string } | string | null;
}

const globalTaskStore = globalThis as typeof globalThis & {
  __homeTextileAiTaskMap?: Map<string, StoredTask>;
  __homeTextileAiTaskCleanupTimer?: ReturnType<typeof setInterval>;
  __homeTextileAiProcessHandlersInstalled?: boolean;
};
const taskMap = globalTaskStore.__homeTextileAiTaskMap || new Map<string, StoredTask>();
globalTaskStore.__homeTextileAiTaskMap = taskMap;

function logTaskError(taskId: string, message: string, error: unknown) {
  console.error(`[TaskMap] taskId=${taskId} ${message}`, error);
}

function cleanupExpiredTasks() {
  const now = Date.now();
  for (const [taskId, task] of taskMap.entries()) {
    if (now - task.createdAt <= TASK_TTL_MS) continue;
    task.status = 'expired';
    task.progress = 100;
    task.updatedAt = now;
    taskMap.delete(taskId);
    console.error(`[TaskMap] taskId=${taskId} expired after ${TASK_TTL_MS / 60000} minutes and was removed. status=${task.status} ageMs=${now - task.createdAt} mapSize=${taskMap.size}`);
  }
}

function installTaskCleanupTimer() {
  if (globalTaskStore.__homeTextileAiTaskCleanupTimer) return;
  const timer = setInterval(cleanupExpiredTasks, TASK_CLEANUP_INTERVAL_MS);
  timer.unref?.();
  globalTaskStore.__homeTextileAiTaskCleanupTimer = timer;
}

function installProcessErrorHandlers() {
  if (globalTaskStore.__homeTextileAiProcessHandlersInstalled) return;
  process.on('uncaughtException', error => {
    const taskId = taskErrorContext.getStore()?.taskId || 'unknown';
    console.error(`[TaskMap] taskId=${taskId} uncaughtException captured by server task guard.`, error);
  });
  process.on('unhandledRejection', reason => {
    const taskId = taskErrorContext.getStore()?.taskId || 'unknown';
    console.error(`[TaskMap] taskId=${taskId} unhandledRejection captured by server task guard.`, reason);
  });
  globalTaskStore.__homeTextileAiProcessHandlersInstalled = true;
}

installTaskCleanupTimer();
installProcessErrorHandlers();

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function parseEnvContent(content: string): Record<string, string> {
  const parsed: Record<string, string> = {};
  content.split(/\r?\n/).forEach(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const separatorIndex = trimmed.indexOf('=');
    if (separatorIndex <= 0) return;
    const key = trimmed.slice(0, separatorIndex).trim();
    let value = trimmed.slice(separatorIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && value) parsed[key] = value;
  });
  return parsed;
}

let runtimeEnvCache: Record<string, string> | undefined;

function readRuntimeEnvFiles(): Record<string, string> {
  if (runtimeEnvCache) return runtimeEnvCache;
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, '.env'),
    path.join(cwd, '.env.local'),
  ];
  const runtimeEnv: Record<string, string> = {};
  [...new Set(candidates)].forEach(filePath => {
    if (!existsSync(filePath)) return;
    Object.assign(runtimeEnv, parseEnvContent(readFileSync(filePath, 'utf8')));
  });
  runtimeEnvCache = runtimeEnv;
  return runtimeEnv;
}

function envValue(...names: string[]): string {
  for (const name of names) {
    const value = stringValue(process.env[name]);
    if (value) return value;
  }
  const localEnv = readRuntimeEnvFiles();
  for (const name of names) {
    const value = stringValue(localEnv[name]);
    if (value) return value;
  }
  return '';
}

function setNestedValue(target: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.split('.').filter(Boolean);
  if (parts.length === 0) return;
  let current = target;
  for (const part of parts.slice(0, -1)) {
    const next = current[part];
    if (!next || typeof next !== 'object' || Array.isArray(next)) current[part] = {};
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]] = value;
}

function expandFlatFormBody(rawBody: unknown): TaskSubmitBody {
  if (!rawBody || typeof rawBody !== 'object') return {};
  const body = rawBody as Record<string, unknown>;
  const rows = Array.isArray(body.fields)
    ? body.fields
    : Array.isArray(body.data)
      ? body.data
      : Array.isArray(rawBody)
        ? rawBody
        : null;

  if (rows) {
    const expanded: Record<string, unknown> = {};
    rows.forEach(row => {
      if (!row || typeof row !== 'object') return;
      const key = stringValue((row as Record<string, unknown>).key);
      if (!key) return;
      setNestedValue(expanded, key, (row as Record<string, unknown>).value);
    });
    return expanded as TaskSubmitBody;
  }

  const expanded: Record<string, unknown> = { ...body };
  Object.entries(body).forEach(([key, value]) => {
    if (!key.includes('.')) return;
    delete expanded[key];
    setNestedValue(expanded, key, value);
  });

  if (typeof body.key === 'string' && Object.prototype.hasOwnProperty.call(body, 'value')) {
    const single: Record<string, unknown> = {};
    setNestedValue(single, body.key, body.value);
    return single as TaskSubmitBody;
  }

  return expanded as TaskSubmitBody;
}

function assertImageSize(base64: string) {
  const estimatedBytes = Math.floor(base64.replace(/\s/g, '').length * 3 / 4);
  const maxUploadImageBytes = getMaxUploadBytes();
  if (estimatedBytes > maxUploadImageBytes) {
    throw new Error(`INVALID_IMAGE_FILE:File size exceeds ${FILE_RULES.maxFileSizeMB}MB`);
  }
}

function assertImageMimeType(mimeType: string) {
  if (!(FILE_RULES.allowedMimeTypes as readonly string[]).includes(mimeType)) {
    throw new Error(`INVALID_IMAGE_FILE:Unsupported mime type ${mimeType || 'unknown'}`);
  }
}

function normalizeDimension(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.round(value);
}

function normalizeReference(reference: Partial<SelectedReference> | string): SelectedReference {
  if (typeof reference === 'string') {
    const dataUrlMatch = reference.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
    const base64 = dataUrlMatch ? dataUrlMatch[2] : reference;
    const mimeType = dataUrlMatch ? dataUrlMatch[1] : 'image/png';
    const parsedDimensions = parseImageDimensionsFromBase64(base64, mimeType);
    assertImageMimeType(mimeType);
    assertImageSize(base64);
    return {
      id: `ref-${randomUUID()}`,
      base64,
      mimeType,
      thumbnail: '',
      sourceWidth: parsedDimensions?.width,
      sourceHeight: parsedDimensions?.height,
    };
  }
  const base64 = stringValue(reference.base64).replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
  const mimeType = stringValue(reference.mimeType) || 'image/png';
  assertImageMimeType(mimeType);
  assertImageSize(base64);
  const parsedDimensions = parseImageDimensionsFromBase64(base64, mimeType);
  return {
    id: stringValue(reference.id) || `ref-${randomUUID()}`,
    base64,
    mimeType,
    thumbnail: stringValue(reference.thumbnail),
    sourceWidth: normalizeDimension(reference.sourceWidth) || parsedDimensions?.width,
    sourceHeight: normalizeDimension(reference.sourceHeight) || parsedDimensions?.height,
  };
}

function normalizeReferences(references?: Partial<SelectedReference>[] | string[] | Partial<SelectedReference> | string): SelectedReference[] {
  if (!references) return [];
  return (Array.isArray(references) ? references : [references]).map(normalizeReference);
}

function normalizeTaskModel(body: TaskSubmitBody): GenerationModel {
  const requested = stringValue(body.model);
  if (requested === 'image2' || requested === 'banana2' || requested === 'banana2pro') return requested;
  const configured = envValue('GENERATION_MODEL', 'AI_GENERATION_MODEL');
  if (configured === 'image2' || configured === 'banana2' || configured === 'banana2pro') return configured;
  return 'banana2';
}

function normalizeAspectRatio(body: TaskSubmitBody): string {
  const value = stringValue(body.aspectRatio) || stringValue(body.aspect_ratio) || 'auto';
  return value === 'auto' ? 'smart' : value;
}

function normalizeImageSizeValue(body: TaskSubmitBody): string {
  const resolution = resolveResolution(body.aspectRatio || body.aspect_ratio, body.resolution);
  return resolutionToImageSize(resolution, stringValue(body.imageSize) || stringValue(body.image_size));
}

function normalizeOutputFormat(body: TaskSubmitBody): OutputFormat {
  const value = stringValue(body.outputFormat) || stringValue(body.output_format) || 'png';
  if (value === 'jpg' || value === 'jpeg') return 'jpeg';
  return value === 'webp' ? 'webp' : 'png';
}

function normalizeTaskType(body: TaskSubmitBody): string {
  return stringValue(body.taskType) || stringValue(body.task_type) || 'product_retake';
}

function normalizePromptKey(body: TaskSubmitBody): string {
  const value = stringValue(body.promptKey) || stringValue(body.prompt_key);
  if (value === 'product_retake.simple' || value === 'product_retake.pro') return value;
  return body.mode === 'pro' ? 'product_retake.pro' : 'product_retake.simple';
}

function normalizeRequestId(body: TaskSubmitBody): string | undefined {
  return stringValue(body.requestId) || stringValue(body.request_id) || undefined;
}

function normalizeImages(images?: Partial<CategorizedImages>): CategorizedImages {
  const normalized = {
    ecommerce: normalizeReferences(images?.ecommerce as Partial<SelectedReference>[] | string[] | Partial<SelectedReference> | string | undefined),
  };
  if (normalized.ecommerce.length === 0) throw new Error('INVALID_IMAGE_FILE:Missing image file');
  if (normalized.ecommerce.length > FILE_RULES.maxFileCount) throw new Error(`INVALID_IMAGE_FILE:Max file count is ${FILE_RULES.maxFileCount}`);
  return normalized;
}

function buildContentPartsFromPrompt(images: CategorizedImages, prompt: string): ContentPart[] {
  const parts: ContentPart[] = [{ text: prompt }];
  images.ecommerce.slice(0, 8).forEach((img) => {
    parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64, sourceWidth: img.sourceWidth, sourceHeight: img.sourceHeight } });
  });
  return parts;
}

function resolveAuth(body: TaskSubmitBody): ModelAuth {
  const auth = body.auth || {};
  const requestApiKey = stringValue(body.apiKey) || stringValue(body.apiYiApiKey) || stringValue(body.apiyiApiKey) || stringValue(auth.apiKey) || stringValue(auth.apiYiApiKey) || stringValue(auth.apiyiApiKey);
  const envApiKey = envValue('AI_API_KEY', 'OPENAI_API_KEY', 'APIYI_API_KEY', 'API_KEY');
  const apiKey = requestApiKey || envApiKey;
  const bananaRouterApiKey = stringValue(body.bananaRouterApiKey) || stringValue(auth.bananaRouterApiKey) || requestApiKey || envValue('BANANA_ROUTER_API_KEY');
  if (!apiKey && !bananaRouterApiKey) throw new Error('API_KEY_MISSING');
  return {
    apiKey,
    gptImage2Channel: stringValue(body.gptImage2Channel) === 'all' || stringValue(auth.gptImage2Channel) === 'all' || envValue('GPT_IMAGE_2_CHANNEL') === 'all' ? 'all' : 'vip',
    gptImage2Provider: stringValue(body.gptImage2Provider) === 'apiyi' || stringValue(auth.gptImage2Provider) === 'apiyi' || envValue('GPT_IMAGE_2_PROVIDER') === 'apiyi' ? 'apiyi' : 'bananarouter',
    banana2Provider: stringValue(body.banana2Provider) === 'apiyi' || stringValue(auth.banana2Provider) === 'apiyi' || envValue('BANANA2_PROVIDER') === 'apiyi' ? 'apiyi' : 'bananarouter',
    bananaRouterApiKey,
    bananaRouter1kApiKey: stringValue(body.bananaRouter1kApiKey) || stringValue(auth.bananaRouter1kApiKey) || envValue('BANANA_ROUTER_1K_API_KEY', 'BANANA_ROUTER_1K_KEY'),
    bananaRouterBanana2Model: stringValue(body.bananaRouterBanana2Model) || stringValue(auth.bananaRouterBanana2Model) || envValue('BANANA_ROUTER_BANANA2_MODEL') || 'gemini-3.1-flash-image-preview',
    bananaRouterBanana2ProModel: stringValue(body.bananaRouterBanana2ProModel) || stringValue(auth.bananaRouterBanana2ProModel) || envValue('BANANA_ROUTER_BANANA2_PRO_MODEL') || 'gemini-3-pro-image-preview',
    mtuoApiKey: stringValue(body.mtuoApiKey) || stringValue(auth.mtuoApiKey) || envValue('MTUO_API_KEY'),
  };
}

function normalizeStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(stringValue).filter(Boolean);
  const text = stringValue(value);
  if (!text) return [];
  return text.split(/[、,，]/).map(item => item.trim()).filter(Boolean);
}

type PromptValue = string | string[];

interface ProductRetakePromptConfig {
  prompts: Record<string, PromptValue>;
  options: Record<string, Record<string, string>>;
}

type PromptOptionConfig = ProductRetakePromptConfig['options'];

const PROMPT_OPTION_GROUPS = [
  { key: 'productStyle', label: '款式' },
  { key: 'material', label: '面料材质' },
  { key: 'photoStyle', label: '拍摄风格' },
  { key: 'shootingAngle', label: '拍摄角度' },
  { key: 'shotDistance', label: '景别距离' },
  { key: 'wrinkleLevel', label: '褶皱度' },
] as const;

/** 极简 MD 段式协议：每个专业选项组并入对应的 <段落> 而非独立追加块。 */
const OPTION_GROUP_TO_SECTION: Record<string, string> = {
  productStyle: '画面主体',
  wrinkleLevel: '画面主体',
  photoStyle: '环境与光影',
  shootingAngle: '镜头与构图',
  shotDistance: '镜头与构图',
  material: '风格与材质',
};
const DEFAULT_OPTION_SECTION = '风格与材质';

function promptValueToText(value: PromptValue | undefined, promptKey: string): string {
  const text = Array.isArray(value) ? value.join('\n') : stringValue(value);
  if (!text) throw new Error(`PROMPT_FILE_NOT_FOUND:${promptKey}`);
  return text.trim();
}

function readProductRetakePromptConfig(): ProductRetakePromptConfig {
  return readJsonConfigFile<ProductRetakePromptConfig>('product_retake.prompts.json');
}

function normalizePromptOptionKeys(body: TaskSubmitBody): Record<string, string[]> {
  const rawOptionKeys = body.optionKeys || body.option_keys || {};
  const fromOptionKeys = (name: string) => normalizeStringList(rawOptionKeys[name]);
  return {
    productStyle: fromOptionKeys('productStyle').concat(normalizeStringList(body.productStyle || body.product_style)),
    material: fromOptionKeys('material').concat(normalizeStringList(body.material)),
    photoStyle: fromOptionKeys('photoStyle').concat(normalizeStringList(body.photoStyle || body.photo_style)),
    shootingAngle: fromOptionKeys('shootingAngle').concat(normalizeStringList(body.shootingAngle || body.shooting_angle)),
    shotDistance: fromOptionKeys('shotDistance').concat(normalizeStringList(body.shotDistance || body.shot_distance)),
    wrinkleLevel: fromOptionKeys('wrinkleLevel').concat(normalizeStringList(body.wrinkleLevel || body.wrinkle_level)),
  };
}

function hasPromptOptionSelection(optionKeys: Record<string, string[]>): boolean {
  return Object.values(optionKeys).some(keys => keys.length > 0);
}

interface PromptSection {
  header: string;
  lines: string[];
}

/** 把段式提示词拆成 <段头> + 段内行；段头之前的内容归入 preamble（正常为空）。 */
function parsePromptSections(prompt: string): { preamble: string[]; sections: PromptSection[] } {
  const preamble: string[] = [];
  const sections: PromptSection[] = [];
  let current: PromptSection | null = null;
  for (const rawLine of prompt.split('\n')) {
    const headerMatch = rawLine.trim().match(/^<(.+)>$/);
    if (headerMatch) {
      current = { header: headerMatch[1].trim(), lines: [] };
      sections.push(current);
      continue;
    }
    if (current) current.lines.push(rawLine);
    else preamble.push(rawLine);
  }
  return { preamble, sections };
}

function serializePromptSections(preamble: string[], sections: PromptSection[]): string {
  const blocks: string[] = [];
  const preambleText = preamble.join('\n').trim();
  if (preambleText) blocks.push(preambleText);
  for (const section of sections) {
    const body = section.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    blocks.push(body ? `<${section.header}>\n${body}` : `<${section.header}>`);
  }
  return blocks.join('\n\n');
}

/** 将选中的专业选项文案并入对应 <段落>，缺失段落则补到末尾。 */
function mergeOptionsIntoSections(base: string, optionConfig: PromptOptionConfig, optionKeys: Record<string, string[]>): string {
  const { preamble, sections } = parsePromptSections(base);
  const sectionByHeader = new Map(sections.map(section => [section.header, section]));
  for (const { key } of PROMPT_OPTION_GROUPS) {
    const selected = Array.from(new Set(optionKeys[key] || []));
    if (selected.length === 0) continue;
    const group = optionConfig[key] || {};
    const targetHeader = OPTION_GROUP_TO_SECTION[key] || DEFAULT_OPTION_SECTION;
    let section = sectionByHeader.get(targetHeader);
    if (!section) {
      section = { header: targetHeader, lines: [] };
      sections.push(section);
      sectionByHeader.set(targetHeader, section);
    }
    for (const optionKey of selected) {
      const text = stringValue(group[optionKey]);
      if (text) section.lines.push(text);
    }
  }
  return serializePromptSections(preamble, sections);
}

function resolvePromptOverride(body: TaskSubmitBody): string {
  return stringValue(body.prompt) || stringValue(body.fixedPrompt) || stringValue(body.fixed_prompt);
}

function buildPrompt(body: TaskSubmitBody): string {
  const override = resolvePromptOverride(body);
  if (override) return override;
  const taskType = normalizeTaskType(body);
  if (taskType !== 'product_retake') readPromptForTaskType(taskType);
  const promptKey = normalizePromptKey(body);
  const promptConfig = readProductRetakePromptConfig();
  const basePrompt = promptValueToText(promptConfig.prompts[promptKey] || promptConfig.prompts[`${DEFAULT_TASK_TYPE}.simple`], promptKey);
  const optionConfig = promptConfig.options || {};
  const optionKeys = normalizePromptOptionKeys(body);
  if (promptKey !== 'product_retake.pro' && !hasPromptOptionSelection(optionKeys)) return basePrompt;
  return mergeOptionsIntoSections(basePrompt, optionConfig, optionKeys);
}

/** 提示词预览：复用 buildPrompt 的拼装逻辑（不需要图片/Key），供前端 /api/prompts/build 调用。 */
export function buildPromptPreview(rawBody: unknown): { prompt: string } {
  const body = expandFlatFormBody(rawBody);
  return { prompt: buildPrompt(body) };
}

async function runGenerationTask(taskId: string, body: TaskSubmitBody) {
  const task = taskMap.get(taskId);
  if (!task) return;
  task.status = 'processing';
  task.progress = 20;
  task.updatedAt = Date.now();

  try {
    resolveResolution(body.aspectRatio || body.aspect_ratio, body.resolution);
    const images = normalizeImages(body.images);
    const prompt = buildPrompt(body);
    task.prompt = prompt;
    const parts = buildContentPartsFromPrompt(images, prompt);
    task.progress = 45;
    task.updatedAt = Date.now();
    const result = await generateContentFromParts(
      resolveAuth(body),
      parts,
      normalizeAspectRatio(body),
      normalizeImageSizeValue(body),
      normalizeTaskModel(body),
      normalizeOutputFormat(body),
    );
    const memoryResults = await buildMemoryImageResults(taskId, result);

    task.status = 'success';
    task.progress = 100;
    task.result = result;
    task.memoryResults = memoryResults;
    task.usage = result.usage;
    task.apiLog = result.apiLog;
    task.updatedAt = Date.now();
  } catch (error) {
    logTaskError(taskId, 'generation task failed.', error);
    task.status = 'failed';
    task.progress = 100;
    const message = error instanceof Error ? error.message : String(error);
    task.errorCode = mapErrorCode(message);
    task.error = cleanErrorMessage(message);
    task.apiLog = (error as { apiLog?: EmbeddedApiLog } | null)?.apiLog;
    task.updatedAt = Date.now();
  }
}

function extensionFromMimeType(mimeType: string): string {
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  return 'png';
}

async function normalizeGeneratedImageBase64(imageBase64: string, mimeType: string): Promise<{ base64: string; mimeType: string }> {
  if (imageBase64.startsWith('data:')) {
    const match = imageBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
    if (match) return { mimeType: match[1], base64: match[2] };
  }

  if (mimeType === 'image/url' || /^https?:\/\//i.test(imageBase64)) {
    const response = await fetch(imageBase64);
    if (!response.ok) throw new Error(`GENERATION_FAILED:Failed to fetch generated image (${response.status})`);
    const arrayBuffer = await response.arrayBuffer();
    const responseMimeType = response.headers.get('content-type')?.split(';')[0] || 'image/png';
    return { mimeType: responseMimeType, base64: Buffer.from(arrayBuffer).toString('base64') };
  }

  return { base64: imageBase64, mimeType };
}

async function buildMemoryImageResult(taskId: string, item: { imageBase64: string; mimeType: string; outputIndex?: number }): Promise<MemoryImageResult> {
  const normalized = await normalizeGeneratedImageBase64(item.imageBase64, item.mimeType);
  const sizeBytes = Buffer.byteLength(normalized.base64.replace(/\s/g, ''), 'base64');
  const dimensions = parseImageDimensionsFromBase64(normalized.base64, normalized.mimeType);
  const extension = extensionFromMimeType(normalized.mimeType);
  const outputIndex = item.outputIndex || 1;
  return {
    mimeType: normalized.mimeType,
    fileName: `${taskId}-${outputIndex}.${extension}`,
    base64: normalized.base64,
    width: dimensions?.width,
    height: dimensions?.height,
    sizeBytes,
  };
}

async function buildMemoryImageResults(taskId: string, result: GenerationResult): Promise<MemoryImageResult[]> {
  const resultItems = result.results?.length
    ? result.results
    : [{ imageBase64: result.imageBase64, mimeType: result.mimeType, outputIndex: 1 }];
  return Promise.all(resultItems.map(item => buildMemoryImageResult(taskId, item)));
}

function mapErrorCode(message: string): string {
  if (message.includes('API_KEY_MISSING')) return 'API_KEY_MISSING';
  if (message.includes('INVALID_IMAGE_FILE')) return 'INVALID_IMAGE_FILE';
  if (message.includes('UNSUPPORTED_RESOLUTION') || message.includes('RESOLUTION_ASPECT_RATIO_MISMATCH')) return 'UNSUPPORTED_RESOLUTION';
  if (message.includes('TASK_TYPE_PROMPT_NOT_FOUND')) return 'TASK_TYPE_PROMPT_NOT_FOUND';
  if (message.includes('PROMPT_FILE_NOT_FOUND') || message.includes('PROMPT_FILE_INVALID_JSON')) return 'PROMPT_CONFIG_ERROR';
  return 'GENERATION_FAILED';
}

function cleanErrorMessage(message: string): string {
  if (message.includes('API_KEY_MISSING')) return 'API Key is missing';
  if (message.includes('INVALID_IMAGE_FILE:')) return message.split('INVALID_IMAGE_FILE:')[1] || 'Invalid image file';
  if (message.includes('UNSUPPORTED_RESOLUTION')) return 'Unsupported resolution';
  if (message.includes('RESOLUTION_ASPECT_RATIO_MISMATCH')) return 'Resolution does not match aspectRatio';
  if (message.includes('TASK_TYPE_PROMPT_NOT_FOUND')) return 'Task type prompt not found';
  if (message.includes('PROMPT_FILE_NOT_FOUND')) return 'Prompt config file not found';
  if (message.includes('PROMPT_FILE_INVALID_JSON')) return 'Prompt option config is invalid JSON';
  if (message.includes('GENERATION_FAILED:')) return message.split('GENERATION_FAILED:')[1] || 'Image generation failed';
  return message;
}

function buildUsage(task: StoredTask): ToolboxUsage[] | null {
  const usage = task.usage;
  if (!usage) return null;
  return [{
    channel: task.apiLog?.url || null,
    model: task.model,
    inputTokens: usage.promptTokens || 0,
    outputTokens: usage.completionTokens || 0,
  }];
}

export function submitGenerationTask(rawBody: unknown): { taskId: string; status: TaskStatus } {
  const body = expandFlatFormBody(rawBody);
  validateTaskSubmission(body);
  const taskId = randomUUID();
  taskMap.set(taskId, {
    taskId,
    status: 'pending',
    progress: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    model: normalizeTaskModel(body),
    requestId: normalizeRequestId(body),
    taskType: normalizeTaskType(body),
    promptKey: normalizePromptKey(body),
  });
  setTimeout(() => {
    taskErrorContext.run({ taskId }, () => {
      runGenerationTask(taskId, body).catch(error => {
        const task = taskMap.get(taskId);
        logTaskError(taskId, 'generation task escaped the async runner.', error);
        if (!task) return;
        task.status = 'failed';
        task.progress = 100;
        const message = error instanceof Error ? error.message : String(error);
        task.errorCode = mapErrorCode(message);
        task.error = cleanErrorMessage(message);
        task.apiLog = (error as { apiLog?: EmbeddedApiLog } | null)?.apiLog;
        task.updatedAt = Date.now();
      });
    });
  }, 0);
  return { taskId, status: 'pending' };
}

function validateTaskSubmission(body: TaskSubmitBody) {
  resolveResolution(body.aspectRatio || body.aspect_ratio, body.resolution);
  buildPrompt(body);
  normalizeImages(body.images);
  resolveAuth(body);
}

export function queryGenerationTask(taskId: string): TaskQueryResponse | null {
  const task = taskMap.get(taskId);
  if (!task) return null;

  if (task.status === 'success' && task.memoryResults?.length) {
    return {
      taskId,
      status: 'success',
      progress: task.progress,
      result: task.memoryResults[0],
      results: task.memoryResults,
      images: task.memoryResults.map(item => `data:${item.mimeType};base64,${item.base64}`),
      usages: buildUsage(task),
      apiLog: task.apiLog || null,
      promptKey: task.promptKey,
      prompt: task.prompt || null,
    };
  }

  if (task.status === 'failed') {
    return {
      taskId,
      status: 'failed',
      progress: task.progress,
      images: null,
      usages: null,
      apiLog: task.apiLog || null,
      promptKey: task.promptKey,
      prompt: task.prompt || null,
      error: { code: task.errorCode || 'GENERATION_FAILED', message: task.error || 'Image generation failed' },
    };
  }

  return { taskId, status: task.status, progress: task.progress, images: null, usages: null, apiLog: null, promptKey: task.promptKey, prompt: task.prompt || null };
}