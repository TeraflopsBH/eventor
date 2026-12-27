import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {monitorFixture} from './admission-monitor-fixture.mjs';
export async function verifyAdmissionMonitorBrowsers(base,owner,env){
 const fixtures=[await monitorFixture(owner),await monitorFixture(owner)],revocations=new Map(),corrections=new Map();
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{let buffer='';child=spawn('bash',['scripts/dev/run-browser-smoke.sh','admission-monitor'],{env:{...env,EVENTOR_MONITOR_BROWSER_FIXTURES:JSON.stringify(fixtures),EVENTOR_MONITOR_BROWSER_BASE_URL:'http://localhost:4173'},stdio:['ignore','pipe','inherit']});
   child.stdout.on('data',chunk=>{try{process.stdout.write(chunk);buffer+=chunk.toString();let pos;while((pos=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,pos).trim();buffer=buffer.slice(pos+1);const match=line.match(/^MONITOR_FIXTURE_(REVOKE|CORRECTION) ([01])$/);if(match){const index=Number(match[2]),f=fixtures[index],map=match[1]==='REVOKE'?revocations:corrections;assert.ok(!map.has(index));const operation=match[1]==='REVOKE'?owner.query('UPDATE eogp.user_role_grants SET expires_at=clock_timestamp() WHERE organization_id=$1 AND id=$2',[f.org,f.members.supervisor.grant]):owner.query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,attendance_action,attendance_state,actor_membership_id,reason,corrects_attendance_record_id) SELECT $1,$2,$3,$4,'correction','not_present',$5,'Synthetic unsupported historical correction',id FROM eogp.attendance_records WHERE organization_id=$1 AND event_id=$2 AND session_id=$3 AND participation_id=$4 AND attendance_action='arrived' ORDER BY recorded_at,id LIMIT 1",[f.org,f.eventId,f.sessionId,f.guests[0].participationId,f.members.supervisor.member]);map.set(index,operation);operation.catch(reject);}}}catch(error){child.kill('SIGTERM');reject(error);}});
   child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Monitor browsers failed '+code)));
  });await Promise.all([...revocations.values(),...corrections.values()]);assert.equal(corrections.size,2);assert.equal(revocations.size,2,'Both browser authority-loss controls must run');
  for(const f of fixtures)assert.equal((await owner.query("SELECT count(*)::integer n FROM eogp.attendance_records WHERE organization_id=$1 AND attendance_action='arrived'",[f.org])).rows[0].n,2);
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);if(child&&!child.killed)child.kill('SIGTERM');await new Promise((resolve,reject)=>server.httpServer.close(e=>e?reject(e):resolve()));}
}
