import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {admissionFixture} from './admission-fixture.mjs';
const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function verifyAdmissionMonitorDomain(owner,env,f){
 const {org,eventId,sessionId,members}=f,manager=members.supervisor,pool=new pg.Pool({connectionString:env.RUNTIME_URL});
 async function read(member=manager,{scope=f,event=scope.eventId,session=scope.sessionId,cursor=null,summary=true,staff=member.session}={}){const c=await pool.connect();try{
  await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[scope.org,member.member]);await c.query("SET LOCAL statement_timeout='15s'");
  const r=(await c.query('SELECT eogp.read_admission_monitor($1,$2,$3,$4,$5,$6,$7) result',[scope.org,member.member,staff,event,session,cursor,summary])).rows[0].result;await c.query('COMMIT');return r;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
 const technical=['admission_monitor_heads','admission_monitor_publications','audit_events'];
 async function state(){const r={};for(const table of technical){const text=(await owner.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]')::text value FROM eogp.${table} t WHERE organization_id=$1`,[org])).rows[0].value;r[table]=createHash('sha256').update(text).digest('hex');}return r;}
 async function source(client=owner,{old=false,kind='event_session',aggregate=sessionId,available='0 seconds'}={}){return(await client.query("INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key,occurred_at,available_at) VALUES($1,'event.admission.changed.v1',$2,$3,$4::jsonb,$5,clock_timestamp()-$6::interval,clock_timestamp()+$7::interval) RETURNING id",[org,kind,aggregate,JSON.stringify({privateFixture:'Synthetic unprojected payload'}),'synthetic-monitor-'+randomUUID(),old?'1 day':'0 seconds',available])).rows[0].id;}
 try{
  let r=await read();assert.equal(r.definition,'initial-arrivals-v1');assert.equal(r.cursor,'0');assert.equal(r.counts.everArrived,0);assert.equal(r.counts.eligible,0);assert.deepEqual(r.stations,[]);
  for(const member of [members.gate,members.issuer,members.unqualified])await assert.rejects(read(member),{code:'42501'});
  await assert.rejects(read(manager,{staff:members.gate.session}),{code:'42501'});await assert.rejects(read(manager,{event:randomUUID()}),{code:'42501'});
  let correctedParticipation;await owner.query('BEGIN');try{
   await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,manager.member]);
   for(let i=0;i<2;i++){const person=randomUUID(),participation=randomUUID();if(i===0)correctedParticipation=participation;
    await owner.query("INSERT INTO eogp.persons(id,organization_id,first_name,last_name,display_name,created_by_membership_id) VALUES($1,$2,'Synthetic','Monitor person','Synthetic monitor person',$3)",[person,org,manager.member]);
    await owner.query("INSERT INTO eogp.event_participations(id,organization_id,event_id,person_id,status,added_by_membership_id,person_identity_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)",[participation,org,eventId,person,i===0?'eligible':'withdrawn',manager.member,JSON.stringify({displayName:'Synthetic monitor person'})]);
    for(const action of i===0?['arrived','manual_arrival']:['arrived'])await owner.query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,attendance_action,attendance_state,actor_membership_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,'Synthetic preserved history fixture')",[org,eventId,sessionId,participation,action,action==='correction'?'not_present':'present',manager.member]);
   }
   const station=(await owner.query("INSERT INTO eogp.checkin_stations(organization_id,event_id,session_id,station_code,display_name) VALUES($1,$2,$3,$4,'Synthetic legacy station') RETURNING id",[org,eventId,sessionId,'SYN-'+randomUUID()])).rows[0].id;
   for(const outcome of ['duplicate','invalid','rejected','accepted','accepted'])await owner.query('INSERT INTO eogp.checkin_attempts(organization_id,event_id,session_id,station_id,outcome,idempotency_key,actor_membership_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,eventId,sessionId,station,outcome,randomUUID(),manager.member]);
   await owner.query('COMMIT');
  }catch(e){await owner.query('ROLLBACK');throw e;}
  r=await read();assert.deepEqual(r.counts,{eligible:1,everArrived:2,duplicateValidations:0,duplicateAttempts:1,invalidAttempts:1,rejectedAttempts:1,otherAttendanceRecords:0});
  assert.equal(r.arrivalTotalAvailable,true);
  await owner.query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,attendance_action,attendance_state,actor_membership_id,reason) VALUES($1,$2,$3,$4,'correction','not_present',$5,'Synthetic unsupported historical correction')",[org,eventId,sessionId,correctedParticipation,manager.member]);
  r=await read();assert.equal(r.arrivalTotalAvailable,false);assert.equal(r.counts.everArrived,null);assert.equal(r.counts.otherAttendanceRecords,1);
  assert.ok(!JSON.stringify(r).includes('Synthetic monitor person'));assert.ok(!JSON.stringify(r).includes('privateFixture'));
  const sourceA=await source(),first=await read();assert.equal(first.cursor,'1');assert.equal((await read(manager,{cursor:'1',summary:false})).changed,false);
  assert.equal((await read(manager,{cursor:'999999',summary:false})).resetRequired,true);
  const late=new pg.Client({connectionString:env.ADMIN_URL});await late.connect();try{
   await late.query('BEGIN');const old=await source(late,{old:true});await source();r=await read(manager,{cursor:'1',summary:false});assert.equal(r.cursor,'2');
   await late.query('COMMIT');r=await read(manager,{cursor:'2',summary:false});assert.equal(r.cursor,'3');
   assert.equal((await owner.query('SELECT position::text position FROM eogp.admission_monitor_publications WHERE organization_id=$1 AND source_outbox_id=$2',[org,old])).rows[0].position,'3');
  }finally{await late.query('ROLLBACK').catch(()=>{});await late.end();}
  const before=(await owner.query('SELECT to_jsonb(o) value FROM eogp.outbox_events o WHERE id=$1',[sourceA])).rows[0].value;await read();assert.deepEqual((await owner.query('SELECT to_jsonb(o) value FROM eogp.outbox_events o WHERE id=$1',[sourceA])).rows[0].value,before);
  await assert.rejects(owner.query("UPDATE eogp.admission_monitor_publications SET published_at=published_at WHERE organization_id=$1",[org]),{code:'55000'});
  // Two real runtime collectors, with the second observed waiting before the
  // first commits. Each source gets one scope-local committed position.
  await source();const a=await pool.connect(),b=await pool.connect();let pending;
  try{for(const c of [a,b]){await c.query('BEGIN');await c.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[org,manager.member]);}
   const pid=(await a.query('SELECT pg_backend_pid() id')).rows[0].id;
   const one=(await a.query('SELECT eogp.read_admission_monitor($1,$2,$3,$4,$5,NULL,false) result',[org,manager.member,manager.session,eventId,sessionId])).rows[0].result;
   pending=b.query('SELECT eogp.read_admission_monitor($1,$2,$3,$4,$5,NULL,false) result',[org,manager.member,manager.session,eventId,sessionId]);
   const deadline=Date.now()+8000;let observed=false;while(Date.now()<deadline){if((await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))) blocked",[pid])).rows[0].blocked){observed=true;break;}await pause(10);}assert.ok(observed,'Competing collector wait was not observed');
   await a.query('COMMIT');const two=(await pending).rows[0].result;await b.query('COMMIT');assert.equal(one.cursor,two.cursor);assert.equal(one.cursor,'4');
  }finally{await a.query('ROLLBACK').catch(()=>{});await b.query('ROLLBACK').catch(()=>{});if(pending)await pending.catch(()=>{});a.release();b.release();}
  assert.equal((await owner.query('SELECT count(*)::integer n,count(DISTINCT source_outbox_id)::integer unique_sources FROM eogp.admission_monitor_publications WHERE organization_id=$1',[org])).rows[0].n,4);
  const scheduled=await source(owner,{available:'2 seconds'});assert.equal((await read(manager,{cursor:'4',summary:false})).cursor,'4');
  while(!(await owner.query('SELECT available_at<=clock_timestamp() ready FROM eogp.outbox_events WHERE id=$1',[scheduled])).rows[0].ready)await pause(20);
  assert.equal((await read(manager,{cursor:'4',summary:false})).cursor,'5','Scheduled source was not collected after its actual availability');
  console.log('PASS exact canonical count definitions/privacy, separate supervisor authority, immutable metadata, no outbox mutation, late older commit and observed competing collectors');
  const holder=new pg.Client({connectionString:env.ADMIN_URL});await holder.connect();
  try{const holderPid=(await holder.query('SELECT pg_backend_pid() id')).rows[0].id;
   for(const mode of ['session','permission','auditFailure','deferredPermission']){
    const key=BigInt('0x'+randomUUID().replaceAll('-','').slice(0,14)).toString();await source();
    let original,deadline;
    if(mode==='session'){original=(await owner.query('SELECT expires_at::text value FROM eogp.user_sessions WHERE id=$1',[manager.session])).rows[0].value;deadline=(await owner.query("UPDATE eogp.user_sessions SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at",[manager.session])).rows[0].expires_at;}
    if(mode==='permission'||mode==='deferredPermission'){original=(await owner.query('SELECT expires_at::text value FROM eogp.user_role_grants WHERE id=$1',[manager.grant])).rows[0].value;deadline=(await owner.query("UPDATE eogp.user_role_grants SET expires_at=clock_timestamp()+interval '2 seconds' WHERE id=$1 RETURNING expires_at",[manager.grant])).rows[0].expires_at;}
    const effect=mode==='auditFailure'?"RAISE EXCEPTION 'synthetic monitor audit failure' USING ERRCODE='P2709';":`PERFORM pg_advisory_xact_lock(${key}::bigint);`;
    await owner.query(`CREATE FUNCTION eogp.test_monitor_final_hook() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,eogp AS $$BEGIN IF NEW.organization_id='${org}'::uuid THEN ${effect} END IF;RETURN NEW;END;$$`);
    const table=mode==='deferredPermission'?'admission_monitor_publications':'audit_events';
    const trigger=mode==='deferredPermission'?'CREATE CONSTRAINT TRIGGER test_monitor_final AFTER INSERT ON eogp.admission_monitor_publications DEFERRABLE INITIALLY DEFERRED':'CREATE TRIGGER test_monitor_final BEFORE INSERT ON eogp.audit_events';
    await owner.query(trigger+' FOR EACH ROW EXECUTE FUNCTION eogp.test_monitor_final_hook()');
    const saved=await state();let operation;
    try{
     if(mode==='auditFailure'){await assert.rejects(read(),{code:'P2709'});}else{
      await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock($1::bigint)',[key]);operation=read();operation.catch(()=>{});
      const until=Date.now()+8000;let observed=false;while(Date.now()<until){if((await owner.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))) blocked",[holderPid])).rows[0].blocked){observed=true;break;}await pause(10);}assert.ok(observed,'Actual final monitor wait was not observed');
      while(!(await owner.query('SELECT clock_timestamp()>$1::timestamptz expired',[deadline])).rows[0].expired)await pause(20);
      await holder.query('COMMIT');await assert.rejects(operation,{code:'42501'});
     }
     assert.deepEqual(await state(),saved,'Failed/expired monitor read advanced publication or audit');
    }finally{await holder.query('ROLLBACK').catch(()=>{});if(operation)await operation.catch(()=>{});await owner.query(`DROP TRIGGER test_monitor_final ON eogp.${table}`);await owner.query('DROP FUNCTION eogp.test_monitor_final_hook()');
     if(mode==='session')await owner.query('UPDATE eogp.user_sessions SET expires_at=$2 WHERE id=$1',[manager.session,original]);
     if(mode==='permission'||mode==='deferredPermission')await owner.query('UPDATE eogp.user_role_grants SET expires_at=$2 WHERE id=$1',[manager.grant,original]);}
   }
  }finally{await holder.end();}
  console.log('PASS mandatory audit failure and observed natural session/permission/deferred-effect expiry with exact publication/head/audit rollback');
  const bench=await admissionFixture(owner,{live:true}),benchManager=bench.members.supervisor;const baseline=await read(benchManager,{scope:bench});assert.equal(baseline.cursor,'0','Publication position leaked another event or organization');await owner.query('BEGIN');let load;
  try{await owner.query('SET LOCAL ROLE eventor_owner');await owner.query("SELECT set_config('app.organization_id',$1,true),set_config('app.actor_membership_id',$2,true)",[bench.org,benchManager.member]);
   load=(await owner.query("WITH people AS(INSERT INTO eogp.persons(organization_id,first_name,last_name,display_name,created_by_membership_id) SELECT $1,'Synthetic','Monitor load','Synthetic monitor load',$3 FROM generate_series(1,5000) RETURNING id) INSERT INTO eogp.event_participations(organization_id,event_id,person_id,status,added_by_membership_id,person_identity_snapshot) SELECT $1,$2,id,'eligible',$3,'{\"displayName\":\"Synthetic monitor load\"}'::jsonb FROM people RETURNING id",[bench.org,bench.eventId,benchManager.member])).rows.map(r=>r.id);
   await owner.query("INSERT INTO eogp.attendance_records(organization_id,event_id,session_id,participation_id,attendance_action,attendance_state,actor_membership_id) SELECT $1,$2,$3,id,'arrived','present',$4 FROM unnest($5::uuid[]) id",[bench.org,bench.eventId,bench.sessionId,benchManager.member,load.slice(0,2500)]);
   await owner.query("INSERT INTO eogp.outbox_events(organization_id,topic,aggregate_type,aggregate_id,payload,idempotency_key) SELECT $1,'event.admission.changed.v1','event_session',$2,'{\"syntheticLoad\":true}'::jsonb,'synthetic-monitor-load-'||gen_random_uuid()::text FROM generate_series(1,5000)",[bench.org,bench.sessionId]);await owner.query('COMMIT');
  }catch(e){await owner.query('ROLLBACK');throw e;}
  const started=performance.now(),snapshot=await read(benchManager,{scope:bench});const snapshotMs=Math.round(performance.now()-started);
  assert.equal(snapshot.counts.eligible,baseline.counts.eligible+5000);assert.equal(snapshot.counts.everArrived,baseline.counts.everArrived+2500);
  const target=String(BigInt(baseline.cursor)+5000n);let cursor=snapshot.cursor,passes=0;while(cursor!==target&&passes++<30)cursor=(await read(benchManager,{scope:bench,cursor,summary:false})).cursor;assert.equal(cursor,target);
  const unique=(await owner.query('SELECT count(*)::integer n,count(DISTINCT source_outbox_id)::integer unique_sources FROM eogp.admission_monitor_publications WHERE organization_id=$1',[bench.org])).rows[0];assert.equal(unique.n,unique.unique_sources);
  console.log('PASS actual5000 added guest records/2500 arrivals/5000 outbox signals with bounded catch-up and unique publication; observed milliseconds '+JSON.stringify({snapshotMs,catchupMs:Math.round(performance.now()-started)})+'; no maximum-load SLA');
 }finally{await pool.end();}
}
