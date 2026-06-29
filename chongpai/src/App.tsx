import { useCallback, useEffect, useMemo, useState, type SyntheticEvent, type WheelEvent as ReactWheelEvent } from 'react';
import { useTranslation } from 'react-i18next';
import './i18n';
import Settings from './components/Settings';
import RecordsView from './components/RecordsView';
import { fetchPromptPreview, pollGenerationTask, submitGenerationTask } from './services/taskApi';
import { compressImage, createThumbnail, downloadBase64Image, getImageResultSrc, isAppImagePath, isRemoteImageResult, readImageDimensions } from './services/imageUtils';
import { MODEL_OPTIONS, formatAspectRatioLabel, formatDuration, formatResolutionLabel, getModelLabel } from './services/displayFormat';
import { clearServerRecords, deleteServerRecord, listServerRecords, recordImageUrl, saveServerRecord, type ServerRecordMeta } from './services/recordsApi';
import {
  getSettings,
  saveSettings,
  type AppSettings,
  type CategorizedImages,
  type EmbeddedApiLog,
  type GenerationModel,
  type GenerationRecord,
  type OutputFormat,
  type SelectedReference,
} from './services/database';

type DemoMode = 'simple' | 'pro';
type ToastType = 'success' | 'error' | 'info';
type StudioView = 'create' | 'records';

interface Toast {
  id: number;
  message: string;
  type: ToastType;
}

interface GenerationStatus {
  state: 'idle' | 'submitting' | 'polling' | 'success' | 'error';
  message: string;
  startedAt?: number;
  apiLog?: EmbeddedApiLog;
}

interface ResultImage {
  id: string;
  image: string;
  mimeType: string;
  outputIndex: number;
  generationModel: GenerationModel;
  taskId?: string;
  runIndex?: number;
  referenceIndex?: number;
  variantLabel?: string;
}

interface LightboxState {
  src: string;
  fallbackSrc?: string;
  scale: number;
}

interface ResultModelGroup {
  model: GenerationModel;
  items: ResultImage[];
}

interface ResultProductGroup {
  referenceIndex: number;
  thumbnail?: string;
  modelGroups: ResultModelGroup[];
  total: number;
}

const PRO_SHOOTING_ANGLES = [
  { value: 'front', label: '正视图', prompt: '正视图，床品完整铺陈，画面稳定端正。' },
  { value: 'top', label: '俯拍图', prompt: '俯拍视角，突出图案排布、床面比例和整体铺陈。' },
  { value: 'side', label: '侧拍图', prompt: '侧拍视角，表现床品厚度、层次和自然垂落。' },
  { value: 'fortyfive', label: '45°斜角', prompt: '45度斜角视角，兼顾空间层次与产品体积感。' },
  { value: 'fabric_detail', label: '细节-面料', prompt: '面料细节特写，突出纹理、织法、触感和材质真实度。' },
  { value: 'pillow_detail', label: '细节-枕芯', prompt: '枕芯或枕套细节特写，表现蓬松度、边缘和缝线。' },
  { value: 'touch_detail', label: '细节-手拿面料', prompt: '手拿面料细节，表现柔软度、厚薄、垂感和真实触感。' },
  { value: 'bed_sheet_detail', label: '细节-床单', prompt: '床单局部细节，表现铺展、褶皱、边角和面料质感。' },
] as const;

const PRO_PRODUCT_STYLES = [
  '四件套', '被芯', '夏被', '床单', '床笠', '床裙', '夹棉床笠', '床靠垫', '床单款凉席', '床笠款凉席', '床裙款凉席', '方形抱枕', '毛毯', '上下铺', '枕芯', '羽绒被', '儿童床垫', '夹棉床垫',
] as const;

const PRO_MATERIALS = ['棉', '磨毛', '双层纱', '提花', '皱皱纱', '水洗棉', '缎面', '绒', '亚麻', '老粗布', '针织棉', '凉感丝', '冰豆豆'] as const;

const PRO_PHOTO_STYLES = ['夏日清新风', '奶油治愈风', '日式侘寂风', '森林秘境风', '复古中古风', '浪漫田园风', '意式轻奢风', '海滨度假风', '美式多巴胺风', '光影艺术风', '可爱童趣风', '简约现代风'] as const;

const PRO_SHOT_DISTANCES = [
  { value: 'wide', label: '远景', description: '展示完整床品与房间环境，产品在画面中占比适中，适合看整体搭配。', prompt: '远景构图：展示完整床品与周围房间环境，产品主体完整可见，保留空间氛围和整体搭配关系。' },
  { value: 'medium', label: '中景', description: '以产品主体为中心，保留少量环境，适合看款式和铺陈结构。', prompt: '中景构图：以产品主体为画面核心，保留少量床头、床沿或环境信息，清楚呈现款式、层次和铺陈结构。' },
  { value: 'close', label: '近景', description: '拉近到产品局部，突出图案、边缘、厚度和面料质感。', prompt: '近景构图：镜头靠近产品局部，重点呈现图案、边缘、厚度、褶皱和面料质感，主体占据画面大部分。' },
  { value: 'macro', label: '特写', description: '非常近的细节镜头，用于查看织纹、缝线、触感和局部褶皱。', prompt: '特写构图：非常近距离拍摄产品细节，清晰呈现织纹、缝线、纤维触感、局部褶皱和材质真实度，背景只作为轻微衬托。' },
] as const;

const PRO_WRINKLE_LEVELS = [
  { value: 'flat', label: '平整', description: '床面干净顺滑，只保留自然布料纹理。', prompt: '褶皱度：平整顺滑，床面铺展干净，几乎没有明显折痕，只保留真实布料的轻微纹理。' },
  { value: 'slight', label: '轻微褶皱', description: '少量自然波纹，适合干净但不僵硬的棚拍效果。', prompt: '褶皱度：轻微自然褶皱，床面有少量柔和波纹和轻浅折痕，整体仍保持整洁、舒展。' },
  { value: 'natural', label: '自然褶皱', description: '中等布料起伏，更像真实使用和自然铺陈。', prompt: '褶皱度：自然中等褶皱，布料有可见起伏、垂坠和真实折痕，呈现生活化但有整理过的状态。' },
  { value: 'rich', label: '丰富褶皱', description: '明显起伏和堆叠，用于突出柔软、厚度和垂感。', prompt: '褶皱度：丰富明显褶皱，布料形成较多起伏、堆叠和阴影层次，突出柔软度、厚度和垂坠感。' },
] as const;

const ASPECT_RATIOS = ['smart', '1:1', '3:4', '4:3', '2:3', '3:2', '4:5', '5:4', '9:16', '16:9', '21:9'];
const IMAGE_SIZES = ['1K', '2K', '4K'];
const OUTPUT_FORMATS: OutputFormat[] = ['png', 'jpeg', 'webp'];

const emptyImages: CategorizedImages = { ecommerce: [] };
const SMART_RATIO_DEFAULT_MIGRATION_KEY = 'product-remake-smart-ratio-default-v1';
/** 服务端记录清单条目映射为 UI 用的 GenerationRecord（完整图走 /api/records/<id> 按需加载）。 */
function serverRecordToGeneration(meta: ServerRecordMeta): GenerationRecord {
  return {
    id: meta.id,
    createdAt: meta.createdAt,
    prompt: meta.prompt,
    resultImage: meta.remoteUrl || recordImageUrl(meta.id),
    resultMimeType: 'image/url',
    resultThumbnail: meta.thumbnailBase64,
    resultThumbnailMimeType: meta.thumbnailMimeType,
    aspectRatio: meta.aspectRatio,
    imageSize: meta.imageSize,
    outputFormat: meta.outputFormat as OutputFormat,
    generationModel: meta.model as GenerationModel,
    outputIndex: 1,
  };
}

function parseTaskImage(image: string, outputIndex: number, generationModel: GenerationModel, taskId?: string, runIndex?: number, referenceIndex?: number, variantLabel?: string): ResultImage {
  const id = `${taskId || 'task'}-${generationModel}-${referenceIndex || 1}-${runIndex || 1}-${outputIndex}-${Math.random().toString(36).slice(2, 8)}`;
  const dataUrlMatch = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s);
  if (dataUrlMatch) return { id, image: dataUrlMatch[2], mimeType: dataUrlMatch[1], outputIndex, generationModel, taskId, runIndex, referenceIndex, variantLabel };
  if (/^https?:\/\//i.test(image) || isAppImagePath(image)) return { id, image, mimeType: 'image/url', outputIndex, generationModel, taskId, runIndex, referenceIndex, variantLabel };
  return { id, image, mimeType: 'image/png', outputIndex, generationModel, taskId, runIndex, referenceIndex, variantLabel };
}

function handleResultImageError(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  if (image.dataset.fallbackAttempted === 'true') {
    image.src = getImageResultSrc('', '');
    return;
  }

  image.dataset.fallbackAttempted = 'true';
  const fallbackSrc = getImageResultSrc(image.currentSrc || image.src, 'image/url');
  image.src = fallbackSrc !== image.src ? fallbackSrc : getImageResultSrc('', '');
}


/** 单次生成最多并行提交的任务数，避免参考图×角度×模型×次数瞬间打满上游触发限流。 */
const GENERATION_CONCURRENCY = 4;

/** 限制并发的 map：按 limit 分批执行 mapper，保持返回结果与输入顺序一致。 */
async function mapWithConcurrency<T, R>(items: T[], limit: number, mapper: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function buildReferenceFromImage(base64: string, mimeType: string, thumbnail: string, sourceWidth?: number, sourceHeight?: number): SelectedReference {
  return {
    id: `reference-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    base64,
    mimeType,
    thumbnail,
    sourceWidth,
    sourceHeight,
  };
}

function getReferenceLightboxSrc(reference: SelectedReference | undefined, thumbnail: string | undefined): Pick<LightboxState, 'src' | 'fallbackSrc'> {
  const thumbnailSrc = thumbnail ? getImageResultSrc(thumbnail, 'image/jpeg') : undefined;
  if (reference?.base64) {
    return {
      src: getImageResultSrc(reference.base64, reference.mimeType || 'image/jpeg'),
      fallbackSrc: thumbnailSrc,
    };
  }
  return {
    src: thumbnailSrc || getImageResultSrc('', ''),
  };
}

function getReferenceThumbnailSrc(reference: SelectedReference): string {
  return reference.thumbnail
    ? getImageResultSrc(reference.thumbnail, 'image/jpeg')
    : getImageResultSrc(reference.base64, reference.mimeType || 'image/jpeg');
}

export default function App() {
  const { i18n } = useTranslation();
  const [mode, setMode] = useState<DemoMode>('simple');
  const [references, setReferences] = useState<SelectedReference[]>([]);
  const [proAngles, setProAngles] = useState<string[]>([]);
  const [proProductStyle, setProProductStyle] = useState<string>('');
  const [proMaterials, setProMaterials] = useState<string[]>([]);
  const [proPhotoStyle, setProPhotoStyle] = useState<string>('');
  const [proShotDistance, setProShotDistance] = useState<string>('');
  const [proWrinkleLevel, setProWrinkleLevel] = useState<string>('');
  const [aspectRatio, setAspectRatio] = useState('smart');
  const [imageSize, setImageSize] = useState('2K');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('png');
  const [generationModels, setGenerationModels] = useState<GenerationModel[]>(['banana2']);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [generationCount, setGenerationCount] = useState(1);
  const [status, setStatus] = useState<GenerationStatus>({ state: 'idle', message: '准备就绪' });
  const [results, setResults] = useState<ResultImage[]>([]);
  const [records, setRecords] = useState<GenerationRecord[]>([]);
  const [activeView, setActiveView] = useState<StudioView>('create');
  const [recordSearch, setRecordSearch] = useState('');
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [lightbox, setLightbox] = useState<LightboxState | null>(null);
  const [selectedResultIds, setSelectedResultIds] = useState<Set<string>>(() => new Set());
  const [promptPreview, setPromptPreview] = useState('');
  const [promptOverride, setPromptOverride] = useState<string | null>(null);
  const [promptPreviewError, setPromptPreviewError] = useState('');

  const promptKey = mode === 'pro' ? 'product_retake.pro' : 'product_retake.simple';
  const previewOptionKeys = useMemo<Record<string, string[]>>(() => {
    if (mode !== 'pro') return {};
    return {
      productStyle: proProductStyle ? [proProductStyle] : [],
      material: proMaterials,
      photoStyle: proPhotoStyle ? [proPhotoStyle] : [],
      shootingAngle: proAngles.length ? [proAngles[proAngles.length - 1]] : [],
      shotDistance: proShotDistance ? [proShotDistance] : [],
      wrinkleLevel: proWrinkleLevel ? [proWrinkleLevel] : [],
    };
  }, [mode, proProductStyle, proMaterials, proPhotoStyle, proAngles, proShotDistance, proWrinkleLevel]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      fetchPromptPreview({ mode, promptKey, optionKeys: previewOptionKeys })
        .then(prompt => { if (!cancelled) { setPromptPreview(prompt); setPromptPreviewError(''); } })
        .catch(error => { if (!cancelled) setPromptPreviewError(error instanceof Error ? error.message : String(error)); });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [mode, promptKey, previewOptionKeys]);

  const showToast = useCallback((message: string, type: ToastType) => {
    const id = Date.now() + Math.random();
    setToasts(prev => [...prev, { id, message, type }]);
    window.setTimeout(() => setToasts(prev => prev.filter(item => item.id !== id)), 3600);
  }, []);

  const applySettings = useCallback((settings: AppSettings) => {
    setAppSettings(settings);
    setGenerationModels(settings.generationModels?.length ? settings.generationModels : ['banana2']);
    setAspectRatio(settings.defaultAspectRatio || 'smart');
    setImageSize(settings.defaultImageSize || '2K');
    setOutputFormat(settings.defaultOutputFormat || 'png');
    if (settings.language) i18n.changeLanguage(settings.language);
  }, [i18n]);

  useEffect(() => {
    getSettings().then(settings => {
      const migrated = window.localStorage.getItem(SMART_RATIO_DEFAULT_MIGRATION_KEY) === '1';
      if (!migrated) {
        const nextSettings = { ...settings, defaultAspectRatio: 'smart' };
        window.localStorage.setItem(SMART_RATIO_DEFAULT_MIGRATION_KEY, '1');
        saveSettings({ defaultAspectRatio: 'smart' }).catch(error => console.warn('[App] 默认智能比例迁移失败:', error));
        applySettings(nextSettings);
        return;
      }
      applySettings(settings);
    }).catch(error => console.warn('[App] 设置加载失败:', error));
    listServerRecords(200).then(metas => setRecords(metas.map(serverRecordToGeneration))).catch(error => console.warn('[App] 生成记录加载失败:', error));
  }, [applySettings]);


  useEffect(() => {
    setSelectedResultIds(prev => {
      const validIds = new Set(results.map(result => result.id));
      const next = new Set(Array.from(prev).filter(id => validIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [results]);

  const handleFilesChange = useCallback(async (fileList: FileList | null) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    try {
      const nextReferences = await Promise.all(files.map(async file => {
        const dimensions = await readImageDimensions(file);
        const compressed = await compressImage(file, 1600, 0.88);
        const thumbnail = await createThumbnail(compressed.base64, compressed.mimeType, 360);
        return buildReferenceFromImage(compressed.base64, compressed.mimeType, thumbnail, dimensions.width, dimensions.height);
      }));
      setReferences(prev => [...prev, ...nextReferences]);
      showToast(`已载入 ${nextReferences.length} 张参考图`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : '图片处理失败', 'error');
    }
  }, [showToast]);

  const unsupportedTierRatio = imageSize === '1K' && aspectRatio === '21:9';
  const effectiveGenerationModels = useMemo<GenerationModel[]>(() => {
    if (mode === 'simple') return ['banana2'];
    return generationModels.length ? generationModels : ['banana2'];
  }, [generationModels, mode]);
  const effectiveOutputFormat = mode === 'simple' ? 'png' : outputFormat;
  const canGenerate = references.length > 0 && effectiveGenerationModels.length > 0 && generationCount > 0 && !unsupportedTierRatio && (status.state === 'idle' || status.state === 'success' || status.state === 'error');
  const generationTaskTotal = (mode === 'simple' ? Math.max(1, references.length) : Math.max(1, references.length) * Math.max(1, proAngles.length)) * effectiveGenerationModels.length * generationCount;

  const resultGroups = useMemo<ResultProductGroup[]>(() => {
    const productMap = new Map<number, ResultImage[]>();
    results.forEach(result => {
      const referenceIndex = result.referenceIndex || 1;
      const existing = productMap.get(referenceIndex) || [];
      existing.push(result);
      productMap.set(referenceIndex, existing);
    });

    return Array.from(productMap.entries())
      .sort(([leftIndex], [rightIndex]) => leftIndex - rightIndex)
      .map(([referenceIndex, productResults]) => {
        const modelGroups = MODEL_OPTIONS
          .map(option => ({
            model: option.value,
            items: productResults
              .filter(result => result.generationModel === option.value)
              .sort((left, right) => (left.variantLabel || '').localeCompare(right.variantLabel || '', 'zh-CN') || (left.runIndex || 0) - (right.runIndex || 0) || left.outputIndex - right.outputIndex),
          }))
          .filter(group => group.items.length > 0);

        return {
          referenceIndex,
          thumbnail: references[referenceIndex - 1]?.thumbnail,
          modelGroups,
          total: productResults.length,
        };
      });
  }, [references, results]);

  const selectedResults = useMemo(() => results.filter(result => selectedResultIds.has(result.id)), [results, selectedResultIds]);

  const openLightbox = useCallback((src: string, fallbackSrc?: string) => {
    setLightbox({ src, fallbackSrc, scale: 1 });
  }, []);

  const handleLightboxImageError = useCallback(() => {
    setLightbox(prev => {
      if (!prev?.fallbackSrc || prev.src === prev.fallbackSrc) return prev;
      return { ...prev, src: prev.fallbackSrc, fallbackSrc: undefined, scale: 1 };
    });
  }, []);

  const handleLightboxWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const direction = event.deltaY < 0 ? 1 : -1;
    setLightbox(prev => prev ? { ...prev, scale: Math.min(6, Math.max(1, Number((prev.scale + direction * 0.25).toFixed(2)))) } : prev);
  }, []);

  const setResultSelection = useCallback((items: ResultImage[], checked: boolean) => {
    setSelectedResultIds(prev => {
      const next = new Set(prev);
      items.forEach(item => {
        if (checked) next.add(item.id);
        else next.delete(item.id);
      });
      return next;
    });
  }, []);

  const toggleResultSelection = useCallback((id: string) => {
    setSelectedResultIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleDownloadSelectedResults = useCallback(() => {
    if (selectedResults.length === 0) {
      showToast('请先勾选要下载的结果图', 'info');
      return;
    }
    selectedResults.forEach((result, index) => {
      const extension = result.mimeType === 'image/url'
        ? 'jpg'
        : (result.mimeType.split('/')[1] || outputFormat || 'jpg').replace('jpeg', 'jpg');
      const variant = (result.variantLabel || 'result').replace(/[\\/:*?"<>|\s]+/g, '-');
      const filename = `product-${result.referenceIndex || 1}-${result.generationModel}-${variant}-${result.runIndex || index + 1}.${extension}`;
      downloadBase64Image(result.image, result.mimeType, filename);
    });
    showToast(`已触发下载 ${selectedResults.length} 张图片`, 'success');
  }, [outputFormat, selectedResults, showToast]);

  const updateGenerationCount = useCallback((value: string) => {
    const parsed = Number(value);
    setGenerationCount(Number.isFinite(parsed) ? Math.min(8, Math.max(1, Math.round(parsed))) : 1);
  }, []);

  const toggleProAngle = useCallback((nextAngle: string) => {
    setProAngles(prev => {
      return prev.includes(nextAngle) ? prev.filter(item => item !== nextAngle) : [...prev, nextAngle];
    });
  }, []);

  const toggleGenerationModel = useCallback((nextModel: GenerationModel) => {
    setGenerationModels(prev => {
      const nextModels = prev.includes(nextModel) ? prev.filter(item => item !== nextModel) : [...prev, nextModel];
      return nextModels.length ? nextModels : [nextModel];
    });
  }, []);

  const toggleProMaterial = useCallback((material: string) => {
    setProMaterials(prev => prev.includes(material) ? prev.filter(item => item !== material) : [...prev, material]);
  }, []);

  const handleGenerate = useCallback(async () => {
    if (references.length === 0) {
      showToast('请先上传参考图', 'error');
      return;
    }
    if (unsupportedTierRatio) {
      showToast('1K 暂不支持 21:9，请切换到 2K 或 4K。', 'error');
      return;
    }

    const startedAt = Date.now();
    const promptOverrideValue = promptOverride !== null && promptOverride.trim() ? promptOverride : undefined;
    setResults([]);
    setSelectedResultIds(new Set());
    const referenceBatches = mode === 'simple'
      ? references.map((reference, index) => ({ referenceIndex: index + 1, taskImages: { ...emptyImages, ecommerce: [reference] }, variantKey: undefined as string | undefined, variantLabel: undefined as string | undefined }))
      : references.flatMap((reference, index) => (proAngles.length ? proAngles : [undefined]).map(angleValue => {
        const option = angleValue ? PRO_SHOOTING_ANGLES.find(item => item.value === angleValue) : undefined;
        return { referenceIndex: index + 1, taskImages: { ...emptyImages, ecommerce: [reference] }, variantKey: option?.value, variantLabel: option?.label };
      }));
    const generationRequests = referenceBatches.flatMap(({ referenceIndex, taskImages, variantKey, variantLabel }) => (
      effectiveGenerationModels.flatMap(generationModel => (
        Array.from({ length: generationCount }, (_item, index) => ({ generationModel, runIndex: index + 1, referenceIndex, taskImages, variantKey, variantLabel }))
      ))
    ));
    setStatus({ state: 'submitting', message: `正在提交 ${generationRequests.length} 个并行任务`, startedAt });

    try {
      let completedCount = 0;
      let failedCount = 0;
      const taskResults = await mapWithConcurrency(generationRequests, GENERATION_CONCURRENCY, async ({ generationModel, runIndex, referenceIndex, taskImages, variantKey, variantLabel }) => {
        try {
        const submitted = await submitGenerationTask({
          taskType: 'product_retake',
          mode,
          promptKey: mode === 'pro' ? 'product_retake.pro' : 'product_retake.simple',
          prompt: promptOverrideValue,
          optionKeys: mode === 'pro' ? {
            productStyle: proProductStyle ? [proProductStyle] : [],
            material: proMaterials,
            photoStyle: proPhotoStyle ? [proPhotoStyle] : [],
            shootingAngle: variantKey ? [variantKey] : [],
            shotDistance: proShotDistance ? [proShotDistance] : [],
            wrinkleLevel: proWrinkleLevel ? [proWrinkleLevel] : [],
          } : {},
          model: generationModel,
          images: taskImages,
          aspectRatio,
          resolution: 'auto',
          imageSize,
          outputFormat: effectiveOutputFormat,
          productStyle: mode === 'pro' ? proProductStyle : undefined,
          material: mode === 'pro' ? proMaterials : undefined,
          photoStyle: mode === 'pro' ? proPhotoStyle : undefined,
          shootingAngle: mode === 'pro' && variantKey ? [variantKey] : undefined,
          shotDistance: mode === 'pro' ? proShotDistance : undefined,
          wrinkleLevel: mode === 'pro' ? proWrinkleLevel : undefined,
          gptImage2Channel: appSettings?.gptImage2Channel,
          gptImage2Provider: appSettings?.gptImage2Provider,
          banana2Provider: appSettings?.banana2Provider,
          bananaRouterBanana2Model: appSettings?.bananaRouterBanana2Model,
          bananaRouterBanana2ProModel: appSettings?.bananaRouterBanana2ProModel,
        });
        setStatus({ state: 'polling', message: `${referenceIndex ? `参考图 ${referenceIndex} · ` : ''}${variantLabel ? `${variantLabel} · ` : ''}${getModelLabel(generationModel)} 第 ${runIndex} 次任务已提交：${submitted.taskId}`, startedAt });
        const task = await pollGenerationTask(submitted.taskId);
        const taskImagesResult = task.results?.length
          ? task.results.map(item => `data:${item.mimeType};base64,${item.base64}`)
          : task.images || [];
        const modelResults = taskImagesResult.map((image, index) => parseTaskImage(image, (runIndex - 1) * 10 + index + 1, generationModel, submitted.taskId, runIndex, referenceIndex, variantLabel));
        if (modelResults.length === 0) throw new Error(`${getModelLabel(generationModel)} 任务成功但没有返回图片`);
        setResults(prev => [...prev, ...modelResults]);
        completedCount += modelResults.length;
        setStatus({ state: 'polling', message: `已返回 ${completedCount} / ${generationRequests.length} 个结果，继续等待其余任务`, startedAt, apiLog: task.apiLog || undefined });

        for (const item of modelResults) {
          const isRemote = isRemoteImageResult(item.image, item.mimeType);
          const resultThumbnail = isRemote
            ? undefined
            : await createThumbnail(item.image, item.mimeType, 360).catch(() => undefined);
          // 持久化到服务端文件夹（不限条数、跨刷新保留；纯本地磁盘，不消耗 token）
          const meta = await saveServerRecord({
            prompt: task.prompt || task.promptKey || 'product_retake',
            model: item.generationModel,
            aspectRatio,
            imageSize,
            outputFormat: effectiveOutputFormat,
            imageBase64: isRemote ? undefined : item.image,
            mimeType: item.mimeType,
            remoteUrl: isRemote ? item.image : undefined,
            thumbnailBase64: resultThumbnail,
            thumbnailMimeType: resultThumbnail ? 'image/jpeg' : undefined,
          }).catch(error => { console.warn('[App] 生成记录落盘失败:', error); return null; });
          if (meta) setRecords(prev => [serverRecordToGeneration(meta), ...prev]);
        }
        return { status: 'fulfilled' as const, generationModel, runIndex, referenceIndex, taskId: submitted.taskId, task, modelResults };
        } catch (error) {
          failedCount += 1;
          const message = error instanceof Error ? error.message : String(error);
          setStatus({ state: 'polling', message: `${referenceIndex ? `参考图 ${referenceIndex} · ` : ''}${variantLabel ? `${variantLabel} · ` : ''}${getModelLabel(generationModel)} 第 ${runIndex} 次失败：${message}`, startedAt });
          return { status: 'rejected' as const, generationModel, runIndex, referenceIndex, reason: error };
        }
      });

      const fulfilled = taskResults.filter(item => item.status === 'fulfilled');
      const rejected = taskResults.filter(item => item.status === 'rejected');
      const nextResults = fulfilled.flatMap(item => item.modelResults);
      if (nextResults.length === 0) {
        throw new Error(rejected.map(item => item.reason instanceof Error ? item.reason.message : String(item.reason)).join('；') || '所有模型都没有返回图片');
      }

      const durationMs = Date.now() - startedAt;
      const latestApiLog = fulfilled[fulfilled.length - 1]?.task.apiLog || undefined;
      const failureMessage = failedCount ? `，${failedCount} 个任务失败` : '';
      setStatus({ state: failedCount ? 'error' : 'success', message: `已生成 ${nextResults.length} 张图${failureMessage}，结果来自服务端内存，用时 ${formatDuration(durationMs)}`, startedAt, apiLog: latestApiLog });
      showToast(failedCount ? '部分任务生成完成，部分失败' : '生成完成', failedCount ? 'info' : 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setStatus({ state: 'error', message, startedAt });
      showToast(message, 'error');
    }
  }, [appSettings, aspectRatio, effectiveGenerationModels, effectiveOutputFormat, generationCount, imageSize, mode, proAngles, proMaterials, proPhotoStyle, proProductStyle, proShotDistance, proWrinkleLevel, promptOverride, references, showToast, unsupportedTierRatio]);

  const handleDeleteRecord = useCallback(async (id: string) => {
    setRecords(prev => prev.filter(record => record.id !== id));
    await deleteServerRecord(id).catch(error => console.warn('[App] 删除生成记录失败:', error));
  }, []);

  const handleClearRecords = useCallback(async () => {
    setRecords([]);
    await clearServerRecords().catch(error => console.warn('[App] 清空生成记录失败:', error));
    showToast('生成记录已清空', 'success');
  }, [showToast]);

  const recordStats = useMemo(() => {
    const succeeded = records.filter(record => record.apiLog?.success !== false).length;
    const failed = records.filter(record => record.apiLog?.success === false).length;
    return { succeeded, failed, running: status.state === 'submitting' || status.state === 'polling' ? 1 : 0 };
  }, [records, status.state]);

  const filteredRecords = useMemo(() => {
    const keyword = recordSearch.trim().toLowerCase();
    if (!keyword) return records;
    return records.filter(record => [
      record.prompt,
      record.aspectRatio,
      record.imageSize,
      record.outputFormat,
      getModelLabel(record.generationModel),
    ].some(value => String(value || '').toLowerCase().includes(keyword)));
  }, [records, recordSearch]);

  return (
    <div className="demo-shell studio-shell">
      <aside className="studio-sidebar">
        <div className="studio-brand">
          <span className="studio-brand-mark">AI</span>
          <div>
            <strong>产品重拍 Demo</strong>
            <small>Product Rephoto</small>
          </div>
        </div>
        <nav className="studio-nav" aria-label="工作区导航">
          <button className={activeView === 'create' ? 'active' : ''} type="button" onClick={() => setActiveView('create')}>生成创作</button>
          <button className={activeView === 'records' ? 'active' : ''} type="button" onClick={() => setActiveView('records')}>生成记录</button>
          <button type="button" onClick={() => setShowSettings(true)}>设置</button>
        </nav>
      </aside>

      <section className="studio-main">
        <header className="studio-topbar">
          {activeView === 'create' ? (
            <div className="studio-mode-tabs" role="tablist" aria-label="生成模式">
              <button className={mode === 'simple' ? 'active' : ''} onClick={() => setMode('simple')}>简单模式</button>
              <button className={mode === 'pro' ? 'active' : ''} onClick={() => setMode('pro')}>专业模式</button>
            </div>
          ) : <div className="studio-page-title">生成记录</div>}
          <div className="studio-top-actions">
            <button className="studio-icon-btn" onClick={() => setShowSettings(true)}>设置</button>
            <button className="studio-generate-top" disabled={!canGenerate} onClick={() => void handleGenerate()}>
              {status.state === 'submitting' || status.state === 'polling' ? '生成中' : '生成'}
            </button>
          </div>
        </header>

        {activeView === 'create' && <main className="studio-content">
          <section className="studio-left-panel">
            <div className="studio-card">
              <div className="studio-card-header">
                <h2>{mode === 'pro' ? '上传图片' : '参考图'} <b>（必传）</b></h2>
                <span>{references.length} 张</span>
              </div>
              <div className="reference-tile-grid">
                {references.map(item => (
                  <div className="reference-tile" key={item.id}>
                    <img src={getReferenceThumbnailSrc(item)} alt="参考图预览" />
                  </div>
                ))}
                <label className="reference-add-tile">
                  <span>+</span>
                  <strong>上传参考图</strong>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    onChange={event => {
                      void handleFilesChange(event.target.files);
                      event.currentTarget.value = '';
                    }}
                  />
                </label>
              </div>
              {mode !== 'pro' && <p className="studio-help">支持 JPG / PNG / WEBP。简单模式会把每张图拆成独立任务。</p>}
              {references.length > 0 && <button className="studio-link-btn" onClick={() => setReferences([])}>清空参考图</button>}
            </div>

            {mode === 'pro' && (
              <div className="studio-card pro-control-card">
                <section className="pro-control-section">
                  <div className="pro-section-title"><strong>拍摄角度</strong><span>多选，每个角度生成 1 张图片</span></div>
                  <div className="pro-angle-grid">
                    {PRO_SHOOTING_ANGLES.map(option => (
                      <button key={option.value} type="button" className={proAngles.includes(option.value) ? 'active' : ''} onClick={() => toggleProAngle(option.value)}>
                        <b>{option.label}</b>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="pro-control-section">
                  <div className="pro-section-title"><strong>款式</strong></div>
                  <div className="pro-style-grid">
                    {PRO_PRODUCT_STYLES.map(style => (
                      <button key={style} type="button" className={proProductStyle === style ? 'active' : ''} onClick={() => setProProductStyle(prev => prev === style ? '' : style)}>
                        <b>{style}</b>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="pro-control-section">
                  <div className="pro-section-title"><strong>面料材质</strong></div>
                  <div className="pro-chip-grid">
                    {PRO_MATERIALS.map(material => (
                      <button key={material} type="button" className={proMaterials.includes(material) ? 'active' : ''} onClick={() => toggleProMaterial(material)}>{material}</button>
                    ))}
                  </div>
                </section>

                <section className="pro-control-section">
                  <div className="pro-section-title"><strong>拍摄风格</strong><span>选择搭配环境</span></div>
                  <div className="pro-chip-grid">
                    {PRO_PHOTO_STYLES.map(style => (
                      <button key={style} type="button" className={proPhotoStyle === style ? 'active' : ''} onClick={() => setProPhotoStyle(prev => prev === style ? '' : style)}>{style}</button>
                    ))}
                  </div>
                </section>

                <section className="pro-control-section">
                  <div className="pro-section-title"><strong>景别距离</strong></div>
                  <div className="pro-detail-option-grid">
                    {PRO_SHOT_DISTANCES.map(option => (
                      <button key={option.value} type="button" className={proShotDistance === option.value ? 'active' : ''} onClick={() => setProShotDistance(prev => prev === option.value ? '' : option.value)}>
                        <strong>{option.label}</strong>
                      </button>
                    ))}
                  </div>
                </section>

                <section className="pro-control-section">
                  <div className="pro-section-title"><strong>褶皱度</strong></div>
                  <div className="pro-detail-option-grid">
                    {PRO_WRINKLE_LEVELS.map(option => (
                      <button key={option.value} type="button" className={proWrinkleLevel === option.value ? 'active' : ''} onClick={() => setProWrinkleLevel(prev => prev === option.value ? '' : option.value)}>
                        <strong>{option.label}</strong>
                      </button>
                    ))}
                  </div>
                </section>
              </div>
            )}

            <div className="studio-card">
              <div className="studio-card-header"><h2>参数设置</h2></div>
              <div className="studio-form-grid">
                {mode === 'pro' && (
                  <div className="model-select-field">
                    <span>生图模型</span>
                    <div className="model-toggle-grid">
                      {MODEL_OPTIONS.map(option => (
                        <button key={option.value} type="button" className={generationModels.includes(option.value) ? 'active' : ''} onClick={() => toggleGenerationModel(option.value)}>{option.label}</button>
                      ))}
                    </div>
                  </div>
                )}
                <label><span>比例</span><select value={aspectRatio} onChange={event => setAspectRatio(event.target.value)}>{ASPECT_RATIOS.map(value => <option key={value} value={value}>{formatAspectRatioLabel(value)}</option>)}</select></label>
                <label><span>尺寸</span><select value={imageSize} onChange={event => setImageSize(event.target.value)}>{IMAGE_SIZES.map(value => <option key={value} value={value}>{formatResolutionLabel(value)}</option>)}</select></label>
                {mode === 'pro' && <label><span>格式</span><select value={outputFormat} onChange={event => setOutputFormat(event.target.value as OutputFormat)}>{OUTPUT_FORMATS.map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}</select></label>}
                <label><span>次数</span><input className="studio-number-input" type="number" min={1} max={8} step={1} value={generationCount} onChange={event => updateGenerationCount(event.target.value)} /></label>
              </div>
              {unsupportedTierRatio && <p className="studio-help" style={{ color: 'var(--danger)' }}>1K 暂不支持 21:9，请切换到 2K 或 4K。</p>}
              <button className="studio-primary-action" disabled={!canGenerate} onClick={() => void handleGenerate()}>
                {status.state === 'submitting' || status.state === 'polling' ? '生成中...' : `立即生成（共计 ${generationTaskTotal} 张图）`}
              </button>
              <p className={`studio-status ${status.state}`}>{status.message}</p>
            </div>
          </section>

          <section className="studio-center-panel">
            <div className="studio-card prompt-preview-card">
              <div className="studio-card-header">
                <h2>提示词预览 <b>（可编辑）</b></h2>
                <button className="studio-link-btn" type="button" disabled={promptOverride === null} onClick={() => setPromptOverride(null)}>恢复默认</button>
              </div>
              <textarea
                className="prompt-preview-textarea"
                rows={14}
                spellCheck={false}
                value={promptOverride !== null ? promptOverride : promptPreview}
                placeholder={promptPreviewError ? `预览加载失败：${promptPreviewError}` : '正在加载提示词预览…'}
                onChange={event => setPromptOverride(event.target.value)}
              />
              <p className="studio-help">
                {promptOverride !== null
                  ? '已手动修改：本次生成将使用上方文本，并覆盖所有参考图与拍摄角度的自动拼装。'
                  : '可直接编辑上方文本调试提示词；编辑后将覆盖服务端按选项自动拼装的结果。'}
                {mode === 'pro' && proAngles.length > 1 && promptOverride === null ? ' 多角度时预览仅展示最近选择的角度，实际生成各角度仍会套用各自构图描述。' : ''}
              </p>
            </div>

            <div className="studio-card result-studio-card">
              <div className="studio-card-header">
                <div>
                  <h2>{effectiveGenerationModels.length > 1 ? '多模型结果对比' : '生成结果'} <b className={status.state}>{status.state === 'success' ? '成功' : status.state === 'error' ? '失败' : ''}</b></h2>
                  <small>{results.length ? `${resultGroups.length} 个产品组 · ${results.length} 张结果` : status.startedAt ? new Date(status.startedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '等待生成'}</small>
                </div>
                <div className="result-header-actions">
                  {results.length > 0 && <button className="studio-mini-btn" onClick={() => setResultSelection(results, selectedResultIds.size !== results.length)}>{selectedResultIds.size === results.length ? '取消全选' : '全选'}</button>}
                  {results.length > 0 && <button className="studio-mini-btn" disabled={selectedResults.length === 0} onClick={handleDownloadSelectedResults}>下载已选 {selectedResults.length}</button>}
                </div>
              </div>
              {results.length > 0 ? (
                <div className="result-review-board">
                  {resultGroups.map(productGroup => {
                    const productItems = productGroup.modelGroups.flatMap(group => group.items);
                    const selectedProductCount = productItems.filter(item => selectedResultIds.has(item.id)).length;
                    return (
                      <section className="result-product-group" key={productGroup.referenceIndex}>
                        <div className="result-product-header">
                          <div className="result-product-title">
                            {productGroup.thumbnail ? (
                              <button
                                type="button"
                                className="result-product-thumb"
                                title="点击放大原参考图，便于和生成结果对比"
                                onClick={() => {
                                  const reference = references[productGroup.referenceIndex - 1];
                                  const preview = getReferenceLightboxSrc(reference, productGroup.thumbnail);
                                  openLightbox(preview.src, preview.fallbackSrc);
                                }}
                              >
                                <img src={getImageResultSrc(productGroup.thumbnail, 'image/jpeg')} alt={`产品图 ${productGroup.referenceIndex}`} />
                              </button>
                            ) : <span className="result-product-placeholder">{productGroup.referenceIndex}</span>}
                            <div><strong>产品图 {productGroup.referenceIndex}</strong><small>{productGroup.modelGroups.length} 个模型 · {productGroup.total} 张结果 · 已选 {selectedProductCount}</small></div>
                          </div>
                          <button className="studio-mini-btn" onClick={() => setResultSelection(productItems, selectedProductCount !== productItems.length)}>{selectedProductCount === productItems.length ? '取消本组' : '选择本组'}</button>
                        </div>
                        <div className="result-model-board">
                          {productGroup.modelGroups.map(modelGroup => {
                            const selectedModelCount = modelGroup.items.filter(item => selectedResultIds.has(item.id)).length;
                            return (
                              <section className="result-model-group" key={`${productGroup.referenceIndex}-${modelGroup.model}`}>
                                <div className="result-model-header">
                                  <div><strong>{getModelLabel(modelGroup.model)}</strong><small>{modelGroup.items.length} 张 · 已选 {selectedModelCount}</small></div>
                                  <button type="button" onClick={() => setResultSelection(modelGroup.items, selectedModelCount !== modelGroup.items.length)}>{selectedModelCount === modelGroup.items.length ? '取消' : '选择'}</button>
                                </div>
                                <div className="studio-result-grid result-model-grid">
                                  {modelGroup.items.map(result => {
                                    const src = getImageResultSrc(result.image, result.mimeType);
                                    const checked = selectedResultIds.has(result.id);
                                    return (
                                      <article className={`result-review-card ${checked ? 'selected' : ''}`} key={result.id}>
                                        <label className="result-select-box" onClick={event => event.stopPropagation()}>
                                          <input type="checkbox" checked={checked} onChange={() => toggleResultSelection(result.id)} />
                                          <span>{checked ? '已选' : '选择'}</span>
                                        </label>
                                        <button type="button" onClick={() => openLightbox(src)}>
                                          <span>{result.variantLabel ? `${result.variantLabel} · ` : ''}{result.runIndex ? `第 ${result.runIndex} 次` : `序号 ${result.outputIndex}`}</span>
                                          <img src={src} alt={`产品图 ${productGroup.referenceIndex} ${getModelLabel(result.generationModel)} 生成结果`} onError={handleResultImageError} />
                                        </button>
                                      </article>
                                    );
                                  })}
                                </div>
                              </section>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </div>
              ) : (
                <div className="studio-empty-result">生成后的图片会显示在这里</div>
              )}
              <div className="studio-result-actions">
                <button className="studio-mini-btn" disabled={!canGenerate} onClick={() => void handleGenerate()}>重新生成</button>
              </div>
            </div>
          </section>

          <aside className="studio-right-panel">
            <div className="studio-card history-rail-card">
              <div className="studio-card-header">
                <h2>生成记录</h2>
                <span>{records.length}</span>
              </div>
              {records.length > 0 ? records.map(record => {
                const src = getImageResultSrc(record.resultThumbnail || record.resultImage, record.resultThumbnailMimeType || record.resultMimeType);
                return (
                  <article className="rail-history-item" key={record.id}>
                    <button onClick={() => openLightbox(getImageResultSrc(record.resultImage, record.resultMimeType))}><img src={src} alt="历史生成结果" /></button>
                    <div>
                      <strong>{getModelLabel(record.generationModel)}</strong>
                      <span>{new Date(record.createdAt).toLocaleString('zh-CN', { hour: '2-digit', minute: '2-digit' })} · {record.imageSize}</span>
                      <div><button onClick={() => void handleDeleteRecord(record.id)}>删除</button></div>
                    </div>
                  </article>
                );
              }) : <div className="studio-empty-small">暂无生成记录</div>}
            </div>

            <div className="studio-card settings-rail-card">
              <div className="studio-card-header"><h2>设置摘要</h2><button className="studio-mini-btn" onClick={() => setShowSettings(true)}>设置</button></div>
              <dl>
                <div><dt>比例</dt><dd>{formatAspectRatioLabel(aspectRatio)}</dd></div>
                <div><dt>尺寸</dt><dd>{formatResolutionLabel(imageSize)}</dd></div>
                {mode === 'pro' && <div><dt>模型</dt><dd>{effectiveGenerationModels.map(getModelLabel).join('、')}</dd></div>}
                <div><dt>格式</dt><dd>{effectiveOutputFormat.toUpperCase()}</dd></div>
              </dl>
            </div>
          </aside>
        </main>}

        {activeView === 'records' && (
          <RecordsView
            records={records}
            filteredRecords={filteredRecords}
            recordStats={recordStats}
            recordSearch={recordSearch}
            expandedRecordId={expandedRecordId}
            onRecordSearchChange={setRecordSearch}
            onToggleExpand={setExpandedRecordId}
            onClearRecords={() => void handleClearRecords()}
            onClose={() => setActiveView('create')}
            onRegenerate={() => void handleGenerate()}
            onDeleteRecord={id => void handleDeleteRecord(id)}
            onOpenLightbox={openLightbox}
          />
        )}
      </section>

      {showSettings && <Settings isOpen={showSettings} onClose={() => setShowSettings(false)} onSettingsChange={applySettings} />}
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)} onWheel={handleLightboxWheel}>
          <div className="lightbox-toolbar">{Math.round(lightbox.scale * 100)}%</div>
          <img src={lightbox.src} alt="放大预览" style={{ transform: `scale(${lightbox.scale})` }} onClick={event => event.stopPropagation()} onError={handleLightboxImageError} />
        </div>
      )}
      <div className="toast-stack">
        {toasts.map(toast => <div key={toast.id} className={`toast ${toast.type}`}>{toast.message}</div>)}
      </div>
    </div>
  );
}
