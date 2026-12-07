import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,copyFile,symlink,readdir,utimes,rm} from 'node:fs/promises';import {join,extname} from 'node:path';import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';import {chromium} from 'playwright-core';import {openAttachmentOffice} from './attachment-office.mjs';
import JSZip from './node_modules/jszip/lib/index.js';import {root} from './core.mjs';import {previewAttachment,composerPicker} from './composer.mjs';
function pdf(){
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 5 0 R >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 5 0 R >>','<< /Length 0 >>\nstream\n\nendstream'];let text='%PDF-1.4\n',offsets=[0];objects.forEach((object,i)=>{offsets.push(Buffer.byteLength(text));text+=`${i+1} 0 obj\n${object}\nendobj\n`;});const offset=Buffer.byteLength(text);text+='xref\n0 6\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+offset+'\n%%EOF';return text;
}
async function officeFixtures(projectPath){
 await copyFile(join(root,'fixtures/demo.pptx'),join(projectPath,'slides.pptx'));
 const docx=new JSZip();docx.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');docx.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');docx.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>DeckWise document preview</w:t></w:r></w:p></w:body></w:document>');await writeFile(join(projectPath,'notes.docx'),await docx.generateAsync({type:'nodebuffer'}));
 const xlsx=new JSZip();xlsx.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');xlsx.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');xlsx.file('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Class" sheetId="1" r:id="r1"/></sheets></workbook>');xlsx.file('xl/_rels/workbook.xml.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');xlsx.file('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>DeckWise spreadsheet</t></is></c></row></sheetData></worksheet>');await writeFile(join(projectPath,'table.xlsx'),await xlsx.generateAsync({type:'nodebuffer'}));
}
test('PDF and Office files render real pages, page bounds and session paths are enforced; dropped files use normal attachment import',async t=>{
 const directory=await mkdtemp(join(root,'.tools/results/documents-')),projectPath=join(directory,'project');await mkdir(projectPath);const session={id:'document-session',projectPath};
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const path=join(projectPath,'two pages.pdf');await writeFile(path,pdf());
 const cache=join(directory,'document-previews'),expired=join(cache,'0123456789ab-legacy');
 await mkdir(expired,{recursive:true});await utimes(expired,new Date(0),new Date(0));
 const first=await previewAttachment(directory,session,{path,action:'file'});assert.equal(first.pages,2);assert.equal(first.page,1);assert.match(first.dataUrl,/^data:image\/png;base64,/);
 assert.equal((await previewAttachment(directory,session,{path,action:'file',page:2})).page,2);await assert.rejects(previewAttachment(directory,session,{path,action:'file',page:3}),/页码/);
 const reopened=await import('./document-preview.mjs?reopened');
 assert.equal((await reopened.previewDocument(directory,path)).dataUrl,first.dataUrl);
 assert.equal((await readdir(cache)).length,1,'restart reuses the cached document and prunes legacy previews');
 const sql=join(projectPath,'lesson.SQL');await writeFile(sql,'SELECT title FROM classes;');
 const sqlPreview=await previewAttachment(directory,session,{path:sql,action:'file'});assert.equal(sqlPreview.kind,'text');assert.equal(sqlPreview.content,'SELECT title FROM classes;');
 await officeFixtures(projectPath);
 for(const file of ['notes.docx','table.xlsx','slides.pptx']){const result=await previewAttachment(directory,session,{path:join(projectPath,file),action:'file'});assert.ok(result.pages>=1,file);assert.ok(Buffer.from(result.dataUrl.split(',')[1],'base64').length>1000,file);}
 const picker=composerPicker(directory);const imported=await picker.drop(session.id,[pathToFileURL(path).href]);assert.equal(imported.files.length,1);assert.equal((await previewAttachment(directory,session,{path:imported.files[0].path,action:'file'})).pages,2);
 await assert.rejects(picker.drop(session.id,['https://example.com/test.pdf']),/本地文件/);
 const escape=join(projectPath,'escape.pdf');await symlink('/etc/passwd',escape);await assert.rejects(previewAttachment(directory,session,{path:escape,action:'file'}),/不存在/);
});

test('bundled WiseOffice opens four read-only formats offline with real pages and sheets',{timeout:120000},async t=>{
 const directory=await mkdtemp(join(tmpdir(),'deckwise-office-view-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 await officeFixtures(directory);await writeFile(join(directory,'two pages.pdf'),pdf());
 const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
 try{
  for(const [name,count] of [['two pages.pdf',2],['notes.docx',1],['table.xlsx',1],['slides.pptx',3]]){
   const path=join(directory,name);let authorized=true;
   const view=await openAttachmentOffice(path,extname(name),async()=>authorized?path:undefined);
   const page=await browser.newPage();
   try{
    const origin=new URL(view.url).origin;
    await page.route(/^https?:/,route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await page.goto(view.url);
    await page.locator('body[data-preview-state="ready"]').waitFor({state:'attached'});
    await page.waitForFunction(expected=>{
     const frame=document.querySelector('iframe')?.contentWindow,editor=frame?.editor??frame?.Asc?.editor;
     if(!editor)return false;
     // The SDK exposes different page models as each document type finishes loading.
     return [()=>editor.getCountPages?.(),()=>editor.asc_getPagesCount?.(),()=>editor.asc_getWorksheetsCount?.(),
      ()=>editor.DocumentRenderer?.file?.pages?.length,()=>editor.WordControl?.m_oLogicDocument?.Pages?.length,
      ()=>editor.WordControl?.m_oDrawingDocument?.m_oDocumentRenderer?.file?.pages?.length].some(read=>{try{return read()===expected;}catch{return false;}});
    },count,{timeout:25000});
    const download=origin+'/attachment?token='+view.token;
    assert.equal((await fetch(download,{method:'HEAD'})).status,200);
    const original=await readFile(path);
    assert.deepEqual(Buffer.from(await (await fetch(download)).arrayBuffer()),original);
    await writeFile(path,Buffer.alloc(original.length+1));
    assert.equal((await fetch(download)).status,400,'modifying a previewed attachment requires reopening it');
    authorized=false;
    assert.equal((await fetch(origin+'/attachment?token='+view.token)).status,403);
    assert.equal((await fetch(origin+'/attachment?token=invalid')).status,403);
   }finally{await page.close();view.close();}
  }
 }finally{await browser.close();}
});
