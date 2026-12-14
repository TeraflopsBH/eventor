<script setup lang="ts">
import {onBeforeUnmount,onMounted,ref,watch} from 'vue';
import {useI18n} from 'vue-i18n';
import {api,ApiError,type StaffEnrollmentReview,type StaffEnrollmentAcceptance,type StaffEnrollmentRegister,type StaffEnrollmentAccept} from '../../api';
import {formatDateTime} from '../../i18n/format';
import {formatApiError} from '../../i18n/api-errors';
const props=defineProps<{token:string|null;invalid:boolean;signedIn:boolean;disabled:boolean}>();
const emit=defineEmits<{signin:[];accepted:[];denied:[error:ApiError]}>();
const {t,locale}=useI18n();
const review=ref<StaffEnrollmentReview|null>(null),receipt=ref<StaffEnrollmentAcceptance|null>(null);
const display=ref(''),password=ref(''),confirmation=ref(false),busy=ref(false),error=ref('');
let active=true,generation=0,pending:{body:StaffEnrollmentRegister|StaffEnrollmentAccept;key:string;existing:boolean}|null=null;
function clear(){busy.value=false;generation++;review.value=null;password.value='';display.value='';confirmation.value=false;pending=null;}
function hidden(){clear();}
onMounted(()=>window.addEventListener('pagehide',hidden));
onBeforeUnmount(()=>{active=false;clear();window.removeEventListener('pagehide',hidden);});
watch(()=>props.token,()=>{if(!receipt.value)clear();});
function failure(value:unknown){
 if(!active)return;
 error.value=value instanceof ApiError?formatApiError(value,t):t('staffEnrollment.failed');
 if(value instanceof ApiError&&[401,403].includes(value.status)){clear();emit('denied',value);}
 else if(value instanceof ApiError&&value.status>=400&&value.status<500){pending=null;password.value='';confirmation.value=false;if(value.code==='STAFF_ENROLLMENT_REVIEW_CHANGED')review.value=null;}
}
async function preview(){
 if(!active||busy.value||props.disabled||!props.token||receipt.value)return;
 clear();const own=generation;busy.value=true;error.value='';
 try{const {data}=await api.reviewStaffEnrollment(props.token);if(active&&own===generation){review.value=data;locale.value=data.locale;}}
 catch(value){if(active&&own===generation)failure(value);}finally{if(active&&own===generation)busy.value=false;}
}
async function accept(){
 if(!active||busy.value||props.disabled||!props.token||!review.value||!confirmation.value||receipt.value)return;
 if(!pending){
  const body:StaffEnrollmentAccept={enrollmentToken:props.token,reviewFingerprint:review.value.reviewFingerprint,acceptanceConfirmed:true};
  pending={key:crypto.randomUUID(),existing:props.signedIn,body:props.signedIn?body:{...body,displayName:display.value,password:password.value}};
  password.value='';
 }
 const operation=pending,own=generation;busy.value=true;error.value='';
 try{const {data}=operation.existing?await api.acceptExistingStaffEnrollment(operation.body,operation.key):await api.registerStaffEnrollment(operation.body as StaffEnrollmentRegister,operation.key);
  if(!active||own!==generation)return;
  receipt.value=data;clear();emit('accepted');
 }catch(value){if(active&&own===generation)failure(value);}finally{if(active&&own===generation)busy.value=false;}
}
function signIn(){if(busy.value)return;clear();emit('signin');}
</script>
<template>
 <section class="panel enrollment" aria-labelledby="enrollment-title" :aria-busy="busy">
  <h2 id="enrollment-title">{{t('staffEnrollment.joinTitle')}}</h2><p>{{t('staffEnrollment.joinHelp')}}</p>
  <p v-if="error" class="form-error" role="alert">{{error}}</p>
  <template v-if="receipt"><p role="status">{{t('staffInvitations.joined',{organization:receipt.organizationName})}}</p><p>{{t('staffEnrollment.afterJoin')}}</p>
   <button v-if="!signedIn" type="button" class="button button-primary" @click="signIn">{{t('staffEnrollment.signin')}}</button>
  </template>
  <p v-else-if="invalid||!token" role="status">{{t('staffInvitations.missingLink')}}</p>
  <template v-else>
   <button v-if="!review" type="button" class="button button-primary" :disabled="busy||disabled" @click="preview">{{t('staffInvitations.review')}}</button>
   <form v-else @submit.prevent="accept">
    <dl><dt>{{t('staffInvitations.organization')}}</dt><dd>{{review.organizationName}}</dd><dt>{{t('staffInvitations.email')}}</dt><dd>{{review.recipientEmail}}</dd><dt>{{t('staffInvitations.expiry')}}</dt><dd>{{formatDateTime(review.expiresAt,locale)}}</dd></dl>
    <template v-if="!signedIn">
     <label>{{t('staffEnrollment.displayName')}}<input v-model="display" name="name" autocomplete="name" maxlength="250" required :disabled="busy||!!pending"></label>
     <label>{{t('staffEnrollment.password')}}<input v-model="password" name="password" type="password" autocomplete="new-password" :required="!pending" minlength="12" maxlength="1024" :disabled="busy||!!pending"></label>
     <p>{{t('staffEnrollment.passwordHelp')}}</p>
     <button type="button" class="button button-secondary" :disabled="busy" @click="signIn">{{t('staffEnrollment.existing')}}</button>
    </template>
    <p v-else>{{t('staffEnrollment.existingHelp')}}</p>
    <label class="confirmation"><input v-model="confirmation" type="checkbox" :disabled="busy||!!pending">{{t('staffInvitations.joinConfirm')}}</label>
    <button type="submit" class="button button-primary" :disabled="busy||disabled||!confirmation">{{t(pending?'staffEnrollment.retry':signedIn?'staffInvitations.accept':'staffEnrollment.register')}}</button>
    <p>{{t('staffEnrollment.retryHelp')}}</p>
   </form>
  </template>
  <a href="/">{{t('staffInvitations.returnWorkspace')}}</a>
 </section>
</template>
<style scoped>
.enrollment,form,label{display:grid;gap:.75rem;min-width:0;overflow-wrap:anywhere}.enrollment{max-inline-size:48rem;margin:1rem auto;padding:1rem}dd{margin-inline-start:0}dt{font-weight:600}.confirmation{display:flex;align-items:start;gap:.5rem}.confirmation input{inline-size:auto}input,button{max-inline-size:100%;min-inline-size:0;box-sizing:border-box}button{white-space:normal}
</style>
