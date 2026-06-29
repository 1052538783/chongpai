/**
 * generationRecordStore.ts — 生成记录的服务端文件夹持久化。
 *
 * 每条记录落盘为两份文件：<id>.<ext>（完整结果图）与 <id>.json（元数据 + 内联缩略图）。
 * 采用「每记录独立文件」而非单一清单，天然规避并发写入竞争（生成是并发提交的）。
 * 纯本地磁盘读写，结果图永不回传模型——不产生任何 token 消耗。
 *
 * 存储目录默认 <cwd>/generated-records，可用环境变量 RECORDS_DIR 覆盖；
 * 刻意不放在 public/ 下，避免 next dev 文件监听被频繁写入触发。
 */

import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

function recordsDir(): string {
  const configured = (process.env.RECORDS_DIR || '').trim();
  return configured ? path.resolve(configured) : path.join(process.cwd(), 'generated-records');
}

function extFromMime(mimeType: string): string {
  if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') return 'jpg';
  if (mimeType === 'image/webp') return 'webp';
  return 'png';
}

function assertSafeId(id: string): string {
  const safe = path.basename(id || '');
  if (!safe || safe !== id || !/^[A-Za-z0-9._-]+$/.test(safe)) throw new Error('INVALID_RECORD_ID');
  return safe;
}

interface RecordMeta {
  id: string;
  createdAt: number;
  prompt: string;
  model: string;
  aspectRatio: string;
  imageSize: string;
  outputFormat: string;
  /** 完整结果图的 mime；hasFile=false 时表示结果是远程 URL，存于 remoteUrl。 */
  mimeType: string;
  hasFile: boolean;
  remoteUrl?: string;
  /** 内联小缩略图（base64），用于列表秒开，不需为每条记录单独发请求。 */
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

function stripDataUrl(value: string): string {
  return value.replace(/^data:[^,]+,/, '').replace(/\s/g, '');
}

export async function saveRecord(input: SaveRecordInput): Promise<RecordMeta> {
  const dir = recordsDir();
  await mkdir(dir, { recursive: true });
  const id = randomUUID();
  const mimeType = input.mimeType || 'image/png';
  let hasFile = false;

  if (input.imageBase64 && !input.remoteUrl) {
    const buffer = Buffer.from(stripDataUrl(input.imageBase64), 'base64');
    await writeFile(path.join(dir, `${id}.${extFromMime(mimeType)}`), buffer);
    hasFile = true;
  }

  const meta: RecordMeta = {
    id,
    createdAt: Date.now(),
    prompt: input.prompt || 'product_retake',
    model: input.model || 'banana2',
    aspectRatio: input.aspectRatio || 'smart',
    imageSize: input.imageSize || '2K',
    outputFormat: input.outputFormat || 'png',
    mimeType,
    hasFile,
    remoteUrl: input.remoteUrl,
    thumbnailBase64: input.thumbnailBase64 ? stripDataUrl(input.thumbnailBase64) : undefined,
    thumbnailMimeType: input.thumbnailMimeType,
  };
  await writeFile(path.join(dir, `${id}.json`), JSON.stringify(meta), 'utf8');
  return meta;
}

export async function listRecords(limit?: number): Promise<RecordMeta[]> {
  const dir = recordsDir();
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }
  const metas = await Promise.all(
    files.filter(name => name.endsWith('.json')).map(async name => {
      try {
        return JSON.parse(await readFile(path.join(dir, name), 'utf8')) as RecordMeta;
      } catch {
        return null;
      }
    }),
  );
  const valid = metas.filter((meta): meta is RecordMeta => !!meta).sort((a, b) => b.createdAt - a.createdAt);
  return typeof limit === 'number' && limit > 0 ? valid.slice(0, limit) : valid;
}

export async function readRecordImage(id: string): Promise<{ buffer: Buffer; mimeType: string }> {
  const safe = assertSafeId(id);
  const dir = recordsDir();
  const meta = JSON.parse(await readFile(path.join(dir, `${safe}.json`), 'utf8')) as RecordMeta;
  if (!meta.hasFile) throw new Error('RECORD_IMAGE_NOT_FOUND');
  const buffer = await readFile(path.join(dir, `${safe}.${extFromMime(meta.mimeType)}`));
  return { buffer, mimeType: meta.mimeType };
}

export async function deleteRecord(id: string): Promise<void> {
  const safe = assertSafeId(id);
  const dir = recordsDir();
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return;
  }
  await Promise.all(files.filter(name => name === `${safe}.json` || name.startsWith(`${safe}.`)).map(name => rm(path.join(dir, name), { force: true })));
}

export async function clearRecords(): Promise<void> {
  await rm(recordsDir(), { recursive: true, force: true });
}
