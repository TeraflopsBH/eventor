<script setup lang="ts">
import {computed,onBeforeUnmount,onMounted,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError} from '../../api';
import {formatDateTime} from '../../i18n/format';
import type {AdmissionMonitor} from '../../../../../packages/contracts/online-admission.js';
const props=defineProps<{organizationId:string;eventId:string;sessionId:string}>();
const {locale}=useI18n();
const en={unavailableCount:'Unavailable',correctionHistory:'This session contains historical corrections. An effective arrival total is withheld until their meaning is supported; the original history is preserved.',title:'Live admission monitor',help:'Recorded arrivals are distinct from RSVP, current eligibility, occupancy and safe capacity. Eligibility uses the current event roster; arrivals and attempts use the selected session. Counts describe guest participation records, not inferred unique people.',everArrived:'Guest records with an arrival',eligible:'Currently eligible guest records',duplicateValidations:'Duplicate validations',duplicateAttempts:'Duplicate arrival confirmations',invalidAttempts:'Invalid attempts',rejectedAttempts:'Other rejected attempts',otherAttendanceRecords:'Other historical attendance entries',asOf:'Snapshot as of',live:'Connected; arrivals invalidate this snapshot. Attempt counts refresh every 10 seconds.',polling:'Live stream unavailable. Verified snapshots refresh every 10 seconds.',loading:'Loading current authorized snapshot…',disconnected:'Disconnected. Counts are hidden until a new snapshot is verified.',unavailable:'This monitor is unavailable in the current context. Check current supervision authority and event modules.',refresh:'Reload and reconnect',gates:'Recorded gates',none:'No reviewed gates recorded for this session.',enabled:'Enabled configuration',disabled:'Disabled configuration',window:'Reviewed window',devices:'Recorded unexpired registrations',leases:'Recorded unexpired lease windows',recorded:'Registration and lease windows do not prove connectivity, current authority, operator presence or hardware health.',truncated:'Only the first 100 recorded gates are shown.',definition:'Arrivals count distinct participation records with an arrived/manual-arrival fact, including preserved historical records. They are not a current-presence count. Other attendance entries remain separate. Validation and confirmation counters can describe the same encounter.'};
const bs:typeof en={unavailableCount:'Nije dostupno',correctionHistory:'Ova sesija sadrži historijske ispravke. Ukupan broj dolazaka se ne prikazuje dok njihovo značenje ne bude podržano; izvorna historija ostaje sačuvana.',title:'Praćenje dolazaka uživo',help:'Evidentirani dolasci su odvojeni od RSVP-a, trenutne podobnosti, prisutnosti i sigurnog kapaciteta. Podobnost se odnosi na trenutni spisak događaja; dolasci i pokušaji na odabranu sesiju. Brojevi opisuju zapise učešća gostiju, ne pretpostavljeni broj jedinstvenih osoba.',everArrived:'Zapisi gostiju s dolaskom',eligible:'Trenutno podobni zapisi gostiju',duplicateValidations:'Ponovljene provjere',duplicateAttempts:'Ponovljene potvrde dolaska',invalidAttempts:'Nevažeći pokušaji',rejectedAttempts:'Ostali odbijeni pokušaji',otherAttendanceRecords:'Ostali historijski zapisi prisustva',asOf:'Stanje na',live:'Veza je aktivna; dolasci pokreću osvježavanje. Brojevi pokušaja se osvježavaju svakih 10 sekundi.',polling:'Veza uživo nije dostupna. Provjerena stanja se osvježavaju svakih 10 sekundi.',loading:'Učitavanje trenutnog ovlaštenog stanja…',disconnected:'Veza je prekinuta. Brojevi su skriveni do provjere novog stanja.',unavailable:'Praćenje nije dostupno u trenutnom kontekstu. Provjerite ovlaštenja nadzora i module događaja.',refresh:'Učitaj i ponovo poveži',gates:'Evidentirani ulazi',none:'Za ovu sesiju nema pregledanih konfiguracija ulaza.',enabled:'Omogućena konfiguracija',disabled:'Onemogućena konfiguracija',window:'Pregledani vremenski okvir',devices:'Evidentirane registracije koje nisu istekle',leases:'Evidentirani vremenski okviri radnih veza koji nisu istekli',recorded:'Registracija i vremenski okvir radne veze ne dokazuju povezanost, trenutno ovlaštenje, prisutnost osoblja ili ispravnost opreme.',truncated:'Prikazano je prvih 100 evidentiranih ulaza.',definition:'Dolasci broje različite zapise učešća s evidentiranim dolaskom ili ručnim dolaskom, uključujući sačuvane historijske zapise. To nije broj trenutno prisutnih. Ostali zapisi prisustva ostaju odvojeni. Brojevi provjera i potvrda mogu opisivati isti susret.'};
const m=computed(()=>locale.value==='bs-BA'?bs:en),model=ref<AdmissionMonitor|null>(null),status=ref<'loading'|'live'|'polling'|'disconnected'|'unavailable'>('loading');
const metrics=['everArrived','eligible','duplicateValidations','duplicateAttempts','invalidAttempts','rejectedAttempts','otherAttendanceRecords'] as const;
let fetchControl:AbortController|null=null,freshness:ReturnType<typeof setTimeout>|undefined;
let active=true,generation=0,source:EventSource|null=null,inFlight:symbol|null=null,again=false,fallback=false,denied=false,timer:ReturnType<typeof setInterval>|undefined;
const date=(v:string)=>formatDateTime(v,locale.value,model.value?.session.timezoneName);
const visible=()=>document.visibilityState!=='hidden';
function close(){source?.close();source=null;}
function clear(){generation++;fetchControl?.abort();fetchControl=null;if(freshness)clearTimeout(freshness);close();inFlight=null;again=false;model.value=null;}
function clearPrivateView(){clear();active=false;if(timer)clearInterval(timer);}
function connect(cursor:string){if(!active||source||fallback||denied||!visible())return;
 const url=api.admissionMonitorStream(props.organizationId,props.eventId,props.sessionId,cursor);
 if(new URL(url,window.location.href).origin!==window.location.origin){fallback=true;status.value='polling';return;}
 let s:EventSource;try{s=new EventSource(url,{withCredentials:true});}catch{fallback=true;status.value='polling';return;}const g=generation;source=s;
 const current=()=>active&&g===generation&&source===s&&visible();
 s.addEventListener('ready',()=>{if(current())status.value='live';});
 s.addEventListener('invalidate',event=>{if(!current())return;try{const data=JSON.parse((event as MessageEvent).data);if(typeof data.cursor!=='string'||!/^\d{1,19}$/.test(data.cursor))throw Error();status.value='live';void refresh();}catch{fallback=true;clear();status.value='disconnected';}});
 s.addEventListener('renew',()=>{if(!current())return;clear();status.value='loading';void refresh();});
 s.addEventListener('unavailable',event=>{if(!current())return;let retryable=false;try{retryable=JSON.parse((event as MessageEvent).data).retryable===true;}catch{/* A malformed denial stays closed. */}clear();denied=!retryable;fallback=retryable;status.value=retryable?'disconnected':'unavailable';});
 s.onerror=()=>{if(!current())return;fallback=true;clear();status.value='disconnected';};
}
async function refresh(){if(!active||denied||!visible())return;if(inFlight){again=true;return;}
 const marker=Symbol(),g=generation,started=performance.now(),control=new AbortController();fetchControl=control;inFlight=marker;const deadline=setTimeout(()=>control.abort(),15000);
 try{const r=await api.admissionMonitor(props.organizationId,props.eventId,props.sessionId,control.signal);if(!active||g!==generation||!visible())return;
  if(!Number.isFinite(Date.parse(r.data.asOf)))throw Error('Invalid monitor clock');
  if(freshness)clearTimeout(freshness);freshness=setTimeout(()=>{if(active&&g===generation){fallback=true;clear();status.value='disconnected';}},Math.max(1,started+30000-performance.now()));
  model.value=r.data;status.value=fallback?'polling':source?'live':'loading';connect(r.data.cursor);
 }catch(e){if(active&&g===generation){clear();denied=e instanceof ApiError&&[401,403,409].includes(e.status);fallback=!denied;status.value=denied?'unavailable':'disconnected';}}
 finally{clearTimeout(deadline);if(fetchControl===control)fetchControl=null;if(inFlight===marker){inFlight=null;if(again){again=false;void refresh();}}}
}
function retry(){if(!active)return;clear();denied=false;fallback=false;status.value='loading';void refresh();}
function visibility(){if(!visible()){clear();status.value='disconnected';}else void refresh();}
onMounted(()=>{document.addEventListener('visibilitychange',visibility);timer=setInterval(()=>void refresh(),10000);void refresh();});
onBeforeUnmount(()=>{clearPrivateView();document.removeEventListener('visibilitychange',visibility);});
defineExpose({clearPrivateView});
</script>
<template>
<section class="admission-monitor" aria-labelledby="admission-monitor-title">
 <h3 id="admission-monitor-title">{{m.title}}</h3><p>{{m.help}}</p>
 <p role="status">{{m[status]}}</p><button @click="retry">{{m.refresh}}</button>
 <template v-if="model">
  <p>{{m.asOf}} <time :datetime="model.asOf">{{date(model.asOf)}}</time> · {{model.session.timezoneName}}</p>
  <p v-if="!model.arrivalTotalAvailable" role="alert">{{m.correctionHistory}}</p>
  <dl class="metrics"><div v-for="key in metrics" :key="key"><dt>{{m[key]}}</dt><dd :data-metric="key">{{model.counts[key]?.toLocaleString(locale)??m.unavailableCount}}</dd></div></dl>
  <p>{{m.definition}}</p><h4>{{m.gates}}</h4><p>{{m.recorded}}</p>
  <p v-if="!model.stations.length">{{m.none}}</p><p v-if="model.stationsTruncated" role="status">{{m.truncated}}</p>
  <ul class="gates"><li v-for="s in model.stations" :key="s.stationId"><h5>{{s.name}}</h5><p>{{s.enabled?m.enabled:m.disabled}}</p><dl><dt>{{m.window}}</dt><dd>{{date(s.opensAt)}} – {{date(s.closesAt)}}</dd><dt>{{m.devices}}</dt><dd>{{s.recordedDevices.toLocaleString(locale)}}</dd><dt>{{m.leases}}</dt><dd>{{s.recordedLeaseWindows.toLocaleString(locale)}}</dd></dl></li></ul>
 </template>
</section>
</template>
<style scoped>
.admission-monitor{min-width:0;overflow-wrap:anywhere}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr));gap:1rem}.metrics>div,.gates>li{border:1px solid #a8b6c5;border-radius:.5rem;padding:1rem}.metrics dd{font-size:1.8rem;margin:.4rem 0 0;font-weight:700}.gates{list-style:none;padding:0;display:grid;gap:1rem}.gates h5{font-size:1rem;margin:0}.gates dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:.5rem}.gates dd{margin:0}
</style>
