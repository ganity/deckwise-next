import {test} from 'node:test';
import assert from 'node:assert/strict';
import {candidateReceipts} from './candidate-receipts.mjs';

test('only successful, complete candidate tool receipts create review entries',()=>{
 const receipt={kind:'page-fade',reviewState:'needs-review',applied:false,saved:false,baseline:{sessionId:'editor-1',coursewareProjectId:'project-1'},candidateId:'candidate-1',outputSha256:'a'.repeat(64)};
 const entry={role:'toolResult',toolName:'ppt_propose_page_fade',text:JSON.stringify(receipt)};
 assert.deepEqual(candidateReceipts([entry,entry]),[{candidateId:'candidate-1',kind:'page-fade',projectId:'project-1'}]);
 for(const bad of [{...entry,isError:true},{...entry,role:'assistant'},{...entry,toolName:'other'}, {...entry,text:JSON.stringify({...receipt,saved:true})},{...entry,text:JSON.stringify({...receipt,candidateId:'../outside'})}])assert.deepEqual(candidateReceipts([bad]),[]);
});
