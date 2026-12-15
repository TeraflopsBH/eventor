<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type StaffEnrollmentList,type StaffEnrollmentIssue} from '../../api';
import {formatApiError} from '../../i18n/api-errors';
import {formatDateTime} from '../../i18n/format';
import {unambiguousZonedLocalDateTimeToIso} from '../../local-date-time';
const props=defineProps<{organizationId:string;disabled:boolean}>();
const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone;
const {t,locale}=useI18n();const list=ref<StaffEnrollmentList|null>(null);
const busy=ref(false),denied=ref(false),error=ref(''),notice=ref(''),email=ref(''),expires=ref(''),confirmed=ref(false);
const messageLocale=ref<'en'|'bs-BA'>(locale.value==='bs-BA'?'bs-BA':'en'),replacement=ref<string|null>(null),offset=ref(0);
let active=true,generation=0,pending:{body:StaffEnrollmentIssue;key:string}|null=null;
function clear(){list.value=null;email.value='';expires.value='';confirmed.value=false;replacement.value=null;pending=null;generation++;busy.value=false;}
function hidden(){clear();}
onMounted(()=>{window.addEventListener('pagehide',hidden);void load(0);});
onBeforeUnmount(()=>{active=false;clear();window.removeEventListener('pagehide',hidden);});
function failure(value:unknown){if(!active)return;error.value=value instanceof ApiError?formatApiError(value,t):t('staffEnrollment.failed');
 if(value instanceof ApiError&&[401,403].includes(value.status)){clear();denied.value=true;notice.value='';}}
async function refresh(page:number,own:number){const {data}=await api.listStaffEnrollments(props.organizationId,page);if(active&&own===generation){list.value=data;offset.value=page;}}
async function load(page:number){if(!active||busy.value||props.disabled)return;const own=generation;busy.value=true;error.value='';try{await refresh(page,own);if(active&&own===generation)denied.value=false;}catch(value){if(active&&own===generation)failure(value);}finally{if(active&&own===generation)busy.value=false;}}
async function queue(){
 if(!active||busy.value||props.disabled||denied.value||!confirmed.value||!list.value?.deliveryConfigRevisionId||!list.value.deliveryEnabled||!list.value.publicAddressConfigured)return;
 if(!pending){let expiresAt:string;try{expiresAt=unambiguousZonedLocalDateTimeToIso(expires.value,Intl.DateTimeFormat().resolvedOptions().timeZone);if(Date.parse(expiresAt)<=Date.now())throw new Error('Past expiry');}catch{error.value=t('staffInvitations.invalidExpiry');return;}
  pending={key:crypto.randomUUID(),body:{recipientEmail:email.value.trim(),expiresAt,locale:messageLocale.value,replacesInvitationId:replacement.value,deliveryConfigRevisionId:list.value.deliveryConfigRevisionId,emailDeliveryConfirmed:true}};}
 const operation=pending,own=generation;busy.value=true;error.value='';notice.value='';
 try{await api.queueStaffEnrollment(props.organizationId,operation.body,operation.key);if(!active||own!==generation)return;
  // Current read is separately authorized before retaining recipient/history data.
  await refresh(0,own);if(!active||own!==generation)return;
  pending=null;email.value='';expires.value='';replacement.value=null;confirmed.value=false;notice.value=t('staffEnrollment.queued');
 }catch(value){if(!active||own!==generation)return;if(value instanceof ApiError&&value.status>=400&&value.status<500)pending=null;failure(value);}finally{if(active&&own===generation)busy.value=false;}
}
function replace(row:StaffEnrollmentList['invitations'][number]){if(busy.value||props.disabled||pending)return;email.value=row.recipientEmail;replacement.value=row.invitationId;messageLocale.value=row.locale;expires.value='';confirmed.value=false;notice.value='';}
async function revoke(id:string){if(busy.value||props.disabled||denied.value||!window.confirm(t('staffInvitations.revokeConfirm')))return;const own=generation;busy.value=true;error.value='';try{await api.revokeStaffMembershipInvitation(id,crypto.randomUUID());if(active&&own===generation)await refresh(offset.value,own);}catch(value){if(active&&own===generation)failure(value);}finally{if(active&&own===generation)busy.value=false;}}
function reset(){if(busy.value)return;pending=null;email.value='';expires.value='';confirmed.value=false;replacement.value=null;}
</script>
<template>
 <section class="panel enrollments" aria-labelledby="staff-enrollments-title" :aria-busy="busy">
  <h4 id="staff-enrollments-title">{{t('staffEnrollment.title')}}</h4><p>{{t('staffEnrollment.help')}}</p>
  <p v-if="error" class="form-error" role="alert">{{error}}</p><p v-if="notice" role="status">{{notice}}</p>
  <button class="button button-secondary" type="button" :disabled="busy||disabled" @click="load(offset)">{{t('staffEnrollment.refresh')}}</button>
  <template v-if="list&&!denied">
   <p v-if="!list.deliveryEnabled||!list.publicAddressConfigured" role="status">{{t('staffEnrollment.setupRequired')}}</p>
   <form v-else @submit.prevent="queue">
    <p v-if="replacement">{{t('staffEnrollment.replacementHelp')}}</p>
    <label>{{t('staffInvitations.email')}}<input v-model="email" type="email" autocomplete="off" maxlength="254" required :disabled="busy||disabled||!!pending||!!replacement"></label>
    <label>{{t('staffInvitations.expiryInput',{timezone})}}<input v-model="expires" type="datetime-local" required :disabled="busy||disabled||!!pending"></label>
    <label for="staff-enrollment-message-locale">{{t('staffEnrollment.messageLanguage')}}</label><select id="staff-enrollment-message-locale" v-model="messageLocale" :disabled="busy||disabled||!!pending"><option value="en">English</option><option value="bs-BA">Bosanski</option></select>
    <label class="confirmation"><input v-model="confirmed" type="checkbox" :disabled="busy||disabled||!!pending">{{t('staffEnrollment.sendConfirm')}}</label>
    <button class="button button-primary" type="submit" :disabled="busy||disabled||!confirmed">{{t(pending?'staffEnrollment.retry':'staffEnrollment.send')}}</button>
    <button type="button" class="button button-secondary" :disabled="busy||disabled" @click="reset">{{t('staffEnrollment.reset')}}</button>
    <p>{{t('staffEnrollment.managerRetryHelp')}}</p>
   </form>
   <p v-if="!list.invitations.length">{{t('staffEnrollment.empty')}}</p>
   <ul v-else class="history"><li v-for="row in list.invitations" :key="row.invitationId">
    <strong>{{row.recipientEmail}}</strong><span>{{t('staffEnrollment.expires',{date:formatDateTime(row.expiresAt,locale)})}}</span>
    <span>{{t(`staffEnrollment.status.${row.deliveryStatus}`)}}</span><span v-if="row.acceptedAt">{{t('staffEnrollment.accepted',{date:formatDateTime(row.acceptedAt,locale)})}}</span><span v-else-if="row.revokedAt">{{t('staffEnrollment.revoked')}}</span>
    <span v-if="row.lastFailureCode">{{t('staffEnrollment.failureCode',{code:row.lastFailureCode})}}</span>
    <div class="actions"><button v-if="row.canRevoke" type="button" class="button button-secondary" :disabled="busy||disabled" @click="revoke(row.invitationId)">{{t('staffInvitations.revoke')}}</button>
    <button v-if="row.canReplace" type="button" class="button button-secondary" :disabled="busy||disabled||!!pending" @click="replace(row)">{{t('staffEnrollment.replace')}}</button></div>
   </li></ul>
   <div class="actions"><button v-if="offset>0" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load(Math.max(0,offset-50))">{{t('staffEnrollment.previous')}}</button><button v-if="list.nextOffset!==null" type="button" class="button button-secondary" :disabled="busy||disabled" @click="load(list.nextOffset)">{{t('staffEnrollment.next')}}</button></div>
  </template>
 </section>
</template>
<style scoped>
.enrollments,form,label,.history li{display:grid;gap:.75rem;min-width:0;overflow-wrap:anywhere}.history{padding-inline-start:1.25rem;min-width:0}.history li{margin-block:1rem}.confirmation{display:flex;align-items:start;gap:.5rem}.confirmation input{inline-size:auto}.actions{display:flex;flex-wrap:wrap;gap:.5rem}input,select,button{min-inline-size:0;max-inline-size:100%;box-sizing:border-box}button{white-space:normal}
</style>
