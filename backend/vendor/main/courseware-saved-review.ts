import { isDeepStrictEqual } from "node:util";
import type { CoursewarePage, CoursewareProject } from "@pi-desktop/shared";
import { contentReviewCodes, contentReviewRule } from "../../courseware-content-policy";
import { createNarrationVisuals, type NarrationEvidence } from "./courseware-narration-visuals";
import { assessmentPageIds, sceneTeachingForPage, objectsForTeaching, teachingObjectFacts } from "./courseware-scene-object-view";
import type { CoursewareSavedNarration, SavedCourseware } from "./courseware-saved-narration";
import type { ClassroomView } from "./courseware-classroom";
import { createHash, randomUUID } from "node:crypto";


type ReviewMapping = {mapping:{revision:string;pages:Array<{pageId:string;objects:Array<{objectId:string;importElementId:string}>}>}};

type PageEvidence = NarrationEvidence & { elements: Array<NarrationEvidence["elements"][number] & {
  layerMetadata?: { name: string; description: string };
}> };

function speechSignature(artworkHash:string,actions:unknown) {
  return createHash("sha256").update(JSON.stringify([artworkHash,actions])).digest("hex");
}
function reviewedWords(page: CoursewarePage) {
  return page.actions.flatMap<{id: unknown; type: string; text: unknown}>(action => {
    if (action.type === "speech") return [{id: action.id, type: action.type, text: action.text}];
    if (action.type === "interaction_checkpoint" && action.question) return [{id: action.id, type: action.type, text: action.question}];
    return [];
  });
}

export function pageVoiceKey(project: CoursewareProject, page: CoursewarePage) {
  return createHash("sha256").update(JSON.stringify([project.projectId, page.pageId, page.locked, reviewedWords(page)])).digest("hex");
}

export function contentReviewKey(taskType: string | undefined, classroomRevision: string | null | undefined, mappingRevision: string, sourceSha256: string, teachingRevision: string) {
  return createHash("sha256").update(JSON.stringify(["saved-course-review/7",taskType,classroomRevision,mappingRevision,sourceSha256,teachingRevision])).digest("hex");
}

export function savedContentReview(input: {
  saved: CoursewareSavedNarration; sessionId: string; assertEditorSaved(): void;
  classroom: { open(input: {sessionId: string}): Promise<ClassroomView> };
  taskRoute(): Promise<"plain" | "scene" | "import" | "unknown">;
  progress: import("../../courseware-progress.mjs").CoursewareProgress;
  openPreview?(source: SavedCourseware, check: () => Promise<void>): Promise<{page(page: number): Promise<string>; close(): Promise<void>}>;
}) {
  const { saved, sessionId } = input;
  // The preview is a pure function of the saved file, page and parser evidence.
  const previews = new Map<string,string>();
  const pageKey = (reviewKey: string, pageId: string) => createHash("sha256").update(JSON.stringify([reviewKey,pageId])).digest("hex");
  function finish(project: import("@pi-desktop/shared").CoursewareProject, classroomRevision: ClassroomView["revision"], expectedReviewKey:string, selected:number[]) {
    const pageIssues=[];
    const voiceRequests=[];
    for(let pageNumber=1;pageNumber<=project.pages.length;pageNumber++){
      const page=project.pages[pageNumber-1],version=pageKey(expectedReviewKey,page.pageId);
      const receipt=input.progress.readReviewed(sessionId,project.projectId,page.pageId,"pi-page",version);
      if(receipt===undefined)return {phase:"submitted",complete:false,reviewedPageNumbers:selected,pendingPageNumbers:project.pages.flatMap((row,index)=>{
        return input.progress.readReviewed(sessionId,project.projectId,row.pageId,"pi-page",pageKey(expectedReviewKey,row.pageId))===undefined?[index+1]:[];
      })};
      const savedIssues=JSON.parse(receipt);
      if(!Array.isArray(savedIssues))throw Error("Invalid saved Pi review receipt");
      const groups=new Map<string,string[]>();
      for (const action of page.actions) {
        if (action.type!=="speech" || action.audioAssetId) continue;
        const request=input.progress.requestedVoice(sessionId,project.projectId,page.pageId,action.id);
        if (!request || request.text!==action.text) continue;
        const key=JSON.stringify(request.tts);
        const ids=groups.get(key) ?? [];
        ids.push(action.id);
        groups.set(key,ids);
      }
      for (const [voice,actionIds] of groups) voiceRequests.push({pageNumber,pageId:page.pageId,actionIds,...JSON.parse(voice)});
      pageIssues.push(...savedIssues);
    }
    input.progress.saveReviewed(sessionId,project.projectId,"","course",expectedReviewKey,JSON.stringify(pageIssues));
    return {phase:"submitted",complete:true,pageCount:project.pages.length,...(!pageIssues.length && voiceRequests.length && {voiceRequests}),contentReview:{ready:pageIssues.length===0,applied:false,issues:pageIssues,sourceSha256:project.source.sha256,
      teachingRevision:project.teachingRevision,classroomRevision:classroomRevision}};
  }
  async function readPages(source: SavedCourseware, raw: ReviewMapping, classroom: ClassroomView, selected: number[], check:()=>Promise<void>) {
    const {project,host,jobId}=source;
    let visuals:Awaited<ReturnType<typeof createNarrationVisuals>> | undefined;
    let preview:Awaited<ReturnType<NonNullable<typeof input.openPreview>>> | undefined;
    try {
      const pages=[];
      for (const pageNumber of selected) {
        const page=project.pages[pageNumber-1], evidence=await host.call<PageEvidence>("courseware.pageEvidence",{sessionId,jobId,pageNumber});
        await check();
        const mapping=raw.mapping.pages.find(row=>row.pageId===page.pageId);
        const meanings=new Map(objectsForTeaching(raw,project,page.pageId)?.map(object=>[object.objectId,object]));
        const objects=mapping?.objects.flatMap(row=>{const item=evidence.elements.find(element=>element.id===row.importElementId);
          if (!item) return [];
          const {id,kind,text,bbox,name,layerMetadata,authoredVector}=item;
          return [teachingObjectFacts({objectId:row.objectId,importElementId:id,kind,text,bbox,name,layerMetadata,authoredVector,altText:Reflect.get(item,"altText")},meanings.get(row.objectId))];})??[];
        const scene=classroom.classroom?.scenes.find(candidate=>candidate.id===page.pageId||candidate.metadata?.nativePageId===page.pageId);
        const previewKey=createHash("sha256").update(JSON.stringify([project.source.sha256,pageNumber,evidence])).digest("hex");
        let image=previews.get(previewKey);
        if (!image) {
          try {
            if(input.openPreview){
              preview ??= await input.openPreview(source,check);
              image = await preview.page(pageNumber);
            }else{
              visuals ??= await createNarrationVisuals(source.bytes);
              const rendered=await visuals.page(pageNumber,evidence);
              const raster=rendered.images[0];
              if(!raster||rendered.diagnostic)throw Error(rendered.diagnostic??'整页图为空');
              image=`data:image/png;base64,${raster.bytes.toString("base64")}`;
            }
            await check();
          }catch(error){throw Error(`第 ${pageNumber} 页整页审核图无法生成：${error instanceof Error?error.message:String(error)}`,{cause:error});}
          if (previews.size>=5) previews.delete(previews.keys().next().value!);
          if (image.length<=2*1024*1024) previews.set(previewKey,image);
        }
        pages.push({pageNumber,pageId:page.pageId,pageType:sceneTeachingForPage(raw,project,page.pageId)?.pageType??(page.actions.some(a=>a.type==="interaction_checkpoint")?"interactive":assessmentPageIds(raw,project).has(page.pageId)?"quiz":"slide"),
          text:evidence.text,objects,focus:page.actions.flatMap(action=>{
            if (action.type!=="speech") return [];
            return [{id:action.id,attention:action.attention,effects:Array.isArray(action.visualCues)?action.visualCues.map(cue=>cue.effect):undefined}];
          }),actions:reviewedWords(page),
          assessment:scene?.content?.type==="quiz"?scene.content:undefined,
          image});
      }
      return pages;
    } finally { await preview?.close(); await visuals?.dispose(); }
  }
  function artworkSignature(taskType:string, page: Awaited<ReturnType<typeof readPages>>[number]) {
    const {actions,focus,...artwork}=page;
    return createHash("sha256").update(JSON.stringify([contentReviewRule,taskType,artwork])).digest("hex");
  }
  async function evidence(canDispatch: () => boolean, pageNumbers?: number[], audioOnly=false, voiceRequest?: Record<string, unknown>) {
    input.assertEditorSaved();
    if (!canDispatch()) throw new Error("Content review owner changed");
    // Opening the native classroom acquires its own saved-project read.
    const classroom = await input.classroom.open({sessionId});
    return saved.withSaved(sessionId, canDispatch, async source => {
      const {host, project} = source;
      const check = async () => { await source.check(); if (!canDispatch()) throw new Error("Content review owner changed"); input.assertEditorSaved(); };
      const selected = pageNumbers ?? project.pages.map((_,index)=>index+1);
      if (!selected.length || selected.length>5 || new Set(selected).size!==selected.length || selected.some(n=>!Number.isSafeInteger(n)||n<1||n>project.pages.length))
        throw new Error("Invalid course review page selection");
      if (voiceRequest) {
        if (voiceRequest.sourceSha256 !== project.source.sha256) throw Error("Saved source changed before TTS; read the current page");
        if (project.taskType !== "import" || source.scriptPackage) {
          const page = project.pages[selected[0] - 1];
          const ids = voiceRequest.actionIds ?? [voiceRequest.actionId];
          const speechIds = page.actions.filter(action => action.type === "speech" && action.text.trim()).map(action => action.id);
          if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids).size !== ids.length ||
              (voiceRequest.actionIds !== undefined && voiceRequest.actionId !== undefined) || ids.some(id => !speechIds.includes(id)))
            throw Error(`Invalid saved TTS actions for page ${selected[0]}; use the current speech IDs from courseware_page_teaching_get`);
        }
      }
      const raw = await host.call<ReviewMapping>(
        "courseware.project.context",{sessionId,projectId:project.projectId});
      await check();
      if (classroom.projectId!==project.projectId || classroom.sourceRevision!==project.source.revision) throw new Error("Content review classroom source changed");
      const mappingRevision=raw.mapping.revision;
      if(typeof mappingRevision!=="string"||!mappingRevision)throw new Error("Saved object mapping revision unavailable");
      const taskType=await input.taskRoute(),reviewKey=contentReviewKey(taskType,classroom.revision,mappingRevision,project.source.sha256,project.teachingRevision),evidenceToken=randomUUID();
      if (audioOnly && selected.length===1) {
        const page=project.pages[selected[0]-1];
        const receipt=input.progress.readReviewed(sessionId,project.projectId,page.pageId,"pi-page",pageKey(reviewKey,page.pageId));
        if (receipt!==undefined) {
          const issues=JSON.parse(receipt);
          const current=await host.call<{revision:string}>("courseware.classroom.get",{sessionId,projectId:project.projectId});
          await check();
          if (current.revision!==classroom.revision) throw Error("Saved classroom changed before TTS");
          return {phase:"audio-review",pageId:page.pageId,ready:issues.length===0,issues,sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision,pageVoiceKey:pageVoiceKey(project,page)};
        }
      }
      const pages=await readPages(source,raw,classroom,selected,check);
      const current = await host.call<{revision:string}>("courseware.classroom.get",{sessionId,projectId:project.projectId});
      await check();
      if (current.revision !== classroom.revision) throw Error("Saved classroom changed during content review evidence");
      const snapshots = [];
      const pending = pages.filter(page => {
        const {actions}=page;
        const artworkHash=artworkSignature(taskType,page);
        const signature = speechSignature(artworkHash,actions);
        const version = pageKey(reviewKey,page.pageId);
        input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-page-input",version,signature);
        input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-page-art",version,JSON.stringify({artworkHash,actions}));
        if (input.progress.readReviewed(sessionId,project.projectId,page.pageId,"pi-content-pass",signature)!=="passed") {
          snapshots.push({pageNumber:page.pageNumber,pageId:page.pageId,artworkHash,actions});
          return true;
        }
        input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-page",version,"[]");
        return false;
      });
      if (!pending.length && audioOnly) {
        const page=project.pages[selected[0]-1];
        return {phase:"audio-review",pageId:page.pageId,ready:true,sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision,pageVoiceKey:pageVoiceKey(project,page)};
      }
      if (!pending.length) {
        const receipt = finish(project,classroom.revision,reviewKey,selected);
        return { ...receipt, reviewReused: true, next: receipt.complete
          ? "Content review is complete for the current saved version using previous verdicts. No submission is needed. Report the result and any remaining checks."
          : "This batch reused previous verdicts. No submission is needed for these pages. Request evidence only for pendingPageNumbers within the requested review scope." };
      }
      const pendingNumbers = pending.map(page=>page.pageNumber);
      input.progress.saveReviewed(sessionId,project.projectId,evidenceToken,"pi-evidence",reviewKey,JSON.stringify(pendingNumbers));
      input.progress.saveReviewed(sessionId,project.projectId,evidenceToken,"pi-batch","1",JSON.stringify({
        reviewKey,taskType,sourceSha256:project.source.sha256,mappingRevision,classroomRevision:classroom.revision,pages:snapshots
      }));
      return {phase:"evidence",reviewRule:contentReviewRule,projectId:project.projectId,taskType,sourceSha256:project.source.sha256,
        teachingRevision:project.teachingRevision,classroomRevision:classroom.revision,mappingRevision,
        reviewKey,evidenceToken,pageNumbers:pendingNumbers,pages:pending};
    });
  }
  async function submit(canDispatch:()=>boolean,args:{sourceSha256?:string;teachingRevision?:string;classroomRevision?:string;mappingRevision?:string;reviewKey?:string;evidenceToken:string;pageNumbers?:number[];correction?:{pageNumber:number;actionId:string;text:string;tts?:{model:string;voice?:string}};findings:Array<Record<string,unknown>>}) {
    input.assertEditorSaved();
    if (!canDispatch()) throw new Error("Content review owner changed");
    const classroom = await input.classroom.open({sessionId});
    const response=await saved.withSaved(sessionId,canDispatch,async source=>{
      const {project,host}=source,check=async()=>{await source.check();if(!canDispatch())throw Error("Content review owner changed");input.assertEditorSaved();};
      await check();
      if (classroom.projectId!==project.projectId || classroom.sourceRevision!==project.source.revision) throw Error("Saved classroom changed after content review evidence");
      if (!Array.isArray(args.findings) || args.findings.length>100) throw Error("Invalid course content review findings");
      const [task,context]=await Promise.all([host.call<{task?:{taskType:string}}>("courseware.task.get",{sessionId}),
        host.call<ReviewMapping>("courseware.project.context",{sessionId,projectId:project.projectId})]);await check();
      const mappingRevision=context.mapping?.revision;
      if(typeof mappingRevision!=="string")throw Error("Saved object mapping revision unavailable");
      const taskType=task.task?.taskType??"unknown";
      const expectedReviewKey=contentReviewKey(taskType,classroom.revision,mappingRevision,project.source.sha256,project.teachingRevision);
      const token=args.evidenceToken;
      if (typeof token!=="string") throw Error("Read the current page evidence before submitting a review batch");
      const batchJson=input.progress.readReviewed(sessionId,project.projectId,token,"pi-batch","1");
      const batch=batchJson && JSON.parse(batchJson);
      const issuedKey=batch?.reviewKey ?? expectedReviewKey;
      const evidencePages=input.progress.readReviewed(sessionId,project.projectId,token,"pi-evidence",issuedKey);
      if(!evidencePages || evidencePages==="consumed") throw Error("Read the current page evidence before submitting a review batch");
      const reviewedPages: number[] = JSON.parse(evidencePages);
      // The token binds every page inspected. Older clients may echo just the pages with findings.
      const reviewedNumbers=new Set(reviewedPages);
      if (args.pageNumbers !== undefined) {
        const listed=args.pageNumbers;
        if (!Array.isArray(listed) || !listed.length || listed.some(n=>!reviewedNumbers.has(n)))
          throw Error("Page outside the reviewed batch");
        const findingPages=new Set(args.findings.map(issue=>issue.pageNumber));
        if (new Set(listed).size!==reviewedNumbers.size &&
            !(new Set(listed).size===findingPages.size && listed.every(n=>findingPages.has(n))))
          throw Error("For partial review request evidence for just those pages; otherwise submit findings for the whole token");
      }
      if(args.findings.some(issue=>!reviewedNumbers.has(Number(issue.pageNumber))))throw Error("Finding is outside the reviewed page batch");
      const request=JSON.parse(JSON.stringify({findings:args.findings,correction:args.correction}));
      const replay=()=>{
        const previous=input.progress.readReviewed(sessionId,project.projectId,token,"pi-submit","1");
        if (!previous) return;
        const receipt=JSON.parse(previous);
        // Older receipts also stored the optional page selector. The token already fixes the batch.
        const {pageNumbers: _pages,...priorVerdict}=receipt.request;
        if (!isDeepStrictEqual(request,priorVerdict)) throw Error("This review already has a different verdict");
        if (receipt.reviewKey===expectedReviewKey) return receipt.result;
      };
      const completed=replay();
      if (completed) return completed;
      if (args.reviewKey!==undefined && args.reviewKey!==issuedKey) throw Error("Content review evidence is stale");
      if (!batch && (args.sourceSha256!==undefined && args.sourceSha256!==project.source.sha256 ||
        args.teachingRevision!==undefined && args.teachingRevision!==project.teachingRevision ||
        args.classroomRevision!==undefined && args.classroomRevision!==classroom.revision ||
        args.mappingRevision!==undefined && args.mappingRevision!==mappingRevision)) throw Error("Saved teaching changed after content review evidence");
      const changedPages: number[]=[];
      if (batch && issuedKey!==expectedReviewKey) {
        const visualInputsChanged=batch.sourceSha256!==project.source.sha256 || batch.mappingRevision!==mappingRevision ||
          batch.taskType!==taskType || batch.classroomRevision!==classroom.revision;
        const currentPages=visualInputsChanged ? await readPages(source,context,classroom,reviewedPages.filter(n=>project.pages[n-1]),check) : [];
        for (const snapshot of batch.pages) {
          const page=project.pages[snapshot.pageNumber-1];
          const observed=currentPages.find(p=>p.pageNumber===snapshot.pageNumber);
          if (page?.pageId!==snapshot.pageId || !isDeepStrictEqual(reviewedWords(page),snapshot.actions) ||
              (observed && artworkSignature(taskType,observed)!==snapshot.artworkHash)) {
            if (!page) throw Error(`第 ${snapshot.pageNumber} 页已删除，请读取当前课件页列表`);
            changedPages.push(snapshot.pageNumber);
            continue;
          }
          const version=pageKey(expectedReviewKey,page.pageId);
          input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-page-input",version,speechSignature(snapshot.artworkHash,snapshot.actions));
          input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-page-art",version,JSON.stringify(snapshot));
        }
      }
      const findings=args.findings.filter(issue=>!changedPages.includes(Number(issue.pageNumber))).map(issue=>{
        const pageNumber=Number(issue.pageNumber),page=project.pages[pageNumber-1];
        if(!contentReviewCodes.some(code=>code===issue.code))throw Error("Invalid content review code. "+contentReviewRule);
        if(typeof issue.quote!=="string"||!issue.quote.trim()||issue.quote.length>1000)throw Error("Quote the specific factual claim from this page");
        const quote=issue.quote;
        const spoken=page.actions.some(action=>(issue.actionId===undefined||issue.actionId===action.id) &&
          (action.type==="speech"?action.text:action.type==="interaction_checkpoint"?action.question:"")?.includes(quote));
        if(!spoken){
          const scene=classroom.classroom?.scenes.find(scene=>scene.id===page.pageId||scene.metadata?.nativePageId===page.pageId);
          const quizQuote=issue.actionId===undefined && scene?.content.type==="quiz" && scene.content.questions.some(question=>
            [question.question,question.referenceAnswer,question.analysis,...(question.options??[]).map(option=>option.label)].some(text=>text?.includes(quote)));
          if(!quizQuote)throw Error("The quoted claim does not match the saved speech or question");
        }
        if(typeof issue.message!=="string"||!issue.message.trim()||issue.message.length>1000||
           !["assessment","source","review","narration"].includes(String(issue.repair))||typeof issue.repairable!=="boolean")
          throw Error("Invalid course content review finding");
        return {pageNumber,pageId:page.pageId,code:issue.code,message:issue.message,repair:issue.repair as "assessment"|"source"|"review"|"narration",
          repairable:issue.repairable,...(typeof issue.actionId==="string"?{actionId:issue.actionId}:{}),quote};
      });
      let correctionEdit;
      if (args.correction && !changedPages.includes(args.correction.pageNumber)) {
        const {pageNumber,actionId,text,tts}=args.correction;
        const actions=project.pages[pageNumber-1]?.actions ?? [];
        const action=actions.find(a=>a.type==="speech" && a.id===actionId);
        const issue=findings.find(row=>row.pageNumber===pageNumber && row.repair==="narration" && row.repairable &&
          (row.actionId===actionId || (row.actionId===undefined && action?.type==="speech" && action.text.includes(row.quote) &&
            actions.filter(a=>a.type==="speech" && a.text.includes(row.quote)).length===1)));
        if (!issue || action?.type!=="speech" || typeof text!=="string" || !text.trim() || text.length>4000 || text===action.text)
          throw Error(`第 ${pageNumber} 页的修正需对应一条可修复的讲稿原句。请核对片段 ${actionId}、引用原文及替换文字。`);
        const original=input.progress.requestedVoice(sessionId,project.projectId,issue.pageId,actionId);
        correctionEdit={kind:"sentence",operationId:args.evidenceToken,pageNumber,pageId:issue!.pageId,projectId:project.projectId,
          sourceSha256:project.source.sha256,teachingRevision:project.teachingRevision,actionId,originalText:action.text,text,tts:tts ?? (original?.text===action.text ? original.tts : undefined)};
      }
      const current = await host.call<{revision:string}>("courseware.classroom.get",{sessionId,projectId:project.projectId});
      await check();
      if (current.revision !== classroom.revision) throw Error("Saved classroom changed after content review evidence");
      return input.progress.commitReview(()=>{
        const committed=replay();
        if (committed) return committed;
        for(const pageNumber of reviewedPages.filter(n=>!changedPages.includes(n))){
          const page=project.pages[pageNumber-1],version=pageKey(expectedReviewKey,page.pageId);
          const issues=findings.filter(issue=>issue.pageNumber===pageNumber);
          input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-page",version,JSON.stringify(issues));
          const signature=input.progress.readReviewed(sessionId,project.projectId,page.pageId,"pi-page-input",version);
          // Pi reviewed this exact replacement against the captured frame. Reuse only an exact saved-content match.
          if (correctionEdit?.pageId===page.pageId && issues.length===1) {
            const snapshot=input.progress.readReviewed(sessionId,project.projectId,page.pageId,"pi-page-art",version);
            if (snapshot) {
              const {artworkHash,actions}=JSON.parse(snapshot);
              const corrected=actions.map((action:{id:string;text:string})=>action.id===correctionEdit.actionId ? {...action,text:correctionEdit.text} : action);
              input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-content-pass",speechSignature(artworkHash,corrected),"passed");
            }
          }
          if (!issues.length && signature) input.progress.saveReviewed(sessionId,project.projectId,page.pageId,"pi-content-pass",signature,"passed");
        }
        const result={...finish(project,classroom.revision,expectedReviewKey,reviewedPages.filter(n=>!changedPages.includes(n))), ...(correctionEdit && {correctionEdit, reviewedPages})};
        const response=changedPages.length && !correctionEdit ? {refreshPages:changedPages} : result;
        input.progress.saveReviewed(sessionId,project.projectId,token,"pi-submit","1",JSON.stringify({request,reviewKey:expectedReviewKey,result:response}));
        return response;
      });
    });
    if (response.refreshPages) return evidence(canDispatch,response.refreshPages);
    return response;
  }
  return {evidence,submit};
}
