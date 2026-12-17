<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type OrganizationContactDetails, type OrganizationProfile } from "../../api";
import { formatApiError } from "../../i18n/api-errors";

const props=defineProps<{organizationId:string}>();
const emit=defineEmits<{saved:[]}>();
const {t}=useI18n();
const profile=ref<OrganizationProfile|null>(null),name=ref(""),timezone=ref("");
const operatingProfile=ref<OrganizationProfile["operatingProfile"]>("event_organizer");
const contacts=reactive({email:"",phone:"",website:"",address:""});
const busy=ref(false),error=ref(""),notice=ref("");
let active=true,generation=0;
let attempt:{meaning:string;key:string}|null=null;
const contactSupported=computed(()=>profile.value?.contactDetails!==undefined);
const contactFields=["email","phone","website","address"] as const;
const contactBody=():OrganizationContactDetails=>({email:contacts.email.trim()||null,phone:contacts.phone.trim()||null,website:contacts.website.trim()||null,address:contacts.address.trim()||null});
const changed=computed(()=>!!profile.value&&(name.value.trim()!==profile.value.name||operatingProfile.value!==profile.value.operatingProfile||timezone.value.trim()!==profile.value.defaultTimezone||contactSupported.value&&contactFields.some(key=>contactBody()[key]!==profile.value?.contactDetails[key])));
function clearPrivate():void{profile.value=null;name.value="";timezone.value="";operatingProfile.value="event_organizer";for(const key of contactFields)contacts[key]="";attempt=null;}
function apply(value:OrganizationProfile):void{profile.value=value;name.value=value.name;timezone.value=value.defaultTimezone;operatingProfile.value=value.operatingProfile;for(const key of contactFields)contacts[key]=value.contactDetails?.[key]??"";}
function showError(failure:unknown):void{if(failure instanceof ApiError&&[401,403].includes(failure.status))clearPrivate();error.value=failure instanceof ApiError?formatApiError(failure,t):t("organizationSettings.failed");}
async function load():Promise<void>{
 const run=++generation;busy.value=true;error.value="";notice.value="";attempt=null;
 try{const result=await api.getOrganizationProfile(props.organizationId);if(active&&run===generation)apply(result.data);}
 catch(failure){if(active&&run===generation)showError(failure);}finally{if(active&&run===generation)busy.value=false;}
}
async function save():Promise<void>{
 if(busy.value||!profile.value?.canManage||!changed.value)return;
 const run=++generation,org=props.organizationId;
 const body={name:name.value.trim(),operatingProfile:operatingProfile.value,defaultTimezone:timezone.value.trim(),expectedRevision:profile.value.revision,...(contactSupported.value?{contactDetails:contactBody()}:{})};
 const meaning=JSON.stringify([org,body]);if(attempt?.meaning!==meaning)attempt={meaning,key:crypto.randomUUID()};const key=attempt.key;
 busy.value=true;error.value="";notice.value="";
 try{const result=await api.updateOrganizationProfile(org,body,key);if(!active||run!==generation||props.organizationId!==org)return;apply(result.data);attempt=null;notice.value=t("organizationSettings.saved");emit("saved");}
 catch(failure){if(active&&run===generation&&props.organizationId===org)showError(failure);}finally{if(active&&run===generation)busy.value=false;}
}
onMounted(load);
onBeforeUnmount(()=>{active=false;generation+=1;clearPrivate();});
</script>

<template>
  <section class="panel" aria-labelledby="organization-settings-heading" :aria-busy="busy">
    <h3 id="organization-settings-heading">{{ t("organizationSettings.title") }}</h3>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error && attempt">{{t("organizationSettings.retryHelp")}}</p>
    <button v-if="profile" class="button button-secondary" type="button" :disabled="busy" @click="load">{{t("organizationSettings.reload")}}</button>
    <button v-if="!profile && !busy" class="button button-secondary" type="button" @click="load">{{ t("organizationAccess.retry") }}</button>
    <form v-if="profile" class="form-grid" @submit.prevent="save">
      <label>{{ t("organizationSettings.name") }}<input v-model="name" required maxlength="250" :disabled="busy || !profile.canManage"></label>
      <label for="organization-operating-profile">{{ t("organizationSettings.operatingProfile") }}</label>
      <select id="organization-operating-profile" v-model="operatingProfile" :disabled="busy || !profile.canManage">
        <option value="venue_provider">{{ t("organizationSettings.profiles.venue_provider") }}</option>
        <option value="event_organizer">{{ t("organizationSettings.profiles.event_organizer") }}</option>
        <option value="hybrid">{{ t("organizationSettings.profiles.hybrid") }}</option>
      </select>
      <label>{{ t("organizationSettings.timezone") }}
        <input v-model="timezone" required maxlength="100" :disabled="busy || !profile.canManage" aria-describedby="organization-timezone-help">
      </label>
      <p id="organization-timezone-help">{{ t("organizationSettings.timezoneHelp") }}</p>
      <fieldset v-if="contactSupported" class="organization-contact-fields" :disabled="busy || !profile.canManage" aria-describedby="organization-contact-help">
        <legend>{{t("organizationSettings.contacts")}}</legend>
        <p id="organization-contact-help">{{t("organizationSettings.contactHelp")}}</p>
        <label>{{t("organizationSettings.email")}}<input v-model="contacts.email" type="email" maxlength="254" autocomplete="off"></label>
        <label>{{t("organizationSettings.phone")}}<input v-model="contacts.phone" type="tel" maxlength="100" autocomplete="off"></label>
        <label>{{t("organizationSettings.website")}}<input v-model="contacts.website" type="url" maxlength="1000" autocomplete="off"></label>
        <label>{{t("organizationSettings.address")}}<textarea v-model="contacts.address" rows="3" maxlength="2000" autocomplete="off"></textarea></label>
      </fieldset>
      <p v-else>{{t("organizationSettings.contactsUnavailable")}}</p>
      <button v-if="profile.canManage" class="button button-primary" type="submit" :disabled="busy || !changed || !name.trim() || !timezone.trim()">
        {{ t("organizationSettings.save") }}
      </button>
    </form>
  </section>
</template>

<style scoped>
.organization-contact-fields { display:grid;gap:.75rem;min-width:0;max-width:100%;border:1px solid var(--border);border-radius:8px;overflow-wrap:anywhere; }
.organization-contact-fields > * { min-width:0; }
.organization-contact-fields textarea { width:100%;min-width:0;max-width:100%;font:inherit; }
</style>
