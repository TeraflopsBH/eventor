import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {preview} from '../../staff-web/node_modules/vite/dist/node/index.js';
import {admissionFixture} from './admission-fixture.mjs';
export async function verifyAdmissionBrowsers(base,owner,env){
 const fixtures=[];
 for(let i=0;i<2;i++){
  const f=await admissionFixture(owner,{live:true});f.guests=[];
  await owner.query('BEGIN');try{
   await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.members.supervisor.member]);
   for(let j=0;j<2;j++){const person=randomUUID(),participation=randomUUID(),name='Synthetic browser guest '+(j+1);
    await owner.query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic',$3,$4,$5)",[person,f.org,'Browser '+(j+1),name,f.members.supervisor.member]);
    await owner.query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,'eligible',$5,$6::jsonb)",[participation,f.org,f.eventId,person,f.members.supervisor.member,JSON.stringify({firstName:'Synthetic',lastName:'Browser '+(j+1),displayName:name})]);f.guests.push({participationId:participation,name});
   }await owner.query('COMMIT');
  }catch(error){await owner.query('ROLLBACK');throw error;}fixtures.push(f);
 }
 const server=await preview({root:process.cwd()+'/apps/staff-web',configFile:false,build:{outDir:'dist'},preview:{host:'127.0.0.1',port:4173,strictPort:true,proxy:{'/api':{target:base,changeOrigin:true,rewrite:path=>path.replace(/^\/api/,'')}}}});
 let child;const cancel=()=>child?.kill('SIGTERM');process.once('SIGINT',cancel);process.once('SIGTERM',cancel);
 try{
  await new Promise((resolve,reject)=>{child=spawn('bash',['scripts/dev/run-browser-smoke.sh','online-admission'],{env:{...env,EVENTOR_ADMISSION_BROWSER_FIXTURES:JSON.stringify(fixtures),EVENTOR_ADMISSION_BROWSER_BASE_URL:'http://localhost:4173'},stdio:'inherit'});child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error('Admission browsers failed '+code)));});
  for(const f of fixtures)assertCount(await owner.query('SELECT count(*)::integer count FROM eogp.attendance_records WHERE organization_id=$1',[f.org]),2);
 }finally{process.removeListener('SIGINT',cancel);process.removeListener('SIGTERM',cancel);await new Promise((resolve,reject)=>server.httpServer.close(error=>error?reject(error):resolve()));}
}
function assertCount(result,expected){if(result.rows[0].count!==expected)throw Error('Browser arrival facts differ from explicit confirmations');}
