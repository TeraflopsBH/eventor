import {cueEffects} from './production-cues-fixture.mjs';
export async function staffingEffects(c,org){
 const previous=await cueEffects(c,org),extra={};for(const table of ['event_staffing_revisions','event_staffing_responses'])extra[table]=(await c.query('SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),\'[]\') data FROM eogp.'+table+' t WHERE organization_id=$1',[org])).rows[0].data;return{...previous,...extra};
}
