<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type VenueLayoutDraft,type VenueCapacityDocument,type VenueCapacityWorkspace,type VenueCapacityReview,type VenueCapacityConfirmBody,type VenueCapacityReceipt} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
const props=defineProps<{organizationId:string;layout:VenueLayoutDraft;timezone?:string|undefined}>();
const emit=defineEmits<{accessLost:[message:string]}>();const {t,locale}=useI18n();
const workspace=ref<VenueCapacityWorkspace|null>(null),busy=ref(false),error=ref(''),notice=ref(''),editing=ref(false),offset=ref(0);
const overall=ref(''),source=ref(''),overlap=ref(''),addId=ref('');
type Row={objectId:string;capacity:string;includedInObjectId:string|null};const limits=ref<Row[]>([]),seed=ref('');
const review=ref<VenueCapacityReview|null>(null),acknowledged=ref(false),originalReceipt=ref<VenueCapacityReceipt|null>(null),reviewHeading=ref<HTMLElement|null>(null);
type Pending={body:VenueCapacityConfirmBody;key:string};const pending=ref<Pending|null>(null);
let active=true,generation=0;
const clone=<T,>(value:T):T=>JSON.parse(JSON.stringify(value)) as T;
const signature=()=>JSON.stringify([overall.value,source.value,overlap.value,limits.value]);
const dirty=computed(()=>editing.value&&signature()!==seed.value);
const frozen=computed(()=>busy.value||pending.value!==null);
const canManage=computed(()=>!!workspace.value?.canManage&&props.layout.canManage);
const eligible=computed(()=>props.layout.document.objects.filter(o=>['region','row','row_segment','table','seat','floor_position','capacity_pool'].includes(o.kind)));
const candidates=computed(()=>eligible.value.filter(o=>!limits.value.some(row=>row.objectId===o.id)));
const objectName=(id:string)=>{const o=props.layout.document.objects.find(o=>o.id===id);return o?`${o.label}${o.number?' / '+o.number:''} (${t('nativeVenue.kinds.'+o.kind)})`:t('venueCapacity.unavailableObject');};
const date=(value:string)=>formatDateTime(value,locale.value,props.timezone);
const selectedIsHistorical=computed(()=>!!workspace.value?.selected&&workspace.value.selected.confirmationId!==workspace.value.currentConfirmationId);
const scope=()=>({organization:props.organizationId,revision:props.layout.revisionId,generation:++generation});
type Scope=ReturnType<typeof scope>;
const current=(s:Scope)=>active&&s.organization===props.organizationId&&s.revision===props.layout.revisionId&&s.generation===generation;
function clear():void{generation++;workspace.value=null;editing.value=false;overall.value='';source.value='';overlap.value='';limits.value=[];addId.value='';review.value=null;acknowledged.value=false;pending.value=null;originalReceipt.value=null;error.value='';notice.value='';busy.value=false;seed.value=signature();}
function requestLeave():boolean{return !(dirty.value||pending.value)||window.confirm(t(pending.value?'venueCapacity.leaveUncertain':'venueCapacity.leave'));}
defineExpose({requestLeave});
async function perform(operation:(s:Scope)=>Promise<void>):Promise<void>{
 if(busy.value)return;const s=scope();busy.value=true;error.value='';notice.value='';
 try{await operation(s);}catch(failure){
  if(!current(s))return;
  const message=failure instanceof ApiError?(failure.code.startsWith('VENUE_CAPACITY_')?t('venueCapacity.errors.'+failure.code):formatApiError(failure,t)):t('venueCapacity.failed');
  if(failure instanceof ApiError&&[401,403,404,410].includes(failure.status)){clear();emit('accessLost',message);return;}
  if(failure instanceof ApiError&&failure.status>=400&&failure.status<500){pending.value=null;review.value=null;acknowledged.value=false;}
  error.value=message;
 }finally{if(current(s))busy.value=false;}
}
async function read(s:Scope,confirmationId?:string,page=offset.value):Promise<void>{
 const result=await api.getVenueCapacity(s.organization,s.revision,confirmationId,page);if(!current(s))return;
 workspace.value=result.data;offset.value=page;editing.value=false;review.value=null;acknowledged.value=false;
 overall.value='';source.value='';overlap.value='';limits.value=[];addId.value='';seed.value=signature();
}
async function load(confirmationId?:string,page=offset.value):Promise<void>{if(pending.value||!requestLeave())return;await perform(s=>read(s,confirmationId,page));}
function prepare():void{
 if(!canManage.value||frozen.value||!requestLeave())return;
 const doc=workspace.value?.selected?.document;
 overall.value=doc?String(doc.overallCapacity):'';source.value=doc?.sourceReference??'';overlap.value=doc?.overlapTreatment??'';
 limits.value=doc?doc.limits.map(row=>({...row,capacity:String(row.capacity)})):[];review.value=null;acknowledged.value=false;editing.value=true;seed.value=signature();notice.value='';
}
function addLimit():void{if(!addId.value||frozen.value||!canManage.value||!candidates.value.some(o=>o.id===addId.value))return;limits.value.push({objectId:addId.value,capacity:'',includedInObjectId:null});addId.value='';}
function removeLimit(id:string):void{if(frozen.value||!canManage.value)return;limits.value=limits.value.filter(row=>row.objectId!==id);for(const row of limits.value)if(row.includedInObjectId===id)row.includedInObjectId=null;}
function inputDocument():VenueCapacityDocument|null{
 const count=(value:string)=>/^\d+$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)<=1_000_000?Number(value):null;
 const total=count(overall.value);if(total===null||source.value.trim().length<2||overlap.value.trim().length<2||limits.value.some(row=>count(row.capacity)===null)){error.value=t('venueCapacity.invalid');return null;}
 return {schemaVersion:1,overallCapacity:total,sourceReference:source.value,overlapTreatment:overlap.value,limits:limits.value.map(row=>({objectId:row.objectId,capacity:Number(row.capacity),includedInObjectId:row.includedInObjectId}))};
}
async function reviewInput():Promise<void>{
 if(!canManage.value||frozen.value||!editing.value)return;const document=inputDocument();if(!document)return;
 const body={expectedConfirmationId:workspace.value?.currentConfirmationId??null,document};
 await perform(async s=>{const result=await api.reviewVenueCapacity(s.organization,s.revision,body);if(!current(s))return;review.value=result.data;acknowledged.value=false;await nextTick();if(current(s))reviewHeading.value?.focus();});
}
async function send(value?:Pending):Promise<void>{
 const selected=pending.value??value;if(!selected)return;
 await perform(async s=>{pending.value=selected;const result=await api.confirmVenueCapacity(s.organization,s.revision,selected.body,selected.key);if(!current(s))return;
  pending.value=null;originalReceipt.value=result.data;await read(s,undefined,0);if(current(s))notice.value='venueCapacity.recorded';
 });
}
async function confirm():Promise<void>{
 const value=review.value;if(!value||!acknowledged.value||frozen.value||!canManage.value||!window.confirm(t('venueCapacity.confirmPrompt')))return;
 await send({key:crypto.randomUUID(),body:{commandId:crypto.randomUUID(),expectedConfirmationId:value.expectedConfirmationId,document:clone(value.document),reviewId:value.reviewId,fingerprint:value.fingerprint,confirmed:true}});
}
async function abandon():Promise<void>{if(!pending.value||busy.value||!window.confirm(t('venueCapacity.abandon')))return;pending.value=null;await perform(s=>read(s,undefined,0));}
function unload(event:BeforeUnloadEvent):void{if(dirty.value||pending.value){event.preventDefault();event.returnValue='';}}
watch([overall,source,overlap,limits],()=>{review.value=null;acknowledged.value=false;},{deep:true,flush:'sync'});
watch(()=>[props.organizationId,props.layout.revisionId],()=>{clear();void perform(s=>read(s,undefined,0));},{flush:'sync'});
watch(()=>props.layout.canManage,value=>{if(!value){editing.value=false;overall.value='';source.value='';overlap.value='';limits.value=[];review.value=null;acknowledged.value=false;pending.value=null;}},{flush:'sync'});
onMounted(()=>{window.addEventListener('beforeunload',unload);void perform(s=>read(s,undefined,0));});
onBeforeUnmount(()=>{active=false;window.removeEventListener('beforeunload',unload);clear();});
</script>

<template>
 <section class="capacity-panel workspace-controls" :aria-label="t('venueCapacity.title')" :aria-busy="busy">
  <h3>{{t('venueCapacity.title')}}</h3><p>{{t('venueCapacity.scope')}}</p>
  <p v-if="error" role="alert" class="form-error">{{error}}</p><p v-if="notice" role="status">{{t(notice)}}</p>
  <div v-if="pending&&!busy" role="status"><p>{{t('venueCapacity.unknownOutcome')}}</p><button type="button" class="button button-primary" @click="send()">{{t('nativeVenue.retry')}}</button><button type="button" class="button button-secondary" @click="abandon">{{t('nativeVenue.stopRetry')}}</button></div>
  <template v-if="workspace">
   <p v-if="!workspace.selected">{{t('venueCapacity.notConfirmed')}}</p>
   <div v-else class="recorded-capacity">
    <p>{{t('venueCapacity.version',{version:workspace.selected.capacityVersion})}} · {{workspace.selected.confirmedByName}} · {{date(workspace.selected.confirmedAt)}}</p>
    <p v-if="selectedIsHistorical" role="status">{{t('venueCapacity.historical')}}</p>
    <dl><dt>{{t('venueCapacity.overall')}}</dt><dd>{{workspace.selected.document.overallCapacity}}</dd><dt>{{t('venueCapacity.source')}}</dt><dd>{{workspace.selected.document.sourceReference}}</dd><dt>{{t('venueCapacity.overlap')}}</dt><dd>{{workspace.selected.document.overlapTreatment}}</dd></dl>
    <ul><li v-for="row in workspace.selected.document.limits" :key="row.objectId">{{objectName(row.objectId)}}: {{row.capacity}} · {{row.includedInObjectId?t('venueCapacity.includedIn',{object:objectName(row.includedInObjectId)}):t('venueCapacity.overallOnly')}}</li></ul>
   </div>
   <div class="toolbar"><button type="button" class="button button-secondary" :disabled="frozen" @click="load()">{{t('common.refresh')}}</button><button v-if="canManage&&!editing" type="button" class="button button-primary" :disabled="frozen" @click="prepare">{{t('venueCapacity.prepare')}}</button></div>
   <div v-if="workspace.history.length" class="capacity-history" :aria-label="t('venueCapacity.history')"><h4>{{t('venueCapacity.history')}}</h4><button v-for="item in workspace.history" :key="item.confirmationId" type="button" class="button button-secondary" :disabled="frozen" @click="load(item.confirmationId)">{{t('venueCapacity.version',{version:item.capacityVersion})}} · {{date(item.confirmedAt)}}</button><div class="toolbar"><button v-if="offset>0" type="button" class="button button-secondary" :disabled="frozen" @click="load(undefined,Math.max(0,offset-50))">{{t('nativeVenue.previous')}}</button><button v-if="workspace.nextOffset!==null" type="button" class="button button-secondary" :disabled="frozen" @click="load(undefined,workspace.nextOffset??0)">{{t('nativeVenue.next')}}</button></div></div>
   <form v-if="editing&&canManage" class="capacity-form" @submit.prevent="reviewInput">
    <h4>{{t('venueCapacity.prepare')}}</h4><p>{{t('venueCapacity.countHelp')}}</p>
    <label>{{t('venueCapacity.overall')}}<input v-model="overall" type="number" min="0" max="1000000" step="1" required :disabled="frozen"></label>
    <label>{{t('venueCapacity.source')}}<input v-model="source" type="text" minlength="2" maxlength="2000" required :disabled="frozen"></label>
    <label>{{t('venueCapacity.overlap')}}<input v-model="overlap" type="text" minlength="2" maxlength="2000" required :disabled="frozen"></label>
    <label>{{t('venueCapacity.chooseObject')}}<select v-model="addId" :aria-label="t('venueCapacity.chooseObject')" :disabled="frozen"><option value="">{{t('nativeVenue.choose')}}</option><option v-for="item in candidates" :key="item.id" :value="item.id">{{objectName(item.id)}}</option></select></label><button type="button" class="button button-secondary" :disabled="frozen||!addId" @click="addLimit">{{t('venueCapacity.addLimit')}}</button>
    <fieldset v-for="row in limits" :key="row.objectId"><legend>{{objectName(row.objectId)}}</legend>
     <label>{{t('venueCapacity.objectCapacity',{object:objectName(row.objectId)})}}<input v-model="row.capacity" type="number" min="0" max="1000000" step="1" required :disabled="frozen"></label>
     <label>{{t('venueCapacity.countedWithin')}}<select v-model="row.includedInObjectId" :aria-label="t('venueCapacity.parentFor',{object:objectName(row.objectId)})" :disabled="frozen"><option :value="null">{{t('venueCapacity.overallOnly')}}</option><option v-for="other in limits.filter(other=>other.objectId!==row.objectId)" :key="other.objectId" :value="other.objectId">{{objectName(other.objectId)}}</option></select></label><button type="button" class="button button-secondary" :disabled="frozen" @click="removeLimit(row.objectId)">{{t('venueCapacity.removeLimit')}}</button>
    </fieldset>
    <p v-if="dirty" role="status">{{t('venueCapacity.unsaved')}}</p><button type="submit" class="button button-primary" :disabled="frozen">{{t('venueCapacity.review')}}</button>
   </form>
   <section v-if="review" class="capacity-review" :aria-label="t('venueCapacity.reviewTitle')"><h4 ref="reviewHeading" tabindex="-1">{{t('venueCapacity.reviewTitle')}}</h4><p>{{review.venueName}} / {{review.spaceName}}</p><p>{{t('venueCapacity.overall')}}: {{review.document.overallCapacity}}</p><p>{{review.document.sourceReference}}</p><p>{{review.document.overlapTreatment}}</p><ul><li v-for="row in review.document.limits" :key="row.objectId">{{objectName(row.objectId)}}: {{row.capacity}} · {{row.includedInObjectId?t('venueCapacity.includedIn',{object:objectName(row.includedInObjectId)}):t('venueCapacity.overallOnly')}}</li></ul><label class="check"><input v-model="acknowledged" type="checkbox" :disabled="frozen">{{t('venueCapacity.acknowledge')}}</label><button type="button" class="button button-primary" :disabled="frozen||!acknowledged" @click="confirm">{{t('venueCapacity.confirm')}}</button></section>
  </template>
  <p v-if="originalReceipt" role="status">{{t('venueCapacity.originalReceipt',{version:originalReceipt.capacityVersion,date:date(originalReceipt.confirmedAt)})}}</p>
 </section>
</template>

<style scoped>
.capacity-panel{border-top:1px solid var(--border-color,#cbd5e1);margin-top:1.5rem;padding-top:1rem;min-width:0}.capacity-form,fieldset{display:grid;gap:.7rem;min-width:0}.capacity-form{margin-top:1rem}label{display:grid;gap:.3rem;min-width:0}input:not([type=checkbox]),select{box-sizing:border-box;width:100%;max-width:100%;min-width:0}.check{display:flex;align-items:flex-start;gap:.5rem}.check input{width:1rem;min-width:1rem;flex:0 0 auto;margin:.15rem 0 0}.toolbar{display:flex;flex-wrap:wrap;gap:.5rem;margin:.6rem 0}.capacity-history button{margin:.2rem}.capacity-review{margin-top:1rem;padding:1rem;border:1px solid var(--border-color,#cbd5e1);border-radius:.4rem}.recorded-capacity dd{margin-left:0;overflow-wrap:anywhere}.recorded-capacity dt{font-weight:600}button,legend,p,li{max-width:100%;overflow-wrap:anywhere}button{white-space:normal}@media print{.capacity-panel{display:none!important}}
</style>
