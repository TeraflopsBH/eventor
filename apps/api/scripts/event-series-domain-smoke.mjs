import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {eventSeriesFixture,eventSeriesEffects} from './event-series-fixture.mjs';
export async function verifyEventSeriesDomain({owner}){
 const f=await eventSeriesFixture(owner),command=randomUUID(),prepared=await f.preview();
 await assert.rejects(f.preview(f.configuration(),f.choices,f.seriesId,'coordinator'),{code:'42501'});
 await assert.rejects(f.preview(f.configuration(),f.choices,f.seriesId,'outsider'),{code:'42501'});
 const request=f.input(prepared),result=await f.execute(request,f.seriesId,command);
 assert.equal(result.createdNow,true);assert.equal(result.receipt.created.length,2);
 assert.equal((await f.execute(request,f.seriesId,command)).createdNow,false);assert.deepEqual(await f.recover(request,f.seriesId,command),result.receipt);
 await assert.rejects(f.preview(),{code:'P2861'});
 await assert.rejects(f.preview(f.configuration({title:'Unsupported silent edit'}),[]),{code:'P2861'});
 const remaining=[{ordinal:3,startsAt:'2027-11-07T01:30:00Z'}],later=await f.preview(f.configuration(),remaining);
 assert.equal(later.expectedVersion,1);assert.equal(later.created.length,2);
 const added=await f.execute(f.input(later,remaining));assert.equal(added.receipt.version,2);assert.equal(added.receipt.created.length,1);
 const first=result.receipt.created[0].receipt;
 await f.call('preparer','SELECT eogp.update_organizer_event_details($1,$2,$3,1,$4,NULL) result',[f.org,first.eventId,f.actors.preparer.member,'Synthetic independent event correction']);
 assert.deepEqual(await f.recover(request,f.seriesId,command),result.receipt);
 const record=await f.read();assert.equal(record.history.length,2);assert.equal(record.created.length,3);
 assert.equal(record.history[0].created[0].receipt.title,first.title,'Original title changed after independent edit');
 const baseline=await eventSeriesEffects(owner,f);
 const malformed=[{count:'3'},{count:null},{count:101},{frequency:'arbitrary'},{people:[]},{exclusions:[2,2]},
  {overrides:[{ordinal:1,startsAtLocal:'2027-10-24T02:30',title:'Synthetic invalid',durationSeconds:'60'}]}];
 for(const patch of malformed)await assert.rejects(f.preview(f.configuration(patch),[],randomUUID()),{code:'22023'});
 const gap=f.configuration({startsAtLocal:'2027-03-28T02:30',count:1});
 await assert.rejects(f.preview(gap,[{ordinal:1,startsAt:'2027-03-28T01:30:00Z'}],randomUUID()),{code:'P2864'});
 await assert.rejects(f.preview(f.configuration(),[{ordinal:1,startsAt:'2027-13-99T99:99:99Z'}],randomUUID()),{code:'22023'});
 await assert.rejects(f.preview(f.configuration({exclusions:[1]}),[{ordinal:1,startsAt:f.choices[0].startsAt}],randomUUID()),{code:'22023'});
 assert.deepEqual(await eventSeriesEffects(owner,f),baseline,'Invalid preview persisted tenant effects');
 for(const start of ['2027-10-31T00:30:00Z','2027-10-31T01:30:00Z']){
  const id=randomUUID(),selection=[{ordinal:1,startsAt:start}],config=f.configuration({startsAtLocal:'2027-10-31T02:30',count:1});
  const preview=await f.preview(config,selection,id),created=await f.execute(f.input(preview,selection),id);
  assert.equal(Date.parse(created.receipt.created[0].receipt.startsAt),Date.parse(start));
 }
 const times=[['Australia/Lord_Howe','2027-04-04T01:45','2027-04-03T14:45:00Z'],['Australia/Lord_Howe','2027-04-04T01:45','2027-04-03T15:15:00Z'],['Pacific/Apia','2011-12-31T12:00','2011-12-30T22:00:00Z']];
 for(const[timezoneName,startsAtLocal,startsAt]of times){const id=randomUUID(),selection=[{ordinal:1,startsAt}],config=f.configuration({timezoneName,startsAtLocal,count:1});const preview=await f.preview(config,selection,id);const created=await f.execute(f.input(preview,selection),id);assert.equal(created.receipt.created[0].receipt.timezoneName,timezoneName);}
 await assert.rejects(f.call('preparer','SELECT * FROM eogp.event_series_applications',[]),{code:'42501'});
 await assert.rejects(f.call('preparer','SELECT * FROM eogp.event_series_occurrences',[]),{code:'42501'});
 console.log('PASS finite series domain: strict calendar/choices, DST both repeated instants/non-hour/date-line, partial/later remaining canonical creation, immutable configuration and original history after independent edit, original recovery, invalid zero effects and scoped/raw closure');
}
