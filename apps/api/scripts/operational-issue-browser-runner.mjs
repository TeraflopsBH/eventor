import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {operationalIssueFixture} from './operational-issue-fixture.mjs';

export async function verifyOperationalIssueBrowsers(base,owner,env){
 const fixtures=[];for(let i=0;i<2;i++)fixtures.push(await operationalIssueFixture(owner));
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:p=>p.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/dev/run-browser-smoke.sh','operational-issues'],{env:{...env,EVENTOR_ISSUE_BROWSER_FIXTURES:JSON.stringify(fixtures.map(f=>({org:f.org,eventId:f.eventId,tasks:f.tasks,password:f.password,actors:f.actors}))),EVENTOR_ISSUE_BROWSER_BASE_URL:'http://localhost:4173'},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Issue browsers failed '+code)));});
  for(const f of fixtures){
   const rows=(await owner.query('SELECT staff_session_id,stage FROM eogp.event_issue_revisions WHERE organization_id=$1 ORDER BY version',[f.org])).rows;
   assert.ok(rows.some(r=>r.stage==='closed'));assert.ok(rows.length>=9);assert.ok(rows.every(r=>!Object.values(f.actors).some(a=>a.session===r.staff_session_id)),'Browser used a fixture session');
  }
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await new Promise((resolve,reject)=>server.httpServer.close(e=>e?reject(e):resolve()));}
}
