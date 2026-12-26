import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function contention(owner,url){
  const f=(await owner.query('SELECT value FROM ci_native_plan_fixture')).rows[0].value;
  const clients=[];
  const open=async()=>{const c=new pg.Client({connectionString:url});await c.connect();clients.push(c);await c.query('SET ROLE eventor_owner');c.pid=(await c.query('SELECT pg_backend_pid() id')).rows[0].id;return c;};
  const begin=async c=>{await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actor]);};
  const base=()=>[f.org,f.actor,f.staffSession,f.event,f.eventSession,f.revision,f.capacity,[f.layer],'zone',f.approval];
  const review=async c=>(await c.query('SELECT eogp.review_native_event_plan($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) result',base())).rows[0].result;
  const adopt=async(c,r,command)=>(await c.query('SELECT eogp.adopt_native_event_plan($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true) result',[...base(),r.reviewId,r.fingerprint,command])).rows[0].result;
  async function observed(waiter,blocker){
    const stop=Date.now()+10000;
    while(Date.now()<stop){
      await owner.query('RESET ROLE');let row;
      try{row=(await owner.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[waiter.pid])).rows[0];}finally{await owner.query('SET ROLE eventor_owner');}
      if(row?.wait_event_type==='Lock'&&row.blockers.includes(blocker.pid))return;
      await pause(10);
    }
    throw Error('Expected lock wait was not observed');
  }
  async function snapshot(){
    await owner.query('RESET ROLE');
    try{
      const result={};for(const name of ['event_native_plan_approvals','event_native_plan_reviews','venue_snapshot_shares','event_venue_snapshots','event_venue_snapshot_layers','event_venue_snapshot_objects','event_venue_snapshot_resources','event_session_spaces','audit_events','outbox_events']){
        result[name]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) data FROM eogp.${name} t WHERE organization_id=$1`,[f.org])).rows[0].data;
      }return result;
    }finally{await owner.query('SET ROLE eventor_owner');}
  }
  try{
    const first=await open(),second=await open();
    await begin(first);let r=await review(first);await first.query('COMMIT');
    const command=randomUUID();await begin(first);const original=await adopt(first,r,command);
    await begin(second);const pending=adopt(second,r,command).then(value=>({value}),error=>({error}));
    await observed(second,first);await first.query('COMMIT');const retry=await pending;
    assert.ok(!retry.error,retry.error?.message);assert.equal(original.createdNow,true);assert.equal(retry.value.createdNow,false);assert.deepEqual(retry.value.receipt,original.receipt);await second.query('COMMIT');
    f.approval=original.receipt.approvalId;
    console.log('PASS observed simultaneous identical adoption: one new pin, original receipt recovered, no duplicate effect');

    await begin(first);r=await review(first);await first.query('COMMIT');
    await begin(first);const winner=await adopt(first,r,randomUUID());
    await begin(second);const losing=adopt(second,r,randomUUID()).then(value=>({value}),error=>({error}));
    await observed(second,first);await first.query('COMMIT');const loser=await losing;assert.equal(loser.error?.code,'P2671',JSON.stringify(loser));await second.query('ROLLBACK');
    f.approval=winner.receipt.approvalId;
    console.log('PASS observed competing reviewed adoption: one pin wins, stale contender rejected');

    await owner.query('RESET ROLE');
    const sourceGrant=(await owner.query(`SELECT g.id FROM eogp.user_role_grants g JOIN eogp.role_permissions p ON p.organization_id=g.organization_id AND p.role_id=g.role_id
      WHERE g.organization_id=$1 AND g.membership_id=$2 AND g.revoked_at IS NULL AND p.permission_code='venue.manage'`,[f.org,f.actor])).rows[0].id;
    await owner.query('SET ROLE eventor_owner');
    for(const kind of ['session','event_grant','venue_grant']){
      await owner.query('RESET ROLE');
      try{
        if(kind==='session')await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '700 milliseconds' WHERE id=$1",[f.staffSession]);
        else await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '700 milliseconds' WHERE id=$1",[kind==='event_grant'?f.eventGrant:sourceGrant]);
      }finally{await owner.query('SET ROLE eventor_owner');}
      const before=await snapshot();await begin(first);
      await first.query("SELECT pg_advisory_xact_lock(hashtextextended('eventor:organization-access:'||$1::text,0))",[f.org]);
      await begin(second);const expiring=review(second).then(value=>({value}),error=>({error}));
      await observed(second,first);await pause(850);await first.query('COMMIT');
      const denied=await expiring;assert.equal(denied.error?.code,'42501',kind+' expired authority was accepted');await second.query('ROLLBACK');
      assert.deepEqual(await snapshot(),before,kind+' expiry left scoped business effects (auth controls excluded)');
      await owner.query('RESET ROLE');
      try{
        if(kind==='session')await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[f.staffSession]);
        else await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1",[kind==='event_grant'?f.eventGrant:sourceGrant]);
      }finally{await owner.query('SET ROLE eventor_owner');}
      console.log('PASS observed '+kind+' natural expiry after lock wait; scoped plan/audit/outbox/review conservation');
    }
    // Preserve compatibility with the old attributed share-status DML: its row
    // lock may predate the new command, but it cannot manufacture a withdrawal.
    await begin(first);
    const share=(await first.query('SELECT share_id FROM eogp.event_native_plan_approvals WHERE organization_id=$1 AND id=$2',[f.org,f.approval])).rows[0].share_id;
    await first.query('SELECT id FROM eogp.venue_snapshot_shares WHERE organization_id=$1 AND id=$2 FOR UPDATE',[f.org,share]);
    await begin(second);const withdrawal=second.query('SELECT eogp.withdraw_native_event_plan($1,$2,$3,$4,$5,$6,true) result',[f.org,f.actor,f.staffSession,f.approval,randomUUID(),'Synthetic legacy-lock compatibility withdrawal']).then(value=>({value:value.rows[0].result}),error=>({error}));
    await observed(second,first);
    await first.query('SAVEPOINT legacy_status_attempt');await first.query("SET LOCAL statement_timeout='3s'");
    let rejected;
    try{await first.query("UPDATE eogp.venue_snapshot_shares SET status='revoked',status_changed_by_membership_id=$3,status_change_reason_code='staff_withdrawal' WHERE organization_id=$1 AND id=$2",[f.org,share,f.actor]);}catch(error){rejected=error;}
    assert.equal(rejected?.code,'55000','Legacy status mutation bypassed native provenance or waited in an inverse lock order');
    await first.query('ROLLBACK TO SAVEPOINT legacy_status_attempt');await first.query('COMMIT');
    const withdrawn=await withdrawal;assert.ok(!withdrawn.error,withdrawn.error?.message);assert.equal(withdrawn.value.createdNow,true);await second.query('COMMIT');
    console.log('PASS observed legacy share-row contention: generic status mutation rejected without inverse authority wait, explicit native withdrawal commits with history intact');
  }finally{for(const c of clients){await c.query('ROLLBACK').catch(()=>{});await c.end();}}
}
