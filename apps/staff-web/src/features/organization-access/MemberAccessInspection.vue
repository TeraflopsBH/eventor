<script setup lang="ts">
import {computed,nextTick,onBeforeUnmount,onMounted,ref,watch} from "vue";
import {useI18n} from "vue-i18n";
import {api,ApiError,type TenantAccessInspection} from "../../api";
import {formatApiError} from "../../i18n/api-errors";
import {formatDateTime} from "../../i18n/format";
const props=defineProps<{organizationId:string;membershipId:string;disabled:boolean;canManageOperational:boolean;canAssignEventRole:boolean}>();
const emit=defineEmits<{close:[];denied:[failure:ApiError];operational:[];assignEvent:[];revokeEvent:[source:TenantAccessInspection["sources"][number]]}>();
const {t,locale}=useI18n();
const data=ref<TenantAccessInspection|null>(null),events=ref<{eventId:string;eventCode:string;title:string}[]>([]);
const scopeSelect=ref<HTMLSelectElement|null>(null);
const selectedEvent=ref(""),offset=ref(0),busy=ref(false),error=ref("");let active=true,generation=0,focusScopeAfterChange=false;
const scope=()=>[props.organizationId,props.membershipId,selectedEvent.value].join(":");
const eventOptions=computed(()=>{
 const options=[...events.value],current=data.value?.selectedEvent;
 if(current&&!options.some(event=>event.eventId===current.eventId))options.push(current);
 return options;
});
function clear(){data.value=null;events.value=[];}
async function load(page=0,restoreFocus=false){
 const version=++generation,identity=scope(),valid=()=>active&&version===generation&&identity===scope();
 busy.value=true;error.value="";clear();
 try{
  const [inspection,directory]=await Promise.all([
   api.inspectTenantMemberAccess(props.organizationId,props.membershipId,selectedEvent.value||undefined,page),
   api.listOrganizationAccessEvents(props.organizationId),
  ]);
  if(!valid())return;
  if(inspection.data.member.membershipId!==props.membershipId||(inspection.data.selectedEvent?.eventId??"")!==selectedEvent.value)
   throw new ApiError("Inspection context changed",412,"STALE_REVISION");
  data.value=inspection.data;events.value=directory.data;offset.value=page;
 }catch(failure){
  if(!valid())return;clear();
  error.value=failure instanceof ApiError?formatApiError(failure,t):t("accessInspection.failed");
  if(failure instanceof ApiError&&[401,403].includes(failure.status))emit("denied",failure);
 }finally{
  if(valid()){
   busy.value=false;
   if(restoreFocus&&data.value){await nextTick();if(valid()&&document.activeElement===document.body)scopeSelect.value?.focus();}
  }
 }
}
function inspectEvent(id:string|null){
 if(!id)return;
 if(id===selectedEvent.value){scopeSelect.value?.focus();return;}
 focusScopeAfterChange=true;selectedEvent.value=id;
}
watch(selectedEvent,()=>{const restore=focusScopeAfterChange||document.activeElement===scopeSelect.value;focusScopeAfterChange=false;void load(0,restore);});
onMounted(()=>{void load(0);});
onBeforeUnmount(()=>{active=false;generation++;clear();});
</script>

<template>
  <section class="access-inspection" aria-labelledby="member-access-inspection-heading" :aria-busy="busy">
    <h4 id="member-access-inspection-heading" tabindex="-1">{{ t("accessInspection.title") }}</h4>
    <div class="registry-toolbar">
      <button type="button" class="button button-secondary" :disabled="busy || disabled" @click="load(offset)">{{ t("accessInspection.reload") }}</button>
      <button type="button" class="button button-secondary" @click="emit('close')">{{ t("common.close") }}</button>
    </div>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <template v-if="data">
      <h5>{{ data.member.displayName }}</h5>
      <p>{{ t("accessInspection.checkedAt",{time:formatDateTime(data.checkedAt,locale)}) }}</p>
      <p>{{ t("accessInspection.help") }}</p>
      <p v-if="!data.member.usable" role="status">{{ t("accessInspection.unavailable") }}</p>
      <p v-if="data.member.hostManaged">{{ t("organizationAccess.hostManaged") }}</p>
      <label>{{ t("accessInspection.selectedScope") }}
        <select ref="scopeSelect" v-model="selectedEvent" :disabled="busy || disabled">
          <option value="">{{ t("accessInspection.organizationScope") }}</option>
          <option v-for="event in eventOptions" :key="event.eventId" :value="event.eventId">{{ event.title }} ({{ event.eventCode }})</option>
        </select>
      </label>
      <section :aria-label="t('accessInspection.organizationPermissions')">
        <h5>{{ t("accessInspection.organizationPermissions") }}</h5>
        <ul v-if="data.organizationPermissions.length"><li v-for="permission in data.organizationPermissions" :key="permission.code">
          {{ permission.description }} · <code>{{ permission.code }}</code> · {{ t("accessInspection.sourceCount",{count:permission.sourceCount}) }}
        </li></ul><p v-else>{{ t("accessInspection.noCurrentPermissions") }}</p>
      </section>
      <section v-if="data.selectedEvent" :aria-label="t('accessInspection.eventPermissions')">
        <h5>{{ t("accessInspection.eventPermissions") }} · {{ data.selectedEvent.title }}</h5>
        <ul v-if="data.eventPermissions.length"><li v-for="permission in data.eventPermissions" :key="permission.code">
          {{ permission.description }} · <code>{{ permission.code }}</code> · {{ t("accessInspection.sourceCount",{count:permission.sourceCount}) }}
        </li></ul><p v-else>{{ t("accessInspection.noCurrentPermissions") }}</p>
      </section>
      <div class="registry-toolbar">
        <button v-if="canManageOperational" type="button" class="button button-secondary" :disabled="busy || disabled" @click="emit('operational')">{{ t("accessInspection.manageOperational") }}</button>
        <button v-if="canAssignEventRole" type="button" class="button button-secondary" :disabled="busy || disabled" @click="emit('assignEvent')">{{ t("organizationAccess.assignRole") }}</button>
      </div>
      <section :aria-label="t('accessInspection.sources')">
        <h5>{{ t("accessInspection.sources") }}</h5>
        <p>{{ t("accessInspection.sourcesHelp") }}</p>
        <p v-if="!data.sources.length">{{ t("accessInspection.noSources") }}</p>
        <ul v-else class="access-source-list"><li v-for="source in data.sources" :key="source.grantId" :data-grant-id="source.grantId">
          <strong>{{ source.roleName }}</strong>
          <span>{{ t(`organizationAccess.scopes.${source.scope}`) }}<template v-if="source.eventTitle"> · {{ source.eventTitle }}</template><template v-else-if="source.scopeId"> · {{ source.scopeId }}</template></span>
          <span>{{ t(`accessInspection.state.${source.state}`) }} · {{ t(`accessInspection.provenance.${source.provenance}`) }}</span>
          <small>{{ t(source.currentForSelection?"accessInspection.currentForSelection":"accessInspection.notCurrentForSelection") }}</small>
          <small>{{ t("accessInspection.issuer") }}: {{ source.issuer?.displayName ?? t("accessInspection.unknownIssuer") }}</small>
          <small>{{ t("accessInspection.createdAt") }}: {{ formatDateTime(source.createdAt,locale) }}</small>
          <small>{{ source.expiresAt?t("organizationAccess.expires",{date:formatDateTime(source.expiresAt,locale)}):t("accessInspection.noExpiry") }}</small>
          <small v-if="source.revokedAt">{{ t("accessInspection.revokedAt") }}: {{ formatDateTime(source.revokedAt,locale) }}</small>
          <small v-if="source.roleRetiredAt">{{ t("accessInspection.retiredRole") }}</small>
          <small>{{ t("accessInspection.currentDefinition") }}</small>
          <ul><li v-for="code in source.permissionCodes" :key="code"><code>{{ code }}</code></li></ul>
          <button v-if="source.scope==='event' && source.eventId" type="button" class="button button-secondary" :disabled="busy || disabled" @click="inspectEvent(source.eventId)">{{ t("accessInspection.inspectEvent") }}</button>
          <button v-if="source.scope==='event' && source.state==='active'" type="button" class="button button-secondary" :disabled="busy || disabled" @click="emit('revokeEvent',source)">{{ t("organizationAccess.revokeGrant") }}</button>
        </li></ul>
        <nav v-if="offset>0 || data.nextOffset!==null" :aria-label="t('accessInspection.historyPages')">
          <button type="button" class="button button-secondary" :disabled="busy || disabled || offset===0" @click="load(Math.max(0,offset-50))">{{ t("registry.previous") }}</button>
          <button type="button" class="button button-secondary" :disabled="busy || disabled || data.nextOffset===null" @click="load(data.nextOffset??0)">{{ t("registry.next") }}</button>
        </nav>
      </section>
    </template>
  </section>
</template>

<style scoped>
.access-inspection {display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;min-width:0;overflow-wrap:anywhere;border:1px solid var(--border);padding:1rem;}
.access-inspection > *, .access-inspection label, .access-inspection select {min-width:0;max-width:100%;}
.access-source-list {display:grid;gap:.75rem;list-style:none;padding:0;}
.access-source-list > li {display:grid;gap:.35rem;border:1px solid var(--border);padding:.75rem;min-width:0;}
.access-source-list button {justify-self:start;max-width:100%;white-space:normal;}
#member-access-inspection-heading:focus {outline:2px solid var(--accent);outline-offset:3px;}
</style>
