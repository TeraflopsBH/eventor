import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,readdir,symlink,rm,readFile} from 'node:fs/promises';
import pg from 'pg';
import {prepareStudioLegacyNotifications,verifyStudioLegacyPlaintext} from './email-studio-legacy-fixture.mjs';
assert.ok(process.argv.includes('--synthetic-only'),'Explicit --synthetic-only acknowledgement required');
if(process.argv.includes('--browser')&&!process.env.EVENTOR_STUDIO_TLS_FIXTURE_DIR){
 const directory=await mkdtemp('/tmp/eventor-studio-tls-');
 try{
  assert.equal(spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-keyout',directory+'/key.pem','-out',directory+'/cert.pem','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'ignore'}).status,0);
  const code=await new Promise((resolve,reject)=>{const child=spawn(process.execPath,process.argv.slice(1),{env:{...process.env,EVENTOR_STUDIO_TLS_FIXTURE_DIR:directory,NODE_EXTRA_CA_CERTS:directory+'/cert.pem'},stdio:'inherit'});child.once('error',reject);child.once('exit',resolve);});
  assert.equal(code,0,'Owned Studio suite child');
 }finally{await rm(directory,{recursive:true,force:true});}
 process.exit(0);
}
const name='eventor_manual_'+randomBytes(8).toString('hex'),env={...process.env};
function owned(value,db){assert.match(value,/^postgres(?:ql)?:\/\//);assert.match(db,/^(postgres|eventor_manual_[a-f0-9]{16})$/);return value.replace(/\/[^/?]*(\?.*)?$/,(_,q)=>'/'+db+(q??''));}
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL'])env[key]=owned(env[key],name);
env.RUNTIME_URL=owned(process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL,name);env.DATABASE_URL_RUNTIME=env.RUNTIME_URL;env.DATABASE_URL=env.MIGRATOR_URL;
const admin=new pg.Client({connectionString:owned(process.env.ADMIN_URL,'postgres')}),folder=await mkdtemp('/tmp/eventor-email-upgrade-');let made=false,owner;
async function run(cmd,args,extra={}){assert.equal(spawnSync(cmd,args,{env:{...env,...extra},stdio:'inherit'}).status,0,cmd+' failed');}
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
 await admin.connect();assert.equal((await admin.query('SELECT current_database() name')).rows[0].name,'postgres');await admin.query('CREATE DATABASE "'+name+'" OWNER eventor_owner');made=true;
 const files=(await readdir('database/migrations')).filter(file=>/^\d{6}_.*\.sql$/.test(file)).sort();
 for(const file of files.filter(file=>file.slice(0,6)<='000073'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await migrate();await run('psql',[env.AUTH_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/seed_auth_test_users.sql']);await run('psql',[env.MIGRATOR_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/migration_smoke.sql']);
 for(const file of files.filter(file=>file.slice(0,6)>'000073'&&file.slice(0,6)<='000286'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await migrate();const keys=await prepareStudioLegacyNotifications(env,run);
 owner=new pg.Client({connectionString:env.ADMIN_URL});await owner.connect();assert.equal((await owner.query('SELECT current_database() name')).rows[0].name,name);
 const before=await capture();assert.ok(before.data.invitation_revisions.length);assert.ok(before.data.event_notification_campaigns.some(row=>row.status==='queued'));
 await symlink(process.cwd()+'/database/migrations/000287_reviewed_rich_email_authoring.sql',folder+'/000287_reviewed_rich_email_authoring.sql');await migrate();const after=await capture();
 for(const[table,rows]of Object.entries(before.data))if(table!=='schema_migrations')assert.deepEqual(after.data[table],rows,table+' predecessor rows changed');
 for(const row of before.data.schema_migrations)assert.deepEqual(after.data.schema_migrations.find(item=>item.version===row.version),row,'Published migration ledger changed');
 assert.equal(after.data.schema_migrations.length,before.data.schema_migrations.length+1);
 const expected=['email_studio_templates','email_studio_policies','email_studio_versions','email_studio_commands','email_studio_test_requests','email_studio_test_events','email_studio_test_tenants'].sort();
 assert.deepEqual(Object.keys(after.data).filter(table=>!Object.hasOwn(before.data,table)).sort(),expected);for(const table of expected)assert.deepEqual(after.data[table],[],'Migration activated '+table);
 const identity={relations:row=>row.relname,columns:row=>row.relname+':'+row.attnum,indexes:row=>row.indexname,constraints:row=>row.oid,policies:row=>row.tablename+':'+row.policyname,triggers:row=>row.oid};
 for(const key of Object.keys(identity))for(const previous of before[key])assert.deepEqual(after[key].find(row=>identity[key](row)===identity[key](previous)),previous,key+' original object changed');
 for(const previous of before.routines)assert.deepEqual(after.routines.find(row=>row.oid===previous.oid),previous,previous.signature+' OID/body/owner/ACL changed');
 const added=key=>after[key].filter(row=>!before[key].some(previous=>identity[key](previous)===identity[key](row)));
 assert.deepEqual(added('relations').map(row=>row.relname).sort(),expected);assert.ok(added('relations').every(row=>row.relname==='email_studio_test_tenants'||row.relrowsecurity&&row.relforcerowsecurity));
 const triggers=added('triggers').filter(row=>!expected.includes(row.relname)).map(row=>[row.relname,row.tgname]).sort();
 assert.deepEqual(triggers,[['audit_events','email_studio_audit_writer'],['event_notification_campaigns','email_studio_campaign_adapter'],['invitation_revisions','email_studio_invitation_adapter'],['notification_template_revisions','email_studio_revision_writer'],['notification_templates','email_studio_template_writer']].sort());
 for(const file of files.filter(file=>file.slice(0,6)<='000286')){const row=after.data.schema_migrations.find(row=>row.filename===file);assert.equal(row.checksum_sha256,createHash('sha256').update(await readFile('database/migrations/'+file)).digest('hex'));}
 console.log('PASS populated286→candidate287: every existing schema table row, issued/confirmed/queued legacy notification, permissions/configuration/history, relation/column/index/constraint/policy/trigger and routine OID/body/owner/ACL preserved; exact declared seven empty sidecars and five added old-table guards only; published1–286 hashes unchanged.');
 await verifyStudioLegacyPlaintext(env,keys);
 const {verifyStudioLegacyBoundaries}=await import('./email-studio-legacy-boundaries.mjs');await verifyStudioLegacyBoundaries(owner);
 // The historical boundary stays exactly286→287; current API probes use the current schema.
 for(const file of files.filter(file=>file.slice(0,6)>'000287'))await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await migrate();
 const {verifyEmailStudioDomain}=await import('./email-studio-domain-smoke.mjs');await verifyEmailStudioDomain(owner);
 await run('psql',[env.AUTH_URL,'-X','-v','ON_ERROR_STOP=1','-f','tests/database/auth_role_smoke.sql']);
 const {verifyStudioAuthInventory}=await import('./email-studio-auth-smoke.mjs');await verifyStudioAuthInventory(owner);
 const {verifyEmailStudioDelivery}=await import('./email-studio-delivery-smoke.mjs');await verifyEmailStudioDelivery(owner,env);
 const {verifyEmailStudioContention}=await import('./email-studio-contention-smoke.mjs');await verifyEmailStudioContention(owner,env);
 const {verifyEmailStudioHttp}=await import('./email-studio-http-smoke.mjs');await verifyEmailStudioHttp({owner,env});
 if(process.argv.includes('--browser')){const {verifyEmailStudioBrowsers}=await import('./email-studio-browser-runner.mjs');await verifyEmailStudioBrowsers({owner,env,certificateDirectory:process.env.EVENTOR_STUDIO_TLS_FIXTURE_DIR});}
 console.log('PASS complete bounded Studio owned acceptance'+(process.argv.includes('--browser')?' including both EN/BS browsers':' (browsers not requested; no browser credit)'));

}finally{if(owner)await owner.end();if(made)await admin.query('DROP DATABASE "'+name+'" WITH(FORCE)');await admin.end();await rm(folder,{recursive:true,force:true});}
