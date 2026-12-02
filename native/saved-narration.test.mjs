import {test} from 'node:test';
import assert from 'node:assert/strict';
import {savedNarrationKey} from './saved-narration.mjs';

test('only successful, persisted narration receipts trigger a refresh',()=>{
 const result=(toolName,payload,extra={})=>({role:'toolResult',toolName,text:JSON.stringify(payload),...extra});
 const page={saved:true,pageNumber:1,pageId:'page-1',teachingRevision:'revision-1'};
 const valid=result('courseware_narration_propose',{savedPages:[page]});
 assert.ok(savedNarrationKey([valid]));
 assert.equal(savedNarrationKey([result('courseware_narration_propose',{savedPages:[page]},{isError:true})]),'');
 assert.equal(savedNarrationKey([result('courseware_narration_propose',{savedPages:[{...page,saved:false}]})]),'');
 assert.equal(savedNarrationKey([result('ppt_propose_page_narration',{kind:'page-narration',applied:false,...page,baseline:{pageId:page.pageId}})]),'');
 assert.ok(savedNarrationKey([result('ppt_propose_page_narration',{kind:'page-narration',applied:true,...page,baseline:{pageId:page.pageId}})]));
});
