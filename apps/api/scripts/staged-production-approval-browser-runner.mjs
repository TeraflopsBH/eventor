import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {stagedProductionApprovalFixture} from './staged-production-approval-fixture.mjs';

export async function verifyStagedProductionApprovalBrowsers(base,owner,env){
 const fixtures=[];for(let index=0;index<2;index++){const fixture=await stagedProductionApprovalFixture(owner);await fixture.prepare();fixtures.push(fixture);}
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/dev/run-browser-smoke.sh','staged-production-approvals'],{env:{...env,EVENTOR_STAGED_APPROVAL_BROWSER_BASE_URL:'http://localhost:4173',EVENTOR_STAGED_APPROVAL_BROWSER_FIXTURES:JSON.stringify(fixtures.map(f=>({org:f.org,eventId:f.eventId,password:f.password,actors:f.actors})))},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Ordered production approval browsers failed '+code)));});
  for(const fixture of fixtures){
   const rows=(await owner.query('SELECT staff_session_id,stage FROM eogp.production_approval_revisions WHERE organization_id=$1 ORDER BY version',[fixture.org])).rows;
   assert.equal(rows.filter(row=>row.stage==='executed').length,1);assert.ok(rows.length>=7);assert.ok(rows.every(row=>!Object.values(fixture.actors).some(actor=>actor.session===row.staff_session_id)),'Browser used fixture sessions');
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.production_approval_policy_revisions WHERE organization_id=$1',[fixture.org])).rows[0].n,1,'Lost policy reply created a duplicate policy version');
  }
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
