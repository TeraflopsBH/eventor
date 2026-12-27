import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import argon2 from 'argon2';

/** Synthetic staff with independent event-scoped issuer and gate qualification. */
export async function admissionFixture(client,{live=false}={}){
 assert.match((await client.query('SELECT current_database() name')).rows[0].name,/^eventor_admission_[a-f0-9]{16}$/);
 const startsAt=live?new Date(Date.now()-60_000).toISOString():'2032-01-01T10:00:00Z',endsAt=live?new Date(Date.now()+30*60_000).toISOString():'2032-01-01T12:00:00Z';
 const org=randomUUID(),members={},password='CI-only-admission-password-2026';
 const passwordHash=await argon2.hash(password,{type:argon2.argon2id});
 await client.query('BEGIN');
 try{
  await client.query('SET LOCAL ROLE eventor_owner');
  await client.query("SELECT set_config('app.organization_id',$1,true)",[org]);
  await client.query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic admission workspace','event_organizer')",[org,'ci-admission-'+org]);
  for(const [name,permissions] of Object.entries({supervisor:['event.manage','checkin.manage','guest.read'],issuer:['checkin.manage','guest.read'],gate:['checkin.manage'],unqualified:['guest.read']})){
   const member=randomUUID(),user=randomUUID(),session=randomUUID(),role=randomUUID(),email='ci-admission-'+user+'@example.invalid';
   await client.query("INSERT INTO eogp.users(id,email,display_name,password_hash,status) VALUES($1,$2,$3,$4,'active')",[user,email,'Synthetic '+name,passwordHash]);
   await client.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[member,org,user]);
   await client.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour')",
    [session,user,org,member,...[0,1].map(()=>createHash('sha256').update(randomBytes(32)).digest('hex'))]);
   await client.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,$4,'event')",[role,org,'CI-ADMISSION-'+name,'Synthetic '+name]);
   for(const code of permissions)await client.query('INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,$3)',[org,role,code]);
   members[name]={member,user,session,role,email};
  }
  const supervisor=members.supervisor;
  await client.query("SELECT set_config('app.actor_membership_id',$1,true)",[supervisor.member]);
  // Only fixture provisioning uses an organization-scoped preparer grant.
  await client.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$2)",[org,supervisor.member,supervisor.role]);
  const event=(await client.query("SELECT eogp.create_organizer_event($1,$2,'SYN-ADMISSION','Synthetic admission event',NULL,$3,$4,'Europe/Sarajevo','{}','{}') result",[org,supervisor.member,startsAt,endsAt])).rows[0].result;
  const eventId=event.eventId;
  const sessionId=(await client.query("SELECT eogp.create_organizer_event_session($1,$2,$3,'SYN-ADMISSION','Synthetic admission session',$4,$5) result",[org,eventId,supervisor.member,startsAt,endsAt])).rows[0].result.sessionId;
  await client.query('DELETE FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2',[org,supervisor.member]);
  for(const person of Object.values(members)){
   person.grant=(await client.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id,expires_at) VALUES($1,$2,$3,'event',$4,$5,clock_timestamp()+interval '45 minutes') RETURNING id",[org,person.member,person.role,eventId,supervisor.member])).rows[0].id;
  }
  if(live){
   await client.query("UPDATE eogp.events SET status='active' WHERE organization_id=$1 AND id=$2",[org,eventId]);
   await client.query("UPDATE eogp.event_sessions SET status='active' WHERE organization_id=$1 AND id=$2",[org,sessionId]);
   for(const code of ['guest_registry','checkin'])await client.query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,$3,true,$4)",[org,eventId,code,supervisor.member]);
  }
  await client.query('COMMIT');
  return{org,eventId,sessionId,members,password,startsAt,endsAt};
 }catch(error){await client.query('ROLLBACK');throw error;}
}
