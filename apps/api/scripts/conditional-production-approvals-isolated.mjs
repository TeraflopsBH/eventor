import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';
import {conditionalContentionFixture} from './conditional-production-approval-fixture.mjs';
import {verifyConditionalProductionApprovalDomain} from './conditional-production-approval-domain-smoke.mjs';
import {verifyConditionalProductionApprovalHttp} from './conditional-production-approval-http-smoke.mjs';
import {productionApprovalFixture} from './production-approval-fixture.mjs';
import {operationalIssueFixture,issueCommands} from './operational-issue-fixture.mjs';
import {verifyProductionApprovalDomain} from './production-approval-domain-smoke.mjs';
import {verifyProductionApprovalContention} from './production-approval-contention-smoke.mjs';
import {verifyProductionApprovalEnvelope} from './production-approval-envelope-smoke.mjs';
import {verifyProductionApprovalHttp} from './production-approval-http-smoke.mjs';
import {verifyStagedProductionApprovalDomain} from './staged-production-approval-domain-smoke.mjs';
import {verifyStagedProductionApprovalContention} from './staged-production-approval-contention-smoke.mjs';
import {verifyStagedProductionApprovalHttp} from './staged-production-approval-http-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(process.argv.slice(2).every(arg=>['--synthetic-only','--browser'].includes(arg)),'Use supported full verification modes');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function owned(value,database){assert.match(value,/^postgres(?:ql)?:\/\//);assert.match(database,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=owned(env[key],name);
env.RUNTIME_URL=owned(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
env.EVENTOR_FIELD_ENCRYPTION_KEY=randomBytes(32).toString('base64');
const admin=new pg.Client({connectionString:owned(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-conditional-approval-migrations-');let made=false,owner,child,cancelled=false;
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
 for(const file of migrations.filter(file=>file.slice(0,6)<='000282'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const predecessor=await productionApprovalFixture(owner);await predecessor.configure();await predecessor.prepare();const submitted=await predecessor.submit();
 await predecessor.command('replacement',submitted.id,'decide',{...predecessor.base(1),decision:'approve'});await predecessor.command('coordinator',submitted.id,'execute',predecessor.base(2));
 const ordered=await stagedProductionApprovalFixture(owner);await ordered.configureStages();await ordered.prepare();const orderedRequest=await ordered.submit();await ordered.command('replacement',orderedRequest.id,'decide',await ordered.decisionInput(orderedRequest.id,1,0,'approve'));await ordered.command('performer',orderedRequest.id,'decide',await ordered.decisionInput(orderedRequest.id,2,1,'approve'));await ordered.command('coordinator',orderedRequest.id,'execute',ordered.base(3));
 const issue=await operationalIssueFixture(owner);await issueCommands(owner,issue).report();await owner.query('RESET ROLE');const before=await capture();
 assert.ok(before.data.production_approval_revisions.some(row=>row.stage==='executed'));assert.ok(before.data.event_issue_revisions.some(row=>row.stage==='reported'));
 const file='000283_typed_production_publication_conditions.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' original rows changed');
 assert.deepEqual(after.data.schema_migrations.filter(row=>row.version<='000282'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(row=>row.version==='000281').checksum_sha256,'5f81280c208c7b525b6d3ac9c50db65fc3113573735e640db57ff34b02af5e13');
 assert.equal(after.data.schema_migrations.find(row=>row.version==='000283').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 for(const key of ['relations','columns','indexes','constraints','policies','triggers'])assert.deepEqual(after[key],before[key],key+' old objects changed');
 assert.deepEqual(Object.keys(after.data),Object.keys(before.data),'Unexpected new table');
 const replacements=new Set(['ppa_validate','ppa_seq_basis','ppa_seq_recorded','ppa_seq_current_counts','ppa_policy_document','ppa_assert_policy','ppa_assert_record','ppa_current','execute_production_approval','ppa_projection','read_production_approvals']),changed=new Set();
 for(const previous of before.routines){
  const current=after.routines.find(row=>row.oid===previous.oid);assert.ok(current,'Original function OID missing');
  const name=previous.signature.split('(')[0].split('.')[1];
  if(replacements.has(name)){assert.deepEqual({...current,definition:previous.definition},previous,'Original function signature/OID/owner/ACL changed');assert.notEqual(current.definition,previous.definition);changed.add(name);}
  else assert.deepEqual(current,previous,previous.signature+' original function changed');
 }
 assert.deepEqual(changed,replacements);
 const routines=after.routines.filter(row=>!before.routines.some(previous=>previous.oid===row.oid)),helpers=['ppa_conditions_validate','ppa_conditions_evaluate','ppa_conditions_subject','ppa_conditions_assert','preview_production_approval_conditions'];
 assert.deepEqual(routines.map(row=>row.signature.split('(')[0].split('.')[1]).sort(),helpers.sort());
 for(const routine of routines){for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&routine.signature.startsWith('eogp.preview_production_approval_conditions('));assert.equal((await owner.query("SELECT NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=$1 AND a.grantee=0 AND a.privilege_type='EXECUTE') closed",[routine.oid])).rows[0].closed,true,'New routine grants PUBLIC access');}
 console.log('PASS populated282→283 all original rows/tables/columns/indexes/constraints/RLS/triggers/permissions/provisioning preserved; exact11 body replacements retain OIDs/signatures/owners/ACLs, unchanged canonical cores/native wrappers,4 closed private helpers and1 explicitly scoped runtime synthetic-preview entry');
 await verifyProductionApprovalDomain(owner);await verifyProductionApprovalContention(owner,env);await verifyProductionApprovalEnvelope(owner);
 await verifyStagedProductionApprovalDomain({owner});await verifyStagedProductionApprovalContention({owner,env});
 await verifyConditionalProductionApprovalDomain({owner});await verifyStagedProductionApprovalContention({owner,env,fixtureFactory:conditionalContentionFixture});
 await verifyProductionApprovalHttp(owner,env,{browser:process.argv.includes('--browser')});await verifyStagedProductionApprovalHttp({owner,env,browser:process.argv.includes('--browser')});
 await verifyConditionalProductionApprovalHttp({owner,env,browser:process.argv.includes('--browser')});
 console.log(process.argv.includes('--browser')?'PASS requested complete owned flat/ordered/conditional preservation/domain/contention/HTTP/both-browser suites':'PASS owned flat/ordered/conditional preservation/domain/contention/HTTP; browser acceptance NOT requested');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
