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
import {checklistTemplateFixture} from './checklist-template-fixture.mjs';
import {verifyChecklistTemplateDomain} from './checklist-template-domain-smoke.mjs';
import {verifyEventSeriesDomain} from './event-series-domain-smoke.mjs';
import {verifyEventSeriesEnvelope} from './event-series-envelope-smoke.mjs';
import {verifyEventSeriesContention} from './event-series-contention-smoke.mjs';

import {verifyEventSeriesHttp} from './event-series-http-smoke.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit owned synthetic database opt-in required');
assert.ok(process.argv.slice(2).every(arg=>['--synthetic-only','--browser'].includes(arg)),'Use supported full verification modes');
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function owned(value,database){assert.match(value,/^postgres(?:ql)?:\/\//);assert.match(database,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+database+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=owned(env[key],name);
env.RUNTIME_URL=owned(process.env.RUNTIME_URL??process.env.DATABASE_URL_RUNTIME,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
env.EVENTOR_FIELD_ENCRYPTION_KEY=randomBytes(32).toString('base64');
const admin=new pg.Client({connectionString:owned(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-event-series-migrations-');let made=false,owner,child,cancelled=false;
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
 for(const file of migrations.filter(file=>file.slice(0,6)<='000285'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const predecessor=await productionApprovalFixture(owner);await predecessor.configure();await predecessor.prepare();const submitted=await predecessor.submit();
 await predecessor.command('replacement',submitted.id,'decide',{...predecessor.base(1),decision:'approve'});await predecessor.command('coordinator',submitted.id,'execute',predecessor.base(2));
 const ordered=await stagedProductionApprovalFixture(owner);await ordered.configureStages();await ordered.prepare();const orderedRequest=await ordered.submit();await ordered.command('replacement',orderedRequest.id,'decide',await ordered.decisionInput(orderedRequest.id,1,0,'approve'));await ordered.command('performer',orderedRequest.id,'decide',await ordered.decisionInput(orderedRequest.id,2,1,'approve'));await ordered.command('coordinator',orderedRequest.id,'execute',ordered.base(3));
 const conditional=await conditionalProductionApprovalFixture(owner);await conditional.configureConditions([conditional.condition('windowCount','at_least',1)]);await conditional.prepare();const conditionalRequest=await conditional.submit();await conditional.command('replacement',conditionalRequest.id,'decide',await conditional.decisionInput(conditionalRequest.id,1,0,'approve'));await conditional.command('performer',conditionalRequest.id,'decide',await conditional.decisionInput(conditionalRequest.id,2,1,'approve'));await conditional.command('coordinator',conditionalRequest.id,'execute',conditional.base(3));
 const sourceFixture=await eventHandoverFixture(owner);const privateSource=await sourceFixture.issues.source(null);await sourceFixture.issues.run('coordinator',randomUUID(),'report',{...sourceFixture.issues.base(0),title:'Synthetic opaque protected-envelope preservation',summary:'Synthetic safe original summary',taskId:null,sourceFingerprint:privateSource.sourceFingerprint,privateContextCiphertext:Buffer.concat([Buffer.from('EV1'),randomBytes(61)]).toString('hex'),privateContextFingerprint:createHash('sha256').update('Synthetic opaque protected envelope').digest('hex')});
 const offered=await sourceFixture.offer();await sourceFixture.command('replacement',offered.id,'accept',await sourceFixture.decisionInput(offered.id));
 const issue=await operationalIssueFixture(owner);await issueCommands(owner,issue).report();const reusable=await checklistTemplateFixture(owner),templateId=randomUUID();
 await reusable.author(templateId,'save',{expectedVersion:0,document:reusable.document(),reason:'Synthetic preserved generic draft'});
 const reviewed=await reusable.read(templateId);await reusable.author(templateId,'publish',{expectedVersion:1,reviewFingerprint:reviewed.reviewFingerprint,reviewed:true,reason:'Synthetic preserved publication'});
 const templatePreview=await reusable.preview(templateId,2);await reusable.apply(templateId,reusable.input(templatePreview));
 await owner.query('RESET ROLE');const before=await capture();
 assert.ok(before.data.production_approval_revisions.some(row=>row.stage==='executed'));assert.ok(before.data.event_issue_revisions.some(row=>row.stage==='reported'));
 const file='000286_reviewed_finite_event_series.sql';await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);await migrate();const after=await capture();
 for(const [table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' original rows changed');
 assert.deepEqual(after.data.schema_migrations.filter(row=>row.version<='000285'),before.data.schema_migrations);
 assert.equal(after.data.schema_migrations.find(row=>row.version==='000281').checksum_sha256,'5f81280c208c7b525b6d3ac9c50db65fc3113573735e640db57ff34b02af5e13');
 assert.equal(after.data.schema_migrations.find(row=>row.version==='000286').checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));
 assert.deepEqual(Object.keys(after.data).filter(table=>!['event_series_applications','event_series_occurrences'].includes(table)),Object.keys(before.data));assert.deepEqual(after.data.event_series_occurrences,[]);assert.deepEqual(after.data.event_series_applications,[]);assert.ok(before.data.event_handover_revisions.some(row=>row.stage==='accepted'));
 const identity={relations:row=>row.relname,columns:row=>row.relname+':'+row.attnum,indexes:row=>row.indexname,constraints:row=>row.oid,policies:row=>row.tablename+':'+row.policyname,triggers:row=>row.oid};
 for(const key of Object.keys(identity))for(const previous of before[key])assert.deepEqual(after[key].find(row=>identity[key](row)===identity[key](previous)),previous,key+' original object changed');
 const extra=key=>after[key].filter(row=>!before[key].some(previous=>identity[key](previous)===identity[key](row)));
 assert.deepEqual(extra('relations').map(row=>row.relname),['event_series_applications','event_series_occurrences']);assert.ok(extra('relations').every(row=>row.relrowsecurity&&row.relforcerowsecurity));assert.ok(extra('columns').every(row=>['event_series_applications','event_series_occurrences'].includes(row.relname)));
 assert.ok(extra('constraints').every(row=>['eogp.event_series_applications','eogp.event_series_occurrences'].includes(row.relation)));assert.deepEqual(extra('policies').map(row=>[row.tablename,row.policyname]),[['event_series_applications','tenant_isolation'],['event_series_occurrences','tenant_isolation']]);
 assert.equal(extra('indexes').filter(row=>row.indexdef.includes(' ON eogp.event_series_')).length,4);assert.deepEqual(extra('indexes').filter(row=>!row.indexdef.includes(' ON eogp.event_series_')).map(row=>row.indexname),['event_series_audit_command_idx']);
 assert.deepEqual(extra('triggers').map(row=>[row.relname,row.tgname]).sort(),[['audit_events','guard_event_series_audit_writer'],['event_series_applications','event_series_immutable'],['event_series_occurrences','event_series_immutable'],['event_series_applications','event_series_complete']].sort());
 for(const previous of before.routines)assert.deepEqual(after.routines.find(row=>row.oid===previous.oid),previous,previous.signature+' original OID/body/owner/ACL changed');
 const names=["assert_event_series_authority", "assert_event_series_record", "event_series_choices", "event_series_complete", "event_series_hash", "event_series_integer", "event_series_local", "event_series_object", "event_series_source", "event_series_text", "execute_event_series", "list_event_series", "preview_event_series", "read_event_series", "recover_event_series", "validate_event_series_configuration"];const runtime=["preview_event_series", "execute_event_series", "recover_event_series", "read_event_series", "list_event_series"];
 const routines=after.routines.filter(row=>!before.routines.some(previous=>previous.oid===row.oid));assert.ok(routines.every(row=>row.proowner===before.routines.find(previous=>previous.signature.startsWith('eogp.execute_event_checklist(')).proowner),'New routines must retain the reviewed owning role');assert.deepEqual(routines.map(row=>row.signature.split('(')[0].split('.')[1]).sort(),names.sort());
 for(const routine of routines){const name=routine.signature.split('(')[0].split('.')[1];for(const role of ['eventor_runtime','eventor_auth','eventor_worker'])assert.equal((await owner.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed",[role,routine.signature])).rows[0].allowed,role==='eventor_runtime'&&runtime.includes(name));assert.equal((await owner.query("SELECT NOT EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=$1 AND a.grantee=0 AND a.privilege_type='EXECUTE') closed",[routine.oid])).rows[0].closed,true);}
 for(const table of ['event_series_applications','event_series_occurrences'])for(const role of ['eventor_runtime','eventor_auth','eventor_worker']){assert.equal((await owner.query("SELECT has_table_privilege($1,'eogp.'||$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') allowed",[role,table])).rows[0].allowed,false);assert.equal((await owner.query("SELECT EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=('eogp.'||$2)::regclass AND attnum>0 AND NOT attisdropped AND has_column_privilege($1,attrelid,attnum,'SELECT,INSERT,UPDATE')) allowed",[role,table])).rows[0].allowed,false);}
 assert.ok(before.data.event_issue_revisions.some(row=>row.private_context_ciphertext!==null),'Opaque protected bytes were not seeded');
 assert.ok(before.data.checklist_template_applications.length>0,'Prior canonical template application was not populated');
 console.log('PASS populated285→286 all original rows/tables/columns/routines/OIDs/owners/ACLs/indexes/constraints/RLS/triggers/catalogue/provisioning preserved; only2 new private journals, scoped audit index,4 triggers and16 new functions/5 exact runtime entries');
 const suites=[()=>verifyProductionApprovalDomain(owner),()=>verifyStagedProductionApprovalDomain({owner}),()=>verifyConditionalProductionApprovalDomain({owner}),()=>verifyEventHandoverDomain({owner}),()=>verifyChecklistTemplateDomain({owner}),()=>verifyEventSeriesDomain({owner}),()=>verifyEventSeriesEnvelope({owner}),()=>verifyEventSeriesContention({owner,env}),()=>verifyEventSeriesHttp({owner,env,browser:process.argv.includes('--browser')})];
 for(const suite of suites){assert.equal(cancelled,false,'Owned verification interrupted; no remaining suite receives credit');await suite();}
 console.log(process.argv.includes('--browser')?'PASS complete owned finite series preservation, predecessor approval/handover/template compatibility, calendar/domain/envelope/contention/natural-expiry/deferred/cache and ENBS both-browser suites':'PASS requested owned finite series preservation, predecessor compatibility, calendar/domain/envelope/contention/natural-expiry/deferred/cache; browsers not requested');
}finally{
 process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(owner){await owner.query('ROLLBACK').catch(()=>{});await owner.end();}if(made)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});
}
