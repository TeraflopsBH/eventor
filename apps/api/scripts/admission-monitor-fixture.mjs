import {randomUUID} from 'node:crypto';
import {admissionFixture} from './admission-fixture.mjs';
export async function monitorFixture(owner){
 const f=await admissionFixture(owner,{live:true});f.guests=[];
 await owner.query('BEGIN');try{
  await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.members.supervisor.member]);
  for(let i=0;i<2;i++){const person=randomUUID(),participation=randomUUID(),name='Synthetic private monitor guest '+(i+1);
   await owner.query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic','Monitor guest',$3,$4)",[person,f.org,name,f.members.supervisor.member]);
   await owner.query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,'eligible',$5,$6::jsonb)",[participation,f.org,f.eventId,person,f.members.supervisor.member,JSON.stringify({displayName:name})]);f.guests.push({participationId:participation,name});
  }await owner.query('COMMIT');return f;
 }catch(e){await owner.query('ROLLBACK');throw e;}
}
