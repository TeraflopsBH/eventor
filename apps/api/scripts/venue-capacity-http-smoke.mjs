import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export async function runVenueCapacityHttpScenario({base,fixture,owner}){
 assert.equal(fixture.kind,'eventor-native-layout-owned-v1');
 assert.match((await owner.query('SELECT current_database() name')).rows[0].name,/^eventor_venue_capacity_[a-f0-9]{16}$/,'Capacity fixtures require an owned database');
 const root=`/organizations/${fixture.org}`,revision=fixture.readableRevisionId,path=root+'/layouts/'+revision+'/capacity';
 async function login(email,org=fixture.org){
  const r=await fetch(base+'/auth/session',{method:'POST',headers:{origin:fixture.origin,'content-type':'application/json'},body:JSON.stringify({email,password:'CI-only-password-2026',organizationId:org})});assert.equal(r.status,200);
  const csrf=(await r.json()).data.csrfToken,cookie=r.headers.getSetCookie().map(v=>v.split(';')[0]).join('; ');
  return async(path,method='GET',body,key=randomUUID(),withCsrf=true)=>{
   const headers={origin:fixture.origin,cookie,'idempotency-key':key};if(withCsrf)headers['x-csrf-token']=csrf;if(body!==undefined)headers['content-type']='application/json';
   const response=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,data:await response.json(),cache:response.headers.get('cache-control')};
  };
 }
 const a=await login(fixture.emailA),other=await login(fixture.emailA),reader=await login(fixture.emailB),eventOnly=await login(fixture.emailC),foreign=await login(fixture.emailD,fixture.otherOrg);
 assert.equal((await fetch(base+path)).status,401);
 assert.equal((await eventOnly(path)).status,403);assert.equal((await foreign(path)).status,403);
 assert.equal((await a(root+'/layouts/'+fixture.editableRevisionId+'/capacity')).status,409,'draft geometry acquired capacity');
 const current=await a(path);assert.equal(current.status,200);assert.equal(current.data.data.selected,null,'geometry publication inferred capacity');assert.match(current.cache,/no-store/);
 const source=(await a(root+'/layouts/'+revision)).data.data,zone=source.document.objects.find(o=>o.kind==='region'),place=source.document.objects.find(o=>o.kind==='floor_position');assert.ok(zone&&place);
 const document={schemaVersion:1,overallCapacity:7,sourceReference:'Synthetic capacity source A',overlapTreatment:'Synthetic floor positions consume the enclosing zone and the overall ceiling.',limits:[{objectId:zone.id,capacity:10,includedInObjectId:null},{objectId:place.id,capacity:1,includedInObjectId:zone.id}]};
 const excluded=new Set(['venue_capacity_reviews','venue_capacity_confirmations','audit_events','outbox_events','idempotency_records','user_sessions']);
 const tables=(await owner.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='eogp' AND c.relkind IN('r','p') AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='organization_id' AND NOT a.attisdropped) ORDER BY c.relname")).rows.map(r=>r.relname).filter(n=>!excluded.has(n)&&!n.startsWith('auth_'));
 async function business(){const result={};for(const table of tables){assert.match(table,/^[a-z0-9_]+$/);result[table]=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text),'[]'::jsonb) value FROM eogp.${table} x WHERE organization_id=$1`,[fixture.org])).rows[0].value;}return result;}
 const before=await business();
 for(const bad of [{expectedConfirmationId:null,document,actorMembershipId:fixture.actorA},{expectedConfirmationId:null,document:{...document,derivedCapacity:true}},{expectedConfirmationId:null,document:{...document,overallCapacity:2.5}},{expectedConfirmationId:null,document:{...document,limits:[{...document.limits[1],capacity:2}]}}])assert.equal((await a(path+'/review','POST',bad)).status,400);
 const feature=source.document.objects.find(o=>o.kind==='feature');assert.ok(feature);
 const forbiddenFeature=await a(path+'/review','POST',{expectedConfirmationId:null,document:{...document,limits:[{objectId:feature.id,capacity:4,includedInObjectId:null}]} });
 assert.equal(forbiddenFeature.status,422,'feature became an approved allocation target');assert.equal(forbiddenFeature.data.code,'DOMAIN_VALIDATION_FAILED');
 const invalidPosition=await a(path+'/review','POST',{expectedConfirmationId:null,document:{...document,limits:[document.limits[0],{...document.limits[1],capacity:2}]}});
 assert.equal(invalidPosition.status,422,'individual position acquired a count-based capacity');assert.equal(invalidPosition.data.code,'DOMAIN_VALIDATION_FAILED');
 assert.equal((await a(path+'/review','POST',{expectedConfirmationId:null,document},randomUUID(),false)).status,403);
 const firstReview=await a(path+'/review','POST',{expectedConfirmationId:null,document});assert.equal(firstReview.status,200,JSON.stringify(firstReview));
 const body={commandId:randomUUID(),expectedConfirmationId:null,document,reviewId:firstReview.data.data.reviewId,fingerprint:firstReview.data.data.fingerprint,confirmed:true},key=randomUUID();
 assert.equal((await other(path+'/confirm','POST',body)).status,409,'another actual session reused a review');
 assert.equal((await a(path+'/confirm','POST',{...body,confirmed:false})).status,400);
 assert.equal((await a(path+'/confirm','POST',{...body,document:{...document,overallCapacity:8}})).status,409,'changed input reused exact review');
 const first=await a(path+'/confirm','POST',body,key);assert.equal(first.status,200,JSON.stringify(first));assert.equal(first.data.data.capacityVersion,1);assert.equal(first.data.data.confirmedByMembershipId,fixture.actorA);assert.ok(first.data.data.confirmedByName);assert.equal(Object.hasOwn(first.data.data,'createdNow'),false,'internal outcome metadata escaped into the receipt');
 assert.deepEqual((await other(path+'/confirm','POST',body,key)).data,first.data,'exact cached recovery changed receipt');
 const changed={...document,overallCapacity:6,sourceReference:'Synthetic capacity correction B'};
 const reviewed=await a(path+'/review','POST',{expectedConfirmationId:first.data.data.confirmationId,document:changed});assert.equal(reviewed.status,200);
 const second=await a(path+'/confirm','POST',{commandId:randomUUID(),expectedConfirmationId:first.data.data.confirmationId,document:changed,reviewId:reviewed.data.data.reviewId,fingerprint:reviewed.data.data.fingerprint,confirmed:true});assert.equal(second.status,200,JSON.stringify(second));assert.equal(second.data.data.capacityVersion,2);
 await owner.query("DELETE FROM eogp.idempotency_records WHERE organization_id=$1 AND operation_id='venue.capacity.confirm'",[fixture.org]);
 assert.deepEqual((await other(path+'/confirm','POST',body,key)).data,first.data,'later correction broke cache-expired original recovery');
 assert.equal((await a(path)).data.data.currentConfirmationId,second.data.data.confirmationId,'old recovery replaced current capacity');
 assert.deepEqual((await a(path+'?confirmationId='+first.data.data.confirmationId)).data.data.selected.document,document,'correction rewrote earlier evidence');
 assert.deepEqual((await a(path)).data.data.selected.document,changed);
 assert.equal((await a(path+'/review','POST',{expectedConfirmationId:first.data.data.confirmationId,document})).status,409,'stale capacity head overwrote a correction');
 assert.equal((await a(path+'/confirm','POST',{...body,document:changed})).status,409,'retained command accepted different meaning');
 assert.equal((await reader(path)).data.data.canManage,false);assert.equal((await reader(path+'/review','POST',{expectedConfirmationId:second.data.data.confirmationId,document})).status,403);
 assert.equal((await reader(path+'/confirm','POST',body,key)).status,403);
 assert.equal((await a(path+'?sessionId='+randomUUID())).status,400);
 assert.deepEqual(await business(),before,'capacity changed unrelated scoped business facts; auth activity and capacity/audit/outbox/cache are excluded');
 assert.equal(Number((await owner.query('SELECT count(*) n FROM eogp.venue_capacity_confirmations WHERE organization_id=$1',[fixture.org])).rows[0].n),2);
 assert.equal(Number((await owner.query("SELECT count(*) n FROM eogp.outbox_events WHERE organization_id=$1 AND topic='venue.capacity.changed.v1'",[fixture.org])).rows[0].n),2,'retries duplicated capacity publication');
 Object.assign(fixture,{capacityRevisionId:revision,capacityCurrentId:second.data.data.confirmationId,capacityZoneId:zone.id,capacityPositionId:place.id});
 console.log('PASS actual HTTP explicit capacity review/confirmation/correction/history, current-head CAS, wrong-session/changed-review refusal, exact cache-expired recovery after correction, read-only/tenant/CSRF boundaries and unchanged unrelated scoped business facts');
}
