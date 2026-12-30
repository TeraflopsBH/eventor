import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {externalFixture} from './external-prerequisite-fixture.mjs';
import {separateReadinessManagement} from './readiness-fixture.mjs';
export async function verifyExternalBrowsers(base,owner,env){
 const fixtures=[];for(let i=0;i<2;i++){const f=await externalFixture(owner);Object.assign(f,await separateReadinessManagement(owner,f));fixtures.push(f);}
 const canonical=f=>f.owner(async()=>(await owner.query("SELECT jsonb_build_object('event',to_jsonb(e),'task',to_jsonb(a),'metadata',to_jsonb(m),'history',(SELECT jsonb_agg(to_jsonb(h) ORDER BY revision) FROM eogp.event_checklist_history h WHERE h.organization_id=a.organization_id AND h.task_id=a.id),'otherModules',(SELECT jsonb_agg(to_jsonb(c) ORDER BY capability_code) FROM eogp.event_capability_overrides c WHERE c.organization_id=e.organization_id AND c.event_id=e.id AND capability_code<>'prerequisites')) result FROM eogp.event_responsibility_assignments a JOIN eogp.event_checklist_metadata m ON m.organization_id=a.organization_id AND m.task_id=a.id JOIN eogp.events e ON e.organization_id=a.organization_id AND e.id=a.event_id WHERE a.organization_id=$1 AND a.id=$2",[f.org,f.task])).rows[0].result);
 for(const f of fixtures)f.before=await canonical(f);
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:p=>p.replace(/^\/api/,'')}}}});
 let child,buffer='',failure;const pending=[],seen=new Set(),cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 const wire=fixtures.map(f=>({org:f.org,eventId:f.eventId,task:f.task,password:f.password,actors:f.actors}));
 try{await new Promise((resolve,reject)=>{
  child=spawn('bash',['scripts/dev/run-browser-smoke.sh','external-prerequisites'],{env:{...env,EVENTOR_EXTERNAL_BROWSER_FIXTURES:JSON.stringify(wire),EVENTOR_EXTERNAL_BROWSER_BASE_URL:'http://localhost:4173'},stdio:['ignore','pipe','inherit']});
  child.stdout.on('data',chunk=>{process.stdout.write(chunk);buffer+=chunk.toString();const lines=buffer.split(/\r?\n/);buffer=lines.pop();for(const line of lines){const m=/^EXTERNAL_FIXTURE_REVOKE_MANAGEMENT ([01])$/.exec(line);if(!m)continue;const index=Number(m[1]),f=fixtures[index];if(seen.has(index)){failure=Error('Repeated synthetic coordination control');cancel();continue;}seen.add(index);
   pending.push(f.owner(()=>owner.query('UPDATE eogp.user_role_grants SET revoked_at=clock_timestamp() WHERE organization_id=$1 AND id=$2 AND revoked_at IS NULL',[f.org,f.eventGrant])).then(r=>assert.equal(r.rowCount,1)).catch(e=>{failure=e;cancel();}));
  }});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('External coordination browsers failed '+code)));
 });await Promise.all(pending);if(failure)throw failure;assert.equal(seen.size,2);
 for(const f of fixtures){assert.deepEqual(await canonical(f),f.before,'Coordination browser changed task/event/unrelated optional modules');const rows=await f.owner(async()=>(await owner.query('SELECT staff_session_id FROM eogp.external_prerequisite_revisions WHERE organization_id=$1 AND event_id=$2 ORDER BY version',[f.org,f.eventId])).rows);assert.ok(rows.length>=10);assert.ok(rows.every(r=>!Object.values(f.actors).some(a=>a.session===r.staff_session_id)),'Browser used fixture sessions');}
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await Promise.allSettled(pending);await new Promise((resolve,reject)=>server.httpServer.close(e=>e?reject(e):resolve()));}
}
