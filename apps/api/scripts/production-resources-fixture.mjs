import {timetableEffects,timetableEffectTables} from './production-timetable-fixture.mjs';
export const resourceEffectTables=[...new Set([...timetableEffectTables,'event_resource_plan_revisions','event_resource_plan_items','booking_records','booking_confirmed_snapshots','booking_commercial_source_heads','booking_commercial_source_versions','booking_amendment_effects','booking_event_links','resource_reservations','resource_pools','resource_units','resource_types','venues'])];
export async function resourceEffects(c,org){
 const old=await timetableEffects(c,org);for(const t of resourceEffectTables)if(!(t in old))old[t]=(await c.query("SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp."+t+' t WHERE organization_id=$1',[org])).rows[0].rows;return old;
}
export async function separateResourceTaskAuthority(c,f){
 const {randomUUID}=await import('node:crypto'),taskRole=randomUUID(),taskGrant=randomUUID();
 await f.owner(async()=>{await c.query("DELETE FROM eogp.role_permissions WHERE organization_id=$1 AND role_id=$2 AND permission_code='task.assign'",[f.org,f.role]);await c.query("INSERT INTO eogp.roles(id,organization_id,code,name,scope_kind) VALUES($1,$2,$3,'Synthetic independent task coordination','organization')",[taskRole,f.org,'CI-RESOURCE-TASK-'+taskRole]);await c.query("INSERT INTO eogp.role_permissions VALUES($1,$2,'task.assign')",[f.org,taskRole]);await c.query("INSERT INTO eogp.user_role_grants(id,organization_id,membership_id,role_id,scope_kind,granted_by_membership_id) VALUES($1,$2,$3,$4,'organization',$5)",[taskGrant,f.org,f.actor,taskRole,f.booking.creator]);});
 const eventGrant=(await c.query('SELECT id FROM eogp.user_role_grants WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[f.org,f.actor,f.role])).rows[0].id;return{taskGrant,eventGrant};
}
