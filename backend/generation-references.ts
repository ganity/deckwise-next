export const referenceNames = { image: '图片', video: '视频', audio: '音频' } as const;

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
