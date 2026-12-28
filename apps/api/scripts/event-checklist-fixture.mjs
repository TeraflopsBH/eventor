import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import argon2 from 'argon2';

/** Isolated synthetic organization: no guest, venue, seating or admission setup. */
export async function checklistFixture(c){
 assert.match((await c.query('SELECT current_database() name')).rows[0].name,/^eventor_(checklist|manual)_[a-f0-9]{16}$/);
 const org=randomUUID(),password='CI-only-password-2026',hash=await argon2.hash(password,{type:argon2.argon2id});
 const actors=Object.fromEntries(['preparer','coordinator','performer','replacement','outsider'].map(key=>[key,{member:randomUUID(),user:randomUUID(),session:randomUUID(),role:randomUUID()}]));
 await c.query('BEGIN');
 try{
  await c.query('SET LOCAL ROLE eventor_owner');
  await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,actors.preparer.member]);
  await c.query("INSERT INTO eogp.organizations(id,slug,name,operating_profile) VALUES($1,$2,'Synthetic ordinary checklist','event_organizer')",[org,'ci-checklist-'+org]);
  for(const [key,a]of Object.entries(actors)){
   a.email='ci-checklist-'+a.user+'@example.invalid';a.name='Synthetic checklist '+key;
   await c.query("INSERT INTO eogp.users(id,email,display_name,password_hash,status,locale_preference) VALUES($1,$2,$3,$4,'active','en')",[a.user,a.email,a.name,hash]);
   await c.query('INSERT INTO eogp.organization_memberships(id,organization_id,user_id) VALUES($1,$2,$3)',[a.member,org,a.user]);
   await c.query("INSERT INTO eogp.user_sessions(id,user_id,organization_id,membership_id,session_token_sha256,csrf_token_sha256,expires_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '1 hour')",
    [a.session,a.user,org,a.member,...[0,1].map(()=>createHash('sha256').update(randomBytes(32)).digest('hex'))]);
   await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,$4,$5)",[a.role,org,'CI-CHECKLIST-'+key,a.name,key==='coordinator'?'event':'organization']);
   await c.query('INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,$3)',[org,a.role,key==='preparer'?'event.manage':key==='coordinator'?'task.assign':'task.perform']);
   if(key!=='coordinator')await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,'organization',$4)",[org,a.member,a.role,actors.preparer.member]);
  }
  const event=(await c.query("SELECT eogp.create_organizer_event($1,$2,'SYN-CHECKLIST','Synthetic simple meeting',NULL,'2032-01-01 10:00Z','2032-01-01 12:00Z','Europe/Sarajevo','{}','{}') result",[org,actors.preparer.member])).rows[0].result;
  for(const code of ['guest_registry','invitations_rsvp','seating','guest_portal','checkin','prerequisites','operations_cockpit'])
   await c.query("INSERT INTO eogp.event_capability_overrides(organization_id,event_id,capability_code,enabled,changed_by_membership_id) VALUES($1,$2,$3,false,$4) ON CONFLICT(organization_id,event_id,capability_code) DO UPDATE SET enabled=false",[org,event.eventId,code,actors.preparer.member]);
  await c.query("INSERT INTO eogp.user_role_grants(organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,'event',$4,$5)",[org,actors.coordinator.member,actors.coordinator.role,event.eventId,actors.preparer.member]);
  await c.query('COMMIT');return{org,eventId:event.eventId,password,actors};
 }catch(e){await c.query('ROLLBACK');throw e;}
}

/** Original accepted delegated/approver/prerequisite records, before forward271. */
export async function seedChecklistPredecessor(c,f,partner){
 const venue=randomUUID(),grant=randomUUID(),delegated=randomUUID(),approver=randomUUID(),internal=randomUUID(),prerequisite=randomUUID();
 await c.query('BEGIN');
 try{
  await c.query('SET LOCAL ROLE eventor_owner');
  await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,f.actors.preparer.member]);
  await c.query("INSERT INTO eogp.venues(id,organization_id,code,name,timezone_name) VALUES($1,$2,'SYN-PREDECESSOR','Synthetic predecessor venue','Europe/Sarajevo')",[venue,f.org]);
  await c.query(`INSERT INTO eogp.collaboration_grants(id,organization_id,grantee_organization_id,scope_kind,scope_venue_id,purpose,projection,allowed_actions,status,
   valid_from,valid_until,proposed_by_membership_id,accepted_by_membership_id,accepted_at)
   VALUES($1,$2,$3,'venue',$4,'Synthetic existing delegated responsibility',jsonb_build_object('taskIds',jsonb_build_array($5::text)),ARRAY['event.task.perform'],
    'active',clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 day',$6,$7,clock_timestamp())`,
   [grant,f.org,partner.org,venue,delegated,f.actors.preparer.member,partner.actors.performer.member]);
  await c.query(`INSERT INTO eogp.event_responsibility_assignments(id,organization_id,event_id,task_code,task_label,accountable_party_kind,
   performing_party_kind,performing_organization_id,performing_membership_id,grant_owner_organization_id,collaboration_grant_id,permitted_projection,created_by_membership_id)
   VALUES($1,$2,$3,'SYN-DELEGATED','Synthetic retained delegated setup','event_owner','organization',$4,$5,$2,$6,'{"taskStatus":true}',$7)`,
   [delegated,f.org,f.eventId,partner.org,partner.actors.performer.member,grant,f.actors.preparer.member]);
  await c.query(`INSERT INTO eogp.event_responsibility_assignments(id,organization_id,event_id,task_code,task_label,accountable_party_kind,
   performing_party_kind,approver_organization_id,approver_membership_id,evidence_reference,created_by_membership_id)
   VALUES($1,$2,$3,'SYN-APPROVER','Synthetic retained independent review','event_owner','event_owner',$2,$4,'{"originalSyntheticEvidence":true}',$4)`,[approver,f.org,f.eventId,f.actors.preparer.member]);
  await c.query(`INSERT INTO eogp.event_responsibility_assignments(id,organization_id,event_id,task_code,task_label,accountable_party_kind,performing_party_kind,created_by_membership_id)
   VALUES($1,$2,$3,'SYN-INTERNAL','Synthetic retained original internal task','event_owner','event_owner',$4)`,[internal,f.org,f.eventId,f.actors.preparer.member]);
  await c.query(`INSERT INTO eogp.event_prerequisites(id,organization_id,event_id,responsibility_assignment_id,requirement_code,title,external_authority_label,reference_snapshot)
   VALUES($1,$2,$3,$4,'SYN-PREDECESSOR','Synthetic retained coordination reference','Synthetic independent party','{"originalSyntheticReference":true}')`,[prerequisite,f.org,f.eventId,approver]);
  await c.query('COMMIT');return{delegated,approver,internal,prerequisite,grant};
 }catch(e){await c.query('ROLLBACK');throw e;}
}
