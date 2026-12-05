// Engineering context only: catalog reads in an enforced read-only transaction.
// No application records, contact values, credentials or connection URLs output.
import {createHash} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import pg from 'pg';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const args=process.argv.slice(2);
if(args.length>2||new Set(args).size!==args.length||args.some(arg=>!['--json','--commercial','--help'].includes(arg)))throw new Error('Usage: node booking-amendment-impact-inventory.mjs [--commercial] [--json|--help]');
if(args.includes('--help')){console.log('Read-only booking amendment catalog inventory. Run from an existing development checkout with DATABASE_URL_RUNTIME, RUNTIME_URL or DATABASE_URL. Default: snapshot consumers; --commercial: canonical proposal/customer/approval/delivery owners; --json: full metadata for the selected inventory. Reads no application records and makes no changes.');process.exit(0);}
const url=process.env.DATABASE_URL_RUNTIME??process.env.RUNTIME_URL??process.env.DATABASE_URL;
if(!url)throw new Error('Set DATABASE_URL_RUNTIME, RUNTIME_URL or DATABASE_URL for the read-only catalog inventory.');
const client=new pg.Client({connectionString:url});
try{
 await client.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await client.query("SET LOCAL statement_timeout='10s'");await client.query('SET LOCAL search_path=pg_catalog');
 const migrations=(await readdir(root+'database/migrations')).filter(name=>/^\d+.*\.sql$/.test(name)).sort(),sources=new Map(),transformations=new Map();
 for(const file of migrations){
  const content=await readFile(root+'database/migrations/'+file,'utf8');
  for(const match of content.matchAll(/\bpg_get_functiondef\s*\(\s*'eogp\.([a-z_][a-z_0-9]*)\(/gi)){
   const name=match[1].toLowerCase(),matches=transformations.get(name)??[];
   matches.push({file:'database/migrations/'+file,line:content.slice(0,match.index).split('\n').length});transformations.set(name,matches);
  }
  // Guarded VALUES-driven patches name their regprocedure targets separately.
  // These are conservative signature candidates, never reconstructed-body proof.
  if(/pg_get_functiondef\s*\(\s*(?:target\.signature|signature)\b/i.test(content))for(const match of content.matchAll(/'eogp\.([a-z_][a-z_0-9]*)\([^'\n]*\)'/gi)){
   const name=match[1].toLowerCase(),matches=transformations.get(name)??[];
   matches.push({file:'database/migrations/'+file,line:content.slice(0,match.index).split('\n').length});transformations.set(name,matches);
  }
  // Private canonical-engine copies name their new target in a replacement
  // header. This is a source candidate, not proof of the copied final body.
  if(/pg_get_functiondef\s*\(/i.test(content))for(const match of content.matchAll(/'CREATE OR REPLACE FUNCTION eogp\.([a-z_][a-z_0-9]*)\(/gi)){
   const name=match[1].toLowerCase(),matches=transformations.get(name)??[];
   matches.push({file:'database/migrations/'+file,line:content.slice(0,match.index).split('\n').length});transformations.set(name,matches);
  }
  const declarations=[...content.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+eogp\.([a-z_][a-z_0-9]*)\s*\(/gi)];
  for(let index=0;index<declarations.length;index++){
   const declaration=declarations[index],block=content.slice(declaration.index,declarations[index+1]?.index??content.length),marker=/\bAS\s+(\$(?:[a-z_][a-z_0-9]*)?\$)/i.exec(block);
   if(!marker)continue;
   const opening=marker.index+marker[0].length,closing=block.indexOf(marker[1],opening);if(closing<0)continue;
   const name=declaration[1].toLowerCase(),bodyHash=createHash('sha256').update(block.slice(opening,closing)).digest('hex');
   const key=name+':'+bodyHash;const matches=sources.get(key)??[];matches.push({file:'database/migrations/'+file,line:content.slice(0,declaration.index).split('\n').length});sources.set(key,matches);
  }
 }
 const functions=(await client.query("SELECT p.oid::text oid,p.proname name,p.prosrc source,pg_get_function_identity_arguments(p.oid) arguments,pg_get_functiondef(p.oid) definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='eogp' AND p.prokind='f' ORDER BY p.proname,pg_get_function_identity_arguments(p.oid)")).rows;
 const callNames=new Map(functions.map(fn=>[fn.oid,new Set([...fn.definition.matchAll(/\beogp\.([a-z_][a-z_0-9]*)\s*\(/gi)].map(match=>match[1].toLowerCase()))]));
 const initial=functions.filter(fn=>fn.definition.includes('eogp.booking_confirmed_snapshots'));
 const closure=new Map(initial.map(fn=>[fn.oid,0]));let changed=true;
 while(changed){
  changed=false;
  for(const fn of functions){
   if(closure.get(fn.oid)===0)continue;
   const candidates=functions.filter(callee=>closure.has(callee.oid)&&callNames.get(fn.oid).has(callee.name));
   if(candidates.length){const depth=Math.min(...candidates.map(callee=>closure.get(callee.oid)))+1;if(!closure.has(fn.oid)||depth<closure.get(fn.oid)){closure.set(fn.oid,depth);changed=true;}}
  }
 }
 const bodySources=fn=>sources.get(fn.name+':'+createHash('sha256').update(fn.source).digest('hex'))??[];
 const describe=fn=>({name:fn.name,arguments:fn.arguments,bodyMatchedSourceCandidates:bodySources(fn),definitionSha256:createHash('sha256').update(fn.definition).digest('hex')});
 if(args.includes('--commercial')){
  const owners=new Set(['read_booking_amendment_source_review','read_booking_amendment_commercial_evidence','read_booking_amendment_approval_review','read_booking_amendment_approval_evidence','read_booking_amendment_issue_reference','issue_booking_amendment_offer_agreement','get_public_booking_offer_with_agreement_context','decide_booking_offer_with_agreement_context','read_booking_amendment_offer_issue_review','read_booking_amendment_offer_issues','revoke_booking_amendment_offer_agreement','assert_booking_amendment_offer_issue_receipt','read_booking_amendment_offer_link_material','guard_booking_amendment_agreement_context_receipt','decide_booking_offer_agreement_engine','lock_booking_amendment_agreement_parents','assert_booking_amendment_agreement_current','get_public_booking_offer_agreement','decide_booking_offer_agreement','booking_amendment_issue_locale','guard_booking_amendment_offer_issue','assert_booking_amendment_issue_current','issue_booking_amendment_offer','guard_booking_amendment_issue_capability','revoke_booking_amendment_offer_issue','booking_amendment_agreement_issue_context','read_booking_amendment_recipient_history','lock_booking_draft_reservation_parent','reserve_pooled_resource','assert_booking_reservation_confirmation_current','confirm_booking_reservations','reserve_resource_unit','booking_amendment_recipient_scope','booking_amendment_recipient_contact_hash','booking_amendment_recipient_proof','booking_amendment_recipient_context','guard_booking_amendment_recipient_event','read_booking_amendment_recipient_review','record_booking_amendment_recipient_authorization','assert_booking_amendment_recipient_receipt','read_booking_amendment_capacity_review','booking_date_amendment_plan_matches','booking_date_change_source','booking_date_change_target','read_booking_amendment_customer_preview','project_booking_offer_customer_terms','read_booking_amendment_commercial_review','assert_booking_commercial_permission_current','assert_booking_disruption_email_permission','list_booking_disruption_email_contacts','preview_booking_disruption_email','booking_disruption_email_source','queue_booking_disruption_email','read_booking_date_amendment_preparation','guard_booking_amendment_preparation_purpose','get_booking_draft_offer_reference','save_booking_offer_revision','issue_booking_offer','get_booking_offer','resolve_booking_offer_capability','get_public_booking_offer_with_capability','decide_booking_offer_with_capability','get_booking_offer_approval_status','decide_booking_offer_approval','queue_booking_offer_email_delivery','confirm_booking_from_offer']);
  const selected=functions.filter(fn=>owners.has(fn.name));
  const missing=[...owners].filter(name=>!selected.some(fn=>fn.name===name));
  const report={purpose:'Read-only canonical commercial owner inventory; not amendment activation or acceptance proof.',repositoryMigrationTail:migrations.at(-1),missingOwners:missing,routines:selected.map(fn=>({...describe(fn),transformationSourceCandidates:transformations.get(fn.name)??[],qualifiedCalleeCandidates:[...callNames.get(fn.oid)].filter(name=>name!==fn.name&&functions.some(callee=>callee.name===name)).sort()})),limits:['Names identify existing owners, not an exhaustive dependency graph.','Body-byte source matches do not verify applied ledger, signatures, ACLs or ALTER metadata.','Transformation candidates identify textual function-definition/signature references, not reconstructed or verified final bodies.','Inspect helpers, triggers, foreign keys, API orchestration and current business evidence before changes. No application records are read.']};
  await client.query('ROLLBACK');
  if(args.includes('--json'))process.stdout.write(JSON.stringify(report,null,2)+'\n');
  else{
   console.log('Booking amendment commercial owners — catalog only, no application rows');
   console.log('Repository migration tail (not an applied-ledger claim): '+report.repositoryMigrationTail);
   for(const fn of report.routines){
    console.log('  '+fn.name+'('+fn.arguments+') — '+(fn.bodyMatchedSourceCandidates.length?fn.bodyMatchedSourceCandidates.map(source=>source.file+':'+source.line).join(', '):'unmapped body; inspect source'));
    if(fn.transformationSourceCandidates.length)console.log('    Transformation candidates (not body proof): '+fn.transformationSourceCandidates.map(source=>source.file+':'+source.line).join(', '));
   }
   console.log('Missing owners: '+(missing.join(', ')||'none'));
   for(const limit of report.limits)console.log('Limit: '+limit);
  }
 }else{
 const triggers=(await client.query("SELECT t.tgname name,t.tgrelid::regclass::text relation,t.tgfoid::text function_oid,t.tgenabled enabled FROM pg_trigger t JOIN pg_class r ON r.oid=t.tgrelid JOIN pg_namespace n ON n.oid=r.relnamespace WHERE n.nspname='eogp' AND NOT t.tgisinternal ORDER BY r.relname,t.tgname")).rows.filter(t=>closure.has(t.function_oid));
 const bindings=(await client.query("SELECT conrelid::regclass::text relation,conname name,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE contype='f' AND (conrelid='eogp.booking_confirmed_snapshots'::regclass OR confrelid='eogp.booking_confirmed_snapshots'::regclass) ORDER BY conrelid::regclass::text,conname")).rows;
 const exclusions=(await client.query("SELECT conrelid::regclass::text relation,conname name,condeferrable deferrable,condeferred initially_deferred,pg_get_constraintdef(oid) definition FROM pg_constraint WHERE contype='x' AND connamespace='eogp'::regnamespace ORDER BY conrelid::regclass::text,conname")).rows;
 const tables=['booking_resource_lines','booking_party_contacts','venue_space_time_blocks','resource_reservations','external_action_capabilities'];
 const related=Object.fromEntries(tables.map(table=>[table,functions.filter(fn=>fn.definition.includes('eogp.'+table)).map(fn=>({name:fn.name,arguments:fn.arguments,bodyMatchedSourceCandidates:bodySources(fn)}))]));
 const report={purpose:'Read-only engineering inventory. Textual references are candidates, not a complete dependency or acceptance proof.',limits:['Qualified textual references can include comments and omit unqualified/dynamic SQL.','Migration body bytes are matched to catalog prosrc; review overloads, drops, quoted syntax and ALTER FUNCTION metadata separately.','Follow trigger/FK effects and application orchestration separately. No live application records are read.'],repositoryMigrationTail:migrations.at(-1),initialSnapshotConsumers:initial.map(describe),qualifiedCallerCandidates:functions.filter(fn=>closure.has(fn.oid)).map(fn=>({...describe(fn),distance:closure.get(fn.oid)})),triggerBindings:triggers,snapshotForeignKeys:bindings,reservationExclusions:exclusions,relatedTableConsumers:related};
 await client.query('ROLLBACK');
 if(args.includes('--json'))process.stdout.write(JSON.stringify(report,null,2)+'\n');
 else{
  console.log('Booking amendment context — catalog only, no application rows');
  console.log('Repository migration tail (not an applied-ledger claim): '+report.repositoryMigrationTail);
  console.log('Initial snapshot consumers ('+initial.length+'):');
  for(const fn of report.initialSnapshotConsumers)console.log('  '+fn.name+' — '+(fn.bodyMatchedSourceCandidates.length?fn.bodyMatchedSourceCandidates.map(source=>source.file+':'+source.line).join(', '):'unmapped body; inspect source'));
  console.log('Additional qualified caller candidates: '+report.qualifiedCallerCandidates.filter(fn=>fn.distance>0).map(fn=>fn.name).join(', '));
  for(const trigger of triggers)console.log('Trigger: '+trigger.relation+' / '+trigger.name);
  console.log('Snapshot foreign keys: '+bindings.length+' (use --json for exact bindings)');
  for(const constraint of exclusions)console.log('Exclusion: '+constraint.relation+' / '+constraint.name+' / deferrable='+constraint.deferrable);
  console.log('Related table consumer counts: '+tables.map(table=>table+'='+related[table].length).join(', '));
  console.log('Limits: textual candidates can include comments and omit unqualified/dynamic calls. Source candidates match body bytes, not applied ledger or ALTER metadata. Review overloads, triggers, FKs and application orchestration separately; this is not acceptance evidence.');
 }
 }
}catch(error){await client.query('ROLLBACK').catch(()=>{});console.error('Booking amendment catalog inventory failed ('+(typeof error?.code==='string'?error.code:'INVENTORY_UNAVAILABLE')+'). No application data or connection details were printed.');process.exitCode=1;}finally{await client.end();}
