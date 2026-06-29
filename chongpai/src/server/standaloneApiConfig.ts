import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export type StandaloneTaskStatus = 'pending' | 'processing' | 'success' | 'failed' | 'expired';

interface ResolutionOption {
  label: string;
  value: string;
  aspectRatio: string;
  width: number | null;
  height: number | null;
  description: string;
}

export const DEFAULT_TASK_TYPE = 'product_retake';
export const TASK_TTL_MS = 30 * 60 * 1000;
export const TASK_CLEANUP_INTERVAL_MS = 60 * 1000;

export const FILE_RULES = {
  maxFileSizeMB: 10,
  maxFileCount: 1,
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  allowedExtensions: ['.jpg', '.jpeg', '.png', '.webp'],
} as const;

const RESOLUTIONS: ResolutionOption[] = [
  { label: '自动', value: 'auto', aspectRatio: 'auto', width: null, height: null, description: '由服务端根据 aspectRatio 自动选择分辨率' },
  { label: '1024x1024', value: '1024x1024', aspectRatio: '1:1', width: 1024, height: 1024, description: '1:1 方图' },
  { label: '1024x1365', value: '1024x1365', aspectRatio: '3:4', width: 1024, height: 1365, description: '3:4 竖版图' },
  { label: '1365x1024', value: '1365x1024', aspectRatio: '4:3', width: 1365, height: 1024, description: '4:3 横版图' },
  { label: '1024x1792', value: '1024x1792', aspectRatio: '9:16', width: 1024, height: 1792, description: '9:16 竖屏图' },
  { label: '1792x1024', value: '1792x1024', aspectRatio: '16:9', width: 1792, height: 1024, description: '16:9 横屏图' },
];

const AUTO_RESOLUTION_BY_ASPECT_RATIO: Record<string, string> = {
  '1:1': '1024x1024',
  '3:4': '1024x1365',
  '4:3': '1365x1024',
  '9:16': '1024x1792',
  '16:9': '1792x1024',
};

export function getMaxUploadBytes(): number {
  return FILE_RULES.maxFileSizeMB * 1024 * 1024;
}

function normalizeAspectRatioValue(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text === 'smart') return 'auto';
  return text;
}

export function resolveResolution(aspectRatioInput: unknown, resolutionInput: unknown): ResolutionOption {
  const aspectRatio = normalizeAspectRatioValue(aspectRatioInput);
  const resolution = typeof resolutionInput === 'string' && resolutionInput.trim() ? resolutionInput.trim() : 'auto';
  const effectiveResolution = resolution === 'auto'
    ? AUTO_RESOLUTION_BY_ASPECT_RATIO[aspectRatio] || 'auto'
    : resolution;

  if (effectiveResolution === 'auto') return RESOLUTIONS[0];

  const option = RESOLUTIONS.find(item => item.value === effectiveResolution);
  if (!option) throw new Error('UNSUPPORTED_RESOLUTION');
  if (aspectRatio !== 'auto' && option.aspectRatio !== aspectRatio) throw new Error('RESOLUTION_ASPECT_RATIO_MISMATCH');
  return option;
}

export function resolutionToImageSize(_resolution: ResolutionOption, fallback: unknown): string {
  const imageSize = typeof fallback === 'string' && fallback.trim() ? fallback.trim() : '';
  if (imageSize === '1K' || imageSize === '2K' || imageSize === '4K') return imageSize;
  return '1K';
}

function promptFilePathCandidates(fileName: string): string[] {
  const cwd = process.cwd();
  return [
    path.join(cwd, 'config', 'prompts', fileName),
    path.join(cwd, '..', 'config', 'prompts', fileName),
    path.join(cwd, '..', '..', 'config', 'prompts', fileName),
  ];
}

function readPromptFile(fileName: string): string {
  const candidates = promptFilePathCandidates(fileName);
  const promptPath = candidates.find(candidate => existsSync(candidate));
  if (!promptPath) throw new Error(`PROMPT_FILE_NOT_FOUND:${fileName}`);
  const prompt = readFileSync(promptPath, 'utf8').trim();
  if (!prompt) throw new Error(`PROMPT_FILE_NOT_FOUND:${fileName}`);
  return prompt;
}

export function readJsonConfigFile<T>(fileName: string): T {
  const content = readPromptFile(fileName);
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new Error(`PROMPT_FILE_INVALID_JSON:${fileName}`);
  }
}

type ProductRetakePromptFile = {
  prompts?: Record<string, string | string[]>;
};

function promptValueToText(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value.join('\n').trim();
  return typeof value === 'string' ? value.trim() : '';
}

export function readPromptForTaskType(taskTypeInput: unknown): string {
  const taskType = typeof taskTypeInput === 'string' && taskTypeInput.trim() ? taskTypeInput.trim() : DEFAULT_TASK_TYPE;
  if (taskType !== DEFAULT_TASK_TYPE) throw new Error(`TASK_TYPE_PROMPT_NOT_FOUND:${taskType}`);
  const promptConfig = readJsonConfigFile<ProductRetakePromptFile>('product_retake.prompts.json');
  const prompt = promptValueToText(promptConfig.prompts?.[`${DEFAULT_TASK_TYPE}.simple`]);
  if (!prompt) throw new Error(`TASK_TYPE_PROMPT_NOT_FOUND:${taskType}`);
  return prompt;
}
