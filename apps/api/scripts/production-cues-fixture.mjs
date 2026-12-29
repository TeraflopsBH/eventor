import {timetableEffects} from './production-timetable-fixture.mjs';
export async function cueEffects(c,org){
 const old=await timetableEffects(c,org),extra={};
 for(const table of ['event_run_sheet_revisions','event_cue_actual_revisions'])extra[table]=(await c.query('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),\'[]\') data FROM eogp.'+table+' t WHERE organization_id=$1',[org])).rows[0].data;
 return{...old,...extra};
}
