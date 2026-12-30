import assert from 'node:assert/strict';
import {externalFixture} from './external-prerequisite-fixture.mjs';
export async function verifyExternalEnvelope(c){
 const f=await externalFixture(c);await f.configure();const ids=[];
 for(let i=0;i<200;i++)ids.push(await f.create({title:'Synthetic bounded requirement '+String(i).padStart(3,'0'),required:i%2===0}));
 const all=[];for(let page=0;page<4;page++){const w=await f.list('coordinator',false,page*50);assert.equal(w.records.length,50);assert.equal(w.summary.activeCount,200);assert.equal(w.summary.requiredCount,100);assert.equal(w.nextOffset,page<3?(page+1)*50:null);all.push(...w.records.map(r=>r.prerequisiteId));}assert.equal(new Set(all).size,200);
 await assert.rejects(f.create(),e=>e.code==='P2791');const id=ids[0];
 for(let i=0;i<56;i++){const d=await f.read('coordinator',id),m=await f.moduleRead();await f.command('coordinator',id,i%2?'not_required':'block',f.base(d,m));}
 const first=await f.read('coordinator',id);assert.equal(first.history.length,50);assert.equal(first.nextOffset,50);const second=await f.read('coordinator',id,50);assert.equal(second.history.length,7);assert.equal(second.nextOffset,null);assert.equal(new Set([...first.history,...second.history].map(h=>h.version)).size,57);
 const d=await f.read('coordinator',id),m=await f.moduleRead();await f.command('coordinator',id,'retire',f.base(d,m));await f.create();assert.equal((await f.list()).summary.activeCount,200);
 for(let i=0;i<52;i++)await f.configure(i%2===0);const history=await f.moduleRead();assert.equal(history.history.length,50);assert.equal(history.nextOffset,50);assert.equal((await f.moduleRead('coordinator',50)).history.length,3);
 console.log('PASS actual200 active records, four distinct50-record pages/current summaries,201st rejection, retirement frees capacity,57 revisions and53 module reviews paginated without truncating retained history');
}
