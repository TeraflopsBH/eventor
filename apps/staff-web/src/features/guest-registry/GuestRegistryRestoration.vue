<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type GuestRegistryRestorationReview, type CurrentRegistryLabelRestorationReview, type CurrentRegistryRelationshipRestorationReview, type RegistryContact, type GuestRegistryReference, type GuestRegistryProfile } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { formatDateTime } from "../../i18n/format";
const props=defineProps<{organizationId:string;mergeId:string;currentLabels?:boolean;currentRelationships?:boolean}>();
const emit=defineEmits<{changed:[];close:[]}>();
const {t,locale}=useI18n();
const review=ref<GuestRegistryRestorationReview|null>(null),contacts=ref<RegistryContact[]>([]),references=ref<GuestRegistryReference[]>([]);
const selectedContacts=ref<string[]>([]),selectedReferences=ref<string[]>([]),selectedLabels=ref<string[]>([]),selectedRelationships=ref<string[]>([]);
const preserveEndedMissing=ref(false);
const keepRemoved=ref(false),keepRemovedLabels=ref(false),confirmed=ref(false),submissionKey=ref(""),busy=ref(false),error=ref("");
let active=true,generation=0;
const scope=()=>[props.organizationId,props.mergeId,props.currentLabels,props.currentRelationships].join(":");
const label=(profile:GuestRegistryProfile)=>profile.displayName || `${profile.firstName} ${profile.lastName}`;
const currentLabels=computed(()=>(props.currentLabels || props.currentRelationships) && review.value && "currentLabelReview" in review.value ? review.value as CurrentRegistryLabelRestorationReview : null);
const currentRelationships=computed(()=>props.currentRelationships && review.value && "currentRelationshipReview" in review.value ? review.value as CurrentRegistryRelationshipRestorationReview : null);
const choices=computed(()=>JSON.stringify({reviewId:review.value?.reviewId,contacts:[...selectedContacts.value].sort(),references:[...selectedReferences.value].sort(),labels:[...selectedLabels.value].sort(),keepRemoved:keepRemoved.value,keepRemovedLabels:keepRemovedLabels.value,relationships:[...selectedRelationships.value].sort(),preserveEndedMissing:preserveEndedMissing.value}));
watch(choices,()=>{confirmed.value=false;submissionKey.value="";});
const canApply=computed(()=>!!review.value && confirmed.value && !busy.value && (!review.value.missingReferenceCount || keepRemoved.value)
 && (!(props.currentLabels || props.currentRelationships) || !!currentLabels.value && (!currentLabels.value.missingLabelCount || keepRemovedLabels.value))
 && (!props.currentRelationships || !!currentRelationships.value && (!(currentRelationships.value.endedRelationshipCount+currentRelationships.value.missingRelationshipCount) || preserveEndedMissing.value)));
const stale=()=>new ApiError(t("apiErrors.mergeRestorationReviewStale"),412,"MERGE_RESTORATION_REVIEW_STALE");
function clear(){review.value=null;contacts.value=[];references.value=[];selectedContacts.value=[];selectedReferences.value=[];selectedLabels.value=[];selectedRelationships.value=[];preserveEndedMissing.value=false;keepRemoved.value=false;keepRemovedLabels.value=false;confirmed.value=false;submissionKey.value="";}
async function run(operation:(valid:()=>boolean)=>Promise<void>):Promise<void> {
 if(busy.value)return;
 const version=++generation,identity=scope(),valid=()=>active&&version===generation&&identity===scope();
 busy.value=true;error.value="";
 try {await operation(valid);}
 catch(failure) {
  if(!valid())return;
  if(failure instanceof ApiError && ([401,403].includes(failure.status) || ["MERGE_LABELS_CHANGED","MERGE_RELATIONSHIPS_CHANGED","MERGE_LABEL_RESTORATION_STALE","MERGE_RELATIONSHIP_RESTORATION_STALE","MERGE_RESTORATION_REVIEW_STALE"].includes(failure.code)))clear();
  error.value=failure instanceof ApiError ? formatApiError(failure,t) : t("registry.restoration.failed");
 } finally {if(valid())busy.value=false;}
}
function reload():void {
 void run(async valid=>{
  clear();
  const current=(await (props.currentRelationships ? api.previewCurrentRegistryRelationshipRestoration(props.organizationId,props.mergeId) : props.currentLabels ? api.previewCurrentRegistryLabelRestoration(props.organizationId,props.mergeId) : api.previewGuestRegistryMergeRestoration(props.organizationId,props.mergeId))).data;
  if(!valid())return;
  if((props.currentLabels || props.currentRelationships) && (!("currentLabelReview" in current) || current.currentLabelReview!==true))throw stale();
  if(props.currentRelationships && (!("currentRelationshipReview" in current) || current.currentRelationshipReview!==true))throw stale();
  let nextContacts:RegistryContact[]=[],nextReferences:GuestRegistryReference[]=[];
  if(current.contacts.length){
   const directory=(await api.getGuestRegistryContacts(current.destination.personId)).data;if(!valid())return;
   if(!directory.canManage)throw new ApiError("Contact access changed",403,"FORBIDDEN");
   nextContacts=current.contacts.map(record=>{const contact=directory.contacts.find(item=>item.contactId===record.contactId);if(!contact||contact.revision!==record.revision)throw stale();return contact;});
  }
  if(current.references.some(record=>!record.missing)){
   const directory=(await api.getGuestRegistryReferences(current.destination.personId)).data;if(!valid())return;
   if(!directory.canManage)throw new ApiError("Reference access changed",403,"FORBIDDEN");
   if(directory.profileRevision!==current.destination.revision)throw stale();
   nextReferences=current.references.filter(record=>!record.missing).map(record=>{const reference=directory.references.find(item=>item.referenceId===record.referenceId);if(!reference)throw stale();return reference;});
  }
  if(!valid())return;contacts.value=nextContacts;references.value=nextReferences;review.value=current;
 });
}
function apply():void {
 const current=review.value;
 if(!current||!canApply.value)return;
 const counts={source:label(current.source),destination:label(current.destination),contacts:selectedContacts.value.length,references:selectedReferences.value.length,
  keptContacts:current.contacts.length-selectedContacts.value.length,keptReferences:current.references.length-current.missingReferenceCount-selectedReferences.value.length,removed:current.missingReferenceCount,
  labels:selectedLabels.value.length,keptLabels:(currentLabels.value?.labels.filter(item=>!item.missing).length??0)-selectedLabels.value.length,removedLabels:currentLabels.value?.missingLabelCount??0,
  relationships:selectedRelationships.value.length,keptRelationships:(currentRelationships.value?.currentRelationships.filter(item=>item.state==="active").length??0)-selectedRelationships.value.length,endedRelationships:currentRelationships.value?.endedRelationshipCount??0,missingRelationships:currentRelationships.value?.missingRelationshipCount??0};
 if(!window.confirm(t(props.currentRelationships?"registry.restoration.confirmRelationships":props.currentLabels?"registry.restoration.confirmLabels":"registry.restoration.confirm",counts)))return;
 void run(async valid=>{
  if(!submissionKey.value)submissionKey.value=crypto.randomUUID();
  const body={reviewId:current.reviewId,returnContactIds:[...selectedContacts.value].sort(),returnReferenceIds:[...selectedReferences.value].sort(),keepRemovedReferences:keepRemoved.value};
  if(props.currentRelationships)await api.restoreCurrentRegistryRelationships(props.organizationId,props.mergeId,{...body,returnLabelIds:[...selectedLabels.value].sort(),keepRemovedLabels:keepRemovedLabels.value,returnRelationshipIds:[...selectedRelationships.value].sort(),preserveEndedOrMissingRelationships:preserveEndedMissing.value},submissionKey.value);
  else if(props.currentLabels)await api.restoreCurrentRegistryLabels(props.organizationId,props.mergeId,{...body,returnLabelIds:[...selectedLabels.value].sort(),keepRemovedLabels:keepRemovedLabels.value},submissionKey.value);
  else await api.restoreGuestRegistryMergeReviewed(props.organizationId,props.mergeId,{...body,resolution:"return_selected_current_records"},submissionKey.value);
  if(!valid())return;submissionKey.value="";emit("changed");
 });
}
const contactChanged=(id:string)=>review.value?.contacts.find(record=>record.contactId===id)?.changed??false;
const referenceChanged=(id:string)=>review.value?.references.find(record=>record.referenceId===id)?.changed??false;
watch(scope,()=>{generation++;busy.value=false;clear();error.value="";reload();});
onMounted(reload);
onBeforeUnmount(()=>{active=false;generation++;clear();});
</script>

<template>
  <section class="registry-restoration" aria-labelledby="registry-restoration-heading" :aria-busy="busy">
    <h4 id="registry-restoration-heading">{{ t("registry.restoration.title") }}</h4>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <div class="registry-toolbar">
      <button type="button" class="button button-secondary" :disabled="busy" @click="reload">{{ t("registry.restoration.reload") }}</button>
      <button type="button" class="button button-secondary" :disabled="busy" @click="emit('close')">{{ t("common.close") }}</button>
    </div>
    <template v-if="review">
      <p>{{ t("registry.restoration.instructions") }}</p>
      <dl><dt>{{ t("registry.merge.source") }}</dt><dd>{{ label(review.source) }}</dd>
        <dt>{{ t("registry.merge.destination") }}</dt><dd>{{ label(review.destination) }}</dd></dl>
      <section v-if="currentRelationships" :aria-label="t('registry.restoration.currentRelationships')">
        <h5>{{ t("registry.restoration.currentRelationships") }}</h5>
        <p>{{ t("registry.restoration.currentRelationshipsHelp") }}</p>
        <ul><li v-for="link in currentRelationships.currentRelationships" :key="link.relationshipId">
          <label v-if="link.state==='active'"><input v-model="selectedRelationships" type="checkbox" :value="link.relationshipId" :disabled="busy"> {{ t("registry.restoration.returnRelationship",{name:link.relatedDisplayName ?? link.relationshipId}) }}</label>
          <span v-else>{{ link.relatedDisplayName ?? link.relationshipId }} · {{ t(`registry.restoration.relationshipState.${link.state}`) }}</span>
          <small v-if="link.kind">{{ t(`registry.relationships.kind.${link.kind}`) }}<template v-if="link.direction"> · {{ t(`registry.relationships.direction.${link.direction}`) }}</template></small>
          <small v-if="link.endedAt">{{ t("registry.restoration.relationshipEndedAt") }}: {{ formatDateTime(link.endedAt,locale) }}</small>
        </li></ul>
        <label v-if="currentRelationships.endedRelationshipCount || currentRelationships.missingRelationshipCount"><input v-model="preserveEndedMissing" type="checkbox" :disabled="busy"> {{ t("registry.restoration.preserveEndedMissing") }}</label>
      </section>
      <section v-if="review.relationships.length" :aria-label="t('registry.merge.relationships')">
        <h5>{{ t("registry.merge.relationships") }}</h5>
        <p>{{ t("registry.restoration.relationshipsReturn") }}</p>
        <ul><li v-for="link in review.relationships" :key="link.relationshipId">{{ link.relatedDisplayName }} · {{ t(`registry.relationships.kind.${link.kind}`) }} · {{ t(`registry.relationships.direction.${link.direction}`) }}</li></ul>
      </section>
      <section v-if="review.labels.length && !currentLabels" :aria-label="t('registry.merge.labels')">
        <h5>{{ t("registry.merge.labels") }}</h5>
        <p>{{ t("registry.restoration.labelsReturn") }}</p>
        <ul><li v-for="entry in review.labels" :key="entry.labelId">{{ entry.label }}<span v-if="entry.retired"> · {{ t("registry.labels.retired") }}</span></li></ul>
      </section>
      <section v-if="currentLabels" :aria-label="t('registry.restoration.currentLabels')">
        <h5>{{ t("registry.restoration.currentLabels") }}</h5>
        <p>{{ t("registry.restoration.currentLabelsHelp") }}</p>
        <ul><li v-for="entry in currentLabels.labels" :key="entry.labelId">
          <span v-if="entry.missing">{{ entry.label }} · {{ t("registry.restoration.removedLabel") }}</span>
          <label v-else><input v-model="selectedLabels" type="checkbox" :value="entry.labelId" :disabled="busy"> {{ t("registry.restoration.returnLabel",{label:entry.label}) }}</label>
          <span v-if="entry.changed" class="pill">{{ t("registry.restoration.changed") }}</span>
          <span v-if="entry.retired"> · {{ t("registry.labels.retired") }}</span>
          <small v-if="entry.assignedAt">{{ t("registry.restoration.assignedAt") }}: {{ formatDateTime(entry.assignedAt,locale) }}</small>
        </li></ul>
        <label v-if="currentLabels.missingLabelCount"><input v-model="keepRemovedLabels" type="checkbox" :disabled="busy"> {{ t("registry.restoration.keepRemovedLabels") }}</label>
      </section>
      <h5 v-if="contacts.length">{{ t("registry.contacts.title") }}</h5>
      <ul v-if="contacts.length">
        <li v-for="contact in contacts" :key="contact.contactId">
          <label><input v-model="selectedContacts" type="checkbox" :value="contact.contactId" :disabled="busy"> {{ t("registry.restoration.returnContact",{value:contact.value}) }}</label>
          <span v-if="contactChanged(contact.contactId)" class="pill">{{ t("registry.restoration.changed") }}</span>
          <small>{{ t(`registry.contacts.consentValue.${contact.consent}`) }} · {{ t(contact.verified ? "registry.contacts.verified" : "registry.contacts.unverified") }}
            <template v-if="contact.primary"> · {{ t("registry.contacts.primary") }}</template></small>
        </li>
      </ul>
      <h5 v-if="review.references.length">{{ t("registry.references.title") }}</h5>
      <ul v-if="review.references.length">
        <li v-for="reference in references" :key="reference.referenceId">
          <label><input v-model="selectedReferences" type="checkbox" :value="reference.referenceId" :disabled="busy"> {{ t("registry.restoration.returnReference",{value:reference.value}) }}</label>
          <span v-if="referenceChanged(reference.referenceId)" class="pill">{{ t("registry.restoration.changed") }}</span>
          <small>{{ reference.source }}</small>
        </li>
        <li v-for="record in review.references.filter(item=>item.missing)" :key="record.referenceId">
          {{ t("registry.restoration.removedReference",{id:record.referenceId}) }}
        </li>
      </ul>
      <label v-if="review.missingReferenceCount"><input v-model="keepRemoved" type="checkbox" :disabled="busy"> {{ t("registry.restoration.keepRemoved") }}</label>
      <label><input v-model="confirmed" type="checkbox" :disabled="busy"> {{ t("registry.restoration.acknowledge") }}</label>
      <button type="button" class="button button-primary" :disabled="!canApply" @click="apply">{{ t("registry.restoration.apply") }}</button>
    </template>
  </section>
</template>

<style scoped>
.registry-restoration { display:grid; min-width:0; overflow-wrap:anywhere; gap:0.75rem; border:1px solid var(--border-color, #ccd2da); padding:1rem; }
.registry-restoration li { display:grid; gap:0.3rem; margin-block:0.5rem; }
</style>
