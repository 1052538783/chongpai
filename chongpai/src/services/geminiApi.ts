/**
 * geminiApi.ts - Gemini API 服务层
 * 调用 API 并返回结果 + 嵌入式日志数据
 */

import type { Banana2Provider, EmbeddedApiLog, GenerationModel, GptImage2Channel, GptImage2Provider, OutputFormat } from './database';
import { parseImageDimensionsFromBase64 } from './imageDimensions';

interface InlineData {
  mimeType: string;
  data: string;
  sourceWidth?: number;
  sourceHeight?: number;
}

export interface ContentPart {
  text?: string;
  inlineData?: InlineData;
}

export interface GenerationResult {
  imageBase64: string;
  mimeType: string;
  results?: Array<{ imageBase64: string; mimeType: string; outputIndex: number }>;
  text?: string;
  usage?: { promptTokens: number; completionTokens: number; };
  /** 本次 API 调用的日志快照（用于持久化存储） */
  apiLog: EmbeddedApiLog;
}

export interface ModelAuth {
  apiKey: string;
  gptImage2Channel?: GptImage2Channel;
  gptImage2Provider?: GptImage2Provider;
  banana2Provider?: Banana2Provider;
  bananaRouterApiKey?: string;
  bananaRouter1kApiKey?: string;
  bananaRouterBanana2Model?: string;
  bananaRouterBanana2ProModel?: string;
  mtuoApiKey?: string;
}

/**
 * 携带上游调用日志的错误类型。
 * 取代此前在 Error 上 `(err as any).apiLog = ...` 的弱类型挂载方式，
 * 让 getErrorApiLog / wrapErrorWithLog 可以用 instanceof 安全识别。
 */
class ApiCallError extends Error {
  readonly apiLog: EmbeddedApiLog;
  constructor(apiLog: EmbeddedApiLog, message?: string) {
    super(message || apiLog.error || 'API 调用失败');
    this.name = 'ApiCallError';
    this.apiLog = apiLog;
  }
}

const IS_SERVER_RUNTIME = typeof window === 'undefined';
const APIYI_PROXY_ENDPOINT = IS_SERVER_RUNTIME ? (process.env.APIYI_BASE_URL || 'https://api.apiyi.com') : '/api/apiyi';
const BANANA_ROUTER_PROXY_ENDPOINT = IS_SERVER_RUNTIME ? (process.env.BANANA_ROUTER_BASE_URL || 'https://api.bananarouter.com') : '/api/bananarouter';
const MTUO_PROXY_ENDPOINT = IS_SERVER_RUNTIME ? (process.env.MTUO_BASE_URL || 'https://api.mtuo.ai') : '/api/mtuo';
const APIYI_BANANA2_MODEL = 'gemini-3.1-flash-image';
const APIYI_BANANA2_PRO_MODEL = 'gemini-3-pro-image';
const DEFAULT_BANANA_ROUTER_BANANA2_MODEL = 'gemini-3.1-flash-image-preview';
const DEFAULT_BANANA_ROUTER_BANANA2_PRO_MODEL = 'gemini-3-pro-image-preview';
const BANANA2_APIYI_ENDPOINT = `${APIYI_PROXY_ENDPOINT}/v1beta/models/${APIYI_BANANA2_MODEL}:generateContent`;
const BANANA2_PRO_APIYI_ENDPOINT = `${APIYI_PROXY_ENDPOINT}/v1beta/models/${APIYI_BANANA2_PRO_MODEL}:generateContent`;
const GPT_IMAGE_2_GENERATIONS_ENDPOINT = `${APIYI_PROXY_ENDPOINT}/v1/images/generations`;
const GPT_IMAGE_2_EDITS_ENDPOINT = `${APIYI_PROXY_ENDPOINT}/v1/images/edits`;
const BANANA_ROUTER_GPT_IMAGE_2_MODEL = 'gpt-image-2';
const BANANA_ROUTER_GPT_IMAGE_2_GENERATIONS_ENDPOINT = `${BANANA_ROUTER_PROXY_ENDPOINT}/v1/images/generations`;
const BANANA_ROUTER_GPT_IMAGE_2_EDITS_ENDPOINT = `${BANANA_ROUTER_PROXY_ENDPOINT}/v1/images/edits`;
const MTUO_GPT_IMAGE_2_MODEL = 'gpt-image-2';
const MTUO_GPT_IMAGE_2_GENERATIONS_ENDPOINT = `${MTUO_PROXY_ENDPOINT}/v1/images/generations`;
const MTUO_GPT_IMAGE_2_EDITS_ENDPOINT = `${MTUO_PROXY_ENDPOINT}/v1/images/edits`;
const GPT_IMAGE_2_QUALITY = 'medium';
const GPT_IMAGE_2_VIP_MAX_ATTEMPTS = 3;
const GPT_IMAGE_2_VIP_RETRY_BASE_DELAY = 2000;
const GPT_IMAGE_2_MODEL_BY_CHANNEL: Record<GptImage2Channel, string> = {
  all: 'gpt-image-2-all',
  vip: 'gpt-image-2-vip',
};

const GPT_IMAGE_2_VIP_SIZE_MAP: Record<string, Record<string, string>> = {
  '1K': {
    '1:1': '1536x1536',
    '2:3': '1024x1536',
    '3:2': '1536x1024',
    '3:4': '1152x1536',
    '4:3': '1536x1152',
    '4:5': '1232x1536',
    '5:4': '1536x1232',
    '9:16': '864x1536',
    '16:9': '1536x864',
  },
  '2K': {
    '1:1': '2048x2048',
    '2:3': '1360x2048',
    '3:2': '2048x1360',
    '3:4': '1536x2048',
    '4:3': '2048x1536',
    '4:5': '1632x2048',
    '5:4': '2048x1632',
    '9:16': '1152x2048',
    '16:9': '2048x1152',
    '21:9': '2048x864',
  },
  '4K': {
    '1:1': '2880x2880',
    '2:3': '2336x3520',
    '3:2': '3520x2336',
    '3:4': '2480x3312',
    '4:3': '3312x2480',
    '4:5': '2560x3216',
    '5:4': '3216x2560',
    '9:16': '2160x3840',
    '16:9': '3840x2160',
    '21:9': '3840x1632',
  },
};

const GPT_IMAGE_2_LIMITS = {
  maxEdge: 3840,
  minPixels: 655_360,
  maxPixels: 8_294_400,
  maxRatio: 3,
  multiple: 16,
} as const;

const SMART_TIER_TARGET_PIXELS: Record<string, number> = {
  '1K': 1_638_400,
  '2K': 4_194_304,
  '4K': 8_294_400,
};

interface SmartSizeResult {
  size: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  tier: string;
  warnings: string[];
}

interface ResolvedGptSize {
  size: string;
  aspectRatioMode: 'smart' | 'fixed';
  requestedSmartSize?: string;
  actualFallbackSize?: string;
  sourceImageSize?: string;
  sizeWarnings?: string[];
}

function floorToMultiple(value: number, multiple: number): number {
  return Math.max(multiple, Math.floor(value / multiple) * multiple);
}

function ceilToMultiple(value: number, multiple: number): number {
  return Math.max(multiple, Math.ceil(value / multiple) * multiple);
}

function normalizeGptImage2Size(width: number, height: number): { width: number; height: number; warnings: string[] } {
  const limits = GPT_IMAGE_2_LIMITS;
  const warnings: string[] = [];
  let nextWidth = width;
  let nextHeight = height;

  const ensureRatio = () => {
    const longEdge = Math.max(nextWidth, nextHeight);
    const shortEdge = Math.min(nextWidth, nextHeight);
    if (longEdge / shortEdge <= limits.maxRatio) return;
    const requiredShortEdge = ceilToMultiple(longEdge / limits.maxRatio, limits.multiple);
    if (nextWidth >= nextHeight) nextHeight = requiredShortEdge;
    else nextWidth = requiredShortEdge;
    warnings.push('原图比例超过 3:1，已使用最小画布补边到 GPT-image-2 合法比例');
  };

  const scaleDownByMaxEdge = () => {
    const maxEdge = Math.max(nextWidth, nextHeight);
    if (maxEdge <= limits.maxEdge) return;
    const scale = limits.maxEdge / maxEdge;
    nextWidth *= scale;
    nextHeight *= scale;
    warnings.push('最大边超过 3840px，已等比缩小');
  };

  const scaleDownByPixels = () => {
    const pixels = nextWidth * nextHeight;
    if (pixels <= limits.maxPixels) return;
    const scale = Math.sqrt(limits.maxPixels / pixels);
    nextWidth *= scale;
    nextHeight *= scale;
    warnings.push('总像素超过 GPT-image-2 上限，已等比缩小');
  };

  const scaleUpByPixels = () => {
    const pixels = nextWidth * nextHeight;
    if (pixels >= limits.minPixels) return;
    const scale = Math.sqrt(limits.minPixels / pixels);
    nextWidth *= scale;
    nextHeight *= scale;
    warnings.push('总像素低于 GPT-image-2 下限，已等比放大');
  };

  ensureRatio();
  scaleUpByPixels();
  scaleDownByMaxEdge();
  scaleDownByPixels();

  nextWidth = floorToMultiple(nextWidth, limits.multiple);
  nextHeight = floorToMultiple(nextHeight, limits.multiple);

  ensureRatio();
  scaleUpByPixels();
  scaleDownByMaxEdge();
  scaleDownByPixels();

  nextWidth = floorToMultiple(nextWidth, limits.multiple);
  nextHeight = floorToMultiple(nextHeight, limits.multiple);

  return { width: nextWidth, height: nextHeight, warnings };
}

function computeGptImage2SmartSize(sourceWidth: number, sourceHeight: number, tier: string): SmartSizeResult {
  const normalizedTier = normalizeImageSize(tier);
  const base = normalizeGptImage2Size(sourceWidth, sourceHeight);
  const targetPixels = SMART_TIER_TARGET_PIXELS[normalizedTier] || SMART_TIER_TARGET_PIXELS['2K'];
  const scale = Math.sqrt(targetPixels / (base.width * base.height));
  const target = normalizeGptImage2Size(base.width * scale, base.height * scale);
  return {
    size: `${target.width}x${target.height}`,
    width: target.width,
    height: target.height,
    sourceWidth,
    sourceHeight,
    tier: normalizedTier,
    warnings: [...base.warnings, ...target.warnings],
  };
}

function parseSize(value: string): { width: number; height: number } {
  const [width, height] = value.split('x').map(Number);
  return { width, height };
}

function findNearestFixedSize(size: string, imageSize: string): string {
  const ideal = parseSize(size);
  const idealRatio = ideal.width / ideal.height;
  const idealPixels = ideal.width * ideal.height;
  const candidates = Object.values(GPT_IMAGE_2_VIP_SIZE_MAP[normalizeImageSize(imageSize)] || GPT_IMAGE_2_VIP_SIZE_MAP['2K']);
  return candidates.reduce((best, candidate) => {
    const current = parseSize(candidate);
    const bestSize = parseSize(best);
    const currentScore = Math.abs((current.width / current.height) - idealRatio) * 10_000_000 + Math.abs((current.width * current.height) - idealPixels);
    const bestScore = Math.abs((bestSize.width / bestSize.height) - idealRatio) * 10_000_000 + Math.abs((bestSize.width * bestSize.height) - idealPixels);
    return currentScore < bestScore ? candidate : best;
  }, candidates[0]);
}

function isSmartAspectRatio(aspectRatio: string): boolean {
  return aspectRatio === 'smart';
}

function resolveGptImage2RequestSize(aspectRatio: string, imageSize: string, images: InlineData[], useFixedFallback: boolean): ResolvedGptSize {
  if (!isSmartAspectRatio(aspectRatio)) {
    return { size: resolveGptImage2VipSize(aspectRatio, imageSize), aspectRatioMode: 'fixed' };
  }
  const primaryImage = images[0];
  const parsedDimensions = primaryImage && (!primaryImage.sourceWidth || !primaryImage.sourceHeight) ? parseImageDimensionsFromBase64(primaryImage.data, primaryImage.mimeType) : undefined;
  const sourceWidth = primaryImage?.sourceWidth || parsedDimensions?.width;
  const sourceHeight = primaryImage?.sourceHeight || parsedDimensions?.height;
  if (!sourceWidth || !sourceHeight) {
    throw new Error('请先上传参考图，智能比例会跟随第一张参考图画幅。');
  }
  const smartSize = computeGptImage2SmartSize(sourceWidth, sourceHeight, imageSize);
  const actualSize = useFixedFallback ? findNearestFixedSize(smartSize.size, imageSize) : smartSize.size;
  return {
    size: actualSize,
    aspectRatioMode: 'smart',
    requestedSmartSize: smartSize.size,
    actualFallbackSize: useFixedFallback && actualSize !== smartSize.size ? actualSize : undefined,
    sourceImageSize: `${smartSize.sourceWidth}x${smartSize.sourceHeight}`,
    sizeWarnings: smartSize.warnings,
  };
}

/**
 * 对请求/响应体做 base64 脱敏（只脱敏 data 字段）
 */
function sanitizeForStorage(obj: unknown, parentKey?: string): unknown {
  if (parentKey && /api[-_]?key|authorization|secret|token|providerSecret/i.test(parentKey)) {
    return '[REDACTED]';
  }
  if (typeof obj === 'string') {
    return sanitizeTextForStorage(obj, parentKey);
  }
  if (Array.isArray(obj)) return obj.map(item => sanitizeForStorage(item));
  if (obj && typeof obj === 'object') {
    const cleaned: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
      cleaned[key] = sanitizeForStorage(val, key);
    }
    return cleaned;
  }
  return obj;
}

function isLikelyBase64(value: string): boolean {
  if (value.length < 500) return false;
  if (value.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/\r\n]+={0,2}$/.test(value);
}

function sanitizeTextForStorage(value: string, parentKey?: string): string {
  const dataUrlMatch = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
  if (dataUrlMatch) {
    return `[DATA_URL_IMAGE mime=${dataUrlMatch[1]} length=${dataUrlMatch[2].length}]`;
  }

  let redacted = value.replace(/data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]{500,})/g, (_match, mimeType: string, data: string) => (
    `[DATA_URL_IMAGE mime=${mimeType} length=${data.length}]`
  ));

  if (isLikelyBase64(redacted) || ((parentKey === 'data' || parentKey === 'b64_json' || parentKey === 'image' || parentKey === 'image_url') && isLikelyBase64(redacted))) {
    return `[BASE64_IMAGE length=${redacted.length}]`;
  }

  redacted = redacted.replace(/"([A-Za-z0-9+/\r\n]{800,}={0,2})"/g, (_match, data: string) => (
    isLikelyBase64(data) ? `"[BASE64_IMAGE length=${data.length}]"` : `"${data}"`
  ));

  if (redacted.length > 20000) {
    return `${redacted.slice(0, 20000)}\n...[truncated ${redacted.length - 20000} chars]`;
  }

  return redacted;
}

function sanitizeResponseTextForStorage(value: string): string {
  try {
    const parsed = JSON.parse(value);
    return JSON.stringify(sanitizeForStorage(parsed), null, 2);
  } catch {
    return sanitizeTextForStorage(value);
  }
}

function tryParseJson(text: string): any | null {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function normalizeApiErrorMessage(status: number, responseText: string): string {
  const data = tryParseJson(responseText);
  const rawMessage = data?.error?.message || data?.localized_message || responseText;
  const code = data?.error?.code || data?.code;
  const type = data?.error?.type || data?.type;
  const violations = Array.isArray(data?.error?.metadata?.raw_response?.safety_violations)
    ? data.error.metadata.raw_response.safety_violations.join(', ')
    : '';
  const normalized = `${rawMessage} ${code || ''} ${type || ''} ${violations}`.toLowerCase();

  if (normalized.includes('safety') || normalized.includes('rejected by the safety system')) {
    return '请求被模型安全策略拒绝。已为后续请求加入更明确的电商产品摄影安全边界；如果仍失败，请更换模特参考图或减少人物相关描述后重试。';
  }

  if (status === 401 || status === 403) {
    return 'API Key 无效、余额不足或当前模型无调用权限，请检查设置中的 API Key 与上游账户权限。';
  }

  if (status === 429) {
    return '请求过于频繁或触发上游限流，请稍后重试。';
  }

  const compactMessage = String(rawMessage).replace(/\s+/g, ' ').trim();
  return `API 请求失败 (${status}): ${compactMessage.substring(0, 300)}`;
}

function resolveGptImage2VipSize(aspectRatio: string, imageSize: string): string {
  const normalizedSize = normalizeImageSize(imageSize);
  const size = GPT_IMAGE_2_VIP_SIZE_MAP[normalizedSize]?.[aspectRatio];
  if (!size) throw new Error('1K 暂不支持 21:9，请切换到 2K 或 4K。');
  return size;
}

function stripDataUrl(value: string): { base64: string; mimeType: string } {
  const match = value.match(/^data:([^;]+);base64,(.*)$/);
  if (!match) return { base64: value, mimeType: 'image/png' };
  return { mimeType: match[1], base64: match[2] };
}

function inlineDataToFile(image: InlineData, index: number): File {
  const binary = atob(image.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const extension = image.mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  return new File([bytes], `reference-${index + 1}.${extension}`, { type: image.mimeType });
}

function collectPromptAndImages(parts: ContentPart[]): { prompt: string; images: InlineData[] } {
  const promptSegments: string[] = [];
  const images: InlineData[] = [];

  for (const part of parts) {
    if (part.text) promptSegments.push(part.text);
    if (part.inlineData) images.push(part.inlineData);
  }

  return { prompt: promptSegments.join('\n\n'), images: images.slice(0, 16) };
}

interface RetryAttemptLog {
  attempt: number;
  statusCode: number | null;
  durationMs: number;
  requestId?: string;
  error?: string;
  retryAfterMs?: number;
}

function imageFileLog(image: InlineData, index: number, fieldName: string) {
  const extension = image.mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
  return {
    fieldName,
    fileName: `reference-${index + 1}.${extension}`,
    mimeType: image.mimeType,
    base64: image.data,
  };
}

function formatJsonRequestBodyForLog(body: unknown): string {
  return JSON.stringify(sanitizeForStorage(body), null, 2);
}

function formatMultipartRequestBodyForLog(fields: Record<string, string | number | undefined>, images: InlineData[], fieldName: string): string {
  return JSON.stringify(sanitizeForStorage({
    __bodyType: 'multipart/form-data',
    fields: Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
    files: images.map((image, index) => imageFileLog(image, index, fieldName)),
  }), null, 2);
}

function formatCallMetadataForLog(metadata: Record<string, unknown>, retryHistory?: RetryAttemptLog[]): string {
  return JSON.stringify(sanitizeForStorage({
    ...metadata,
    retry: retryHistory ? { maxAttempts: GPT_IMAGE_2_VIP_MAX_ATTEMPTS, attempts: retryHistory } : undefined,
  }), null, 2);
}

function resolveApiYiKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? auth : auth.apiKey;
}

function resolveGptImage2Channel(auth: string | ModelAuth): GptImage2Channel {
  return typeof auth === 'string' ? 'vip' : auth.gptImage2Channel === 'all' ? 'all' : 'vip';
}

function resolveGptImage2Provider(auth: string | ModelAuth): GptImage2Provider {
  return typeof auth === 'string' ? 'apiyi' : auth.gptImage2Provider === 'apiyi' ? 'apiyi' : 'bananarouter';
}

function resolveBananaRouterKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? '' : auth.bananaRouterApiKey || '';
}

function resolveBananaRouter1kKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? '' : auth.bananaRouter1kApiKey || auth.bananaRouterApiKey || '';
}

function getErrorApiLog(error: unknown): EmbeddedApiLog | undefined {
  return error instanceof ApiCallError ? error.apiLog : undefined;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function buildFallbackApiLog(
  primaryProvider: string,
  fallbackProvider: string,
  primaryError: unknown,
  fallbackLog: EmbeddedApiLog,
): EmbeddedApiLog {
  const primaryLog = getErrorApiLog(primaryError);
  const primaryMessage = getErrorMessage(primaryError);
  return {
    url: `${primaryLog?.url || primaryProvider} -> ${fallbackLog.url}`,
    method: fallbackLog.method,
    requestBody: JSON.stringify(sanitizeForStorage({
      __logType: 'fallback-attempt-trace',
      note: '这不是单次 HTTP 请求体，而是按真实发生顺序记录的兜底调用轨迹。每个 attempt.requestBody 才是对应上游请求的真实 body 或 multipart 字段。',
      fallback: {
        primaryProvider,
        fallbackProvider,
        reason: primaryMessage,
      },
      primaryAttempt: primaryLog ? {
        url: primaryLog.url,
        method: primaryLog.method,
        statusCode: primaryLog.statusCode,
        durationMs: primaryLog.durationMs,
        success: primaryLog.success,
        error: primaryLog.error,
        requestBody: primaryLog.requestBody,
      } : { error: primaryMessage },
      fallbackAttempt: {
        url: fallbackLog.url,
        method: fallbackLog.method,
        statusCode: fallbackLog.statusCode,
        durationMs: fallbackLog.durationMs,
        success: fallbackLog.success,
        error: fallbackLog.error,
        requestBody: fallbackLog.requestBody,
      },
    }), null, 2),
    metadata: JSON.stringify(sanitizeForStorage({
      logType: 'fallback-attempt-trace',
      primaryProvider,
      fallbackProvider,
    }), null, 2),
    statusCode: fallbackLog.statusCode,
    responseBody: JSON.stringify(sanitizeForStorage({
      primaryAttempt: primaryLog ? {
        statusCode: primaryLog.statusCode,
        responseBody: primaryLog.responseBody,
        error: primaryLog.error,
      } : { error: primaryMessage },
      fallbackAttempt: {
        statusCode: fallbackLog.statusCode,
        responseBody: fallbackLog.responseBody,
        error: fallbackLog.error,
      },
    }), null, 2),
    durationMs: (primaryLog?.durationMs || 0) + fallbackLog.durationMs,
    success: fallbackLog.success,
    error: fallbackLog.success
      ? `${primaryProvider} 调用失败，已自动兜底到 ${fallbackProvider} 并生成成功。原始错误：${primaryMessage}`
      : `${primaryProvider} 调用失败后，${fallbackProvider} 兜底也失败：${fallbackLog.error || getErrorMessage(primaryError)}`,
  };
}

function resolveMtuoKey(auth: string | ModelAuth): string {
  return typeof auth === 'string' ? '' : auth.mtuoApiKey || '';
}

function normalizeImageSize(imageSize: string): string {
  return imageSize === '512' ? '1K' : imageSize;
}

function assertSupportedTierRatio(imageSize: string, aspectRatio: string) {
  if (normalizeImageSize(imageSize) === '1K' && aspectRatio === '21:9') {
    throw new Error('1K 暂不支持 21:9，请切换到 2K 或 4K。');
  }
}

function getTimeoutMs(model: GenerationModel, imageSize: string): number {
  const normalizedSize = normalizeImageSize(imageSize);
  if (model === 'banana2' || model === 'banana2pro') {
    if (normalizedSize === '1K') return 180_000;
    if (normalizedSize === '2K') return 300_000;
    return 600_000;
  }
  if (normalizedSize === '1K') return 180_000;
  if (normalizedSize === '2K') return 480_000;
  return 900_000;
}

function isBananaProModel(model: GenerationModel): boolean {
  return model === 'banana2pro';
}

function resolveBananaRequestTarget(auth: string | ModelAuth, model: GenerationModel, preferredProvider?: Banana2Provider): { apiKey: string; endpoint: string; provider: Banana2Provider; upstreamModel: string } {
  const isPro = isBananaProModel(model);
  if (typeof auth === 'string') {
    return {
      apiKey: auth,
      endpoint: isPro ? BANANA2_PRO_APIYI_ENDPOINT : BANANA2_APIYI_ENDPOINT,
      provider: 'apiyi',
      upstreamModel: isPro ? APIYI_BANANA2_PRO_MODEL : APIYI_BANANA2_MODEL,
    };
  }

  const provider = preferredProvider || auth.banana2Provider || 'bananarouter';
  if (provider === 'bananarouter') {
    const fallbackModel = isPro ? DEFAULT_BANANA_ROUTER_BANANA2_PRO_MODEL : DEFAULT_BANANA_ROUTER_BANANA2_MODEL;
    const configuredModel = isPro ? auth.bananaRouterBanana2ProModel : auth.bananaRouterBanana2Model;
    const upstreamModel = (configuredModel || fallbackModel).trim() || fallbackModel;
    return {
      apiKey: auth.bananaRouterApiKey || '',
      endpoint: `${BANANA_ROUTER_PROXY_ENDPOINT}/v1beta/models/${encodeURIComponent(upstreamModel)}:generateContent`,
      provider,
      upstreamModel,
    };
  }

  return {
    apiKey: auth.apiKey,
    endpoint: isPro ? BANANA2_PRO_APIYI_ENDPOINT : BANANA2_APIYI_ENDPOINT,
    provider: 'apiyi',
    upstreamModel: isPro ? APIYI_BANANA2_PRO_MODEL : APIYI_BANANA2_MODEL,
  };
}

function formatToMimeType(outputFormat: OutputFormat): string {
  return outputFormat === 'jpeg' ? 'image/jpeg' : `image/${outputFormat}`;
}

function isOutputFormatUnsupported(responseText: string): boolean {
  return /output[_-]?format|unsupported|unrecognized|unknown parameter|invalid parameter|不支持|未知参数/i.test(responseText);
}

function isRetryableGptImage2VipStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const timestamp = Date.parse(value);
  if (Number.isFinite(timestamp)) return Math.max(0, timestamp - Date.now());
  return null;
}

function getBackoffDelayMs(attempt: number, retryAfterMs?: number | null): number {
  if (retryAfterMs !== null && retryAfterMs !== undefined) return retryAfterMs;
  const exponentialDelay = GPT_IMAGE_2_VIP_RETRY_BASE_DELAY * (2 ** (attempt - 1));
  const jitter = Math.floor(Math.random() * 500);
  return exponentialDelay + jitter;
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function parseGptImage2VipImageResponse(data: any, outputFormat: OutputFormat): Promise<{ imageBase64: string; mimeType: string; results: Array<{ imageBase64: string; mimeType: string; outputIndex: number }>; text?: string }> {
  const imageItems = Array.isArray(data?.data) ? data.data : [];
  const results = imageItems.flatMap((imageData: any, index: number) => {
    if (imageData?.b64_json) {
      const { base64, mimeType } = stripDataUrl(imageData.b64_json);
      return [{ imageBase64: base64, mimeType: mimeType || formatToMimeType(outputFormat), outputIndex: index + 1 }];
    }
    if (imageData?.url) return [{ imageBase64: imageData.url, mimeType: 'image/url', outputIndex: index + 1 }];
    return [];
  });
  if (results.length > 0) {
    return {
      imageBase64: results[0].imageBase64,
      mimeType: results[0].mimeType,
      results,
      text: imageItems.map((item: any) => item?.revised_prompt).filter(Boolean).join('\n\n') || undefined,
    };
  }

  const content = data?.choices?.[0]?.message?.content || data?.output_text;
  const text = typeof content === 'string' ? content : JSON.stringify(content || data || '');
  const dataUrlMatch = text.match(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/);
  if (dataUrlMatch) {
    const { base64, mimeType } = stripDataUrl(dataUrlMatch[0]);
    return { imageBase64: base64, mimeType, results: [{ imageBase64: base64, mimeType, outputIndex: 1 }], text };
  }
  const urlMatch = text.match(/https?:\/\/[^\s)"']+\.(?:png|jpe?g|webp)(?:\?[^\s)"']*)?/i);
  if (urlMatch) {
    return { imageBase64: urlMatch[0], mimeType: 'image/url', results: [{ imageBase64: urlMatch[0], mimeType: 'image/url', outputIndex: 1 }], text };
  }
  throw new Error('API 响应中未找到图片数据');
}

/**
 * 调用 Gemini 生成图片
 * 返回结果图 + 嵌入式 API 日志
 */
export async function generateContentFromParts(
  auth: string | ModelAuth,
  parts: ContentPart[],
  aspectRatio: string = '3:4',
  imageSize: string = '2K',
  model: GenerationModel = 'image2',
  outputFormat: OutputFormat = 'png'
): Promise<GenerationResult> {
  assertSupportedTierRatio(imageSize, aspectRatio);
  if (model === 'image2' || (model as string) === 'gpt-image-2-vip') {
    return generateImage2WithFallback(auth, parts, aspectRatio, imageSize, outputFormat);
  }
  return generateBananaWithFallback(auth, parts, aspectRatio, imageSize, model);
}

async function generateWithBananaModel(
  auth: string | ModelAuth,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  model: GenerationModel,
  preferredProvider?: Banana2Provider,
): Promise<GenerationResult> {
  const banana2Target = resolveBananaRequestTarget(auth, model, preferredProvider);
  if (!banana2Target.apiKey.trim()) {
    throw new Error(banana2Target.provider === 'bananarouter' ? '请先在设置中填写 BananaRouter API Key。' : '请先在设置中填写 APIYI API Key。');
  }

  const requestBody = {
    contents: [{ parts }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      thinkingConfig: {
        thinkingLevel: 'HIGH',
        includeThoughts: true,
      },
      imageConfig: isSmartAspectRatio(aspectRatio) ? { imageSize } : { aspectRatio, imageSize },
    },
  };
  const requestBodyForLog = formatJsonRequestBodyForLog(requestBody);
  const metadataForLog = formatCallMetadataForLog({
    provider: banana2Target.provider,
    upstreamModel: banana2Target.upstreamModel,
    requestBodySource: 'exact-json-body',
  });

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), getTimeoutMs(model, imageSize));

  const startTime = Date.now();

  try {
    const response = await fetch(banana2Target.endpoint, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${banana2Target.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    const durationMs = Date.now() - startTime;

    if (!response.ok) {
      const errorText = await response.text();
      // 构建失败日志
      const apiLog: EmbeddedApiLog = {
        url: banana2Target.endpoint,
        method: 'POST',
        requestBody: requestBodyForLog,
        metadata: metadataForLog,
        statusCode: response.status,
        responseBody: sanitizeResponseTextForStorage(errorText),
        durationMs,
        success: false,
        error: `HTTP ${response.status}: ${errorText.substring(0, 200)}`,
      };
      throw new ApiCallError(apiLog, `API 请求失败 (${response.status}): ${errorText}`);
    }

    const data = await response.json();


    if (data.error) {
      const apiLog: EmbeddedApiLog = {
        url: banana2Target.endpoint,
        method: 'POST',
        requestBody: requestBodyForLog,
        metadata: metadataForLog,
        statusCode: response.status,
        responseBody: JSON.stringify(sanitizeForStorage(data), null, 2),
        durationMs,
        success: false,
        error: `API Error (${data.error.code}): ${data.error.message}`,
      };
      throw new ApiCallError(apiLog, `API 错误 (${data.error.code}): ${data.error.message}`);
    }

    if (!data.candidates || data.candidates.length === 0) {
      throw new Error('API 未返回任何结果');
    }

    const candidate = data.candidates[0];
    let imageBase64 = '';
    let mimeType = 'image/png';
    let text = '';

    for (const part of candidate.content.parts) {
      if (part.thought) continue;
      if (part.inlineData) {
        imageBase64 = part.inlineData.data;
        mimeType = part.inlineData.mimeType;
      } else if (part.text) {
        text += part.text;
      }
    }

    if (!imageBase64) throw new Error('API 响应中未找到图片数据');

    // 构建成功日志
    const apiLog: EmbeddedApiLog = {
      url: banana2Target.endpoint,
      method: 'POST',
      requestBody: requestBodyForLog,
      metadata: metadataForLog,
      statusCode: response.status,
      responseBody: JSON.stringify(sanitizeForStorage(data), null, 2),
      durationMs,
      success: true,
    };

    return {
      imageBase64,
      mimeType,
      text: text || undefined,
      usage: data.usageMetadata ? {
        promptTokens: data.usageMetadata.promptTokenCount,
        completionTokens: data.usageMetadata.candidatesTokenCount,
      } : undefined,
      apiLog,
    };
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(`请求超时（${Math.round(getTimeoutMs(model, imageSize) / 1000)}秒），请检查网络连接或稍后重试`);
    }
    throw error;
  }
}

async function generateBananaWithFallback(
  auth: string | ModelAuth,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  model: GenerationModel,
): Promise<GenerationResult> {
  const preferredProvider = typeof auth === 'string' ? 'apiyi' : auth.banana2Provider || 'bananarouter';
  const providerOrder: Banana2Provider[] = preferredProvider === 'apiyi' ? ['apiyi', 'bananarouter'] : ['bananarouter', 'apiyi'];
  const attempts = providerOrder.filter((provider, index, providers) => providers.indexOf(provider) === index);

  let lastError: unknown;
  let chainedLog: EmbeddedApiLog | undefined;
  let chainedLabel = '';

  for (let i = 0; i < attempts.length; i += 1) {
    const provider = attempts[i];
    const label = `${provider === 'bananarouter' ? 'BananaRouter' : 'API易'} ${model === 'banana2pro' ? 'Nano Banana Pro' : 'Nano Banana 2'}`;
    try {
      const result = await generateWithBananaModel(auth, parts, aspectRatio, imageSize, model, provider);
      if (i === 0) return result;
      const combined = buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), result.apiLog);
      return { ...result, apiLog: combined };
    } catch (error) {
      if (i === 0) {
        lastError = error;
        chainedLog = getErrorApiLog(error);
        chainedLabel = label;
        continue;
      }
      const failLog = getErrorApiLog(error);
      chainedLog = failLog
        ? buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), failLog)
        : chainedLog;
      lastError = error;
      chainedLabel = `${chainedLabel} -> ${label}`;
    }
  }

  if (chainedLog) {
    throw new ApiCallError(chainedLog, chainedLog.error || getErrorMessage(lastError));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

interface OpenAiImageRequestConfig {
  apiKey: string;
  endpoint: string;
  imageSize: string;
  timeoutLabel: string;
  allowOutputFormat: boolean;
  outputFormat: OutputFormat;
  requestMetadataLog: Record<string, unknown>;
  getRequestBodyLog: () => string;
  createRequestBody: () => BodyInit;
  retryWithoutOutputFormat: () => Promise<GenerationResult>;
}

/**
 * OpenAI Images 兼容渠道（API易 gpt-image-2 / BananaRouter / MtuO）的统一请求执行器。
 * 三个渠道此前各自维护一份几乎逐行相同的重试循环，这里收敛为单一实现，
 * 差异（endpoint、超时标签、请求体、元数据、output_format 兜底递归）通过 config 注入。
 */
async function runOpenAiImageRequestWithRetry(config: OpenAiImageRequestConfig): Promise<GenerationResult> {
  const { apiKey, endpoint, imageSize, timeoutLabel, allowOutputFormat, outputFormat, requestMetadataLog, getRequestBodyLog, createRequestBody, retryWithoutOutputFormat } = config;
  const startTime = Date.now();
  const retryHistory: RetryAttemptLog[] = [];

  const buildApiLog = (statusCode: number | null, responseBody: string, success: boolean, error?: string): EmbeddedApiLog => ({
    url: endpoint,
    method: 'POST',
    requestBody: getRequestBodyLog(),
    metadata: formatCallMetadataForLog(requestMetadataLog, retryHistory),
    statusCode,
    responseBody,
    durationMs: Date.now() - startTime,
    success,
    error,
  });

  for (let attempt = 1; attempt <= GPT_IMAGE_2_VIP_MAX_ATTEMPTS; attempt += 1) {
    const attemptStartedAt = Date.now();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), getTimeoutMs('image2', imageSize));
    const requestBody = createRequestBody();

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: requestBody instanceof FormData
          ? { 'Authorization': `Bearer ${apiKey}` }
          : { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: requestBody,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const responseText = await response.text();
      const attemptDurationMs = Date.now() - attemptStartedAt;
      const requestId = response.headers.get('request-id') || response.headers.get('x-request-id') || undefined;

      if (!response.ok) {
        if (allowOutputFormat && isOutputFormatUnsupported(responseText)) {
          return retryWithoutOutputFormat();
        }

        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
        retryHistory.push({
          attempt,
          statusCode: response.status,
          durationMs: attemptDurationMs,
          requestId,
          error: normalizeApiErrorMessage(response.status, responseText),
          retryAfterMs: retryAfterMs || undefined,
        });

        if (attempt < GPT_IMAGE_2_VIP_MAX_ATTEMPTS && isRetryableGptImage2VipStatus(response.status)) {
          await wait(getBackoffDelayMs(attempt, retryAfterMs));
          continue;
        }

        const friendlyMessage = normalizeApiErrorMessage(response.status, responseText);
        throw new ApiCallError(buildApiLog(response.status, sanitizeResponseTextForStorage(responseText), false, `${friendlyMessage}（已重试 ${retryHistory.length - 1} 次）`));
      }

      const data = tryParseJson(responseText);
      if (!data) {
        throw new ApiCallError(
          buildApiLog(response.status, sanitizeResponseTextForStorage(responseText), false, 'API 返回了无法解析的 JSON'),
          'API 返回了无法解析的响应，请打开 API 日志查看原始内容。',
        );
      }
      if (data.error) {
        const friendlyMessage = normalizeApiErrorMessage(response.status, responseText);
        throw new ApiCallError(buildApiLog(response.status, JSON.stringify(sanitizeForStorage(data), null, 2), false, friendlyMessage));
      }

      const parsedImage = await parseGptImage2VipImageResponse(data, allowOutputFormat ? outputFormat : 'png');
      return {
        imageBase64: parsedImage.imageBase64,
        mimeType: parsedImage.mimeType,
        results: parsedImage.results,
        text: parsedImage.text,
        usage: data.usage ? {
          promptTokens: data.usage.input_tokens ?? data.usage.prompt_tokens ?? 0,
          completionTokens: data.usage.output_tokens ?? data.usage.completion_tokens ?? 0,
        } : undefined,
        apiLog: buildApiLog(response.status, JSON.stringify(sanitizeForStorage(data), null, 2), true),
      };
    } catch (error) {
      clearTimeout(timeoutId);
      const attemptDurationMs = Date.now() - attemptStartedAt;
      const isTimeout = error instanceof DOMException && error.name === 'AbortError';
      const message = isTimeout ? `请求超时（${timeoutLabel} ${Math.round(getTimeoutMs('image2', imageSize) / 1000)}秒）` : error instanceof Error ? error.message : String(error);
      if (error instanceof ApiCallError) throw error;

      retryHistory.push({ attempt, statusCode: null, durationMs: attemptDurationMs, error: message });
      if (attempt < GPT_IMAGE_2_VIP_MAX_ATTEMPTS && isTimeout) {
        await wait(getBackoffDelayMs(attempt));
        continue;
      }

      throw new ApiCallError(buildApiLog(null, message, false, `${message}（已重试 ${retryHistory.length - 1} 次）`));
    }
  }

  throw new Error(`${timeoutLabel} 请求失败，请稍后重试`);
}

async function generateWithGptImage2(
  apiKey: string,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  channel: GptImage2Channel,
  allowOutputFormat: boolean = true
): Promise<GenerationResult> {
  if (!apiKey.trim()) throw new Error('请先在设置中填写 APIYI API Key。');
  const { prompt, images } = collectPromptAndImages(parts);
  const effectiveChannel = isSmartAspectRatio(aspectRatio) ? 'vip' : channel;
  const modelId = GPT_IMAGE_2_MODEL_BY_CHANNEL[effectiveChannel];
  const resolvedSize = effectiveChannel === 'vip' ? resolveGptImage2RequestSize(aspectRatio, imageSize, images, true) : undefined;
  const size = resolvedSize?.size;
  const endpoint = images.length > 0 ? GPT_IMAGE_2_EDITS_ENDPOINT : GPT_IMAGE_2_GENERATIONS_ENDPOINT;
  const includeOutputFormat = effectiveChannel === 'vip' && allowOutputFormat;
  const requestMetadataLog = {
    provider: 'apiyi',
    channel: effectiveChannel,
    aspectRatioMode: resolvedSize?.aspectRatioMode || 'fixed',
    sourceImageSize: resolvedSize?.sourceImageSize,
    requestedSmartSize: resolvedSize?.requestedSmartSize,
    actualFallbackSize: resolvedSize?.actualFallbackSize,
    sizeWarnings: resolvedSize?.sizeWarnings,
    requestBodySource: images.length > 0 ? 'exact-multipart-fields-with-redacted-files' : 'exact-json-body',
  };

  const getRequestBodyLog = () => {
    if (images.length === 0) {
      const payload: Record<string, string> = { model: modelId, prompt };
      if (size) payload.size = size;
      if (includeOutputFormat) payload.output_format = outputFormat;
      return formatJsonRequestBodyForLog(payload);
    }
    return formatMultipartRequestBodyForLog({
      model: modelId,
      prompt,
      size,
      output_format: includeOutputFormat ? outputFormat : undefined,
    }, images, 'image');
  };

  const createRequestBody = (): BodyInit => {
    if (images.length === 0) {
      const payload: Record<string, string> = { model: modelId, prompt };
      if (size) payload.size = size;
      if (includeOutputFormat) payload.output_format = outputFormat;
      return JSON.stringify(payload);
    }
    const formData = new FormData();
    formData.append('model', modelId);
    formData.append('prompt', prompt);
    if (size) formData.append('size', size);
    if (includeOutputFormat) formData.append('output_format', outputFormat);
    images.forEach((image, index) => {
      formData.append('image', inlineDataToFile(image, index));
    });
    return formData;
  };

  return runOpenAiImageRequestWithRetry({
    apiKey,
    endpoint,
    imageSize,
    timeoutLabel: 'API易',
    allowOutputFormat,
    outputFormat,
    requestMetadataLog,
    getRequestBodyLog,
    createRequestBody,
    retryWithoutOutputFormat: () => generateWithGptImage2(apiKey, parts, aspectRatio, imageSize, outputFormat, channel, false),
  });
}

async function generateWithBananaRouterGptImage2(
  apiKey: string,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  allowOutputFormat: boolean = true
): Promise<GenerationResult> {
  if (!apiKey.trim()) throw new Error('请先在设置中填写 BananaRouter API Key。');
  const { prompt, images } = collectPromptAndImages(parts);
  const normalizedSize = normalizeImageSize(imageSize);
  const resolvedSize = resolveGptImage2RequestSize(aspectRatio, normalizedSize, images, false);
  const size = resolvedSize.size;
  const endpoint = images.length > 0 ? BANANA_ROUTER_GPT_IMAGE_2_EDITS_ENDPOINT : BANANA_ROUTER_GPT_IMAGE_2_GENERATIONS_ENDPOINT;
  const quality = GPT_IMAGE_2_QUALITY;
  const requestMetadataLog = {
    provider: 'bananarouter',
    upstreamModel: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
    keyGroup: normalizedSize === '1K' ? 'bananaRouter1k' : 'bananaRouter',
    aspectRatioMode: resolvedSize.aspectRatioMode,
    sourceImageSize: resolvedSize.sourceImageSize,
    requestedSmartSize: resolvedSize.requestedSmartSize,
    sizeWarnings: resolvedSize.sizeWarnings,
    requestBodySource: images.length > 0 ? 'exact-multipart-fields-with-redacted-files' : 'exact-json-body',
  };

  const getRequestBodyLog = () => {
    if (images.length === 0) {
      return formatJsonRequestBodyForLog({
        model: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
        prompt,
        n: 1,
        moderation: 'auto',
        size,
        quality,
        output_format: allowOutputFormat ? outputFormat : undefined,
      });
    }
    return formatMultipartRequestBodyForLog({
      model: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
      prompt,
      size,
      quality,
      moderation: 'auto',
      output_format: allowOutputFormat ? outputFormat : undefined,
    }, images, 'image[]');
  };

  const createRequestBody = (): BodyInit => {
    if (images.length === 0) {
      const payload: Record<string, string | number> = {
        model: BANANA_ROUTER_GPT_IMAGE_2_MODEL,
        prompt,
        n: 1,
        moderation: 'auto',
      };
      payload.size = size;
      payload.quality = quality;
      if (allowOutputFormat) payload.output_format = outputFormat;
      return JSON.stringify(payload);
    }
    const formData = new FormData();
    formData.append('model', BANANA_ROUTER_GPT_IMAGE_2_MODEL);
    formData.append('prompt', prompt);
    formData.append('size', size);
    formData.append('quality', quality);
    formData.append('moderation', 'auto');
    if (allowOutputFormat) formData.append('output_format', outputFormat);
    images.forEach((image, index) => {
      formData.append('image[]', inlineDataToFile(image, index));
    });
    return formData;
  };

  return runOpenAiImageRequestWithRetry({
    apiKey,
    endpoint,
    imageSize,
    timeoutLabel: 'BananaRouter',
    allowOutputFormat,
    outputFormat,
    requestMetadataLog,
    getRequestBodyLog,
    createRequestBody,
    retryWithoutOutputFormat: () => generateWithBananaRouterGptImage2(apiKey, parts, aspectRatio, imageSize, outputFormat, false),
  });
}

/**
 * MtuO 兜底渠道：官转 gpt-image-2 五折成本，OpenAI Images API 兼容。
 * 在 BananaRouter 与 APIYI gpt-image-2-vip 都失败时作为 Demo 末层兜底（线上业务后续可再加 APIYI 官转兜底）。
 */
async function generateWithMtuoGptImage2(
  apiKey: string,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
  allowOutputFormat: boolean = true
): Promise<GenerationResult> {
  if (!apiKey.trim()) throw new Error('请先在设置中填写 MtuO API Key。');
  const { prompt, images } = collectPromptAndImages(parts);
  const resolvedSize = resolveGptImage2RequestSize(aspectRatio, imageSize, images, false);
  const size = resolvedSize.size;
  const endpoint = images.length > 0 ? MTUO_GPT_IMAGE_2_EDITS_ENDPOINT : MTUO_GPT_IMAGE_2_GENERATIONS_ENDPOINT;
  const requestMetadataLog = {
    provider: 'mtuo',
    upstreamModel: MTUO_GPT_IMAGE_2_MODEL,
    aspectRatioMode: resolvedSize.aspectRatioMode,
    sourceImageSize: resolvedSize.sourceImageSize,
    requestedSmartSize: resolvedSize.requestedSmartSize,
    sizeWarnings: resolvedSize.sizeWarnings,
    requestBodySource: images.length > 0 ? 'exact-multipart-fields-with-redacted-files' : 'exact-json-body',
  };

  const getRequestBodyLog = () => {
    if (images.length === 0) {
      return formatJsonRequestBodyForLog({
        model: MTUO_GPT_IMAGE_2_MODEL,
        prompt,
        size,
        quality: GPT_IMAGE_2_QUALITY,
        output_format: allowOutputFormat ? outputFormat : undefined,
      });
    }
    return formatMultipartRequestBodyForLog({
      model: MTUO_GPT_IMAGE_2_MODEL,
      prompt,
      size,
      quality: GPT_IMAGE_2_QUALITY,
      output_format: allowOutputFormat ? outputFormat : undefined,
    }, images, 'image');
  };

  const createRequestBody = (): BodyInit => {
    if (images.length === 0) {
      const payload: Record<string, string> = { model: MTUO_GPT_IMAGE_2_MODEL, prompt, size, quality: GPT_IMAGE_2_QUALITY };
      if (allowOutputFormat) payload.output_format = outputFormat;
      return JSON.stringify(payload);
    }
    const formData = new FormData();
    formData.append('model', MTUO_GPT_IMAGE_2_MODEL);
    formData.append('prompt', prompt);
    formData.append('size', size);
    formData.append('quality', GPT_IMAGE_2_QUALITY);
    if (allowOutputFormat) formData.append('output_format', outputFormat);
    images.forEach((image, index) => {
      formData.append('image', inlineDataToFile(image, index));
    });
    return formData;
  };

  return runOpenAiImageRequestWithRetry({
    apiKey,
    endpoint,
    imageSize,
    timeoutLabel: 'Mtu',
    allowOutputFormat,
    outputFormat,
    requestMetadataLog,
    getRequestBodyLog,
    createRequestBody,
    retryWithoutOutputFormat: () => generateWithMtuoGptImage2(apiKey, parts, aspectRatio, imageSize, outputFormat, false),
  });
}

/**
 * Image2 模型三层兜底链：
 *  1. BananaRouter gpt-image-2（按 imageSize 切换 Pro/普通档，8 分钟上游超时）
 *  2. API易 gpt-image-2-vip
 *  3. MtuO 官转 gpt-image-2（五折成本）
 * 若 provider 设置为 apiyi，则跳过第 1 步直接从 APIYI 当前渠道起跳。
 * Demo 不实现第 4 层（APIYI 官转）兜底——按文档为线上业务才考虑。
 */
async function generateImage2WithFallback(
  auth: string | ModelAuth,
  parts: ContentPart[],
  aspectRatio: string,
  imageSize: string,
  outputFormat: OutputFormat,
): Promise<GenerationResult> {
  const provider = resolveGptImage2Provider(auth);
  const apiYiKey = resolveApiYiKey(auth);
  const bananaRouterKey = normalizeImageSize(imageSize) === '1K' ? resolveBananaRouter1kKey(auth) : resolveBananaRouterKey(auth);
  const mtuoKey = resolveMtuoKey(auth);

  type Attempt = { label: string; run: () => Promise<GenerationResult> };
  const attempts: Attempt[] = [];

  if (provider === 'bananarouter' && bananaRouterKey.trim()) {
    attempts.push({
      label: 'BananaRouter gpt-image-2',
      run: () => generateWithBananaRouterGptImage2(bananaRouterKey, parts, aspectRatio, imageSize, outputFormat),
    });
  }
  if (apiYiKey.trim()) {
    const channel = provider === 'apiyi' ? resolveGptImage2Channel(auth) : 'vip';
    attempts.push({
      label: `API易 gpt-image-2-${channel}`,
      run: () => generateWithGptImage2(apiYiKey, parts, aspectRatio, imageSize, outputFormat, channel, false),
    });
  }
  if (mtuoKey.trim()) {
    attempts.push({
      label: 'MtuO gpt-image-2',
      run: () => generateWithMtuoGptImage2(mtuoKey, parts, aspectRatio, imageSize, outputFormat),
    });
  }

  if (attempts.length === 0) {
    throw new Error('未配置任何 Image2 渠道 Key。请在设置中至少填写 BananaRouter / API易 / MtuO 其中之一。');
  }

  let lastError: unknown;
  let chainedLog: EmbeddedApiLog | undefined;
  let chainedLabel = '';

  for (let i = 0; i < attempts.length; i += 1) {
    const { label, run } = attempts[i];
    try {
      const result = await run();
      if (i === 0) return result;
      const combined = buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), result.apiLog);
      return { ...result, apiLog: combined };
    } catch (error) {
      if (i === 0) {
        lastError = error;
        chainedLog = getErrorApiLog(error);
        chainedLabel = label;
        continue;
      }
      const failLog = getErrorApiLog(error);
      const combined = failLog
        ? buildFallbackApiLog(chainedLabel, label, wrapErrorWithLog(lastError, chainedLog), failLog)
        : chainedLog;
      lastError = error;
      chainedLog = combined;
      chainedLabel = `${chainedLabel} -> ${label}`;
    }
  }

  if (chainedLog) {
    throw new ApiCallError(chainedLog, chainedLog.error || getErrorMessage(lastError));
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function wrapErrorWithLog(error: unknown, log: EmbeddedApiLog | undefined): unknown {
  if (!log) return error;
  if (error instanceof ApiCallError) return error;
  return new ApiCallError(log, log.error || getErrorMessage(error));
}


