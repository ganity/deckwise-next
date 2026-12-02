import { SaxesParser } from "saxes";
import { pptxPackage as pkg } from "../agent-runtime/courseware/page-fade-candidate";

type Vector = { name: string; description: string; decorative: boolean };
const drawing = "http://schemas.openxmlformats.org/drawingml/2006/main";
const descriptive = (name: string) => name.length <= 200 && /\p{L}/u.test(name) &&
  !/^(?:(?:p|page|slide)[-_ ]?\d+[-_ ]*)?(?:shape|group|object|layer|path|freeform|line|ellipse|circle|rectangle|rect|textbox|picture|image|icon|panel|container|section|g)[-_ ]*\d*$/i.test(name);

// The official exporter retains SVG names and nested groups even when the import IR flattens them.
export async function authoredVectorPages(bytes: Uint8Array, selected: number[]) {
  const zip = await pkg.load(bytes);
  const { slideParts } = await pkg.presentationSlides(zip);
  const pages = new Map<number, Map<string, Vector>>();
  for (const number of new Set(selected)) {
    const xml = await pkg.xml(zip, slideParts[number - 1]);
    pkg.nodes(xml); // Enforce the same XML limits as the package reader.
    const stack: Array<{ tag: string; name: string; label: string; id: string; geometry: string; opaque: boolean }> = [];
    const shapes = new Map<string, Vector>(), seen = new Set<string>();
    const parser = new SaxesParser({ xmlns: true });
    parser.on("opentag", tag => {
      if (tag.uri === pkg.P && ["sp","grpSp","pic","cxnSp","graphicFrame"].includes(tag.local)) {
        stack.push({ tag: tag.local, name: "", label: "", id: "", geometry: "", opaque: ["pic","graphicFrame"].includes(tag.local) });
        return;
      }
      const current = stack.at(-1);
      if (!current) return;
      if (tag.uri === pkg.P && tag.local === "cNvPr") {
        current.name = tag.attributes.name?.value ?? "";
        current.label = (tag.attributes.descr?.value ?? "").trim().slice(0, 500);
        current.id = tag.attributes.id?.value ?? "";
      }
      if (tag.uri === drawing && tag.local === "prstGeom") current.geometry = tag.attributes.prst?.value ?? "";
      if (tag.uri === drawing && tag.local === "custGeom") current.geometry = "vector path";
      if (tag.uri === drawing && tag.local === "blip") current.opaque = true;
    });
    parser.on("closetag", tag => {
      const current = stack.at(-1);
      if (!current || tag.uri !== pkg.P || tag.local !== current.tag) return;
      stack.pop();
      if (current.opaque && stack.length) stack[stack.length - 1].opaque = true;
      if (seen.has(current.id)) throw new Error("Ambiguous authored slide shape ID");
      seen.add(current.id);
      if (current.opaque || !current.id || (!current.geometry && current.tag !== "grpSp")) return;
      const names = [...stack, current].flatMap(shape => shape.label ? [shape.label] : descriptive(shape.name) ? [shape.name] : []);
      if (!names.length) return;
      const role = names.join(" / ");
      shapes.set(current.id, { name: current.name,
        description: `${role} (${current.geometry || "vector group"}: ${current.name})`.slice(0, 1000),
        decorative: /(?:^|[\s_/-])(?:background|backplate|card|rule|shadow|decorative|chrome|pill)(?:$|[\s_/-])|装饰|背景底板/iu.test(current.name) });
    });
    parser.write(xml).close();
    pages.set(number, shapes);
  }
  return pages;
}
