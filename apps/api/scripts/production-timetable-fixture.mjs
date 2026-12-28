import {randomUUID} from 'node:crypto';
import {checklistFixture} from './event-checklist-fixture.mjs';
export async function timetableFixture(c){
 const f=await checklistFixture(c),a=f.actors.coordinator,role=randomUUID(),grant=randomUUID();
 await c.query('BEGIN');try{
  await c.query('SET LOCAL ROLE eventor_owner');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[f.org,a.member]);
  await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic scoped timetable planner','event')",[role,f.org,'CI-TIMETABLE-'+role]);
  await c.query("INSERT INTO eogp.role_permissions(organization_id,role_id,permission_code) VALUES($1,$2,'event.manage')",[f.org,role]);
  await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,scope_event_id,granted_by_membership_id) VALUES($1,$2,$3,$4,'event',$5,$6)",[grant,f.org,a.member,role,f.eventId,f.actors.preparer.member]);
  await c.query('SET LOCAL ROLE eventor_runtime');f.tasks=[];
  for(const [index,member]of [f.actors.performer.member,f.actors.replacement.member].entries()){
   const r=(await c.query("SELECT eogp.execute_event_checklist($1,$2,$3,$4,NULL,$5,'create',$6::jsonb) result",[f.org,a.member,a.session,f.eventId,randomUUID(),JSON.stringify({label:index===0?'Synthetic briefing':'Synthetic cleanup',dueAt:null,assigneeMembershipId:member,reason:'Synthetic independently assigned work'})])).rows[0].result;
   f.tasks.push(r.receipt.taskId);
  }
  await c.query('COMMIT');return{...f,plannerGrant:grant};
 }catch(e){await c.query('ROLLBACK');throw e;}
}
export const timetableEffectTables=['event_timetable_revisions','event_timetable_items','event_responsibility_assignments','event_checklist_commands','event_checklist_metadata','event_checklist_history','roles','role_permissions','user_role_grants','events','event_schedule_revisions','event_sessions','event_capability_overrides','audit_events','outbox_events','idempotency_records'];
export async function timetableEffects(c,org){const out={};for(const t of timetableEffectTables)out[t]=(await c.query("SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp."+t+' t WHERE organization_id=$1',[org])).rows[0].rows;return out;}
