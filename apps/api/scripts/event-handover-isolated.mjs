import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {productionApprovalFixture} from './production-approval-fixture.mjs';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';
import {conditionalProductionApprovalFixture} from './conditional-production-approval-fixture.mjs';
import {operationalIssueFixture,issueCommands} from './operational-issue-fixture.mjs';
import {verifyProductionApprovalDomain} from './production-approval-domain-smoke.mjs';
import {verifyStagedProductionApprovalDomain} from './staged-production-approval-domain-smoke.mjs';
import {verifyConditionalProductionApprovalDomain} from './conditional-production-approval-domain-smoke.mjs';
import {eventHandoverFixture} from './event-handover-fixture.mjs';
import {verifyEventHandoverDomain} from './event-handover-domain-smoke.mjs';
import {verifyEventHandoverContention} from './event-handover-contention-smoke.mjs';
import {verifyEventHandoverEnvelope} from './event-handover-envelope-smoke.mjs';
import {verifyEventHandoverHttp} from './event-handover-http-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(process.argv.slice(2).every(arg=>['--synthetic-only','--browser'].includes(arg)),'Use supported full verification modes');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function owned(value,database){assert.match(value,/^postgres(?:ql)?:\/\//);assert.match(database,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=owned(env[key],name);
env.RUNTIME_URL=owned(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
env.EVENTOR_FIELD_ENCRYPTION_KEY=randomBytes(32).toString('base64');
const admin=new pg.Client({connectionString:owned(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-handover-migrations-');let made=false,owner,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function run(cmd,args,extra={}){assert.equal(cancelled,false);await new Promise((resolve,reject)=>{child=spawn(cmd,args,{env:{...env,...extra},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(cmd+' failed '+code)));});child=undefined;}
const migrate=()=>run('bash',['scripts/db/migrate.sh'],{MIGRATIONS_DIR:folder});
async function capture(){
 const data={};for(const {tablename}of(await owner.query("SELECT tablename FROM pg_tables WHERE schemaname='eogp' ORDER BY tablename")).rows)
  data[tablename]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${tablename} t`)).rows[0].rows;
 return{data,relations:(await owner.query("SELECT c.relname,c.relowner,c.relacl::text,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c WHERE c.relnamespace='eogp'::regnamespace AND c.relkind IN('r','p') ORDER BY c.relname")).rows,
  columns:(await owner.query("SELECT c.relname,a.attnum,a.attname,a.atttypid,a.atttypmod,a.attnotnull,a.attacl::text,pg_get_expr(d.adbin,d.adrelid) default_expression FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum WHERE c.relnamespace='eogp'::regnamespace AND c.relkind IN('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum")).rows,
  routines:(await owner.query("SELECT oid,oid::regprocedure::text signature,pg_get_functiondef(oid) definition,proacl::text acl,proowner FROM pg_proc WHERE pronamespace='eogp'::regnamespace AND prokind IN('f','p') ORDER BY signature")).rows,
  indexes:(await owner.query("SELECT indexname,indexdef FROM pg_indexes WHERE schemaname='eogp' ORDER BY indexname")).rows,
  constraints:(await owner.query("SELECT oid,conname,contype,conrelid::regclass::text relation,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE connamespace='eogp'::regnamespace ORDER BY oid")).rows,
  policies:(await owner.query("SELECT * FROM pg_policies WHERE schemaname='eogp' ORDER BY tablename,policyname")).rows,
  triggers:(await owner.query("SELECT t.oid,c.relname,t.tgname,pg_get_triggerdef(t.oid) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='eogp'::regnamespace AND NOT t.tgisinternal ORDER BY t.oid")).rows};
}
try{
 await admin.connect();assert.equal((await admin.query('SELECT current_database() name')).rows[0].name,'postgres');await admin.query(`CREATE DATABASE "${name}" OWNER eventor_owner`);made=true;
 const migrations=(await readdir('database/migrations')).filter(file=>/^\d{6}_.*\.sql$/.test(file)).sort();
 for(const file of migrations.filter(file=>file.slice(0,6)<='000283'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const predecessor=await productionApprovalFixture(owner);await predecessor.configure();await predecessor.prepare();const submitted=await predecessor.submit();
 await predecessor.command('replacement',submitted.id,'decide',{...predecessor.base(1),decision:'approve'});await predecessor.command('coordinator',submitted.id,'execute',predecessor.base(2));
 const ordered=await stagedProductionApprovalFixture(owner);await ordered.configureStages();await ordered.prepare();const orderedRequest=await ordered.submit();await ordered.command('replacement',orderedRequest.id,'decide',await ordered.decisionInput(orderedRequest.id,1,0,'approve'));await ordered.command('performer',orderedRequest.id,'decide',await ordered.decisionInput(orderedRequest.id,2,1,'approve'));await ordered.command('coordinator',orderedRequest.id,'execute',ordered.base(3));
 const conditional=await conditionalProductionApprovalFixture(owner);await conditional.configureConditions([conditional.condition('windowCount','at_least',1)]);await conditional.prepare();const conditionalRequest=await conditional.submit();await conditional.command('replacement',conditionalRequest.id,'decide',await conditional.decisionInput(conditionalRequest.id,1,0,'approve'));await conditional.command('performer',conditionalRequest.id,'decide',await conditional.decisionInput(conditionalRequest.id,2,1,'approve'));await conditional.command('coordinator',conditionalRequest.id,'execute',conditional.base(3));
 const sourceFixture=await eventHandoverFixture(owner);const privateSource=await sourceFixture.issues.source(null);await sourceFixture.issues.run('coordinator',randomUUID(),'report',{...sourceFixture.issues.base(0),title:'Synthetic opaque protected-envelope preservation',summary:'Synthetic safe original summary',taskId:null,sourceFingerprint:privateSource.sourceFingerprint,privateContextCiphertext:Buffer.concat([Buffer.from('EV1'),randomBytes(61)]).toString('hex'),privateContextFingerprint:createHash('sha256').update('Synthetic opaque protected envelope').digest('hex')});
 const issue=await operationalIssueFixture(owner);await issueCommands(owner,issue).report();await owner.query('RESET ROLE');const before=await capture();
 assert.ok(before.data.production_approval_revisions.some(row=>row.stage==='executed'));assert.ok(before.data.event_issue_revisions.some(row=>row.stage==='reported'));
 const file='000284_reviewed_internal_event_handover.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' original rows changed');
 assert.deepEqual(after.data.schema_migrations.filter(row=>row.version<='000283'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(row=>row.version==='000281').checksum_sha256,'5f81280c208c7b525b6d3ac9c50db65fc3113573735e640db57ff34b02af5e13');
 assert.equal(after.data.schema_migrations.find(row=>row.version==='000284').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.deepEqual(Object.keys(after.data).filter(table=>table!=='event_handover_revisions'),Object.keys(before.data));assert.deepEqual(after.data.event_handover_revisions,[]);
 const identity={relations:row=>row.relname,columns:row=>row.relname+':'+row.attnum,indexes:row=>row.indexname,constraints:row=>row.oid,policies:row=>row.tablename+':'+row.policyname,triggers:row=>row.oid};
 for(const key of Object.keys(identity))for(const previous of before[key])assert.deepEqual(after[key].find(row=>identity[key](row)===identity[key](previous)),previous,key+' original object changed');
 const extra=key=>after[key].filter(row=>!before[key].some(previous=>identity[key](previous)===identity[key](row)));
 assert.deepEqual(extra('relations').map(row=>row.relname),['event_handover_revisions']);assert.equal(extra('relations')[0].relrowsecurity,true);assert.equal(extra('relations')[0].relforcerowsecurity,true);assert.ok(extra('columns').every(row=>row.relname==='event_handover_revisions'));
 assert.ok(extra('constraints').every(row=>row.relation==='eogp.event_handover_revisions'));assert.deepEqual(extra('policies').map(row=>[row.tablename,row.policyname]),[['event_handover_revisions','tenant_isolation']]);
 assert.equal(extra('indexes').filter(row=>row.indexdef.includes(' ON eogp.event_handover_revisions ')).length,3);assert.deepEqual(extra('indexes').filter(row=>!row.indexdef.includes(' ON eogp.event_handover_revisions ')).map(row=>row.indexname),['handover_audit_command_idx']);
 assert.deepEqual(extra('triggers').map(row=>row.tgname).sort(),['guard_handover_audit_writer','handover_complete','handover_history_immutable'].sort());assert.equal(extra('triggers').filter(row=>row.relname!=='event_handover_revisions')[0].relname,'audit_events');
 for(const previous of before.routines)assert.deepEqual(after.routines.find(row=>row.oid===previous.oid),previous,previous.signature+' original OID/body/owner/ACL changed');
 const names=['handover_hash','handover_actor','handover_items','handover_peers','handover_source','handover_source_page','handover_validate','handover_offer_document','handover_accept_fingerprint','preview_event_handover','assert_handover_record','assert_handover_current','recover_event_handover','execute_event_handover','check_handover_complete','handover_summary','read_event_handovers','read_event_handover','list_event_handover_members'],publicNames=new Set(['preview_event_handover','recover_event_handover','execute_event_handover','read_event_handovers','read_event_handover','list_event_handover_members']);
 const routines=after.routines.filter(row=>!before.routines.some(previous=>previous.oid===row.oid));assert.deepEqual(routines.map(row=>row.signature.split('(')[0].split('.')[1]).sort(),names.sort());
 for(const routine of routines){const name=routine.signature.split('(')[0].split('.')[1];for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&publicNames.has(name));assert.equal((await owner.query("SELECT NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=$1 AND a.grantee=0 AND a.privilege_type='EXECUTE') closed",[routine.oid])).rows[0].closed,true);}
 for(const role of ['eventor_runtime','eventor_auth','eventor_worker']){assert.equal((await owner.query("SELECT has_table_privilege($1,'eogp.event_handover_revisions','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') allowed",[role])).rows[0].allowed,false);assert.equal((await owner.query("SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid='eogp.event_handover_revisions'::regclass AND attnum>0 AND NOT attisdropped AND has_column_privilege($1,attrelid,attnum,'SELECT,INSERT,UPDATE')) allowed",[role])).rows[0].allowed,false);}
 assert.ok(before.data.event_issue_revisions.some(row=>row.private_context_ciphertext!==null),'Opaque protected bytes were not seeded');
 console.log('PASS populated283→284 all original rows/tables/columns/routines/OIDs/owners/ACLs/indexes/constraints/RLS/triggers/catalogue/provisioning preserved; only one new private journal, scoped audit index/trigger and19 new functions with six exact runtime entries; canonical writers/cores unchanged');
 await verifyProductionApprovalDomain(owner);await verifyStagedProductionApprovalDomain({owner});await verifyConditionalProductionApprovalDomain({owner});
 await verifyEventHandoverDomain({owner});await verifyEventHandoverEnvelope({owner});await verifyEventHandoverContention({owner,env});await verifyEventHandoverHttp({owner,env,browser:process.argv.includes('--browser')});
 console.log(process.argv.includes('--browser')?'PASS requested complete owned handover preservation, predecessor approval domain compatibility, source envelope, contention, actual HTTP/cache and production/task-only EN/BS both-browser suites':'PASS owned handover preservation/domain/contention/HTTP; browser acceptance NOT requested');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
