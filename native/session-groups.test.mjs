import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupSessionsByTime} from './session-order.ts';

test('sidebar groups history by original local-day boundaries while preserving within-group order',()=>{
 const now=new Date(2026,5,20,12),day=86400000,today=new Date(2026,5,20).getTime();
 const item=(id,time)=>({id,updatedAt:time===null?undefined:Number.isNaN(time)?'invalid':new Date(time).toISOString()});
 const groups=groupSessionsByTime([item('older',today-14*day),item('today',today),item('missing',null),item('week',today-6*day),item('yesterday',today-day),item('fortnight',today-13*day),item('invalid',NaN)],now);
 assert.deepEqual(groups.map(group=>[group.label,group.items.map(row=>row.id)]),[['',['today']],['昨天',['yesterday']],['近 7 天',['week']],['近 14 天',['missing','fortnight','invalid']],['更早',['older']]]);
});
