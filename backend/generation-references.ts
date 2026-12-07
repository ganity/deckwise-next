export const referenceNames = { image: '图片', video: '视频', audio: '音频' } as const;

export type CanvasImageOptions = {
  resolutions: string[];
  ratios?: string[];
  sizeKey: 'image_size' | 'size' | 'resolution';
  dimensionsKey?: 'image_size';
  customSize?: {minPixels:number; maxPixels:number; maxAspect:number; step:number; maxSide:number};
};

export type GenerationReference = {
  kind: keyof typeof referenceNames;
  assetId: string;
  revision: string;
  label: string;
  byteLength: number;
  durationMs?: number;
  role?: 'appearance';
  preview?: string;
  number: number;
};

export const referenceToken = (reference: GenerationReference) => `@${referenceNames[reference.kind]}${reference.number}`;

export function compileReferencePrompt(prompt: string, references: GenerationReference[]) {
  const counts = { image: 0, video: 0, audio: 0 };
  const tokens = new Map(references.map(reference => [referenceToken(reference), `${referenceNames[reference.kind]}${++counts[reference.kind]}`]));
  return prompt.replace(/@(?:图片|视频|音频)[0-9]+/gu, token => {
    const position = tokens.get(token);
    if (!position) throw new Error(`${token} 对应的参考文件尚未添加`);
    return position;
  });
}

export function removeReferenceToken(prompt: string, reference: GenerationReference) {
  return prompt.replace(/@(?:图片|视频|音频)[0-9]+/gu, token => token === referenceToken(reference) ? '' : token);
}

export type ImageFormat = {ratio?:string; resolution?:string; width?:string; height?:string};

export function imageDimensions(options:CanvasImageOptions, ratio?:string, resolution?:string) {
  const [x,y]=(ratio??'').split(':').map(Number);
  const nominal=Number.parseFloat(resolution??'2K')*1024;
  if(!(x>0&&y>0&&Number.isFinite(nominal)))return undefined;
  const step=options.customSize?.step??1;
  const round=(value:number)=>Math.round(value/step)*step;
  return {width:round(nominal*Math.sqrt(x/y)),height:round(nominal*Math.sqrt(y/x))};
}

export function imageOutput(options:CanvasImageOptions|undefined, format:ImageFormat|undefined) {
  if(!options||!format)return {};
  const ratio=options.ratios?.includes(format.ratio??'')?format.ratio:undefined;
  const resolution=options.resolutions.includes(format.resolution??'')?format.resolution:undefined;
  const custom=options.customSize;
  if(custom&&(format.width!==undefined||format.height!==undefined||ratio&&options.sizeKey==='size')){
    const dimensions=imageDimensions(options,ratio,resolution);
    const width=Number(format.width??dimensions?.width);
    const height=Number(format.height??dimensions?.height);
    const pixels=width*height;
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||
        width%custom.step||height%custom.step||Math.max(width,height)>custom.maxSide||
        Math.max(width,height)/Math.min(width,height)>custom.maxAspect||pixels<custom.minPixels||pixels>custom.maxPixels){
      return {error:'请输入模型支持的宽高'};
    }
    return {parameters:{[options.dimensionsKey??options.sizeKey]:width+'x'+height}};
  }
  const parameters={...(resolution?{[options.sizeKey]:resolution}:{}),...(ratio?{aspect_ratio:ratio}:{})};
  return {parameters:Object.keys(parameters).length?parameters:undefined};
}
