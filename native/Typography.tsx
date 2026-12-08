import {Text as NativeText,signal} from 'nsh';
import {Input as NativeInput,TextView as NativeTextView} from 'nsh/base';
import {resolveFontScale} from './origin/font-size';
import {typeRamp} from './origin/type-ramp';
import geist from '../assets/fonts/geist.woff2';
import inter from '../assets/fonts/inter.woff2';
import noto from '../assets/fonts/noto-sans-sc.woff2';
import wenkai from '../assets/fonts/lxgw-wenkai.woff2';

export const fieldSurface = 'border border-foreground/10 bg-input dark:bg-background focus:border-foreground/30';

export const typography=signal<{fontScale?:number;fontSize?:number;fontFamily?:string}>({});
const fonts:Record<string,string>={Geist:geist,Inter:inter,'Noto Sans SC':noto,'LXGW WenKai':wenkai};
export function textStyle(classes?:string|null) {
 const token=classes?.match(/(?:^|\s)text-(\[[\d.]+px\]|[\w-]+)/g)?.map(value=>value.trim().slice(5)).find(value=>value in typeRamp||value.startsWith('['));
 const size=token?.startsWith('[')?Number(token.slice(1,-3)):typeRamp[token??'base']??14;
 const family=typography().fontFamily?.split(',')[0]?.trim().replace(/^["']|["']$/g,'');
 const scale=resolveFontScale(typography());
 const fixedLineHeight=classes?.match(/(?:^|\s)leading-\[([\d.]+)px\]/)?.[1];
 const explicitLineHeight=classes?.split(/\s+/).some(value=>value.startsWith('leading-'));
 return {fontSize:size*scale,...(fixedLineHeight?{lineHeight:Number(fixedLineHeight)*scale}:!explicitLineHeight?{lineHeight:size*scale*1.5}:{}),...(family?{fontFamily:fonts[family]??family}:{})};
}
export function Text(props:Parameters<typeof NativeText>[0]) {
 return <NativeText {...props} style={[props.style,textStyle(props.class)]}>{props.children}</NativeText>;
}
export function Input(props:Parameters<typeof NativeInput>[0]) {
 return <NativeInput {...props} style={[props.style,textStyle(props.class)]}/>;
}
export function TextView(props:Parameters<typeof NativeTextView>[0]) {
 return <NativeTextView {...props} styles={{...props.styles,root:[props.styles?.root,textStyle(props.class)]}}/>;
}
