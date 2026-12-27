import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {manualFixture} from './manual-allocation-fixture.mjs';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changedTables=new Set(['event_allocation_revisions','event_allocations']);
const aclTables=new Set([...changedTables,'event_allocation_runs','event_allocation_locks']);
export async function seedManualPredecessor(c){
 const f=await manualFixture(c);await c.query('RESET ROLE');
 const snapshot=(await c.query('SELECT snapshot_id FROM eogp.event_native_plan_approvals WHERE organization_id=$1 AND id=$2',[f.org,f.approvalId])).rows[0].snapshot_id;
 const position=(await c.query("SELECT id FROM eogp.event_venue_snapshot_objects WHERE organization_id=$1 AND snapshot_id=$2 AND object_snapshot->>'id'=$3",[f.org,snapshot,f.seats[0]])).rows[0].id;
 const revision=randomUUID();
 for(const [id,ordinal] of [[revision,1],[randomUUID(),2]])await c.query("INSERT INTO eogp.event_allocation_revisions(id,organization_id,event_id,session_id,revision_number,event_venue_snapshot_id,rules_snapshot,state,created_by_membership_id) VALUES($1,$2,$3,$4,$5,$6,'{\"workflowVersion\":1,\"legacySyntheticMeaning\":\"preserve exactly\"}','published',$7)",[id,f.org,f.eventId,f.sessionId,ordinal,snapshot,f.actor]);
 for(let i=0;i<2;i++)await c.query("INSERT INTO eogp.event_allocations(organization_id,event_id,session_id,allocation_revision_id,event_venue_snapshot_id,participation_id,snapshot_object_id,allocation_kind,assignment_state,constraints_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,'position','committed','{\"legacySyntheticMeaning\":\"same position was previously permitted\"}')",[f.org,f.eventId,f.sessionId,revision,snapshot,f.guests[i].participationId,position]);
 await c.query("INSERT INTO eogp.event_allocation_locks(organization_id,event_id,session_id,participation_id,locked_by_membership_id,lock_reason) VALUES($1,$2,$3,$4,$5,'Synthetic legacy protection')",[f.org,f.eventId,f.sessionId,f.guests[0].participationId,f.actor]);
 await c.query("INSERT INTO eogp.event_allocation_runs(organization_id,event_id,session_id,allocation_revision_id,solver_name,input_sha256,status,finished_at) VALUES($1,$2,$3,$4,'Synthetic retained solver',repeat('a',64),'cancelled',clock_timestamp())",[f.org,f.eventId,f.sessionId,revision]);
 return f;
}
export async function captureManual(c){
 await c.query('RESET ROLE');const tables=new Map();
 for(const row of (await c.query("SELECT c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl::text acl,pg_get_userbyid(c.relowner) owner FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') ORDER BY c.relname")).rows){
  assert.match(row.relname,/^[a-z0-9_]+$/);const table='eogp.'+row.relname,projection=changedTables.has(row.relname)?"to_jsonb(t)-'manual_workflow_version'":'to_jsonb(t)';
  const data=(await c.query(`SELECT coalesce(jsonb_agg(${projection} ORDER BY (${projection})::text),'[]') data FROM ${table} t`)).rows[0].data;
  const columns=(await c.query('SELECT a.attname,a.atttypid::regtype::text type,a.attnotnull,a.attidentity,a.attgenerated,a.attacl::text acl,pg_get_expr(d.adbin,d.adrelid) default_expression FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=$1 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum',[row.oid])).rows;
  const constraints=(await c.query('SELECT conname,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE conrelid=$1 ORDER BY conname',[row.oid])).rows;
  const triggers=(await c.query('SELECT tgname,pg_get_triggerdef(oid) definition FROM pg_trigger WHERE tgrelid=$1 AND NOT tgisinternal ORDER BY tgname',[row.oid])).rows;
  const policies=(await c.query("SELECT policyname,permissive,roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='eogp' AND tablename=$1 ORDER BY policyname",[row.relname])).rows;
  const indexes=(await c.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='eogp' AND tablename=$1 ORDER BY indexname",[row.relname])).rows;
  const privileges=(await c.query("SELECT pg_get_userbyid(a.grantor) grantor,CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END grantee,a.privilege_type,a.is_grantable FROM pg_class c CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid=$1 ORDER BY grantor,grantee,privilege_type,is_grantable",[row.oid])).rows;
  tables.set(row.relname,{row,columns,constraints,triggers,policies,indexes,privileges,digest:digest(data),count:data.length});
 }
 const functions=new Map((await c.query("SELECT p.oid::regprocedure::text signature,p.oid,pg_get_functiondef(p.oid) definition,p.proacl::text acl,pg_get_userbyid(p.proowner) owner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.prokind='f' ORDER BY p.oid::regprocedure::text")).rows.map(r=>[r.signature,r]));
 return{tables,functions,ledger:(await c.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows};
}
export async function verifyManualPreservation(c,before,after){
 const added=[...after.tables.keys()].filter(n=>!before.tables.has(n)).sort();assert.deepEqual(added,['event_manual_allocation_commands','event_manual_allocation_metadata','event_manual_allocation_reviews']);
 for(const n of added){const table=after.tables.get(n);assert.equal(table.count,0);assert.equal(table.row.relrowsecurity,true);assert.equal(table.row.relforcerowsecurity,true);for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await c.query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') allowed",[role,'eogp.'+n])).rows[0].allowed,false);}
 const newTriggers=new Set(['manual_revision_guard','manual_row_guard','manual_lock_guard','manual_revision_completed']),seenTriggers=[];
 const newIndexes=new Set(['manual_current_publication','manual_precise_position_exclusive']),seenIndexes=[];
 for(const [name,old] of before.tables){const now=after.tables.get(name);assert.ok(now,'Missing original table '+name);
  assert.deepEqual(aclTables.has(name)?{...now.row,acl:old.row.acl}:now.row,old.row,name+' owner/RLS/ACL');
  assert.deepEqual(now.privileges,aclTables.has(name)?old.privileges.filter(p=>p.grantee!=='eventor_runtime'):old.privileges,name+' exact privilege delta');
  for(const field of ['policies','digest','count'])if(name!=='schema_migrations'||field==='policies')assert.deepEqual(now[field],old[field],name+' '+field);
  assert.deepEqual(now.columns.filter(x=>!(changedTables.has(name)&&x.attname==='manual_workflow_version')),old.columns,name+' old columns');
  if(changedTables.has(name)){const col=now.columns.find(x=>x.attname==='manual_workflow_version');assert.ok(col&&col.type==='smallint'&&!col.attnotnull&&!col.default_expression);assert.equal((await c.query(`SELECT count(*)::integer n FROM eogp.${name} WHERE manual_workflow_version IS NOT NULL`)).rows[0].n,0);}
  for(const field of ['constraints','indexes','triggers'])for(const entry of old[field])assert.deepEqual(now[field].find(x=>x[field==='constraints'?'conname':field==='indexes'?'indexname':'tgname']===entry[field==='constraints'?'conname':field==='indexes'?'indexname':'tgname']),entry,name+' original '+field);
  const constraints=now.constraints.filter(x=>!old.constraints.some(o=>o.conname===x.conname));assert.equal(constraints.length,name==='event_allocation_revisions'?2:name==='event_allocations'?1:0,name+' new constraints');for(const added of constraints){if(added.conname==='manual_revision_completed')assert.match(added.definition,/TRIGGER DEFERRABLE INITIALLY DEFERRED/);else assert.match(added.definition,/CHECK \(\(manual_workflow_version = 1\)\)/);}
  for(const x of now.triggers.filter(x=>!old.triggers.some(o=>o.tgname===x.tgname))){assert.ok(newTriggers.has(x.tgname));seenTriggers.push(x.tgname);}
  for(const x of now.indexes.filter(x=>!old.indexes.some(o=>o.indexname===x.indexname))){assert.ok(newIndexes.has(x.indexname));seenIndexes.push(x.indexname);}
  if(aclTables.has(name)){assert.notEqual(now.row.acl,old.row.acl);for(const privilege of ['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'])assert.equal((await c.query('SELECT has_table_privilege($1,$2,$3) allowed',['eventor_runtime','eogp.'+name,privilege])).rows[0].allowed,false,name+' '+privilege);}
 }
 assert.deepEqual(seenTriggers.sort(),[...newTriggers].sort());assert.deepEqual(seenIndexes.sort(),[...newIndexes].sort());
 for(const [signature,old] of before.functions)assert.deepEqual(after.functions.get(signature),old,'Original routine '+signature);
 assert.deepEqual(after.ledger.filter(r=>r.version!=='000268'),before.ledger);assert.equal(after.ledger.length,before.ledger.length+1);
 const entries=new Set(['list_manual_allocation_events','list_manual_allocation_sessions','read_manual_allocation_workspace','read_manual_allocation_revision','preview_manual_allocation','read_event_seating_state','enable_event_seating','save_manual_allocation','review_manual_allocation','publish_manual_allocation','change_manual_allocation_state','change_manual_allocation_lock','recover_manual_allocation_command']);
 const routines=[...after.functions].filter(([signature])=>!before.functions.has(signature));
 for(const [signature] of routines){for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await c.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,signature])).rows[0].allowed,role==='eventor_runtime'&&entries.has(signature.split('.')[1].split('(')[0]),role+' '+signature);
  assert.equal((await c.query("SELECT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=$1::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') allowed",[signature])).rows[0].allowed,false,'PUBLIC '+signature);
 }
 assert.equal(routines.filter(([signature])=>entries.has(signature.split('.')[1].split('(')[0])).length,13);
 console.log(`PASS populated267→268: ${before.tables.size} original tables retain every original row/column/meaning including legacy duplicate publications/positions and JSON markers; two NULL-only version columns/checks, two partial indexes, four additive canonical guards and four explicit runtime ACL closures; ${before.functions.size} original routines unchanged; three empty private tables, ${routines.length} new routines/13 narrow runtime entries, no helper/PUBLIC/auth/worker access`);
}
