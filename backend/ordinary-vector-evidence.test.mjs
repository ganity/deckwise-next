import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from './node_modules/jszip/lib/index.js';
import * as domain from './domain.mjs';

test('ordinary SVG group identity survives flattening; anonymous and bitmap objects fall back', async()=>{
  const zip=new JSZip();
  const p='http://schemas.openxmlformats.org/presentationml/2006/main';
  const a='http://schemas.openxmlformats.org/drawingml/2006/main';
  const r='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  zip.file('ppt/presentation.xml',`<p:presentation xmlns:p="${p}" xmlns:r="${r}"><p:sldIdLst><p:sldId r:id="slide"/></p:sldIdLst></p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels',`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="slide" Type="${r}/slide" Target="slides/slide9.xml"/></Relationships>`);
  const shape=(id,name)=>`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/></p:nvSpPr><p:spPr><a:prstGeom prst="ellipse"/></p:spPr></p:sp>`;
  zip.file('ppt/slides/slide9.xml',`<p:sld xmlns:p="${p}" xmlns:a="${a}"><p:cSld><p:spTree><p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="legend-cloudy-cloud" descr="legend-cloudy-cloud 白色云朵"/></p:nvGrpSpPr>${shape(32,'Ellipse 32')}</p:grpSp>${shape(33,'Ellipse 33')}<p:pic><p:nvPicPr><p:cNvPr id="34" name="photo-cloud"/></p:nvPicPr></p:pic></p:spTree></p:cSld></p:sld>`);
  const pages=await domain.authoredVectorPages(await zip.generateAsync({type:'nodebuffer'}),[1]);
  assert.match(pages.get(1).get('32').description,/legend-cloudy-cloud.*ellipse/i);
  assert.match(pages.get(1).get('32').description,/白色云朵/);
  assert.equal(pages.get(1).has('33'),false);
  assert.equal(pages.get(1).has('34'),false);
});
