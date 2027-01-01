import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {eventSeriesFixture,eventSeriesEffects} from './event-series-fixture.mjs';
export async function verifyEventSeriesEnvelope({owner}){
 const f=await eventSeriesFixture(owner),config=f.configuration({title:'Synthetic bounded hundred occurrences',timezoneName:'UTC',startsAtLocal:'2031-01-01T09:00',frequency:'daily',count:100,durationSeconds:60});
 const choices=Array.from({length:100},(_,index)=>({ordinal:index+1,startsAt:new Date(Date.UTC(2031,0,index+1,9)).toISOString().replace('.000Z','Z')}));
 const initialEvent=await f.owner(async()=>(await owner.query('SELECT to_jsonb(t) value FROM eogp.events t WHERE organization_id=$1 AND id=$2',[f.org,f.eventId])).rows[0].value);
 const batch=randomUUID(),prepared=await f.preview(config,choices,batch),input=f.input(prepared,choices),command=randomUUID();
 assert.equal(prepared.selected.length,100);assert.deepEqual(prepared.overlaps,[]);
 const created=await f.execute(input,batch,command);assert.equal(created.receipt.created.length,100);
 assert.equal(new Set(created.receipt.created.map(row=>row.receipt.eventId)).size,100);
 for(const row of created.receipt.created){assert.equal(row.receipt.status,'draft');assert.match(row.receipt.eventCode,/^SR[A-F0-9]{32}-[0-9]{3}$/);assert.equal(Date.parse(row.receipt.startsAt),Date.parse(choices[row.ordinal-1].startsAt));}
 assert.deepEqual(await f.recover(input,batch,command),created.receipt);assert.equal((await f.execute(input,batch,command)).createdNow,false);
 const serial=randomUUID();let firstInput,firstCommand,firstReceipt;
 for(const choice of choices){
  const selected=[choice],preview=await f.preview(config,selected,serial);assert.equal(preview.expectedVersion,choice.ordinal-1);
  const request=f.input(preview,selected),id=randomUUID(),result=await f.execute(request,serial,id);assert.equal(result.receipt.version,choice.ordinal);
  if(choice.ordinal===1){firstInput=request;firstCommand=id;firstReceipt=result.receipt;}
 }
 const complete=await f.preview(config,[],serial);assert.equal(complete.expectedVersion,100);assert.equal(complete.canApply,false);assert.equal(complete.created.length,100);
 const record=await f.read(serial);assert.equal(record.history.length,100);assert.equal(record.created.length,100);
 assert.deepEqual(await f.recover(firstInput,serial,firstCommand),firstReceipt,'First original application lost at version100');
 const before=await eventSeriesEffects(owner,f);
 await assert.rejects(f.preview({...config,count:101},[],randomUUID()),{code:'22023'});
 await assert.rejects(f.preview(config,[...choices,choices[0]],randomUUID()),{code:'22023'});
 await assert.rejects(f.execute(f.input(complete,[]),serial),{code:'22023'});
 assert.deepEqual(await eventSeriesEffects(owner,f),before,'Invalid bounds created partial occurrences');
 for(let index=0;index<52;index++){
  const id=randomUUID(),single={...config,count:1,title:'Synthetic series page '+String(index).padStart(2,'0')},selected=[choices[0]],preview=await f.preview(single,selected,id);
  await f.execute(f.input(preview,selected),id);
 }
 const ids=new Set();let offset=0,pages=0;
 do{
  const page=await f.call('preparer','SELECT eogp.list_event_series($1,$2,$3,$4) result',[...f.args(),offset]);
  assert.ok(page.series.length<=50);for(const row of page.series){assert.ok(!ids.has(row.seriesId),'Series paging duplicated an identity');ids.add(row.seriesId);}
  pages++;offset=page.nextOffset;
 }while(offset!==null);
 assert.equal(pages,2);assert.equal(ids.size,54);
 await assert.rejects(f.call('preparer','SELECT eogp.list_event_series($1,$2,$3,100001) result',f.args()),{code:'22023'});
 await f.owner(async()=>{
  assert.deepEqual((await owner.query('SELECT to_jsonb(t) value FROM eogp.events t WHERE organization_id=$1 AND id=$2',[f.org,f.eventId])).rows[0].value,initialEvent,'Envelope changed an original event');
  const rows=(await owner.query('SELECT event_id FROM eogp.event_series_occurrences WHERE organization_id=$1',[f.org])).rows;assert.equal(rows.length,252);assert.equal(new Set(rows.map(row=>row.event_id)).size,252);
  assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_capability_overrides WHERE organization_id=$1 AND event_id=ANY($2::uuid[])',[f.org,rows.map(row=>row.event_id)])).rows[0].n,0);
 });
 console.log('PASS finite series envelope:100 actual independent drafts in one atomic application,100 separately reviewed applications with original recovery at full head,252 unique occurrence/event mappings,54 series across50-item pages, strict over-limit zero effects and no optional module activation');
}
