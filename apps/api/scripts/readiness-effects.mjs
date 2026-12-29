export async function readinessEffects(c,org){
 const names=['event_readiness_revisions','event_responsibility_assignments','event_checklist_metadata','event_checklist_history','event_checklist_commands','event_prerequisites','event_prerequisite_status_history','event_capability_overrides','user_role_grants','role_permissions','audit_events','outbox_events','idempotency_records'];const result={};
 for(const table of names)result[table]=(await c.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]') rows FROM eogp.${table} t WHERE organization_id=$1`,[org])).rows[0].rows;
 return result;
}
