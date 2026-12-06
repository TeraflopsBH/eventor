import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
try{
 await Promise.all([owner.connect(),runtime.connect()]);
 let fixture=readFileSync('tests/database/booking_commercial_end_to_end_snapshot_smoke.sql','utf8');
 const marker='  v_cancellation_decision:=eogp.decide_booking_cancellation_request(';assert.equal(fixture.split(marker).length,2);fixture=fixture.slice(0,fixture.indexOf(marker));
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);fixture=fixture.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 fixture+="\n PERFORM set_config('app.ci_current_cancellation_source',jsonb_build_object('org',v_org,'booking',v_booking_id,'request',v_external_request_id,'approver',v_approver)::text,false);END;$test$;";
 await owner.query(fixture);
 const source=(await owner.query("SELECT current_setting('app.ci_current_cancellation_source')::jsonb source")).rows[0].source;
 const args=[source.org,source.booking];
 await owner.query("SELECT set_config('app.actor_membership_id',$1,true)",[source.approver]);
 const original=(await owner.query('SELECT to_jsonb(s)::text evidence FROM eogp.booking_confirmed_snapshots s WHERE organization_id=$1 AND booking_id=$2',args)).rows[0].evidence;
 const adapter='SELECT to_jsonb(s)::text evidence FROM eogp.lock_supported_current_cancellation_snapshot($1,$2) s';
 assert.equal((await owner.query(adapter,args)).rows[0].evidence,original);
 const preview='SELECT eogp.preview_booking_cancellation($1,$2,$3,1,$4) result';
 const reviewArgs=[...args,source.approver,source.request];
 const execute="SELECT eogp.execute_booking_cancellation($1,$2,$3,$4,1,'Synthetic source adapter rehearsal') result";
 const executeArgs=[...args,source.request,source.approver];
 const baseline=(await owner.query(preview,reviewArgs)).rows[0].result;
 await owner.query('SAVEPOINT missing_head');
 await owner.query('ALTER TABLE eogp.booking_commercial_source_heads DISABLE TRIGGER USER');
 await owner.query('DELETE FROM eogp.booking_commercial_source_heads WHERE organization_id=$1 AND booking_id=$2',args);
 assert.equal((await owner.query(adapter,args)).rows[0].evidence,original,'legacy absence changed original terms');
 assert.deepEqual((await owner.query(preview,reviewArgs)).rows[0].result,baseline,'legacy absence changed original preview');
 await owner.query('SELECT eogp.assert_booking_cancellation_request_policy($1,$2)',args);
 assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_commercial_source_heads WHERE organization_id=$1 AND booking_id=$2',args)).rows[0].n,0,'legacy read manufactured a head');
 await owner.query('SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,\'approved\',\'Synthetic legacy independent approval\')',executeArgs);
 assert.equal((await owner.query(execute,executeArgs)).rows[0].result.status,'cancelled','legacy absence blocked the original effective workflow');
 assert.equal((await owner.query('SELECT count(*)::int n FROM eogp.booking_cancellation_effect_sources WHERE organization_id=$1 AND booking_id=$2',args)).rows[0].n,0,'legacy execution invented a version observation');
 await owner.query('ROLLBACK TO SAVEPOINT missing_head');await owner.query('RELEASE SAVEPOINT missing_head');
 async function denied(sql,values,code){await owner.query('SAVEPOINT denial');await assert.rejects(owner.query(sql,values),error=>error.code===code);await owner.query('ROLLBACK TO SAVEPOINT denial');await owner.query('RELEASE SAVEPOINT denial');}
 await owner.query('SELECT eogp.decide_booking_cancellation_request($1,$2,$3,$4,\'approved\',\'Synthetic independent approval\')',[...args,source.request,source.approver]);
 for(const field of ['source_kind','version_number']){
  await owner.query('SAVEPOINT unsupported_source');
  await owner.query('SET CONSTRAINTS ALL IMMEDIATE');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DISABLE TRIGGER USER');
  await owner.query(`ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT IF EXISTS booking_commercial_source_versions_${field}_check, DROP CONSTRAINT IF EXISTS commercial_source_supported_shape`);
  await owner.query(`UPDATE eogp.booking_commercial_source_versions SET ${field}=${field==='source_kind'?"'future_test_only'":'2'} WHERE organization_id=$1 AND booking_id=$2`,args);
  await denied(adapter,args,'55000');await denied(preview,reviewArgs,'55000');
  await denied('SELECT eogp.assert_booking_cancellation_request_policy($1,$2)',args,'55000');
  await denied(execute,executeArgs,'55000');
  await owner.query('SAVEPOINT pinned_effect_guard');
  await assert.rejects(owner.query(`INSERT INTO eogp.booking_cancellation_effects(id,organization_id,booking_id,cancellation_request_id,policy_revision_id,effective_at,commercial_consequence_snapshot,resource_release_completed_at,executed_by_membership_id,executed_by_kind)
   SELECT gen_random_uuid(),$1,$2,$3,cancellation_policy_revision_id,clock_timestamp(),jsonb_build_object('confirmedPriceSnapshot',price_snapshot),clock_timestamp(),$4,'membership'
   FROM eogp.booking_confirmed_snapshots WHERE organization_id=$1 AND booking_id=$2`,executeArgs),error=>error.code==='55000'&&['current cancellation source requires an explicit supported adapter','unsupported current commercial source'].some(message=>error.message.includes(message)));
  await owner.query('ROLLBACK TO SAVEPOINT pinned_effect_guard');await owner.query('RELEASE SAVEPOINT pinned_effect_guard');
  assert.equal((await owner.query('SELECT status FROM eogp.booking_records WHERE organization_id=$1 AND id=$2',args)).rows[0].status,'confirmed');
  await owner.query('ROLLBACK TO SAVEPOINT unsupported_source');await owner.query('RELEASE SAVEPOINT unsupported_source');
 }
 await owner.query('SAVEPOINT inconsistent_lineage');await owner.query('SET CONSTRAINTS ALL IMMEDIATE');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DISABLE TRIGGER USER');
 const foreignKey=(await owner.query("SELECT conname FROM pg_constraint WHERE conrelid='eogp.booking_commercial_source_versions'::regclass AND confrelid='eogp.booking_offer_revisions'::regclass AND contype='f'")).rows;assert.equal(foreignKey.length,1);
 await owner.query(`ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT "${foreignKey[0].conname.replaceAll('"','""')}"`);
 await owner.query('UPDATE eogp.booking_commercial_source_versions SET offer_revision_id=$3 WHERE organization_id=$1 AND booking_id=$2',[...args,randomUUID()]);
 await denied(adapter,args,'55000');await denied(preview,reviewArgs,'55000');await denied(execute,executeArgs,'55000');
 await owner.query('ROLLBACK TO SAVEPOINT inconsistent_lineage');await owner.query('RELEASE SAVEPOINT inconsistent_lineage');
 await owner.query('SAVEPOINT tenant_mismatch');await owner.query("SELECT set_config('app.organization_id',$1,true)",[randomUUID()]);await denied(adapter,args,'42501');await owner.query('ROLLBACK TO SAVEPOINT tenant_mismatch');await owner.query('RELEASE SAVEPOINT tenant_mismatch');
 assert.equal((await owner.query(adapter,[source.org,randomUUID()])).rowCount,0);
 await denied('SELECT eogp.assert_booking_cancellation_request_policy($1,$2)',[source.org,randomUUID()],'55000');
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,'eogp.lock_supported_current_cancellation_snapshot(uuid,uuid)','EXECUTE') allowed",[role])).rows[0].allowed,false);
 await runtime.query('BEGIN');await assert.rejects(runtime.query(adapter,args),error=>error.code==='42501');await runtime.query('ROLLBACK');
 const effective=(await owner.query(execute,executeArgs)).rows[0].result;assert.equal(effective.status,'cancelled');
 // A retained effect is its own receipt. A rollback-only future-kind
 // simulation must not reinterpret that receipt as a fresh current action.
 await owner.query('SAVEPOINT historical_receipt');await owner.query('SET CONSTRAINTS ALL IMMEDIATE');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DISABLE TRIGGER USER');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT IF EXISTS booking_commercial_source_versions_source_kind_check, DROP CONSTRAINT IF EXISTS commercial_source_supported_shape');await owner.query("UPDATE eogp.booking_commercial_source_versions SET source_kind='future_test_only' WHERE organization_id=$1 AND booking_id=$2",args);
 const receipt=(await owner.query(execute,executeArgs)).rows[0].result;assert.equal(receipt.replayed,true);assert.equal(receipt.effectId,effective.effectId);
 await owner.query('ROLLBACK TO SAVEPOINT historical_receipt');await owner.query('RELEASE SAVEPOINT historical_receipt');
 console.log('PASS supported cancellation source: exact original terms/legacy preview, no invented head, unknown kind/version denies current policy/preview/execution, private tenant scope and historical effect retry preserved; all fixture effects rolled back');
}finally{await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK')]);await Promise.allSettled([owner.end(),runtime.end()]);}
