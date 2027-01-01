import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {checklistTemplateFixture} from './checklist-template-fixture.mjs';
export async function verifyChecklistTemplateBrowsers(base,owner,env){
 const fixtures=[];
 for(const period of [{startsAt:'2032-03-28T00:30:00.123456Z',endsAt:'2032-03-28T03:30:00.123456Z'},{startsAt:'2032-10-31T00:30:00.654321Z',endsAt:'2032-10-31T03:30:00.654321Z'}]){
  const f=await checklistTemplateFixture(owner,period);f.authorKey='outsider';
  await f.owner(async()=>{
   // Explicit synthetic administrator fixture: only organization.manage,
   // with no event/task authority and no source operational records.
   await owner.query('DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2',[f.org,f.actors.outsider.role]);
   await owner.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'organization.manage')",[f.org,f.actors.outsider.role]);
   f.before=(await owner.query('SELECT to_jsonb(t) value FROM eogp.event_responsibility_assignments t WHERE organization_id=$1 ORDER BY id',[f.org])).rows.map(row=>row.value);
   f.grants=(await owner.query('SELECT * FROM eogp.user_role_grants WHERE organization_id=$1 ORDER BY id',[f.org])).rows;
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.event_checklist_metadata WHERE organization_id=$1 AND event_id=$2',[f.org,f.eventId])).rows[0].n,0);
  });fixtures.push(f);
 }
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/dev/run-browser-smoke.sh','checklist-templates'],{env:{...env,EVENTOR_CHECKLIST_TEMPLATE_BROWSER_BASE_URL:'http://localhost:4173',EVENTOR_CHECKLIST_TEMPLATE_BROWSER_FIXTURES:JSON.stringify(fixtures.map(f=>({org:f.org,eventId:f.eventId,password:f.password,actors:f.actors,authorKey:f.authorKey})))},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Checklist template browser failure '+code)));});
  for(const f of fixtures)await f.owner(async()=>{
   const applications=(await owner.query('SELECT * FROM eogp.checklist_template_applications WHERE organization_id=$1',[f.org])).rows;assert.equal(applications.length,1);assert.equal(applications[0].children.length,2);
   assert.deepEqual((await owner.query('SELECT stage FROM eogp.checklist_template_revisions WHERE organization_id=$1 AND template_id=$2 ORDER BY version',[f.org,applications[0].template_id])).rows.map(row=>row.stage),['draft','published','retired']);
   assert.equal((await owner.query('SELECT count(*)::integer n FROM eogp.checklist_template_revisions WHERE organization_id=$1',[f.org])).rows[0].n,5);
   assert.ok(applications[0].children.every(child=>child.snapshot.assigneeMembershipId===null&&child.snapshot.status==='not_started'&&child.snapshot.evidenceNote===null));
   const sessions=(await owner.query('SELECT staff_session_id FROM eogp.checklist_template_revisions WHERE organization_id=$1 UNION ALL SELECT staff_session_id FROM eogp.checklist_template_applications WHERE organization_id=$1',[f.org])).rows;assert.ok(sessions.every(row=>!Object.values(f.actors).some(actor=>actor.session===row.staff_session_id)),'Browser used fixture sessions');
   for(const row of f.before)assert.deepEqual((await owner.query('SELECT to_jsonb(t) value FROM eogp.event_responsibility_assignments t WHERE organization_id=$1 AND id=$2',[f.org,row.id])).rows[0].value,row,'Template browser changed an original task');
   assert.deepEqual((await owner.query('SELECT * FROM eogp.user_role_grants WHERE organization_id=$1 ORDER BY id',[f.org])).rows,f.grants,'Template browser changed role grants');
  });
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
