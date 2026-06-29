# GPT-image-2 智能比例制作文档

> 版本：2026-06-01  
> 适用模型：`gpt-image-2` 官方兼容链路、BananaRouter GPT-Image-2、Mtu GPT-Image-2、API易 `gpt-image-2-vip` 兜底链路  
> 文档目标：在 GPT-image-2 只能传 `size` 的前提下，模拟 Nano Banana 在单图参考/编辑时“不传比例即保持原图像素比例，并按 1K / 2K / 4K 等比提升”的体验。
> 实测状态：已在独立测试工具中完成算法自测、生产构建和浏览器真实读图/Canvas 转换验证。

---

## 1. 背景与目标

Nano Banana 在单张参考图或编辑图场景下，如果不传 `aspect_ratio`，模型默认会让输出图片大小与输入图片保持一致；当传 `image_size: "2K"` 或 `image_size: "4K"` 时，也会尽量按输入图片比例做等比例提升。

GPT-image-2 的机制不同。它没有 Nano Banana 的 `aspect_ratio + image_size` 组合能力，只能通过 `size: "宽x高"` 显式控制输出像素。如果传 `size: "auto"` 或不传 `size`，模型不会可靠地匹配参考图尺寸和比例，编辑、局部重绘、商品图续作时容易输出成不同画幅。

因此需要新增一套“智能比例”计算层：

1. 读取参考图真实像素。
2. 保留原图方向和宽高比例。
3. 根据用户选择的 `1K / 2K / 4K` 档位计算目标面积。
4. 把目标像素修正到 GPT-image-2 合法范围内。
5. 对不合法原图使用最小画布补边策略，而不是裁切内容。
6. 对支持任意合法 `size` 的官方兼容链路传精确尺寸；对只支持固定 `size` 表的兜底渠道选择最近合法尺寸；对完全不支持 `size` 的渠道不接入本功能。

---

## 2. GPT-image-2 尺寸硬约束

`gpt-image-2` 的 `size` 必须同时满足以下 4 条规则：

| 约束 | 规则 |
| --- | --- |
| 最大边 | `max(width, height) <= 3840` |
| 边长倍数 | `width` 和 `height` 都必须是 `16` 的倍数 |
| 长短边比例 | `max(width, height) / min(width, height) <= 3` |
| 总像素 | `655360 <= width * height <= 8294400` |

合法示例：

| 尺寸 | 说明 |
| --- | --- |
| `1600x1200` | 4:3，合法 |
| `1792x1024` | 接近 16:9，合法 |
| `2048x1536` | 4:3，合法 |
| `3200x1800` | 16:9，合法 |
| `3840x2160` | 4K 横图，合法 |

非法示例：

| 尺寸 | 原因 |
| --- | --- |
| `1000x1000` | 宽高不是 16 的倍数 |
| `4000x4000` | 最大边超过 3840，且总像素超过上限 |
| `3840x1000` | 长短边比例超过 3:1，且短边不是 16 的倍数 |
| `512x512` | 总像素低于 655360 |
| `3840x3840` | 总像素超过 8294400 |

---

## 3. 智能比例的产品口径

建议在比例选择器里新增一个 `智能比例` 选项，也可以命名为 `跟随参考图`。

| 场景 | 行为 |
| --- | --- |
| 无参考图文生图 | 不能使用智能比例；应回退到用户手动选择比例，默认 `1:1` 或当前项目默认比例 |
| 单张参考图编辑 | 读取第一张参考图像素，按智能比例计算 GPT `size` |
| 多张参考图编辑 | 默认读取第一张主参考图；如果产品支持主图标记，则读取用户指定主图 |
| 局部重绘 mask | 必须使用智能比例或等价的显式尺寸，且输出尺寸必须与预处理后的图片/mask 尺寸一致 |
| 用户手动选择固定比例 | 不走智能比例，继续使用现有 10 个比例的固定尺寸表 |

智能比例不是 `size: "auto"`。智能比例最终必须落成明确的 `size: "宽x高"`。

---

## 4. 目标档位面积

为了模拟 Nano Banana 的 `1K / 2K / 4K` 体验，GPT-image-2 的智能比例不建议简单把长边固定为某个值，而应以目标面积为主、比例为辅。这样横图、竖图、方图都能保持接近同档位的清晰度和成本预期。

建议使用以下目标面积：

| 档位 | 目标面积 | 参考方图 | 用途 |
| --- | ---: | --- | --- |
| `1K` | `1,638,400` | `1280x1280` | 草稿、快速预览、低成本批量尝试 |
| `2K` | `4,194,304` | `2048x2048` | 默认档位、常规交付 |
| `4K` | `8,294,400` | 最高不超过官方上限 | 高质量交付；宽高由比例决定，必要时自动缩小 |

说明：

- `4K` 的目标面积直接取 GPT-image-2 总像素上限 `8,294,400`。
- 当按原图比例计算出来的 `4K` 尺寸超过最大边 `3840`，应按最大边限制缩小。
- 当原图本身已经超过上限，先合法化原图，再按档位重新计算。

---

## 5. 核心计算流程

整体流程分为 4 步：

```text
读取参考图像素
  -> 生成最小合法基础画布
  -> 按 1K / 2K / 4K 目标面积等比缩放
  -> 对齐 16 倍数并再次校验 GPT-image-2 约束
```

### 5.1 读取参考图像素

前端读取上传文件时使用 `Image.naturalWidth` 和 `Image.naturalHeight`，不要使用 CSS 显示尺寸。

```typescript
type ImageDimensions = {
  width: number;
  height: number;
};

function readImageDimensions(file: File): Promise<ImageDimensions> {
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
```

### 5.2 最小合法基础画布

如果参考图已经合法，基础画布就是参考图对齐到 16 倍数后的尺寸。

如果参考图不合法，按以下优先级修正：

1. 先处理极端比例：如果长短边超过 `3:1`，补短边到 `long / 3`，保持长边不变。
2. 再处理总像素下限：如果面积小于 `655360`，等比放大到下限。
3. 再处理最大边和总像素上限：如果超过上限，等比缩小。
4. 最后把两条边对齐到 `16` 的倍数。

这里的“补短边”是画布扩展，不是裁切原图。例如 `3840x1000` 应修正为 `3840x1280`，上下各补约 `140px`，而不是裁切成 `3000x1000`。

### 5.3 按档位等比缩放

有了基础画布 `baseWidth x baseHeight` 后，按目标面积计算缩放倍率：

```text
scale = sqrt(targetPixels / (baseWidth * baseHeight))
targetWidth = baseWidth * scale
targetHeight = baseHeight * scale
```

随后再统一执行合法化：

1. 对齐到 `16` 的倍数。
2. 如果最大边超过 `3840`，等比缩小。
3. 如果总像素超过 `8294400`，等比缩小。
4. 如果总像素低于 `655360`，等比放大。
5. 如果比例超过 `3:1`，继续补短边到合法比例。

---

## 6. 推荐 TypeScript 实现

下面代码是实现口径，不绑定具体项目目录。落地时建议放入 `imageSize`、`modelConfig` 或 `generationService` 附近的尺寸工具模块。

```typescript
type ImageTier = '1K' | '2K' | '4K';

type SmartSizeResult = {
  size: string;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  tier: ImageTier;
  changed: boolean;
  warnings: string[];
};

const GPT_IMAGE_2_LIMITS = {
  maxEdge: 3840,
  minPixels: 655_360,
  maxPixels: 8_294_400,
  maxRatio: 3,
  multiple: 16,
} as const;

const TIER_TARGET_PIXELS: Record<ImageTier, number> = {
  '1K': 1_638_400,
  '2K': 4_194_304,
  '4K': 8_294_400,
};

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
    if (nextWidth >= nextHeight) {
      nextHeight = requiredShortEdge;
    } else {
      nextWidth = requiredShortEdge;
    }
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

  return {
    width: nextWidth,
    height: nextHeight,
    warnings,
  };
}

function computeGptImage2SmartSize(sourceWidth: number, sourceHeight: number, tier: ImageTier): SmartSizeResult {
  const base = normalizeGptImage2Size(sourceWidth, sourceHeight);
  const targetPixels = TIER_TARGET_PIXELS[tier];
  const scale = Math.sqrt(targetPixels / (base.width * base.height));

  const normalizedTarget = normalizeGptImage2Size(base.width * scale, base.height * scale);
  const changed = normalizedTarget.width !== sourceWidth || normalizedTarget.height !== sourceHeight;

  return {
    size: `${normalizedTarget.width}x${normalizedTarget.height}`,
    width: normalizedTarget.width,
    height: normalizedTarget.height,
    sourceWidth,
    sourceHeight,
    tier,
    changed,
    warnings: [...base.warnings, ...normalizedTarget.warnings],
  };
}
```

---

## 7. 计算示例

| 原图像素 | 档位 | 结果尺寸 | 说明 |
| --- | --- | --- | --- |
| `1600x1200` | `1K` | `1472x1104` | 保持 4:3，面积接近 1K 目标面积 |
| `1600x1200` | `2K` | `2352x1760` | 保持 4:3，面积接近 2048 方图 |
| `1600x1200` | `4K` | `3312x2480` | 保持 4:3，接近像素上限但不超限 |
| `4032x3024` | `2K` | `2352x1760` | 原图超过最大边和总像素，先缩小后按 2K 目标面积计算 |
| `3840x1000` | `2K` | `3536x1184` | 原图比例超过 3:1，先补短边到合法比例，再按 2K 缩放 |
| `512x512` | `1K` | `1280x1280` | 原图低于像素下限，按 1K 方图输出 |
| `3000x1000` | `4K` | `3840x1280` | 原图正好 3:1，4K 受最大边限制，输出最大合法 3:1 |

说明：上表按第 6 节推荐算法实算。若项目实现选择“四舍五入到 16 倍数”而不是“向下对齐到 16 倍数”，结果可能相差 `16px` 量级；验收时以合法约束和比例接近度为准。

---

## 8. 渠道兼容策略

### 8.1 官方兼容链路

适用渠道：OpenAI 官方、BananaRouter GPT-Image-2、Mtu GPT-Image-2，以及任何明确支持任意合法 `size` 的官方兼容渠道。

请求体应传：

```text
model: gpt-image-2
size: 智能比例计算后的 "宽x高"
quality: medium 或用户选择值
output_format: jpeg 或用户选择值
```

注意：

- 不要传 `aspect_ratio`。
- 不要用 `size: "auto"` 代替智能比例。
- 编辑和 mask 场景必须显式传 `size`。

### 8.2 API易 `gpt-image-2-vip` 兜底链路

API易 `gpt-image-2-vip` 是逆向定尺链路，不应传 `quality`、`output_format`、`output_compression` 或 `n`。

如果该链路只接受固定尺寸表，智能比例应执行以下降级：

1. 先用智能比例计算理想尺寸。
2. 在允许尺寸表中选择比例最接近、像素面积最接近的尺寸。
3. 日志记录 `requestedSmartSize` 和 `actualFallbackSize`。
4. 用户可见结果里提示“兜底渠道已使用最近合法尺寸”。

### 8.3 不支持 `size` 的渠道

不支持 `size` 的渠道不接入 GPT-image-2 智能比例系统。

执行规则：

1. 不在智能比例模式下路由到这类渠道。
2. 不把智能比例结果塞进任何文本字段来模拟尺寸控制。
3. 不把这类渠道作为智能比例任务的兜底节点。
4. 如果当前渠道链路全部不支持 `size`，应直接阻止任务或提示用户切换到支持 `size` 的渠道。
5. 日志只记录跳过原因，例如 `skipReason: provider_size_unsupported`。

原因：智能比例系统的验收目标是“确定性输出明确像素尺寸”。不支持 `size` 的渠道无法保证输出尺寸、mask 对齐或批量模板生产一致性，因此不应通过文字描述来伪装支持。

---

## 9. 与固定比例表的关系

现有系统通常已经有 10 个固定比例：

```text
1:1 / 2:3 / 3:2 / 3:4 / 4:3 / 4:5 / 5:4 / 9:16 / 16:9 / 21:9
```

建议新增第 11 个逻辑比例：

```text
smart / 智能比例 / 跟随参考图
```

行为区别如下：

| 比例类型 | GPT-image-2 行为 | Nano Banana 行为 |
| --- | --- | --- |
| 固定比例 | 从固定尺寸表取 `size` | 传 `image_config.aspect_ratio + image_size` |
| 智能比例 | 读取参考图，计算精确 `size` | 单图编辑可不传 `aspect_ratio`，只传或保留 `image_size`；多图或需要稳定输出时建议仍显式控制 |

如果 UI 只想保持简洁，可以把智能比例放在比例选择器第一项：`智能比例（跟随参考图）`。

---

## 10. 任务快照与日志字段

建议每次生成任务记录以下字段，便于排查尺寸问题：

```text
aspectRatioMode: smart | fixed
sourceImageSize: 1600x1200
requestedTier: 2K
computedSize: 2352x1760
actualRequestSize: 2352x1760
actualProvider: bananaRouter | bananaRouter1k | apiyi | mtu
actualModel: gpt-image-2 | gpt-image-2-vip
sizeWarnings:
  - 原图比例超过 3:1，已使用最小画布补边到 GPT-image-2 合法比例
  - 最大边超过 3840px，已等比缩小
```

对兜底渠道尤其要记录：

```text
requestedSmartSize: 2352x1760
actualFallbackSize: 2048x1536
fallbackSizeReason: provider_fixed_size_only
```

如果渠道不支持 `size`，记录跳过而不是发起该功能请求：

```text
skippedProvider: gpt-image-2-all
skipReason: provider_size_unsupported
nextProvider: bananaRouter | apiyi_gpt_image_2_vip | mtu | none
```

---

## 11. UI 提示建议

智能比例的用户可见提示应简短，不要暴露过多技术细节。

| 状态 | 建议文案 |
| --- | --- |
| 无参考图选择智能比例 | `请先上传参考图，智能比例会跟随参考图画幅。` |
| 原图合法 | `将按参考图比例生成。` |
| 原图过小 | `参考图较小，将自动提升到 GPT-image-2 最低合法像素。` |
| 原图过大 | `参考图超出 GPT-image-2 上限，将保持比例自动缩小。` |
| 原图过窄或过长 | `参考图画幅超过 3:1，将自动补边到模型支持范围。` |
| 兜底到固定尺寸渠道 | `当前兜底渠道将使用最接近的合法尺寸。` |

---

## 12. 验收用例

尺寸工具至少覆盖以下测试：

| 输入 | 预期 |
| --- | --- |
| `1600x1200` + `2K` | 输出合法，比例接近 4:3 |
| `4032x3024` + `4K` | 输出合法，总像素不超过 `8294400` |
| `512x512` + `1K` | 输出合法，总像素不低于 `655360` |
| `3840x1000` + `2K` | 输出合法，长短边比例不超过 3 |
| `1000x1000` + `1K` | 输出宽高都是 16 的倍数 |
| `9000x3000` + `4K` | 输出最大边不超过 `3840`，比例不超过 3 |
| 无参考图 + 智能比例 | 阻止任务或回退固定比例，并给用户提示 |
| mask 编辑 + 智能比例 | 图片、mask、请求 `size` 三者尺寸一致 |

通用断言：

```typescript
function assertValidGptImage2Size(width: number, height: number) {
  expect(Math.max(width, height)).toBeLessThanOrEqual(3840);
  expect(width % 16).toBe(0);
  expect(height % 16).toBe(0);
  expect(Math.max(width, height) / Math.min(width, height)).toBeLessThanOrEqual(3);
  expect(width * height).toBeGreaterThanOrEqual(655_360);
  expect(width * height).toBeLessThanOrEqual(8_294_400);
}
```

---

## 13. 已落地测试工具

已创建独立测试工具，用于验证本文算法不是纸面方案。

工具路径：

```text
生图模型配置与兜底方案/测试工具/gpt-image-2-smart-size-tool
```

关键文件：

| 文件 | 用途 |
| --- | --- |
| `src/lib/smartSize.ts` | GPT-image-2 智能比例算法、尺寸合法性检查、固定尺寸兜底匹配 |
| `src/lib/imageTransform.ts` | 浏览器真实读图、Canvas 转换、目标尺寸图片导出 |
| `src/App.tsx` | 上传图片、查看检查结果、复制请求体、下载转换图的工具界面 |
| `scripts/smartSize.self-test.ts` | 命令行算法自测 |

已执行验证：

```text
npm run test:smart-size  -> 8/8 通过
npm run lint             -> 通过
npm run check            -> 算法自测 + TypeScript + Vite 生产构建通过
```

浏览器实测：生成并上传一张 `1600x1200` PNG 后，工具计算出 `2352x1760`，Canvas 转换预览图的实际 `naturalWidth / naturalHeight` 也是 `2352x1760`。

---

## 14. 最终落地结论

GPT-image-2 的“智能比例”不是让模型自动猜尺寸，而是在请求前完成确定性计算：

```text
参考图真实像素 + 用户选择的 1K / 2K / 4K
  -> 最小合法基础画布
  -> 等比缩放
  -> GPT-image-2 尺寸约束校验
  -> 显式传 size
```

这套方案可以最大程度复刻 Nano Banana 的单图参考体验，同时避开 GPT-image-2 对 `size` 的硬限制。系统只应接入支持明确 `size` 的官方兼容渠道，以及支持固定 `size` 表的定尺兜底渠道；完全不支持 `size` 的渠道不添加智能比例功能，也不作为该模式的兜底链路。