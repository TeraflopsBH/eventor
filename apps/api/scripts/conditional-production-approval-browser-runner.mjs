import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {conditionalProductionApprovalFixture} from './conditional-production-approval-fixture.mjs';

export async function verifyConditionalProductionApprovalBrowsers(base,owner,env){
 const fixtures=[];for(let index=0;index<2;index++){const fixture=await conditionalProductionApprovalFixture(owner);await fixture.prepare();const full=await fixture.plan();fixture.conditionFacts={windowCount:full.revision.windows.length,unplannedTaskCount:full.revision.source.unplannedCount};fixture.missingTaskId=full.revision.windows[1].taskId;await fixture.native('save',{expectedVersion:full.headVersion,windows:[full.revision.windows[0]],dependencyDocument:{schemaVersion:1,links:[]},reason:'Synthetic initial canonical condition failure'});const draft=await fixture.plan();await fixture.native('review',{expectedVersion:draft.headVersion,reviewFingerprint:draft.reviewFingerprint,acknowledgedUnplanned:true,reason:'Synthetic reviewed smaller initial plan'});fixtures.push(fixture);}
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/dev/run-browser-smoke.sh','conditional-production-approvals'],{env:{...env,EVENTOR_CONDITIONAL_APPROVAL_BROWSER_BASE_URL:'http://localhost:4173',EVENTOR_CONDITIONAL_APPROVAL_BROWSER_FIXTURES:JSON.stringify(fixtures.map(f=>({org:f.org,eventId:f.eventId,password:f.password,actors:f.actors,conditionFacts:f.conditionFacts,missingTaskId:f.missingTaskId})))},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Conditional production approval browsers failed '+code)));});
  for(const fixture of fixtures){
   const rows=(await owner.query('SELECT staff_session_id,stage FROM eogp.production_approval_revisions WHERE organization_id=$1 ORDER BY version',[fixture.org])).rows;
   assert.equal(rows.filter(row=>row.stage==='executed').length,1);assert.ok(rows.length>=7);assert.ok(rows.every(row=>!Object.values(fixture.actors).some(actor=>actor.session===row.staff_session_id)),'Browser used fixture sessions');
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.production_approval_policy_revisions WHERE organization_id=$1 AND document->>$$format$$=$2',[fixture.org,'3'])).rows[0].n,1,'Lost conditional policy reply created a duplicate policy version');
  }
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
