import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { emailStudioFixture, studioDocument } from './email-studio-fixture.mjs';
import { renderSyntheticEmailDocument } from '../dist/src/email-document.js';

async function observedLocks(owner,pids) {
  const deadline=Date.now()+10000;
  for(;;){
    const rows=(await owner.query("SELECT pid FROM pg_stat_activity WHERE pid=ANY($1::integer[]) AND wait_event_type='Lock'",[pids])).rows;
    if(rows.length===pids.length)return;
    if(Date.now()>deadline)throw Error('Expected Studio contention was not observed');
    await new Promise(resolve=>setTimeout(resolve,20));
  }
}
async function afterDatabaseTime(owner,deadline) {
  for(;;){const now=Number((await owner.query('SELECT extract(epoch FROM clock_timestamp())*1000 value')).rows[0].value),remaining=deadline.getTime()-now;if(remaining<=0)return;await new Promise(resolve=>setTimeout(resolve,Math.min(1000,remaining+50)));}
}
async function transaction(client,f,operation) {
  await client.query('BEGIN');
  try {
    await client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actors.preparer.member]);
    await client.query("SET LOCAL statement_timeout='15s'");
    const result=await operation(client);await client.query('COMMIT');return result;
  }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
}
const save=(client,f,id,command,input)=>client.query("SELECT eogp.execute_email_studio_revision($1,$2,$3,$4,$5,'save',$6::jsonb,NULL) result",[...f.studioArgs(),id,command,JSON.stringify(input)]);
export async function verifyEmailStudioContention(owner,env) {
  const pool=new pg.Pool({connectionString:env.RUNTIME_URL,max:24}),holder=new pg.Client({connectionString:env.ADMIN_URL});
  await holder.connect();assert.match((await holder.query('SELECT current_database() name')).rows[0].name,/^eventor_manual_[a-f0-9]{16}$/);
  try {
    const f=await emailStudioFixture(owner,{delivery:false}),id=randomUUID(),command=randomUUID(),input={expectedVersion:0,title:'Synthetic contended original command',source:studioDocument(),reason:'Synthetic twenty independent callers'};
    const clients=await Promise.all(Array.from({length:20},()=>pool.connect()));let operations;
    try{
      await holder.query("SELECT pg_advisory_lock(hashtextextended('eventor:email-studio:'||$1::text,0))",[f.org]);
      operations=clients.map(client=>transaction(client,f,async c=>(await save(c,f,id,command,input)).rows[0].result));
      // Attach rejection handlers immediately while observing independent sessions.
      const settled=Promise.allSettled(operations);
      await observedLocks(owner,clients.map(client=>client.processID));
      await holder.query("SELECT pg_advisory_unlock(hashtextextended('eventor:email-studio:'||$1::text,0))",[f.org]);
      const results=await settled;for(const result of results)assert.equal(result.status,'fulfilled',result.reason?.message);
      const values=results.map(result=>result.value);assert.equal(values.filter(result=>result.createdNow).length,1);
      assert.ok(values.every(result=>JSON.stringify(result.receipt)===JSON.stringify(values[0].receipt)));
      assert.equal((await f.studioRead(id)).historyTotal,1);
      await f.owner(async()=>{assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.notification_template_revisions WHERE organization_id=$1 AND template_id=$2',[f.org,id])).rows[0].n,1);});
    }finally{await holder.query('SELECT pg_advisory_unlock_all()');if(operations)await Promise.allSettled(operations);for(const client of clients)client.release();}
    console.log('PASS observed twenty independent runtime sessions: one canonical save, one source revision/command/audit/outbox and identical original receipt for every caller');

    for(const expiry of ['grant','session','reviewer']){
      const f=await emailStudioFixture(owner,{delivery:false}),id=randomUUID(),command=randomUUID(),source=studioDocument();let sql,values,deadline;
      if(expiry==='reviewer'){
        await f.studioCommand(id,'save',{expectedVersion:0,title:'Synthetic final reviewer expiry',source,reason:'Synthetic original source'});await f.studioConfigure('independent_review');await f.studioAction(id,'submit');await f.studioAction(id,'approve','replacement');
        const manifest=renderSyntheticEmailDocument(source),review=await f.studioReview(id,3,manifest);
        sql="SELECT eogp.execute_email_studio_revision($1,$2,$3,$4,$5,'publish',$6::jsonb,$7::jsonb) result";
        values=[...f.studioArgs(),id,command,JSON.stringify({expectedVersion:3,reviewFingerprint:review.reviewFingerprint,reviewed:true,reason:'Synthetic final reviewer lease'}),JSON.stringify(manifest)];
      }else{
        sql="SELECT eogp.execute_email_studio_revision($1,$2,$3,$4,$5,'save',$6::jsonb,NULL) result";
        values=[...f.studioArgs(),id,command,JSON.stringify({expectedVersion:0,title:'Synthetic final '+expiry+' expiry',source,reason:'Synthetic late completion rollback'})];
      }
      await f.owner(async()=>{
        if(expiry==='grant'){
          const rows=(await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '4 seconds' WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3 AND scope_kind='organization' AND revoked_at IS NULL RETURNING expires_at",[f.org,f.actors.preparer.member,f.actors.preparer.role])).rows;assert.ok(rows.length);deadline=rows[0].expires_at;
        }else{deadline=(await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '4 seconds' WHERE id=$1 RETURNING expires_at",[f.actors[expiry==='reviewer'?'replacement':'preparer'].session])).rows[0].expires_at;}
      });
      const before=await f.studioEffects(),client=await pool.connect(),gate='584287'+String(['grant','session','reviewer'].indexOf(expiry));let work;
      try{
        await holder.query('SELECT pg_advisory_lock($1::bigint)',[gate]);
        work=transaction(client,f,async c=>{const result=(await c.query(sql,values)).rows[0].result;assert.equal(result.createdNow,true);await c.query('SELECT pg_advisory_xact_lock($1::bigint)',[gate]);return result;});
        const result=work.then(value=>({value}),error=>({error}));await observedLocks(owner,[client.processID]);
        await afterDatabaseTime(owner,deadline);await holder.query('SELECT pg_advisory_unlock($1::bigint)',[gate]);
        const outcome=await result;assert.equal(outcome.error?.code,'42501','Deferred Studio completion accepted expired '+expiry);
        assert.deepEqual(await f.studioEffects(),before,'Late '+expiry+' expiry left source/canonical/audit/outbox effects');
      }finally{await holder.query('SELECT pg_advisory_unlock_all()');if(work)await work.catch(()=>{});client.release();}
    }
    console.log('PASS observed post-domain/pre-COMMIT waits with natural finite grant, selected-session and independent-reviewer expiry: deferred checks roll back complete canonical/source/journal/audit/outbox writes');
  }finally{await holder.end();await pool.end();}
}
