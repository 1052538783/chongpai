/**
 * database.ts - IndexedDB 数据库服务
 * 用于持久化存储 API 配置、生成历史、参考图库
 */

import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

// ========== 类型定义 ==========

/** 已选中的参考图（本项目为电商产品主图） */
export interface SelectedReference {
  id: string;
  base64: string;
  mimeType: string;
  thumbnail: string;
  sourceWidth?: number;
  sourceHeight?: number;
}

/** 参考图集合（本项目仅使用电商主图一类） */
export interface CategorizedImages {
  ecommerce: SelectedReference[];
}

/** 嵌入在生成记录中的 API 调用日志（永久存储） */
export interface EmbeddedApiLog {
  /** 请求 URL */
  url: string;
  /** HTTP 方法 */
  method: string;
  /** 请求体摘要（base64 已脱敏） */
  requestBody: string;
  /** 非 HTTP body 的调用审计元数据，例如供应商、兜底、重试和智能比例计算 */
  metadata?: string;
  /** HTTP 状态码 */
  statusCode: number | null;
  /** 响应体摘要（base64 已脱敏） */
  responseBody: string;
  /** 耗时（ms） */
  durationMs: number;
  /** 是否成功 */
  success: boolean;
  /** 错误信息 */
  error?: string;
}

/** 生成历史记录（展示用；结果图实际落盘在服务端文件夹，见 services/recordsApi） */
export interface GenerationRecord {
  id: string;
  /** 最终发给模型的提示词（用于存档显示） */
  prompt: string;
  /** 结果图（远程 URL / /api/records/<id> / base64） */
  resultImage: string;
  /** 结果图 MIME 类型 */
  resultMimeType: string;
  /** 结果缩略图（base64，不含前缀），用于列表秒开 */
  resultThumbnail?: string;
  /** 缩略图 MIME 类型 */
  resultThumbnailMimeType?: string;
  aspectRatio: string;
  imageSize: string;
  /** 用户请求的输出格式 */
  outputFormat?: OutputFormat;
  /** 本次生成使用的模型 */
  generationModel?: GenerationModel;
  /** 多图模型输出序号 */
  outputIndex?: number;
  /** API 调用日志（仅用于状态判断） */
  apiLog?: EmbeddedApiLog;
  createdAt: number;
}

/** 应用设置 */
export interface AppSettings {
  id: string;
  /** APIYI Bearer Key，供 APIYI 供应商下的 Banana2 / Image2 使用 */
  apiKey: string;
  /** 仅 APIYI Image2 使用的上游渠道；BananaRouter Image2 没有 all/vip */
  gptImage2Channel?: GptImage2Channel;
  /** Image2 模型调用供应商 */
  gptImage2Provider?: GptImage2Provider;
  /** Banana2 模型调用供应商 */
  banana2Provider?: Banana2Provider;
  /** BananaRouter Bearer Key，供 BananaRouter 供应商下的 Banana2 / Image2 使用 */
  bananaRouterApiKey?: string;
  /** BananaRouter 1K 独立 Key 分组，仅供 GPT-Image-2 的 1K 请求使用 */
  bananaRouter1kApiKey?: string;
  /** BananaRouter 中用于 Banana2 的 Gemini 图片模型 ID */
  bananaRouterBanana2Model?: string;
  /** BananaRouter 中用于 Banana Pro 的 Gemini 图片模型 ID */
  bananaRouterBanana2ProModel?: string;
  /** MtuO（官官转 gpt-image-2 五折价）Bearer Key，作为 Image2 第三层兜底渠道 */
  mtuoApiKey?: string;
  /** 旧字段：单模型选择，保留用于兼容旧设置 */
  generationModel?: GenerationModel;
  /** 当前默认多模型选择 */
  generationModels: GenerationModel[];
  /** 每个模型单次生成数量，会拆成多次 API 请求并聚合预览 */
  generationCounts?: Partial<Record<GenerationModel, number>>;
  defaultAspectRatio: string;
  defaultImageSize: string;
  defaultOutputFormat: OutputFormat;
  language: string;
}

export type GenerationModel = 'image2' | 'banana2' | 'banana2pro';
export type GptImage2Channel = 'all' | 'vip';
export type GptImage2Provider = 'apiyi' | 'bananarouter';
export type Banana2Provider = 'apiyi' | 'bananarouter';
export type OutputFormat = 'png' | 'jpeg' | 'webp';

// ========== 数据库 Schema ==========
// 仅保留应用设置；生成记录已改为服务端文件夹持久化（services/recordsApi）。

interface AppDB extends DBSchema {
  settings: {
    key: string;
    value: AppSettings;
  };
}

const DB_NAME = 'home-textile-ai-v2';
const DB_VERSION = 2;

let dbInstance: IDBPDatabase<AppDB> | null = null;

async function getDB(): Promise<IDBPDatabase<AppDB>> {
  if (dbInstance) return dbInstance;

  dbInstance = await openDB<AppDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'id' });
      }
    },
  });

  return dbInstance;
}

// ========== 设置相关 ==========
// ...保留原本的 settings 代码
const DEFAULT_SETTINGS: AppSettings = {
  id: 'app-settings',
  apiKey: '',
  gptImage2Channel: 'vip',
  gptImage2Provider: 'bananarouter',
  banana2Provider: 'bananarouter',
  bananaRouterApiKey: '',
  bananaRouter1kApiKey: '',
  bananaRouterBanana2Model: 'gemini-3.1-flash-image-preview',
  bananaRouterBanana2ProModel: 'gemini-3-pro-image-preview',
  mtuoApiKey: '',
  generationModel: 'banana2',
  generationModels: ['banana2'],
  generationCounts: {},
  defaultAspectRatio: 'smart',
  defaultImageSize: '2K',
  defaultOutputFormat: 'png',
  language: 'zh',
};

function normalizeGenerationModel(model: unknown): GenerationModel | null {
  if (model === 'gpt-image-2-vip') return 'image2';
  if (model === 'banana2' || model === 'banana2pro' || model === 'image2') return model;
  return null;
}

function normalizeGenerationModels(models: unknown): GenerationModel[] {
  const normalized = Array.isArray(models)
    ? models.map(normalizeGenerationModel).filter((model): model is GenerationModel => !!model)
    : [];
  return normalized.length > 0 ? normalized : ['image2'];
}

export async function getSettings(): Promise<AppSettings> {
  const db = await getDB();
  const settings = await db.get('settings', 'app-settings');
  const merged = { ...DEFAULT_SETTINGS, ...settings };
  const generationModels = normalizeGenerationModels(
    merged.generationModels?.length ? merged.generationModels : [merged.generationModel || 'image2']
  );
  return {
    ...merged,
    gptImage2Channel: merged.gptImage2Channel === 'all' ? 'all' : 'vip',
    gptImage2Provider: merged.gptImage2Provider === 'apiyi' ? 'apiyi' : 'bananarouter',
    generationModels,
    generationModel: generationModels[0],
    defaultImageSize: merged.defaultImageSize === '512' ? '1K' : merged.defaultImageSize,
  };
}

export async function saveSettings(settings: Partial<AppSettings>): Promise<void> {
  const db = await getDB();
  const current = await getSettings();
  await db.put('settings', { ...current, ...settings, id: 'app-settings' });
}

// ========== 生成历史相关 ==========
// 生成记录已改为服务端文件夹持久化（见 services/recordsApi 与 server/generationRecordStore）；
// 此处不再使用 IndexedDB 的 generations store（schema 保留以避免影响既有库版本）。
