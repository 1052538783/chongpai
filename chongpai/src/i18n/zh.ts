/**
 * i18n 中文语言包
 */
const zh = {
  translation: {


    'settings.title': '设置',
    'settings.gptImage2Channel': 'Image2 渠道',
    'settings.gptImage2Channel.all': 'GPT Image 2 All（更快，尺寸写进 Prompt）',
    'settings.gptImage2Channel.vip': 'GPT Image 2 VIP（可锁定 size，支持 4K）',
    'settings.gptImage2Channel.hint': '仅在 Image2 供应商选择 API易时生效。All 不传 size，只把比例写入 Prompt；VIP 会传精确 size 参数。',
    'settings.gptImage2Provider': 'Image2 供应商',
    'settings.gptImage2Provider.hint': '选择 Image2 背后的上游供应商。BananaRouter 使用 gpt-image-2 和 OpenAI Images 兼容接口；API易继续使用 all/vip 通道。',
    'settings.banana2Provider': 'Banana2 供应商',
    'settings.banana2Provider.hint': '只影响 Banana2。Image2 的供应商请在 Image2 供应商中单独选择。',
    'settings.bananaRouterBanana2Model': 'BananaRouter Banana2 模型 ID',
    'settings.bananaRouterBanana2Model.placeholder': '例如：gemini-3.1-flash-image-preview',
    'settings.bananaRouterBanana2Model.hint': '可在 BananaRouter /v1beta/models 返回列表中查看可用模型 ID。',
    'provider.apiyi': 'API易',
    'provider.bananarouter': 'BananaRouter',
    'settings.model': '生图模型',
    'settings.aspectRatio': '默认宽高比',
    'settings.imageSize': '默认分辨率',
    'settings.outputFormat': '默认输出格式',
    'settings.outputFormat.hint': '优先按此格式请求；模型不支持时以模型实际返回格式为准。',
    'settings.language': '语言',
    'settings.save': '保存设置',

    // 参考图上传区


    // 素材库按钮

    // 产品分类

    // 素材分类标签

    // 素材库管理

    // 素材选择弹窗

    // API 日志面板

    // 动态属性面板
    
    







    'attributes.generationModels.hint': '可同时选择多个模型；每个模型的数量会拆成多次 API 请求，并共同汇入预览。',

    'outputFormat.png': 'PNG',
    'outputFormat.jpeg': 'JPEG',
    'outputFormat.webp': 'WebP',




  },
};
export default zh;
