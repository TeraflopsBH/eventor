import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const org='11111111-1111-4111-8111-111111111111',user=randomUUID(),actor=randomUUID(),bookRole=randomUUID(),draftRole=randomUUID(),draftGrant=randomUUID();
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL}),runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL}),observer=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
const scope=client=>client.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actor]);
try{
 await Promise.all([owner.connect(),runtime.connect(),observer.connect()]);await owner.query('SET ROLE eventor_owner');await owner.query('BEGIN');await scope(owner);
 const booking=(await owner.query('SELECT booking_id FROM eogp.booking_date_amendment_preparations WHERE organization_id=$1 ORDER BY prepared_at DESC LIMIT 1',[org])).rows[0]?.booking_id;assert.ok(booking);
 await owner.query("INSERT INTO eogp.users(id,email,display_name,status) VALUES($1,$2,'Synthetic draft capability deadline','active')",[user,`ci-${user}@example.invalid`]);
 await owner.query("INSERT INTO eogp.organization_memberships(id,organization_id,user_id,status) VALUES($1,$2,$3,'active')",[actor,org,user]);
 for(const [role,kind,permission] of [[bookRole,'booking','booking.manage'],[draftRole,'organization','booking.draft.manage']]){
  await owner.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic separate proposal authority',$4)",[role,org,`CI-${role}`,kind]);await owner.query('INSERT INTO eogp.role_permissions VALUES($1,$2,$3)',[org,role,permission]);
 }
 await owner.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_booking_id,granted_by_membership_id) VALUES($1,$2,$3,'booking',$4,$2)",[org,actor,bookRole,booking]);
 await owner.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$3)",[draftGrant,org,actor,draftRole]);await owner.query('COMMIT');
 const sql='SELECT eogp.read_booking_date_change_context($1,$2,$3,0) result',args=[org,booking,actor];
 await runtime.query('BEGIN');await scope(runtime);const baseline=(await runtime.query(sql,args)).rows[0].result;assert.equal(baseline.canPrepareAmendment,true);await runtime.query('ROLLBACK');
 await owner.query('BEGIN');await scope(owner);await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND id=$2",[org,draftGrant]);await owner.query('COMMIT');
 await owner.query('BEGIN');await scope(owner);await owner.query("SELECT 1 FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='booking.draft.manage' FOR UPDATE",[org,draftRole]);
 await runtime.query('BEGIN');await scope(runtime);const pending=runtime.query(sql,args).then(result=>({result}),error=>({error}));
 try{
  let blocked=false;for(let i=0;i<150;i++){const row=(await observer.query('SELECT wait_event_type,pg_blocking_pids(pid) blockers FROM pg_stat_activity WHERE pid=$1',[runtime.processID])).rows[0];if(row?.wait_event_type==='Lock'&&row.blockers.includes(owner.processID)){blocked=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.ok(blocked,'context did not reach independent draft permission row wait');
  const remaining=(await owner.query('SELECT greatest(0,extract(epoch FROM expires_at-clock_timestamp())*1000)::float8 ms FROM eogp.user_role_grants WHERE organization_id=$1 AND id=$2',[org,draftGrant])).rows[0].ms;await new Promise(resolve=>setTimeout(resolve,remaining+70));
 }finally{await owner.query('COMMIT');}
 const returned=await pending;assert.equal(returned.error,undefined);assert.deepEqual(returned.result.rows[0].result,{...baseline,canPrepareAmendment:false},'expired independent draft authority must hide preparation while retaining booking-only history');await runtime.query('ROLLBACK');
 await owner.query('BEGIN');await scope(owner);await owner.query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND id=$2',[org,draftGrant]);await owner.query('COMMIT');
 await runtime.query('BEGIN');await scope(runtime);assert.deepEqual((await runtime.query(sql,args)).rows[0].result,baseline);await runtime.query('ROLLBACK');
 console.log('PASS independent draft capability: observed natural expiry at permission-row wait returns unchanged booking history with false; restored authority returns true');
}finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK')]);await Promise.allSettled([owner.end(),runtime.end(),observer.end()]);}
