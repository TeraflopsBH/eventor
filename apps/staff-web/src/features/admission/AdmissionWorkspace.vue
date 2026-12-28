<script setup lang="ts">
import AdmissionMonitorView from './AdmissionMonitor.vue';
import {computed,nextTick,onBeforeUnmount,onMounted,reactive,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatDateTime} from '../../i18n/format';
import type {AdmissionWorkspace,AdmissionAction,AdmissionCommandDetails,AdmissionReceipt,AdmissionValidation} from '../../../../../packages/contracts/online-admission.js';
import {en,bs} from './messages';
const props=defineProps<{organizationId:string}>();
const {locale}=useI18n(),m=computed(()=>locale.value==='bs-BA'?bs:en);
const events=ref<{eventId:string;title:string;status:string}[]>([]),sessions=ref<{sessionId:string;title:string;status:string;startsAt:string;endsAt:string}[]>([]);
const eventId=ref(''),sessionId=ref(''),workspace=ref<AdmissionWorkspace|null>(null),mode=ref<'manage'|'issue'|'gate'|'monitor'>('gate');
const modes=reactive({manage:false,issue:false,gate:false});
const busy=ref(false),error=ref<keyof typeof en|''>(''),notice=ref<keyof typeof en|''>(''),receipt=ref<AdmissionReceipt|null>(null),rawPass=ref(''),scan=ref(''),review=ref<AdmissionValidation|null>(null);
const resultFocus=ref<HTMLElement|null>(null),scanInput=ref<HTMLInputElement|null>(null),revocationReason=ref('');
const monitorRef=ref<InstanceType<typeof AdmissionMonitorView>|null>(null);
const qr=ref<HTMLElement|null>(null),video=ref<HTMLVideoElement|null>(null),camera=ref(false),guestOffset=ref(0);
const assignment=reactive({member:'',purpose:'gate_operator' as 'gate_operator'|'pass_issuer',actions:[] as string[],expires:''});
const station=reactive({id:'',name:'',opens:'',closes:'',operators:[] as string[],reason:'',limit:120 as number|null,enabled:true,confirmed:false});
const device=reactive({station:'',label:'',expires:'',confirmed:false});
const pass=reactive({guest:'',purpose:'',validFrom:'',expires:'',reason:'',confirmed:false});
const gateStation=ref(''),gatePurpose=ref(''),leaseDuration=ref(900);
const history=ref<AdmissionReceipt[]>([]);
interface Pending {action:AdmissionAction;details:AdmissionCommandDetails[AdmissionAction];commandId:string;key:string}
const visibleHistory=computed(()=>mode.value==='gate'?history.value.filter(r=>r.action==='gate.arrive'||r.action==='lease.open'||r.action==='lease.end'):history.value);
const pending=ref<Pending|null>(null);
const privateInFlight=ref(false);
let generation=0,active=true,lastInteraction=performance.now(),serverClock:{time:number;started:number}|null=null,timer:ReturnType<typeof setInterval>|undefined,controls:{stop:()=>void}|null=null;
const now=()=>serverClock?serverClock.time+performance.now()-serverClock.started:Date.now();
const date=(v:string|null|undefined)=>formatDateTime(v,locale.value,workspace.value?.session.timezoneName);
const inputTime=(v:string,ceil=false)=>{const d=new Date((ceil?Math.ceil:Math.floor)(Date.parse(v)/60000)*60000),pad=(n:number)=>String(n).padStart(2,'0');return`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;};
const utc=(v:string)=>new Date(v).toISOString();
const selectedStation=computed(()=>workspace.value?.stations.find(s=>s.stationId===station.id));
const currentDevice=computed(()=>workspace.value?.devices.find(d=>d.thisDevice&&!d.revoked));
const lease=computed(()=>currentDevice.value?.ownLease??null);
const guest=computed(()=>workspace.value?.guests.find(g=>g.participationId===pass.guest));
const issuerPurposes=computed(()=>workspace.value?.ownPurposes.filter(p=>p.purpose==='pass_issuer')??[]);
const gatePurposes=computed(()=>workspace.value?.ownPurposes.filter(p=>p.purpose==='gate_operator')??[]);
const actionLabel=(action:string)=>({'purpose.assign':m.value.assign,'purpose.revoke':m.value.revoke,'station.configure':m.value.saveStation,'device.enroll':m.value.enroll,'device.revoke':m.value.revoke,'lease.open':m.value.openLease,'lease.end':m.value.endLease,'pass.issue':m.value.issuePass,'pass.replace':m.value.replacePass,'pass.revoke':m.value.revokePass,'gate.arrive':m.value.confirmArrival,issue:m.value.issueAction,revoke:m.value.revokeAction,replace:m.value.replaceAction,validate:m.value.validate,arrive:m.value.confirmArrival}[action]??m.value.recorded);
const canPass=(action:string)=>issuerPurposes.value.find(p=>p.purposeId===pass.purpose)?.actions.includes(action)===true;
const frozen=computed(()=>busy.value||pending.value!==null);
function stopCamera(){controls?.stop();controls=null;camera.value=false;const stream=video.value?.srcObject;if(stream instanceof MediaStream)stream.getTracks().forEach(t=>t.stop());if(video.value)video.value.srcObject=null;}
function clearPersonal(invalidate=true){if(invalidate){generation++;busy.value=false;}privateInFlight.value=false;receipt.value=null;stopCamera();rawPass.value='';scan.value='';review.value=null;qr.value?.replaceChildren();lastInteraction=performance.now();}
function clearPrivateView(){monitorRef.value?.clearPrivateView();clearPersonal();workspace.value=null;history.value=[];receipt.value=null;busy.value=false;}
function touch(){lastInteraction=performance.now();}
function hidden(){if(document.visibilityState==='hidden')clearPersonal();}
function failure(value:unknown){clearPersonal();error.value=value instanceof ApiError&&value.status===429?'rateLimited':value instanceof ApiError&&value.status<500?'unavailable':'unknown';if(value instanceof ApiError&&value.status<500)pending.value=null;if(value instanceof ApiError&&[401,403].includes(value.status))workspace.value=null;}
async function loadEvents(){const g=++generation;busy.value=true;try{const result=await api.admissionEvents(props.organizationId);if(active&&g===generation)events.value=result.data.events;}catch(e){if(g===generation)failure(e);}finally{if(g===generation)busy.value=false;}}
async function chooseEvent(){clearPrivateView();sessions.value=[];sessionId.value='';if(!eventId.value)return;const g=generation;busy.value=true;try{const r=await api.admissionSessions(props.organizationId,eventId.value);if(active&&g===generation)sessions.value=r.data.sessions;}catch(e){if(g===generation)failure(e);}finally{if(g===generation)busy.value=false;}}
async function reload(keepMode=true){if(!eventId.value||!sessionId.value)return;clearPersonal();error.value='';const g=generation;busy.value=true;try{
 const requestStarted=performance.now();const r=await api.admissionWorkspace(props.organizationId,eventId.value,sessionId.value,keepMode&&mode.value==='gate',guestOffset.value);
 if(!active||g!==generation)return;const serverTime=Date.parse(r.data.serverTime);if(!Number.isFinite(serverTime))throw new Error('Invalid admission clock');
 workspace.value=r.data;history.value=r.data.history??[];serverClock={time:serverTime,started:requestStarted};
 if(!keepMode){modes.manage=r.data.supervisor;modes.issue=r.data.ownPurposes.some(p=>p.purpose==='pass_issuer');modes.gate=r.data.ownPurposes.some(p=>p.purpose==='gate_operator');mode.value=modes.manage?'manage':modes.issue?'issue':'gate';}
 assignment.expires=inputTime(r.data.session.endsAt);station.opens=inputTime(r.data.session.startsAt,true);station.closes=inputTime(r.data.session.endsAt);device.expires=inputTime(r.data.session.endsAt);pass.validFrom=inputTime(r.data.session.startsAt,true);pass.expires=inputTime(r.data.session.endsAt);
 if(!pass.purpose)pass.purpose=issuerPurposes.value[0]?.purposeId??'';
 if(!gatePurpose.value)gatePurpose.value=gatePurposes.value[0]?.purposeId??'';
 if(!gateStation.value)gateStation.value=currentDevice.value?.stationId??r.data.stations[0]?.stationId??'';
 return true;
 }catch(e){if(g===generation)failure(e);return false;}finally{if(g===generation)busy.value=false;}}
async function chooseSession(){clearPrivateView();guestOffset.value=0;station.id='';pass.guest='';pass.purpose='';gatePurpose.value='';gateStation.value='';await reload(false);}
async function changeMode(value:'manage'|'issue'|'gate'|'monitor'){if(frozen.value)return;mode.value=value;await reload();}
function editStation(){const s=selectedStation.value;station.name=s?.name??'';station.opens=inputTime(s?.opensAt??workspace.value!.session.startsAt,true);station.closes=inputTime(s?.closesAt??workspace.value!.session.endsAt);station.operators=[...(s?.operatorPurposeIds??[])];station.enabled=s?.enabled??true;station.limit=s?.validationLimitPerMinute??120;station.confirmed=false;station.reason='';}
async function submit<A extends AdmissionAction>(action:A,details:AdmissionCommandDetails[A]){if(frozen.value)return;clearPersonal();pending.value={action,details,commandId:crypto.randomUUID(),key:crypto.randomUUID()};await retry();}
async function retry(){const intent=pending.value;if(!intent||!workspace.value)return;const g=generation;busy.value=true;privateInFlight.value=['pass.issue','pass.replace','gate.arrive'].includes(intent.action);error.value='';notice.value='';try{
 const response=await api.admissionCommand(props.organizationId,eventId.value,sessionId.value,intent.action,intent.details,intent.commandId,intent.key);
 if(!active||g!==generation)return;pending.value=null;history.value=[response.data,...history.value.filter(r=>r.commandId!==response.data.commandId)].slice(0,20);
 const raw=response.oneShotCredential;notice.value=response.oneShotUnavailable?'noOutput':'recorded';
 // Refresh authoritative metadata before exposing any one-shot output. A lost
 // or delayed result cannot create another pass or restore stale personal data.
 busy.value=false;const refreshedGeneration=generation+1;const refreshed=await reload();if(refreshed!==true||!active||!workspace.value||generation!==refreshedGeneration||document.visibilityState==='hidden')return;
 privateInFlight.value=false;receipt.value=response.data;
 rawPass.value=raw??'';touch();if(rawPass.value){const marker=generation;await nextTick();const {BrowserQRCodeSvgWriter}=await import('@zxing/browser');if(active&&marker===generation&&qr.value&&rawPass.value)qr.value.replaceChildren(new BrowserQRCodeSvgWriter().write(rawPass.value,256,256));}
 }catch(e){if(g===generation)failure(e);}finally{if(g===generation)busy.value=false;}}
async function assignPurpose(){await submit('purpose.assign',{membershipId:assignment.member,purpose:assignment.purpose,actions:assignment.purpose==='gate_operator'?['validate','arrive']:[...assignment.actions],expiresAt:utc(assignment.expires)});}
async function saveStation(){await submit('station.configure',{stationId:station.id||null,expectedRevision:selectedStation.value?.revision??0,name:station.name,opensAt:utc(station.opens),closesAt:utc(station.closes),operatorPurposeIds:[...station.operators],acknowledgedLeaseIds:[...(selectedStation.value?.activeLeaseIds??[])],validationLimitPerMinute:station.limit??0,reason:station.reason,enabled:station.enabled,confirmed:true});}
async function enroll(){const s=workspace.value?.stations.find(s=>s.stationId===device.station);if(!s)return;await submit('device.enroll',{stationId:s.stationId,expectedRevision:s.revision,label:device.label,expiresAt:utc(device.expires),confirmed:true});}
async function openLease(){const d=currentDevice.value;if(!d)return;await submit('lease.open',{stationId:gateStation.value,deviceId:d.deviceId,purposeId:gatePurpose.value,expectedPreviousLeaseId:d.previousLeaseId,durationSeconds:leaseDuration.value});}
async function issuePass(action:'pass.issue'|'pass.replace'|'pass.revoke'){
 const g=guest.value;if(!g)return;const common={purposeId:pass.purpose,participationId:g.participationId,reason:pass.reason,confirmed:true as const};
 if(action==='pass.revoke'&&g.activeCredentialId)await submit(action,{...common,expectedCredentialId:g.activeCredentialId});
 if(action==='pass.replace'&&g.activeCredentialId)await submit(action,{...common,expectedCredentialId:g.activeCredentialId,validFrom:utc(pass.validFrom),expiresAt:utc(pass.expires)});
 if(action==='pass.issue'&&!g.activeCredentialId)await submit(action,{...common,expectedCredentialId:null,validFrom:utc(pass.validFrom),expiresAt:utc(pass.expires)});
}
async function validate(value=scan.value){if(frozen.value||!lease.value||!value)return;clearPersonal();const g=generation;busy.value=true;privateInFlight.value=true;error.value='';try{
 const r=await api.validateAdmission(props.organizationId,eventId.value,sessionId.value,lease.value.leaseId,value,crypto.randomUUID());
 if(active&&g===generation&&document.visibilityState!=='hidden'&&performance.now()-lastInteraction<30000){privateInFlight.value=false;review.value=r.data;touch();await nextTick();if(g===generation)resultFocus.value?.focus();}
 }catch(e){if(g===generation)failure(e);}finally{if(g===generation)busy.value=false;}}
async function confirmArrival(){const r=review.value,l=lease.value;if(r?.reviewId&&l)await submit('gate.arrive',{leaseId:l.leaseId,reviewId:r.reviewId,confirmed:true});}
async function startCamera(){if(!lease.value||frozen.value)return;clearPersonal();const g=generation;try{
 const {default:decode}=await import('jsqr');await nextTick();if(!video.value||g!==generation)return;camera.value=true;
 const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'}}});
 if(!active||g!==generation){stream.getTracks().forEach(track=>track.stop());return;}
 const element=video.value,canvas=document.createElement('canvas'),context=canvas.getContext('2d',{willReadFrequently:true});
 if(!context){stream.getTracks().forEach(track=>track.stop());throw new Error('Camera canvas unavailable');}
 let stopped=false,scheduled:ReturnType<typeof setTimeout>|undefined;
 controls={stop:()=>{stopped=true;if(scheduled)clearTimeout(scheduled);stream.getTracks().forEach(track=>track.stop());canvas.width=0;canvas.height=0;}};
 element.srcObject=stream;await element.play();
 const frame=()=>{
  if(stopped||!active||g!==generation){stopCamera();return;}
  if(!stream.getVideoTracks().some(track=>track.readyState==='live')){stopCamera();error.value='cameraUnavailable';return;}
  try{
   if(element.readyState>=2&&element.videoWidth&&element.videoHeight){
    const scale=Math.min(1,720/Math.max(element.videoWidth,element.videoHeight));canvas.width=Math.max(1,Math.round(element.videoWidth*scale));canvas.height=Math.max(1,Math.round(element.videoHeight*scale));
    context.drawImage(element,0,0,canvas.width,canvas.height);const image=context.getImageData(0,0,canvas.width,canvas.height),result=decode(image.data,image.width,image.height);
    if(result?.data){stopCamera();void validate(result.data);return;}
   }
   scheduled=setTimeout(frame,150);
  }catch{stopCamera();error.value='cameraUnavailable';}
 };
 if(!active||g!==generation){stopCamera();return;}frame();
 }catch{if(g===generation){stopCamera();error.value='cameraUnavailable';}}}
async function copy(){if(rawPass.value)try{await navigator.clipboard.writeText(rawPass.value);}catch{error.value='unavailable';}}
function page(offset:number){guestOffset.value=offset;pass.guest='';void reload();}
onMounted(()=>{document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',clearPrivateView);timer=setInterval(()=>{
 const expired=!!review.value&&Date.parse(review.value.expiresAt)<=now()||!!lease.value&&Date.parse(lease.value.expiresAt)<=now();
 if(expired){clearPersonal();notice.value='localExpiry';if(currentDevice.value)currentDevice.value.ownLease=null;busy.value=false;}
 else if((privateInFlight.value||rawPass.value||review.value||scan.value||camera.value||receipt.value?.action==='gate.arrive')&&performance.now()-lastInteraction>=30000){clearPersonal();busy.value=false;}
 },250);void loadEvents();});
onBeforeUnmount(()=>{active=false;clearPrivateView();if(timer)clearInterval(timer);document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',clearPrivateView);});
defineExpose({clearPrivateView});
</script>

<template>
<section class="admission" aria-labelledby="admission-title" @pointerdown="touch" @keydown="touch" :aria-busy="busy">
 <h2 id="admission-title">{{m.title}}</h2><p>{{m.context}}</p>
 <div class="fields"><label>{{m.event}}<select :aria-label="m.event" v-model="eventId" @change="chooseEvent" :disabled="frozen"><option value="">{{m.choose}}</option><option v-for="e in events" :key="e.eventId" :value="e.eventId">{{e.title}} · {{e.status}}</option></select></label>
 <label>{{m.session}}<select :aria-label="m.session" v-model="sessionId" @change="chooseSession" :disabled="frozen||!eventId"><option value="">{{m.choose}}</option><option v-for="s in sessions" :key="s.sessionId" :value="s.sessionId">{{s.title}}</option></select></label>
 <button @click="reload()" :disabled="busy||!sessionId">{{m.reload}}</button></div>
 <p v-if="error" role="alert">{{error?m[error]:''}}</p><p v-if="notice" role="status">{{notice?m[notice]:''}}</p>
 <div v-if="pending" role="alert"><p>{{m.unknown}}</p><button @click="retry" :disabled="busy">{{m.retry}}</button></div>
 <p v-if="busy" role="status">{{m.working}}</p>
 <template v-if="workspace">
 <p>{{workspace.session.title}} · {{date(workspace.session.startsAt)}} – {{date(workspace.session.endsAt)}} · {{workspace.session.timezoneName}}</p>
 <nav :aria-label="m.purpose"><button v-if="modes.manage" @click="changeMode('manage')" :aria-pressed="mode==='manage'" :disabled="frozen">{{m.manage}}</button><button v-if="modes.manage" @click="changeMode('monitor')" :aria-pressed="mode==='monitor'" :disabled="frozen">{{m.monitor}}</button><button v-if="modes.issue" @click="changeMode('issue')" :aria-pressed="mode==='issue'" :disabled="frozen">{{m.issue}}</button><button v-if="modes.gate" @click="changeMode('gate')" :aria-pressed="mode==='gate'" :disabled="frozen">{{m.gate}}</button></nav>
 <AdmissionMonitorView v-if="mode==='monitor'&&workspace.supervisor" ref="monitorRef" :key="organizationId+eventId+sessionId" :organization-id="organizationId" :event-id="eventId" :session-id="sessionId" />
 <div v-if="mode==='manage'&&workspace.supervisor">
 <label>{{m.revokeReason}}<textarea v-model="revocationReason" minlength="2" maxlength="2000" /></label>
 <form @submit.prevent="assignPurpose"><fieldset :disabled="frozen"><legend>{{m.assign}}</legend><div class="fields">
 <label>{{m.member}}<select :aria-label="m.member" v-model="assignment.member" required><option value="">{{m.choose}}</option><option v-for="a in workspace.members" :key="a.membershipId" :value="a.membershipId">{{a.name}}</option></select></label>
 <label>{{m.purpose}}<select :aria-label="m.purpose" v-model="assignment.purpose"><option value="gate_operator">{{m.operator}}</option><option value="pass_issuer" :disabled="!workspace.canAssignIssuer||!workspace.members.find(a=>a.membershipId===assignment.member)?.canIssue">{{m.issuer}}</option></select></label>
 <label>{{m.expiry}}<input v-model="assignment.expires" type="datetime-local" required /></label></div>
 <fieldset v-if="assignment.purpose==='pass_issuer'"><legend>{{m.actions}}</legend><label v-for="action in ['issue','revoke','replace']" :key="action" class="check"><input v-model="assignment.actions" type="checkbox" :value="action" />{{action==='issue'?m.issueAction:action==='replace'?m.replaceAction:m.revokeAction}}</label></fieldset>
 <p>{{m.localTime}}</p><p>{{date(assignment.expires?utc(assignment.expires):null)}}</p><button type="submit" :disabled="assignment.purpose==='pass_issuer'&&!assignment.actions.length">{{m.assign}}</button></fieldset></form>
 <ul><li v-for="p in workspace.purposes" :key="p.purposeId">{{p.name}} · {{p.purpose==='pass_issuer'?m.issuer:m.operator}} · {{date(p.expiresAt)}} · {{p.revoked?m.revoked:m.active}} <button v-if="!p.revoked" @click="submit('purpose.revoke',{purposeId:p.purposeId,reason:revocationReason})" :disabled="frozen||revocationReason.trim().length<2">{{m.revoke}}</button></li></ul>
 <form @submit.prevent="saveStation"><fieldset :disabled="frozen"><legend>{{m.saveStation}}</legend><div class="fields"><label>{{m.station}}<select :aria-label="m.station" v-model="station.id" @change="editStation"><option value="">{{m.newStation}}</option><option v-for="s in workspace.stations" :key="s.stationId" :value="s.stationId">{{s.name}} · {{s.enabled?m.active:m.disabled}}</option></select></label><label>{{m.name}}<input v-model="station.name" required minlength="2" maxlength="120" /></label><label>{{m.opens}}<input v-model="station.opens" type="datetime-local" required /></label><label>{{m.closes}}<input v-model="station.closes" type="datetime-local" required /></label></div>
 <p>{{m.localTime}}</p><p>{{date(station.opens?utc(station.opens):null)}} – {{date(station.closes?utc(station.closes):null)}}</p><fieldset><legend>{{m.assignments}}</legend><label v-for="p in workspace.purposes.filter(p=>p.purpose==='gate_operator'&&!p.revoked)" :key="p.purposeId" class="check"><input v-model="station.operators" type="checkbox" :value="p.purposeId" />{{p.name}} · {{date(p.expiresAt)}}</label></fieldset>
 <label>{{m.scanLimit}}<input v-model.number="station.limit" type="number" min="1" max="2147483647" step="1" required /></label><p>{{m.noScanDefault}}</p>
 <label>{{m.reason}}<textarea v-model="station.reason" required minlength="2" maxlength="2000" /></label><label class="check"><input v-model="station.enabled" type="checkbox" />{{m.enabled}}</label><p>{{m.affected}}: {{selectedStation?.activeLeaseIds.length??0}}</p><label class="check"><input v-model="station.confirmed" type="checkbox" required />{{m.confirm}}</label><button :disabled="!station.confirmed">{{m.saveStation}}</button></fieldset></form>
 <form @submit.prevent="enroll"><fieldset :disabled="frozen"><legend>{{m.enroll}}</legend><p>{{m.deviceHelp}}</p><div class="fields"><label>{{m.station}}<select :aria-label="m.station" v-model="device.station" required><option value="">{{m.choose}}</option><option v-for="s in workspace.stations.filter(s=>s.enabled)" :key="s.stationId" :value="s.stationId">{{s.name}}</option></select></label><label>{{m.deviceName}}<input v-model="device.label" minlength="2" maxlength="120" required /></label><label>{{m.expiry}}<input v-model="device.expires" type="datetime-local" required /></label></div><label class="check"><input v-model="device.confirmed" type="checkbox" required />{{m.confirm}}</label><button :disabled="!device.confirmed">{{m.enroll}}</button></fieldset></form>
 <ul><li v-for="d in workspace.devices" :key="d.deviceId">{{d.label}} · {{date(d.expiresAt)}} · {{d.revoked?m.revoked:d.thisDevice?m.thisDevice:m.active}} <button v-if="!d.revoked" @click="submit('device.revoke',{deviceId:d.deviceId,reason:revocationReason,confirmed:true})" :disabled="frozen||revocationReason.trim().length<2">{{m.revoke}}</button></li></ul>
 </div>
 <div v-if="mode==='issue'">
 <p v-if="!issuerPurposes.length">{{m.noAuthority}}</p>
 <form v-else @submit.prevent="issuePass(guest?.activeCredentialId?'pass.replace':'pass.issue')"><fieldset :disabled="frozen"><legend>{{m.issue}}</legend><div class="fields"><label>{{m.purpose}}<select :aria-label="m.purpose" v-model="pass.purpose" required><option v-for="p in issuerPurposes" :key="p.purposeId" :value="p.purposeId">{{m.issuer}} · {{p.actions.map(actionLabel).join(', ')}} · {{date(p.expiresAt)}}</option></select></label><label>{{m.guest}}<select :aria-label="m.guest" v-model="pass.guest" @change="clearPersonal();pass.confirmed=false" required><option value="">{{m.choose}}</option><option v-for="g in workspace.guests" :key="g.participationId" :value="g.participationId">{{g.name??m.guest}} · {{g.status}}</option></select></label><label>{{m.validFrom}}<input v-model="pass.validFrom" type="datetime-local" required /></label><label>{{m.validUntil}}<input v-model="pass.expires" type="datetime-local" required /></label></div>
 <p>{{m.localTime}}</p><p v-if="guest&&!guest.supportedCredential" role="alert">{{m.blockedCredential}}</p><label>{{m.reason}}<textarea v-model="pass.reason" required minlength="2" maxlength="2000" /></label><label class="check"><input v-model="pass.confirmed" type="checkbox" required />{{m.confirm}}</label>
 <button v-if="!guest?.activeCredentialId" :disabled="!pass.confirmed||!guest||guest.status!=='eligible'||!canPass('issue')">{{m.issuePass}}</button><button v-else :disabled="!pass.confirmed||!guest.supportedCredential||guest.status!=='eligible'||!canPass('replace')">{{m.replacePass}}</button><button v-if="guest?.activeCredentialId" type="button" @click="issuePass('pass.revoke')" :disabled="!pass.confirmed||!guest.supportedCredential||!canPass('revoke')||pass.reason.trim().length<2">{{m.revokePass}}</button></fieldset></form>
 <button v-if="guestOffset>0" @click="page(Math.max(0,guestOffset-100))" :disabled="frozen">{{m.previous}}</button><button v-if="workspace.nextGuestOffset!==null" @click="page(workspace.nextGuestOffset)" :disabled="frozen">{{m.next}}</button>
 <aside v-if="rawPass" class="pass-output"><p>{{m.oneShot}}</p><div ref="qr" role="img" :aria-label="m.qr"></div><label>{{m.credential}}<textarea :value="rawPass" readonly autocomplete="off" spellcheck="false" /></label><button @click="copy">{{m.copy}}</button><button @click="clearPersonal()">{{m.clear}}</button></aside>
 </div>
 <div v-if="mode==='gate'">
 <p>{{m.privacy}}</p><p>{{m.noDestination}}</p><p v-if="!gatePurposes.length">{{m.noAuthority}}</p>
 <div class="fields"><label>{{m.station}}<select :aria-label="m.station" v-model="gateStation" :disabled="frozen"><option value="">{{m.choose}}</option><option v-for="s in workspace.stations" :key="s.stationId" :value="s.stationId">{{s.name}}</option></select></label><label>{{m.purpose}}<select :aria-label="m.purpose" v-model="gatePurpose" :disabled="frozen"><option v-for="p in gatePurposes" :key="p.purposeId" :value="p.purposeId">{{m.operator}} · {{date(p.expiresAt)}}</option></select></label></div>
 <label>{{m.lease}}<select :aria-label="m.lease" v-model.number="leaseDuration" :disabled="frozen"><option :value="300">5 min</option><option :value="600">10 min</option><option :value="900">15 min</option></select></label>
 <p v-if="!currentDevice">{{m.unassigned}}</p><p v-else>{{m.thisDevice}}: {{currentDevice.label}}</p><button @click="openLease" :disabled="frozen||!currentDevice||currentDevice.stationId!==gateStation||!gatePurpose">{{m.openLease}}</button>
 <p v-if="lease">{{m.lease}} · {{date(lease.expiresAt)}} <button @click="submit('lease.end',{leaseId:lease.leaseId})" :disabled="frozen">{{m.endLease}}</button></p>
 <form @submit.prevent="validate()"><label>{{m.credential}}<input ref="scanInput" v-model="scan" maxlength="256" autocomplete="off" spellcheck="false" :disabled="frozen||!lease" /></label><button :disabled="frozen||!lease||!scan">{{m.validate}}</button></form>
 <button @click="startCamera" :disabled="frozen||!lease||camera">{{m.camera}}</button><button v-if="camera" @click="stopCamera">{{m.stopCamera}}</button><video ref="video" v-show="camera" playsinline muted :aria-label="m.camera"></video>
 <article v-if="review" role="status"><h3 ref="resultFocus" tabindex="-1">{{review.outcome==='ready'?m.ready:review.outcome==='duplicate'?m.duplicate:m.invalid}}</h3><p v-if="review.guestName">{{review.guestName}}</p><p v-if="review.firstArrivedAt">{{date(review.firstArrivedAt)}}</p><button v-if="review.outcome==='ready'" @click="confirmArrival" :disabled="frozen">{{m.confirmArrival}}</button><button @click="clearPersonal()">{{m.clear}}</button></article>
 <p v-if="receipt?.action==='gate.arrive'" role="status">{{receipt.disposition==='accepted'?m.accepted:m.duplicate}} · {{date(receipt.firstArrivedAt)}}</p>
 </div>
 <details v-if="visibleHistory.length"><summary>{{m.history}}</summary><ul><li v-for="r in visibleHistory" :key="r.commandId">{{actionLabel(r.action)}} · {{date(r.recordedAt)}} · {{r.disposition==='accepted'?m.accepted:r.disposition==='duplicate'?m.duplicate:''}}</li></ul></details>
 </template>
</section>
</template>
<style scoped>
.admission{max-width:74rem}.fields{display:flex;gap:1rem;align-items:end;flex-wrap:wrap}.fields>label{flex:1 1 15rem}label:not(.check){display:grid;gap:.35rem;margin:.6rem 0}.check{display:flex;gap:.6rem;align-items:center;margin:.5rem 0}fieldset{margin:1rem 0;padding:1rem;border:1px solid #b6c3d1;border-radius:.5rem;min-width:0}input,select,textarea,button{max-width:100%;min-height:2.75rem;font:inherit}textarea{min-height:5rem}button{margin:.25rem;padding:.5rem .8rem}video{display:block;max-width:100%;width:32rem}nav{display:flex;flex-wrap:wrap;gap:.4rem}nav button[aria-pressed=true]{font-weight:bold;outline:2px solid currentColor}.pass-output{border:2px solid #375b81;padding:1rem;overflow-wrap:anywhere}.pass-output textarea{min-height:6rem}h3{font-size:1.3rem}[role=alert]{color:#932520}article{padding:1rem;border:2px solid currentColor}li{margin:.6rem 0}svg{max-width:100%;height:auto}@media(max-width:440px){fieldset{padding:.6rem}.fields{gap:.3rem}.fields>label{flex-basis:100%}button{white-space:normal}h2{font-size:1.45rem}}
</style>
