// Read settled input records from Durable rather than inferring completion from
// a poll transition: a short run may begin and finish between two polls.
export async function latestSessionOutcome(storage,conversationId,context) {
 let cursor;
 do {
  const page=await storage.scanSubmissions({conversationId,order:'descending'},100,cursor,context);
  for(const item of page.items){
   if(item.type!=='input'||!item.entry)continue;
   if(item.status==='done')return {id:item.id,outcome:'completed'};
   if(item.status==='unanswered')return ['aborted','removed','edited'].includes(item.reason)?null:{id:item.id,outcome:'failed'};
  }
  cursor=page.next;
 }while(cursor);
 return null;
}
