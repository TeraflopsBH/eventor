import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export async function verifyClosedOverlapContention({owner,query,manager,api,createScenario,review,choice,org,actor,user,role,mode='closed'}){
 assert.ok(['closed','operational'].includes(mode));
 const command=mode==='closed'?'guest.registry.closed_overlap_merge':'guest.registry.operational_overlap_merge';
 const routeSuffix=mode==='closed'?'closed-overlap-merge':'operational-overlap-merge';
 const tables=['persons','person_contact_points','person_identifiers','registry_person_label_assignments','person_relationships','event_participations','participation_status_history','invitations','invitation_revisions','invitation_links','invitation_deliveries','rsvp_responses','attendance_records','admission_credentials','person_merge_records','person_merge_contact_transfers','person_merge_reference_transfers','person_merge_label_transfers','person_merge_relationship_transfers','audit_events','outbox_events','idempotency_records'];
 async function snapshot(){const result={};for(const table of tables)result[table]=(await query(`SELECT md5(coalesce(string_agg(to_jsonb(t)::text,E'\n' ORDER BY to_jsonb(t)::text),'')) hash FROM eogp.${table} t WHERE organization_id=$1`,[org]))[0].hash;return result;}
 async function blocked(count=1){for(let n=0;n<150;n++){await owner.query('SELECT pg_stat_clear_snapshot()');const r=await owner.query('SELECT count(*)::integer n FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0');if(r.rows[0].n>=count)return;await sleep(20);}assert.fail('Closed-overlap HTTP request did not reach an observed PostgreSQL wait');}
 async function reset(){await query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '1 hour' WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL",[org,user]);await query('UPDATE eogp.user_role_grants SET expires_at=NULL WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role]);}
 async function lockProfile(id){await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);await owner.query('SELECT id FROM eogp.persons WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,id]);}
 for(const order of ['asc','desc']){
  const s=await createScenario('contention-'+order,order),path=`/persons/${s.source.personId}/${routeSuffix}`;
  assert.equal(s.source.personId<s.destination.personId,order==='asc');
  const first=choice(await review(s)),second=choice(await review(s));assert.notEqual(first.reviewId,second.reviewId);
  await lockProfile(s.source.personId);const pending=[manager.request(path,'POST',first,randomUUID()),manager.request(path,'POST',second,randomUUID())];
  let observationError;try{await blocked(2);}catch(e){observationError=e;}finally{await owner.query('COMMIT');}
  const results=await Promise.all(pending);if(observationError)throw observationError;
  assert.equal(results.filter(r=>r.status===201).length,1,JSON.stringify(results.map(r=>({status:r.status,code:r.json?.code}))));assert.ok(results.some(r=>[409,412].includes(r.status)));
  const winning=results.find(r=>r.status===201).json.data;await api(manager,`/organizations/${org}/persons/merges/${winning.mergeId}/restore`,'POST',{});
  for(const kind of ['session','grant']){
   const body=choice(await review(s)),before=await snapshot(),end=new Date(Date.now()+3000).toISOString();
   if(kind==='session')await query('UPDATE eogp.user_sessions SET expires_at=$3 WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL',[org,user,end]);
   else await query('UPDATE eogp.user_role_grants SET expires_at=$4 WHERE organization_id=$1 AND membership_id=$2 AND role_id=$3',[org,actor,role,end]);
   await lockProfile(s.source.personId);const attempt=manager.request(path,'POST',body,randomUUID());
   try{await blocked();await sleep(Math.max(0,Date.parse(end)-Date.now())+70);}finally{await owner.query('COMMIT');}
   try{const result=await attempt;assert.equal(result.status,403,result.text);assert.deepEqual(await snapshot(),before,kind+' wait retained a partial identity/transfer/event/audit/receipt');}finally{await reset();}
  }
  async function finalBarrier(operation,path,body,stage){
   const before=await snapshot(),key=randomUUID(),relation=stage==='cache'?'idempotency_records':'audit_events',name='ci_closed_overlap_'+stage+'_barrier';
   const action=operation===command?command+'.applied':'guest.registry.merge_restored';
   const condition=stage==='cache'?`NEW.operation_id='${operation}' AND NEW.idempotency_key='${key}'`:`NEW.action='${action}'`;
   await query(`CREATE FUNCTION eogp.${name}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.organization_id='${org}'::uuid AND ${condition} THEN PERFORM pg_advisory_xact_lock(262079262);END IF;RETURN NEW;END;$$`);
   await query(`REVOKE ALL ON FUNCTION eogp.${name}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
   await query(`CREATE ${stage==='deferred'?'CONSTRAINT ':''}TRIGGER ${name} ${stage==='deferred'?'AFTER':'BEFORE'} ${stage==='cache'?'UPDATE':'INSERT'} ON eogp.${relation} ${stage==='deferred'?'DEFERRABLE INITIALLY DEFERRED ':''}FOR EACH ROW EXECUTE FUNCTION eogp.${name}()`);
   const end=new Date(Date.now()+3000).toISOString();await query('UPDATE eogp.user_sessions SET expires_at=$3 WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL',[org,user,end]);let attempt;
   try{
    await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(262079262)');attempt=manager.request(path,'POST',body,key);
    await blocked();await sleep(Math.max(0,Date.parse(end)-Date.now())+70);await owner.query('COMMIT');
    const result=await attempt;assert.equal(result.status,403,result.text);assert.deepEqual(await snapshot(),before,operation+' '+stage+' retained partial identity/transfer/event/audit/receipt');
   }finally{await owner.query('ROLLBACK');if(attempt)await attempt;await query(`DROP TRIGGER IF EXISTS ${name} ON eogp.${relation}`);await query(`DROP FUNCTION IF EXISTS eogp.${name}()`);await reset();}
  }
  for(const stage of ['audit','cache','deferred'])await finalBarrier(command,path,choice(await review(s)),stage);
  const merged=await api(manager,path,'POST',choice(await review(s))),restorePath=`/organizations/${org}/persons/merges/${merged.mergeId}/restore`;
  for(const stage of ['audit','cache','deferred'])await finalBarrier('guest.registry.merge.restore',restorePath,{},stage);
  await api(manager,restorePath,'POST',{});assert.equal((await api(manager,`/persons/${s.source.personId}`)).status,'active');
  if(mode==='operational')for(const physical of ['attendance','credential']){
   const raced=await createScenario('physical-'+physical+'-'+order,order),racedBody=choice(await review(raced));
   const event=raced.operationalEvent,selected=racedBody.operationalChoices[0].participationId;
   let attempt;
   try{
    await owner.query('BEGIN');await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true)",[org]);
    await owner.query('SELECT id FROM eogp.event_participations WHERE organization_id=$1 AND id=$2 FOR UPDATE',[org,selected]);
    attempt=manager.request(`/persons/${raced.source.personId}/${routeSuffix}`,'POST',racedBody,randomUUID());await blocked();
    if(physical==='attendance')await owner.query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,attendance_action,attendance_state,actor_membership_id,reason) VALUES($1,$2,$3,$4,'manual_arrival','present',$5,'Synthetic after-wait prerequisite')",[org,event.eventId,event.sessionId,selected,actor]);
    else await owner.query("INSERT INTO eogp.admission_credentials(organization_id,event_id,participation_id,token_sha256,status,revoked_at) VALUES($1,$2,$3,$4,'revoked',clock_timestamp())",[org,event.eventId,selected,randomUUID().replaceAll('-','')+randomUUID().replaceAll('-','')]);
    await owner.query('COMMIT');const expected=await snapshot();
    const refused=await attempt;assert.equal(refused.status,412,refused.text);
    assert.deepEqual(await snapshot(),expected,'After-wait physical prerequisite left a partial merge');
    assert.equal((await api(manager,`/persons/${raced.source.personId}`)).status,'active');
   }finally{await owner.query('ROLLBACK');if(attempt)await attempt;}
  }
  console.log(`PASS observed ${mode}-overlap ${order} competing writers, natural session/grant expiry after profile waits, merge and restore audit/cache/deferred expiry with exact full rollback`);
 }
}

export async function verifyStatusRestoreDrift({owner,query,manager,eventStaff,api,org,mixed,merged,live,liveGuest,revision}){
 const name='ci_closed_status_identity_barrier',restorePath=`/organizations/${org}/persons/merges/${merged.mergeId}/restore`,statusPath=`/events/${live.eventId}/participations/${liveGuest.participationId}`;
 await query(`CREATE FUNCTION eogp.${name}() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.organization_id='${org}'::uuid AND NEW.action='guest.registry.merge_restored' AND NEW.aggregate_id='${mixed.source.personId}'::uuid THEN PERFORM pg_advisory_xact_lock(262079263);END IF;RETURN NEW;END;$$`);
 await query(`REVOKE ALL ON FUNCTION eogp.${name}() FROM PUBLIC,eventor_runtime,eventor_auth,eventor_worker`);
 await query(`CREATE TRIGGER ${name} BEFORE INSERT ON eogp.audit_events FOR EACH ROW EXECUTE FUNCTION eogp.${name}()`);
 let restoration,status;
 async function observed(n){for(let i=0;i<150;i++){await owner.query('SELECT pg_stat_clear_snapshot()');const r=await owner.query('SELECT count(*)::integer n FROM pg_stat_activity WHERE datname=current_database() AND cardinality(pg_blocking_pids(pid))>0');if(r.rows[0].n>=n)return;await sleep(20);}assert.fail('Actual restore/status identity wait was not observed');}
 try{
  await owner.query('BEGIN');await owner.query('SELECT pg_advisory_xact_lock(262079263)');restoration=manager.request(restorePath,'POST',{},randomUUID());await observed(1);
  status=eventStaff.request(statusPath,'PATCH',{expectedRevision:revision,status:'eligible'},randomUUID());await observed(2);await owner.query('COMMIT');
  const [restored,stale]=await Promise.all([restoration,status]);assert.equal(restored.status,200,restored.text);assert.equal(stale.status,412,stale.text);
  const before=(await api(eventStaff,`/events/${live.eventId}/participations?offset=0`)).people.find(p=>p.participationId===liveGuest.participationId);assert.equal(before.revision,revision);assert.equal(before.status,'waitlisted');
  const fresh=await api(eventStaff,statusPath,'PATCH',{expectedRevision:revision,status:'eligible'});assert.equal(fresh.participationId,liveGuest.participationId);assert.equal(fresh.revision,revision+1);
  assert.equal((await query('SELECT person_id FROM eogp.event_participations WHERE organization_id=$1 AND id=$2',[org,liveGuest.participationId]))[0].person_id,mixed.source.personId);
  console.log('PASS observed real restoration/status parent wait, changed current-identity refusal, no stale status effect and fresh event-only status retry on the original participation');
 }finally{await owner.query('ROLLBACK');await Promise.allSettled([restoration,status].filter(Boolean));await query(`DROP TRIGGER IF EXISTS ${name} ON eogp.audit_events`);await query(`DROP FUNCTION IF EXISTS eogp.${name}()`);}
}
