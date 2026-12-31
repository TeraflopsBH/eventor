import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {eventHandoverFixture} from './event-handover-fixture.mjs';
export async function verifyEventHandoverBrowsers(base,owner,env){
 const fixtures=[];for(let index=0;index<4;index++){const f=await eventHandoverFixture(owner,{production:index<2});f.production=index<2;await f.owner(async()=>{f.before=(await owner.query('SELECT eogp.handover_source($1,$2) result',[f.org,f.eventId])).rows[0].result;f.grants=(await owner.query('SELECT * FROM eogp.user_role_grants WHERE organization_id=$1 ORDER BY id',[f.org])).rows;});fixtures.push(f);}
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/dev/run-browser-smoke.sh','event-handover'],{env:{...env,EVENTOR_HANDOVER_BROWSER_BASE_URL:'http://localhost:4173',EVENTOR_HANDOVER_BROWSER_FIXTURES:JSON.stringify(fixtures.map(f=>({org:f.org,eventId:f.eventId,password:f.password,actors:f.actors,production:f.production})))},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Event handover browsers failed '+code)));});
  for(const f of fixtures){const rows=(await owner.query('SELECT action,stage,staff_session_id FROM eogp.event_handover_revisions WHERE organization_id=$1 ORDER BY version',[f.org])).rows;assert.deepEqual(rows.map(row=>row.stage),['offered','accepted']);assert.ok(rows.every(row=>!Object.values(f.actors).some(actor=>actor.session===row.staff_session_id)),'Browser used fixture sessions');await f.owner(async()=>{assert.deepEqual((await owner.query('SELECT eogp.handover_source($1,$2) result',[f.org,f.eventId])).rows[0].result,f.before,'Browser handover mutated source facts');assert.deepEqual((await owner.query('SELECT * FROM eogp.user_role_grants WHERE organization_id=$1 ORDER BY id',[f.org])).rows,f.grants,'Browser handover changed grants');});}
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
