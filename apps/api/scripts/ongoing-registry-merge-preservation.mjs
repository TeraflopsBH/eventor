import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readdir,readFile,mkdtemp,symlink,rm} from 'node:fs/promises';
import pg from 'pg';
assert.ok(process.argv.includes('--synthetic-only'));
const template=process.env.MIGRATOR_URL.split('/').at(-1);assert.match(template,/^eventor(?:_[a-z0-9_]+)?$/);
const database='eventor_ongoing_preserve_'+randomBytes(8).toString('hex'),folder=await mkdtemp('/tmp/eventor-ongoing-preserve-');
const url=(value,name)=>value.replace(/\/[^/]*$/,'/'+name),admin=new pg.Client({connectionString:process.env.ADMIN_URL});await admin.connect();let clone,created=false;
const addedColumns={invitation_revisions:'recipient_identity_context',event_notification_recipients:'recipient_identity_context',audit_events:'actor_guest_invitation_link_id'};
const routines=async()=>(await clone.query("SELECT p.oid::text,p.proname,p.pronargs,pg_get_function_identity_arguments(p.oid) args,pg_get_functiondef(p.oid) body,p.proacl::text acl,p.proowner::text owner FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' ORDER BY p.oid")).rows;
const tables=async()=>(await clone.query("SELECT c.oid::text,c.relname,c.relacl::text,c.relowner::text,c.relrowsecurity,c.relforcerowsecurity,coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.oid) FROM pg_policy p WHERE p.polrelid=c.oid),'[]'::jsonb) policies FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN ('r','p') ORDER BY c.oid")).rows;
const columns=async()=>(await clone.query("SELECT c.relname,a.attname,a.attnum,a.atttypid::text,a.atttypmod,a.attnotnull,a.attgenerated,a.attidentity,pg_get_expr(d.adbin,d.adrelid) default_expr FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE n.nspname='eogp' AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped ORDER BY c.relname,a.attnum")).rows;
const constraints=async()=>(await clone.query("SELECT c.oid::text,r.relname,c.conname,pg_get_constraintdef(c.oid) definition FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='eogp' ORDER BY c.oid")).rows;
async function data(list){const result=[];for(const t of list){if(t.relname==='schema_migrations')continue;assert.match(t.relname,/^[a-z_0-9]+$/);const subtract=addedColumns[t.relname]?` - '${addedColumns[t.relname]}'`:'';result.push({name:t.relname,...(await clone.query(`SELECT count(*)::text count,md5(coalesce(string_agg((to_jsonb(t)${subtract})::text,E'\n' ORDER BY (to_jsonb(t)${subtract})::text),'')) checksum FROM eogp."${t.relname}" t`)).rows[0]});}return result;}
async function migrate(dir){assert.equal(await new Promise((resolve,reject)=>{const child=spawn('bash',['scripts/db/migrate.sh'],{env:{...process.env,DATABASE_URL:url(process.env.MIGRATOR_URL,database),...(dir?{MIGRATIONS_DIR:dir}:{})},stdio:'ignore'});child.on('error',reject);child.on('exit',resolve);}),0);}
try{
 const fresh=process.argv.includes('--fresh-predecessor');
 if(!fresh)assert.equal(Number((await admin.query('SELECT count(*) n FROM pg_stat_activity WHERE datname=$1',[template])).rows[0].n),0,'Synthetic donor must be idle; no donor sessions are disconnected');
 for(const file of await readdir('database/migrations'))if(/^\d{6}_.*\.sql$/.test(file)&&file.slice(0,6)<='000258')await symlink(process.cwd()+'/database/migrations/'+file,folder+'/'+file);
 await admin.query(fresh?`CREATE DATABASE "${database}" OWNER eventor_owner`:`CREATE DATABASE "${database}" TEMPLATE "${template}" OWNER eventor_owner`);created=true;
 clone=new pg.Client({connectionString:url(process.env.ADMIN_URL,database)});await clone.connect();await migrate(folder);
 if(fresh)assert.equal(await new Promise((resolve,reject)=>{const child=spawn('psql',[url(process.env.AUTH_URL,database),'-X','-v','ON_ERROR_STOP=1','-f','tests/database/seed_auth_test_users.sql'],{stdio:'ignore'});child.on('error',reject);child.on('exit',resolve);}),0);
 if(fresh)assert.equal(await new Promise((resolve,reject)=>{const child=spawn('psql',[url(process.env.MIGRATOR_URL,database),'-X','-v','ON_ERROR_STOP=1','-c','SET ROLE eventor_owner','-f','database/tests/rls_and_constraints.sql'],{stdio:'ignore'});child.on('error',reject);child.on('exit',resolve);}),0);
 const old=await routines(),oldTables=await tables(),oldColumns=await columns(),oldConstraints=await constraints(),before=await data(oldTables);
 const ledger=(await clone.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows;assert.equal(ledger.at(-1).version,'000258');
 await symlink(process.cwd()+'/database/migrations/000259_ongoing_registry_event_references.sql',folder+'/000259_ongoing_registry_event_references.sql');
 await migrate(folder);const next=await routines(),byId=new Map(next.map(r=>[r.oid,r]));
 const sql=await readFile('database/migrations/000259_ongoing_registry_event_references.sql','utf8');
 const declared=new Set([...sql.matchAll(/CREATE (?:OR REPLACE )?FUNCTION eogp\.([a-z_0-9]+)\s*\(/gi)].map(m=>m[1]));
 const changed=[];for(const previous of old){const current=byId.get(previous.oid);assert.ok(current,'Published routine removed');assert.deepEqual({...current,body:previous.body},previous,'Published routine signature/owner/ACL changed');if(current.body!==previous.body){assert.ok(declared.has(current.proname),'Unrelated routine body changed');changed.push(current.proname);}}
 assert.ok(changed.length>0);const added=next.filter(r=>!old.some(p=>p.oid===r.oid));assert.ok(added.length>0);for(const r of added)assert.ok(declared.has(r.proname),`Undeclared routine added: ${r.proname}`);
 assert.deepEqual(await tables(),oldTables,'Table/owner/ACL/RLS/policy changed');
 const newColumns=await columns();assert.deepEqual(newColumns.filter(c=>!addedColumns[c.relname]||c.attname!==addedColumns[c.relname]),oldColumns);
 assert.deepEqual(newColumns.filter(c=>addedColumns[c.relname]===c.attname).map(c=>[c.relname,c.attname,c.attnotnull,c.default_expr]).sort(),Object.entries(addedColumns).map(([t,c])=>[t,c,false,null]).sort());
 for(const [table,column] of Object.entries(addedColumns))assert.equal((await clone.query(`SELECT count(*)::integer n FROM eogp.${table} WHERE ${column} IS NOT NULL`)).rows[0].n,0,'Historical actor or recipient context backfilled');
 const newConstraints=await constraints(),byConstraint=new Map(newConstraints.map(c=>[c.oid,c]));
 for(const c of oldConstraints)if(c.relname!=='audit_events'||c.conname!=='audit_events_actor_identity_check')assert.deepEqual(byConstraint.get(c.oid),c,'Existing constraint changed');
 const extras=newConstraints.filter(c=>!oldConstraints.some(p=>p.oid===c.oid));assert.deepEqual(extras.map(c=>c.conname).sort(),['audit_events_actor_identity_check','audit_events_guest_invitation_link_fk','event_notification_recipients_recipient_identity_context_check','invitation_revisions_recipient_identity_context_check'].sort());
 assert.deepEqual(await data(oldTables),before,'Existing populated row digest changed');
 const nextLedger=(await clone.query('SELECT * FROM eogp.schema_migrations ORDER BY version')).rows;assert.deepEqual(nextLedger.slice(0,-1),ledger);assert.equal(nextLedger.at(-1).version,'000259');
 console.log(`PASS populated258 forward259: ${oldTables.length} table digests/ACL/RLS/policies and old ledger unchanged; ${old.length} routine identities/owners/ACL preserved; ${changed.length} declared owning bodies replaced, ${added.length} declared routines added; exactly three nullable unbackfilled columns and explicit guest audit constraints`);
}finally{await clone?.end();if(created)await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);await admin.end();await rm(folder,{recursive:true,force:true});}
