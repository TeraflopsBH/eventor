// Reproduce the complete publication journey on a named disposable synthetic clone.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import net from 'node:net';
import pg from 'pg';
assert.deepEqual(process.argv.slice(2),['--synthetic-only']);
const required=key=>{assert.ok(process.env[key],key);return process.env[key];};
const donor=required('MIGRATOR_URL').split('/').at(-1);assert.match(donor,/^eventor(?:_[a-z0-9_]+)?$/);
const name='eventor_capacity_amendment_'+randomBytes(8).toString('hex'),env={...process.env};
for(const key of ['ADMIN_URL','MIGRATOR_URL','AUTH_URL','WORKER_URL','DATABASE_URL_RUNTIME'])env[key]=required(key).replace(/\/[^/]*$/,'/'+name);
Object.assign(env,{DATABASE_URL:env.MIGRATOR_URL,RUNTIME_URL:env.DATABASE_URL_RUNTIME,EVENTOR_RUNTIME_DATABASE_URL:env.DATABASE_URL_RUNTIME,EVENTOR_AUTH_DATABASE_URL:env.AUTH_URL});
const admin=new pg.Client({connectionString:required('ADMIN_URL')});await admin.connect();let created=false,child,cancelled=false;
const cancel=()=>{cancelled=true;child?.kill('SIGTERM');};process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
async function idle(port){await new Promise((resolve,reject)=>{const server=net.createServer();server.once('error',reject);server.listen(port,'127.0.0.1',()=>server.close(resolve));});}
async function run(command,args){assert.equal(cancelled,false);await new Promise((resolve,reject)=>{child=spawn(command,args,{env,stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0&&!cancelled?resolve():reject(Error('Owned probe exit '+code)));});child=undefined;}
try{
 await idle(8081);await idle(4174);
 assert.equal(Number((await admin.query('SELECT count(*) n FROM pg_stat_activity WHERE datname=$1',[donor])).rows[0].n),0,'Donor busy; no sessions terminated');
 await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${donor}" OWNER eventor_owner`);created=true;
 await run('bash',['scripts/db/migrate.sh']);
 await run('bash',['scripts/dev/run-booking-amendment-publication-acceptance.sh']);
 console.log('PASS complete amendment publication regression on named owned266 clone; original donor untouched, owned services and clone finalized');
}finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(child)child.kill('SIGTERM');if(created)await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);await admin.end();}
