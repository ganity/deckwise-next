import { Canvas, colorScheme, Image } from "nsh";
import {typography} from './native/Typography';
import {resolveFontScale} from './native/origin/font-size';
import {originalIcons} from "./native/origin/icons";

export type OriginalGlyph=keyof typeof originalIcons;
export function OriginalIcon(props:{name:OriginalGlyph;size?:number;inverse?:boolean}) {
 return <Image src={originalIcons[props.name][(colorScheme()==='dark')!==!!props.inverse?'dark':'light']} style={{width:(props.size??16)*resolveFontScale(typography()),height:(props.size??16)*resolveFontScale(typography())}}/>;
}


type Glyph = "sidebar" | "chat" | "plan" | "panel" | "send";

export function DeckWiseIcon(props: { name: Glyph; size?: number; inverse?: boolean }) {
  const scheme = colorScheme();
  return (
    <Canvas
      style={{ width: props.size ?? 16, height: props.size ?? 16 }}
      draw={(cx, frame) => {
        const scale = Math.min(frame.width, frame.height) / 16;
        cx.save();
        cx.scale(scale, scale);
        cx.strokeStyle = props.inverse
          ? scheme === "dark" ? "#181818" : "#ffffff"
          : scheme === "dark" ? "#b4b4b4" : "#55585c";
        cx.lineWidth = 1.5;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.beginPath();
        if (props.name === "sidebar") {
          cx.roundRect(2.5, 3, 11, 10, 1.4);
          cx.moveTo(6.3, 3);
          cx.lineTo(6.3, 13);
        } else if (props.name === "chat") {
          cx.roundRect(2, 3, 12, 8, 2);
          cx.moveTo(5, 11);
          cx.lineTo(4, 14);
          cx.lineTo(7, 11);
        } else if (props.name === "plan") {
          cx.roundRect(3, 2, 10, 12, 1.3);
          cx.moveTo(5.5, 6);
          cx.lineTo(10.5, 6);
          cx.moveTo(5.5, 8.5);
          cx.lineTo(10.5, 8.5);
          cx.moveTo(5.5, 11);
          cx.lineTo(9, 11);
        } else if (props.name === "panel") {
          cx.roundRect(2, 3, 12, 10, 1.4);
          cx.moveTo(7, 3);
          cx.lineTo(7, 13);
        } else {
          cx.moveTo(8, 13);
          cx.lineTo(8, 3);
          cx.moveTo(4, 7);
          cx.lineTo(8, 3);
          cx.lineTo(12, 7);
        }
        cx.stroke();
        cx.restore();
      }}
    />
  );
}
