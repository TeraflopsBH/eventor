import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {productionApprovalFixture} from './production-approval-fixture.mjs';
export async function verifyEventSeriesBrowsers(base,owner,env){
 const fixtures=[];
 for(let index=0;index<2;index++){
  const f=await productionApprovalFixture(owner);
  await f.owner(async()=>{
   f.grants=(await owner.query('SELECT * FROM eogp.user_role_grants WHERE organization_id=$1 ORDER BY id',[f.org])).rows;
   f.before=(await owner.query('SELECT to_jsonb(t) value FROM eogp.events t WHERE organization_id=$1 ORDER BY id',[f.org])).rows.map(row=>row.value);
  });fixtures.push(f);
 }
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/dev/run-browser-smoke.sh','event-series'],{env:{...env,
   EVENTOR_EVENT_SERIES_BROWSER_BASE_URL:'http://localhost:4173',EVENTOR_EVENT_SERIES_BROWSER_FIXTURES:JSON.stringify(fixtures.map(f=>({org:f.org,password:f.password,actors:f.actors})))},stdio:'inherit'});
   child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Finite event series browser failure '+code)));});
  for(const f of fixtures)await f.owner(async()=>{
   const applications=(await owner.query('SELECT * FROM eogp.event_series_applications WHERE organization_id=$1 ORDER BY series_id,version',[f.org])).rows;
   const occurrences=(await owner.query('SELECT * FROM eogp.event_series_occurrences WHERE organization_id=$1',[f.org])).rows;
   assert.equal(applications.length,3);assert.equal(occurrences.length,4);assert.equal(new Set(occurrences.map(row=>row.event_id)).size,4);
   assert.ok(applications.every(row=>!Object.values(f.actors).some(actor=>actor.session===row.staff_session_id)),'Browser used fixture sessions');
   for(const row of f.before)assert.deepEqual((await owner.query('SELECT to_jsonb(t) value FROM eogp.events t WHERE organization_id=$1 AND id=$2',[f.org,row.id])).rows[0].value,row,'Series browser changed a preexisting event');
   assert.deepEqual((await owner.query('SELECT * FROM eogp.user_role_grants WHERE organization_id=$1 ORDER BY id',[f.org])).rows,f.grants,'Series browser changed grants');
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_capability_overrides WHERE organization_id=$1 AND event_id=ANY($2::uuid[])',[f.org,occurrences.map(row=>row.event_id)])).rows[0].n,0);
  });
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
