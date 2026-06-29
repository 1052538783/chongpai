/**
 * i18n English
 */
const en = {
  translation: {


    'settings.title': 'Settings',
    'settings.gptImage2Channel': 'Image2 Channel',
    'settings.gptImage2Channel.all': 'GPT Image 2 All (faster, size in prompt)',
    'settings.gptImage2Channel.vip': 'GPT Image 2 VIP (locked size, 4K)',
    'settings.gptImage2Channel.hint': 'Only applies when Image2 provider is APIYI. All sends no size and writes aspect ratio into the prompt; VIP sends an exact size parameter.',
    'settings.gptImage2Provider': 'Image2 Provider',
    'settings.gptImage2Provider.hint': 'Choose the upstream provider behind Image2. BananaRouter uses gpt-image-2 and OpenAI Images compatible endpoints; APIYI keeps the all/vip channels.',
    'settings.banana2Provider': 'Banana2 Provider',
    'settings.banana2Provider.hint': 'Only affects Banana2. Choose the Image2 provider separately above.',
    'settings.bananaRouterBanana2Model': 'BananaRouter Banana2 Model ID',
    'settings.bananaRouterBanana2Model.placeholder': 'e.g. gemini-3.1-flash-image-preview',
    'settings.bananaRouterBanana2Model.hint': 'Use a model ID returned by BananaRouter /v1beta/models.',
    'provider.apiyi': 'APIYI',
    'provider.bananarouter': 'BananaRouter',
    'settings.model': 'Generation Model',
    'settings.aspectRatio': 'Default Aspect Ratio',
    'settings.imageSize': 'Default Resolution',
    'settings.outputFormat': 'Default Output Format',
    'settings.outputFormat.hint': 'Preferred request format. If a model does not support format selection, its native format is used.',
    'settings.language': 'Language',
    'settings.save': 'Save Settings',




    // Product categories






    







    'attributes.generationModels.hint': 'Select multiple models; each model count sends separate API requests and merges them into one preview.',

    'outputFormat.png': 'PNG',
    'outputFormat.jpeg': 'JPEG',
    'outputFormat.webp': 'WebP',




  },
};
export default en;
