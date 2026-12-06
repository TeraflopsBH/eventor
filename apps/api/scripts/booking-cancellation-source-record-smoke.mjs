import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import pg from 'pg';

// Use the real accepted/approved/confirmed/cancelled commercial workflow. Its
// assertions remain intact; this additional test checks the private metadata.
const owner=new pg.Client({connectionString:process.env.MIGRATOR_URL});
const runtime=new pg.Client({connectionString:process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL});
const tables=[
 ['booking_cancellation_request_sources','request_id','booking_cancellation_requests'],
 ['booking_cancellation_effect_sources','effect_id','booking_cancellation_effects'],
 ['booking_cancellation_capability_sources','capability_id','external_action_capabilities'],
];
try{
 await Promise.all([owner.connect(),runtime.connect()]);
 let fixture=readFileSync('tests/database/booking_commercial_end_to_end_snapshot_smoke.sql','utf8');
 for(const id of ['dddddddd-4444-4444-8444-dddddddddddd','dddddddd-dddd-4ddd-8ddd-dddddddddddd','cccccccc-3333-4333-8333-cccccccccccc','cccccccc-cccc-4ccc-8ccc-cccccccccccc'])fixture=fixture.replaceAll(id,randomUUID());
 const tag=randomUUID().slice(0,8);
 fixture=fixture.replaceAll('CI-',`CI-${tag}-`).replaceAll('ci-',`ci-${tag}-`).split('\n').filter(line=>!line.startsWith('\\')).join('\n');
 const marker='\nEND;\n$test$;';assert.equal(fixture.split(marker).length,2);
 fixture=fixture.replace(marker,"\n PERFORM set_config('app.ci_cancellation_source',jsonb_build_object('org',v_org,'booking',v_booking_id)::text,false);"+marker);
 // Keep the canonical fixture's transaction open. All additional assertions
 // and synthetic records are rolled back, including the real cancellation.
 assert.match(fixture,/ROLLBACK;\s*$/);fixture=fixture.replace(/ROLLBACK;\s*$/,'');
 await owner.query(fixture);
 const source=(await owner.query("SELECT current_setting('app.ci_cancellation_source')::jsonb source")).rows[0].source;
 const version=(await owner.query('SELECT current_version_id id FROM eogp.booking_commercial_source_heads WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking])).rows[0].id;
 async function denied(sql,args,code){
  await owner.query('SAVEPOINT expected_denial');
  await assert.rejects(owner.query(sql,args),error=>error.code===code);
  await owner.query('ROLLBACK TO SAVEPOINT expected_denial');
  await owner.query('RELEASE SAVEPOINT expected_denial');
 }
 for(const [table,key,parent] of tables){
  const rows=(await owner.query(`SELECT * FROM eogp.${table} WHERE organization_id=$1 AND booking_id=$2 ORDER BY ${key}`,[source.org,source.booking])).rows;
  const expected=(await owner.query(`SELECT count(*)::int n FROM eogp.${parent} WHERE organization_id=$1 AND booking_id=$2${key==='capability_id'?" AND action_code IN ('booking_cancellation_request','booking_cancellation_status')":''}`,[source.org,source.booking])).rows[0].n;
  assert.ok(expected>0,table+' did not exercise a genuine parent insertion');assert.equal(rows.length,expected);
  for(const row of rows){assert.equal(row.observed_source_version_id,version);assert.equal(row.basis,'insert_observed');}
  const catalog=(await owner.query("SELECT relrowsecurity,relforcerowsecurity FROM pg_class WHERE oid=$1::regclass",['eogp.'+table])).rows[0];
  assert.deepEqual(catalog,{relrowsecurity:true,relforcerowsecurity:true});
  for(const role of ['eventor_runtime','eventor_auth','eventor_worker']){
   const privileges=(await owner.query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') allowed",[role,'eogp.'+table])).rows[0];assert.equal(privileges.allowed,false,role+' received raw source access');
  }
  await denied(`UPDATE eogp.${table} SET registered_at=registered_at WHERE ${key}=$1`,[rows[0][key]],'55000');
  await denied(`DELETE FROM eogp.${table} WHERE ${key}=$1`,[rows[0][key]],'55000');
  await denied(`INSERT INTO eogp.${table}(organization_id,booking_id,${key},observed_source_version_id,basis) VALUES($1,$2,$3,$4,'insert_observed')`,[source.org,source.booking,randomUUID(),version],'23514');
  // The FK itself must enforce all three coordinates, independently of the
  // stricter provenance trigger. Disable only that trigger inside a savepoint,
  // exercise the actual FK, then restore the original catalog by rollback.
  await owner.query('SAVEPOINT typed_fk');
  await owner.query(`ALTER TABLE eogp.${table} DISABLE TRIGGER ${table}_exact`);
  await denied(`INSERT INTO eogp.${table}(organization_id,booking_id,${key},observed_source_version_id,basis) VALUES($1,$2,$3,$4,'insert_observed')`,[source.org,source.booking,randomUUID(),version],'23503');
  await owner.query(`ALTER TABLE eogp.${table} DISABLE TRIGGER ${table}_append_only`);
  await owner.query(`DELETE FROM eogp.${table} WHERE ${key}=$1`,[rows[0][key]]);
  await denied(`INSERT INTO eogp.${table}(organization_id,booking_id,${key},observed_source_version_id,basis) VALUES($1,$2,$3,$4,'insert_observed')`,[source.org,source.booking,rows[0][key],randomUUID()],'23503');
  await denied(`INSERT INTO eogp.${table}(organization_id,booking_id,${key},observed_source_version_id,basis) VALUES($1,$2,$3,$4,'insert_observed')`,[source.org,randomUUID(),rows[0][key],version],'23503');
  await owner.query('ROLLBACK TO SAVEPOINT typed_fk');await owner.query('RELEASE SAVEPOINT typed_fk');
  const kind={request_id:'request',effect_id:'effect',capability_id:'capability'}[key];
  assert.equal((await owner.query("SELECT eogp.register_booking_cancellation_source_record($1,$2,$3,$4,'insert_observed') id",[source.org,source.booking,kind,rows[0][key]])).rows[0].id,version);
  assert.deepEqual((await owner.query(`SELECT * FROM eogp.${table} WHERE organization_id=$1 AND booking_id=$2 ORDER BY ${key}`,[source.org,source.booking])).rows,rows,'verification relabelled existing evidence');
  await owner.query("SELECT set_config('app.organization_id',$1,true)",[randomUUID()]);
  assert.equal((await owner.query(`SELECT count(*)::int n FROM eogp.${table}`)).rows[0].n,0,'owner RLS exposed another tenant');
  await denied("SELECT eogp.register_booking_cancellation_source_record($1,$2,$3,$4,'insert_observed')",[source.org,source.booking,kind,rows[0][key]],'42501');
  await owner.query("SELECT set_config('app.organization_id',$1,true)",[source.org]);
 }
 await denied("SELECT eogp.register_booking_cancellation_source_record($1,$2,'request',$3,'insert_observed')",[source.org,source.booking,randomUUID()],'55000');
 await denied("SELECT eogp.register_booking_cancellation_source_record($1,$2,'request',$3,'legacy_effect_match')",[source.org,source.booking,randomUUID()],'22023');
 // Incomplete historical sources and unknown future source kinds must not be
 // silently treated as the supported initial agreement. Catalog changes below
 // are test simulations restored immediately by the enclosing savepoints.
 await owner.query('SAVEPOINT missing_source');
 await owner.query('ALTER TABLE eogp.booking_commercial_source_heads DISABLE TRIGGER USER');
 await owner.query('DELETE FROM eogp.booking_commercial_source_heads WHERE organization_id=$1 AND booking_id=$2',[source.org,source.booking]);
 assert.equal((await owner.query('SELECT (eogp.lock_initial_booking_source_for_registration($1,$2)).id id',[source.org,source.booking])).rows[0].id,null);
 await owner.query('ROLLBACK TO SAVEPOINT missing_source');await owner.query('RELEASE SAVEPOINT missing_source');
 await owner.query('SAVEPOINT future_source_kind');
 await owner.query('SET CONSTRAINTS ALL IMMEDIATE');await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DISABLE TRIGGER USER');
 await owner.query('ALTER TABLE eogp.booking_commercial_source_versions DROP CONSTRAINT IF EXISTS booking_commercial_source_versions_source_kind_check, DROP CONSTRAINT IF EXISTS commercial_source_supported_shape');
 await owner.query("UPDATE eogp.booking_commercial_source_versions SET source_kind='future_test_only' WHERE organization_id=$1 AND booking_id=$2",[source.org,source.booking]);
 await denied('SELECT eogp.lock_initial_booking_source_for_registration($1,$2)',[source.org,source.booking],'55000');
 await owner.query('ROLLBACK TO SAVEPOINT future_source_kind');await owner.query('RELEASE SAVEPOINT future_source_kind');
 const helpers=['lock_initial_booking_source_for_registration(uuid,uuid)','guard_booking_cancellation_source_record()','register_booking_cancellation_source_record(uuid,uuid,text,uuid,text)','capture_booking_cancellation_source_record()'];
 for(const helper of helpers)for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query('SELECT has_function_privilege($1,$2,\'EXECUTE\') allowed',[role,'eogp.'+helper])).rows[0].allowed,false);
 await runtime.query('BEGIN');
 for(const [table] of tables){
  await runtime.query('SAVEPOINT private_source');await assert.rejects(runtime.query(`SELECT * FROM eogp.${table}`),error=>error.code==='42501');await runtime.query('ROLLBACK TO SAVEPOINT private_source');
 }
 await runtime.query('ROLLBACK');
 console.log('PASS cancellation source registration: genuine request/effect/request-status credentials, exact initial identity, private ACLs/forced tenant RLS, immutable provenance/idempotency and typed parent FKs; owning commercial workflow remains intact');
}finally{
 await Promise.allSettled([owner.query('ROLLBACK'),runtime.query('ROLLBACK')]);
 await Promise.allSettled([owner.end(),runtime.end()]);
}
