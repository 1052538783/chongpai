/**
 * imageUtils.ts - 图片工具函数
 * 处理图片的压缩、转换、base64 编码等操作
 */

/**
 * 将 File 对象转为 base64 字符串（不含 data:xxx;base64, 前缀）
 */
async function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      // 移除 data:image/xxx;base64, 前缀
      const base64 = result.split(',')[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * 获取图片文件的 MIME 类型
 */
function getImageMimeType(file: File): string {
  if (file.type === 'image/png') return 'image/png';
  if (file.type === 'image/webp') return 'image/webp';
  return 'image/jpeg'; // 默认使用 jpeg
}

export async function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);

    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: image.naturalWidth, height: image.naturalHeight });
    };

    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('无法读取参考图像素尺寸'));
    };

    image.src = objectUrl;
  });
}

/**
 * 压缩图片到指定最大尺寸（像素）和质量
 * 返回 base64 字符串（不含前缀）和 MIME 类型
 */
export async function compressImage(
  file: File,
  maxDimension: number = 1024,
  quality: number = 0.85
): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(url);

      let { width, height } = img;

      // 如果图片尺寸在限制范围内，直接返回原始 base64
      if (width <= maxDimension && height <= maxDimension) {
        fileToBase64(file).then(base64 => {
          resolve({ base64, mimeType: getImageMimeType(file) });
        }).catch(reject);
        return;
      }

      // 等比缩放
      if (width > height) {
        height = Math.round((height / width) * maxDimension);
        width = maxDimension;
      } else {
        width = Math.round((width / height) * maxDimension);
        height = maxDimension;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('无法创建 canvas context'));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);

      // 转换为 base64
      const mimeType = 'image/jpeg'; // 压缩后统一使用 jpeg
      const dataUrl = canvas.toDataURL(mimeType, quality);
      const base64 = dataUrl.split(',')[1];

      resolve({ base64, mimeType });
    };

    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片加载失败'));
    };

    img.src = url;
  });
}

/**
 * 从 base64 创建缩略图
 */
export async function createThumbnail(
  base64: string,
  mimeType: string,
  size: number = 200
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;

      if (width > height) {
        height = Math.round((height / width) * size);
        width = size;
      } else {
        width = Math.round((width / height) * size);
        height = size;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('无法创建 canvas context'));
        return;
      }

      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
      resolve(dataUrl.split(',')[1]);
    };

    img.onerror = () => reject(new Error('缩略图创建失败'));
    img.src = `data:${mimeType};base64,${base64}`;
  });
}

/**
 * base64 转 Blob
 */
function base64ToBlob(base64: string, mimeType: string): Blob {
  const byteCharacters = atob(base64);
  const byteArrays: ArrayBuffer[] = [];

  for (let offset = 0; offset < byteCharacters.length; offset += 512) {
    const slice = byteCharacters.slice(offset, offset + 512);
    const byteNumbers = new Array(slice.length);
    for (let i = 0; i < slice.length; i++) {
      byteNumbers[i] = slice.charCodeAt(i);
    }
    const uint8 = new Uint8Array(byteNumbers);
    byteArrays.push(uint8.buffer as ArrayBuffer);
  }

  return new Blob(byteArrays, { type: mimeType });
}

/**
 * 下载 base64 图片
 */
export function downloadBase64Image(
  base64: string,
  mimeType: string,
  filename: string
): void {
  if (isRemoteImageResult(base64, mimeType)) {
    const a = document.createElement('a');
    a.href = base64;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return;
  }

  if (base64.startsWith('data:image/')) {
    const a = document.createElement('a');
    a.href = base64;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return;
  }

  const blob = base64ToBlob(base64, mimeType);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function isRemoteImageResult(image: string, mimeType: string): boolean {
  return mimeType === 'image/url' || /^https?:\/\//.test(image);
}

function isLocalImageResult(image: string, mimeType: string): boolean {
  return mimeType === 'image/local-file' || image.startsWith('local-file:');
}

export function isAppImagePath(image: string): boolean {
  if (!image.startsWith('/')) return false;
  if (image.startsWith('/api/') || image.startsWith('/_next/')) return true;
  return /^\/[^?#]+\.(png|jpe?g|webp|gif|svg|avif)([?#].*)?$/i.test(image);
}

function localImagePlaceholder(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="#f3f4f6"/><text x="320" y="232" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" fill="#6b7280">原图已保存到本地生成记录文件夹</text><text x="320" y="270" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#9ca3af">打开详情时会读取本地文件</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function missingImagePlaceholder(): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="#f3f4f6"/><text x="320" y="250" text-anchor="middle" font-family="Arial, sans-serif" font-size="22" fill="#9ca3af">暂无缩略图</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function getImageResultSrc(image: string, mimeType: string): string {
  if (!image) return missingImagePlaceholder();
  if (isLocalImageResult(image, mimeType)) return localImagePlaceholder();
  if (isRemoteImageResult(image, mimeType) || image.startsWith('data:image/') || isAppImagePath(image)) return image;
  return `data:${mimeType};base64,${image}`;
}
