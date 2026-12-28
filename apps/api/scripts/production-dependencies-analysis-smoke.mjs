import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function verifyProductionDependencyAnalysis(c){
 const a=randomUUID(),b=randomUUID(),d=randomUUID();
 const window=(taskId,start,end)=>({taskId,startsAt:'2032-01-01T'+start+':00Z',endsAt:'2032-01-01T'+end+':00Z'});
 const edge=(predecessorTaskId,successorTaskId,kind='finish_start',lagSeconds=0)=>({id:randomUUID(),predecessorTaskId,successorTaskId,kind,lagSeconds});
 const doc=links=>({schemaVersion:1,links});
 const analyze=async(windows,links)=>(await c.query('SELECT eogp.analyze_production_dependencies($1::jsonb,$2::jsonb) result',[JSON.stringify(windows),JSON.stringify(doc(links))])).rows[0].result;
 const windows=[window(a,'08:00','09:00'),window(b,'08:00','08:30'),window(d,'08:00','08:00')],ab=edge(a,b),bd=edge(b,d);
 const chain=await analyze(windows,[ab,bd]);assert.equal(chain.acyclic,true);assert.equal(chain.feasible,false);assert.equal(chain.advisoryChanges.length,2);
 const shifted=chain.advisoryChanges.find(x=>x.taskId===b);assert.equal(Date.parse(shifted.suggestedStartsAt),Date.parse('2032-01-01T09:00:00Z'));assert.equal(Date.parse(shifted.suggestedEndsAt),Date.parse('2032-01-01T09:30:00Z'));
 assert.equal(Date.parse(chain.advisoryChanges.find(x=>x.taskId===d).suggestedStartsAt),Date.parse('2032-01-01T09:30:00Z'));
 assert.ok(chain.nodes.every(n=>n.critical&&n.slackMicroseconds==='0'));
 const corrected=windows.map(w=>{const suggestion=chain.advisoryChanges.find(x=>x.taskId===w.taskId);return suggestion?{...w,startsAt:suggestion.suggestedStartsAt.replace('+00:00','Z'),endsAt:suggestion.suggestedEndsAt.replace('+00:00','Z')}:w;});
 // Convert PostgreSQL's canonical space separator to the documented absolute
 // JSON timestamp syntax used at the API boundary.
 for(const w of corrected){w.startsAt=new Date(w.startsAt).toISOString();w.endsAt=new Date(w.endsAt).toISOString();}
 const stable=await analyze(corrected,[ab,bd]);assert.equal(stable.feasible,true);assert.deepEqual(stable.advisoryChanges,[]);
 const cyclic=await analyze(windows,[ab,bd,edge(d,a)]);assert.equal(cyclic.acyclic,false);assert.equal(cyclic.feasible,false);assert.deepEqual(cyclic.nodes,[]);assert.deepEqual(cyclic.advisoryChanges,[]);assert.equal(cyclic.diagnostics[0].code,'cycle');
 const ss=await analyze([window(a,'08:00','09:00'),window(b,'08:00','08:30')],[edge(a,b,'start_start',600)]);
 assert.equal(Date.parse(ss.advisoryChanges[0].suggestedStartsAt),Date.parse('2032-01-01T08:10:00Z'));
 const ff=await analyze([window(a,'08:00','09:00'),window(b,'08:00','08:30')],[edge(a,b,'finish_finish',0)]);
 assert.equal(Date.parse(ff.advisoryChanges[0].suggestedStartsAt),Date.parse('2032-01-01T08:30:00Z'));
 const negative=await analyze([window(a,'08:00','09:00'),window(b,'08:30','09:00')],[edge(a,b,'finish_start',-1800)]);assert.equal(negative.feasible,true);
 const slack=await analyze([window(a,'08:00','09:00'),window(b,'08:00','08:30')],[]);assert.equal(slack.nodes.find(n=>n.taskId===b).slackMicroseconds,'1800000000');assert.equal(slack.nodes.find(n=>n.taskId===a).critical,true);
 for(const links of [[edge(a,a)],[edge(a,randomUUID())],[ab,{...ab}],[ab,{...ab,id:randomUUID()}],[{...ab,lagSeconds:2678401}],[{...ab,lagSeconds:'0'}],[{...ab,kind:'automatic'}],Array.from({length:601},()=>edge(a,b))])await assert.rejects(()=>analyze(windows,links),e=>e.code==='22023');
 const wide=await analyze([{taskId:a,startsAt:'9999-12-31T23:59:58Z',endsAt:'9999-12-31T23:59:59Z'},{taskId:b,startsAt:'9999-12-31T23:59:59Z',endsAt:'9999-12-31T23:59:59Z'}],[edge(a,b,'finish_start',2)]);
 assert.equal(wide.feasible,false);assert.ok(wide.diagnostics.some(d=>d.code==='range_exceeded'));assert.deepEqual(wide.advisoryChanges,[]);
 for(const instant of ['0001-01-01T00:00:00.000001Z','1969-12-31T23:59:59.999999Z','2032-01-01T08:00:00.123456Z','9999-12-31T23:59:59.999999Z'])assert.equal((await c.query('SELECT eogp.production_instant_from_us(extract(epoch FROM $1::timestamptz)*1000000)=$1::timestamptz same',[instant])).rows[0].same,true,'whole-microsecond reconstruction changed '+instant);
 const ids=Array.from({length:200},()=>randomUUID()),envelope=ids.map(id=>window(id,'08:00','08:00')),links=[];
 for(let gap=1;links.length<600;gap++)for(let i=0;i+gap<ids.length&&links.length<600;i++)links.push(edge(ids[i],ids[i+gap]));
 const bounded=await analyze(envelope,links);assert.equal(bounded.feasible,true);assert.equal(bounded.nodes.length,200);assert.equal(bounded.document.links.length,600);
 assert.equal((await analyze([],[])).feasible,true);
 console.log('PASS pure server dependency analysis: typed FS/SS/FF, signed lag/milestones, explicit releases/durations/horizon/slack, advisory-only ripple, cycles/range, strict endpoints/duplicates/limits, exact remote-date microseconds and actual200-node/600-link envelope');
}
