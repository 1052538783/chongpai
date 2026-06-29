/**
 * imageDimensions.ts - 跨运行时（浏览器 / Node）的图片尺寸解析
 * 仅依赖 Uint8Array，避免在 geminiApi 与服务端 taskStore 中各维护一份实现。
 */

interface ImageDimensions {
  width: number;
  height: number;
}

function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/\s/g, '');
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(cleaned, 'base64'));
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) + bytes[offset + 1];
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] + (bytes[offset + 1] << 8);
}

function readUint24LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] + (bytes[offset + 1] << 8) + (bytes[offset + 2] << 16);
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] * 0x1000000) + ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return bytes[offset] + (bytes[offset + 1] << 8) + (bytes[offset + 2] << 16) + (bytes[offset + 3] * 0x1000000);
}

function asciiAt(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.slice(start, end));
}

function parseImageDimensions(bytes: Uint8Array, mimeType: string): ImageDimensions | undefined {
  if (bytes.length < 24) return undefined;

  if (mimeType === 'image/png' && readUint32BE(bytes, 0) === 0x89504e47 && asciiAt(bytes, 12, 16) === 'IHDR') {
    return { width: readUint32BE(bytes, 16), height: readUint32BE(bytes, 20) };
  }

  if ((mimeType === 'image/jpeg' || mimeType === 'image/jpg') && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      const blockLength = readUint16BE(bytes, offset + 2);
      if (blockLength < 2) return undefined;
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
        return { width: readUint16BE(bytes, offset + 7), height: readUint16BE(bytes, offset + 5) };
      }
      offset += 2 + blockLength;
    }
  }

  if (mimeType === 'image/webp' && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 12) === 'WEBP') {
    const chunkType = asciiAt(bytes, 12, 16);
    if (chunkType === 'VP8 ' && bytes.length >= 30) return { width: readUint16LE(bytes, 26) & 0x3fff, height: readUint16LE(bytes, 28) & 0x3fff };
    if (chunkType === 'VP8L' && bytes.length >= 25) {
      const bits = readUint32LE(bytes, 21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (chunkType === 'VP8X' && bytes.length >= 30) return { width: readUint24LE(bytes, 24) + 1, height: readUint24LE(bytes, 27) + 1 };
  }

  return undefined;
}

export function parseImageDimensionsFromBase64(base64: string, mimeType: string): ImageDimensions | undefined {
  return parseImageDimensions(base64ToBytes(base64), mimeType);
}
