/**
 * Settings - 设置面板组件
 * 默认参数 + 语言切换
 */
import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getSettings, saveSettings, type AppSettings, type Banana2Provider, type GenerationModel, type GptImage2Channel, type GptImage2Provider, type OutputFormat } from '../../services/database';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSettingsChange: (settings: AppSettings) => void;
}

const MODEL_OPTIONS: Array<{ value: GenerationModel; label: string }> = [
  { value: 'image2', label: 'Image2' },
  { value: 'banana2', label: 'Banana2' },
  { value: 'banana2pro', label: 'Banana Pro' },
];

const ASPECT_RATIOS = ['smart', '1:1', '3:4', '4:3', '2:3', '3:2', '4:5', '5:4', '9:16', '16:9', '21:9'];
const IMAGE_SIZES = ['1K', '2K', '4K'];
const OUTPUT_FORMATS: OutputFormat[] = ['png', 'jpeg', 'webp'];

function formatAspectRatioLabel(value: string): string {
  return value === 'smart' ? '智能比例（跟随参考图）' : value;
}

export default function Settings({ isOpen, onClose, onSettingsChange }: Props) {
  const { t, i18n } = useTranslation();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saved, setSaved] = useState(false);

  // 加载设置
  useEffect(() => {
    if (isOpen) {
      getSettings().then(setSettings);
    }
  }, [isOpen]);

  // 保存设置
  const handleSave = useCallback(async () => {
    if (!settings) return;
    await saveSettings(settings);
    i18n.changeLanguage(settings.language);
    onSettingsChange(settings);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }, [settings, i18n, onSettingsChange]);

  const updateField = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setSettings(prev => prev ? ({ ...prev, [key]: value }) : prev);
    setSaved(false);
  };

  const toggleGenerationModel = (model: GenerationModel) => {
    setSettings(prev => {
      if (!prev) return prev;
      const current: GenerationModel[] = prev.generationModels?.length ? prev.generationModels : ['banana2'];
      const nextModels = current.includes(model) ? current.filter(item => item !== model) : [...current, model];
      return { ...prev, generationModels: nextModels.length ? nextModels : [model], generationModel: nextModels[0] || model };
    });
    setSaved(false);
  };

  if (!isOpen) return null;
  if (!settings) return null;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content glass-card" onClick={e => e.stopPropagation()}
        style={{ padding: 'var(--space-lg)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 'var(--space-lg)' }}>
          <h2 style={{ fontSize: '1.2rem' }}>⚙️ {t('settings.title')}</h2>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>✕</button>
        </div>
        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.model')}</label>
          <div className="model-toggle-grid settings-model-toggle">
            {MODEL_OPTIONS.map(option => (
              <button key={option.value} type="button" className={settings.generationModels?.includes(option.value) ? 'active' : ''} onClick={() => toggleGenerationModel(option.value)}>
                {option.label}
              </button>
            ))}
          </div>
          <p className="hint">{t('attributes.generationModels.hint')}</p>
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.gptImage2Provider')}</label>
          <select className="select" value={settings.gptImage2Provider || 'bananarouter'} onChange={(event) => updateField('gptImage2Provider', event.target.value as GptImage2Provider)}>
            <option value="bananarouter">{t('provider.bananarouter')}</option>
            <option value="apiyi">{t('provider.apiyi')}</option>
          </select>
          <p className="hint">{t('settings.gptImage2Provider.hint')}</p>
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.gptImage2Channel')}</label>
          <select className="select" value={settings.gptImage2Channel || 'vip'} onChange={(event) => updateField('gptImage2Channel', event.target.value as GptImage2Channel)}>
            <option value="vip">{t('settings.gptImage2Channel.vip')}</option>
            <option value="all">{t('settings.gptImage2Channel.all')}</option>
          </select>
          <p className="hint">{t('settings.gptImage2Channel.hint')}</p>
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.banana2Provider')}</label>
          <select className="select" value={settings.banana2Provider || 'bananarouter'} onChange={(event) => updateField('banana2Provider', event.target.value as Banana2Provider)}>
            <option value="bananarouter">{t('provider.bananarouter')}</option>
            <option value="apiyi">{t('provider.apiyi')}</option>
          </select>
          <p className="hint">{t('settings.banana2Provider.hint')}</p>
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.bananaRouterBanana2Model')}</label>
          <input className="input" value={settings.bananaRouterBanana2Model || ''} placeholder={t('settings.bananaRouterBanana2Model.placeholder')} onChange={(event) => updateField('bananaRouterBanana2Model', event.target.value)} />
          <p className="hint">{t('settings.bananaRouterBanana2Model.hint')}</p>
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">BananaRouter Banana Pro 模型 ID</label>
          <input className="input" value={settings.bananaRouterBanana2ProModel || ''} placeholder="例如：gemini-3-pro-image-preview" onChange={(event) => updateField('bananaRouterBanana2ProModel', event.target.value)} />
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.aspectRatio')}</label>
          <select className="select" value={settings.defaultAspectRatio} onChange={(event) => updateField('defaultAspectRatio', event.target.value)}>
            {ASPECT_RATIOS.map(value => <option key={value} value={value}>{formatAspectRatioLabel(value)}</option>)}
          </select>
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.imageSize')}</label>
          <select className="select" value={settings.defaultImageSize} onChange={(event) => updateField('defaultImageSize', event.target.value)}>
            {IMAGE_SIZES.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>

        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.outputFormat')}</label>
          <select className="select" value={settings.defaultOutputFormat || 'png'} onChange={(event) => updateField('defaultOutputFormat', event.target.value as OutputFormat)}>
            {OUTPUT_FORMATS.map(format => <option key={format} value={format}>{t(`outputFormat.${format}`)}</option>)}
          </select>
          <p className="hint">{t('settings.outputFormat.hint')}</p>
        </div>

        {/* 语言 */}
        <div style={{ marginBottom: 'var(--space-lg)' }}>
          <label className="label">{t('settings.language')}</label>
          <select
            className="select"
            value={settings.language}
            onChange={(e) => updateField('language', e.target.value)}
          >
            <option value="zh">中文</option>
            <option value="en">English</option>
          </select>
        </div>

        {/* 保存按钮 */}
        <button className="btn btn-primary btn-lg" style={{ width: '100%', padding: '12px', fontSize: '1rem' }} onClick={handleSave}>
          {saved ? '已保存设置' : `💾 ${t('settings.save')}`}
        </button>
      </div>
    </div>
  );
}
