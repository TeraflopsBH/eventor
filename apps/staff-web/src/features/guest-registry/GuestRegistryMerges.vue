<script setup lang="ts">
import { formatDateTime } from "../../i18n/format";
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type GuestRegistryMergeHistory, type GuestRegistryMergePreview, type OngoingGuestRegistryMergePreview, type ClosedOverlapGuestRegistryMergePreview, type OperationalOverlapGuestRegistryMergePreview, type OperationalRegistryChoice, type GuestRegistryProfile, type GuestRegistryRelationship, type RegistryContact, type GuestRegistryReference, type RegistryLabel } from "../../api";
import GuestRegistryRestoration from "./GuestRegistryRestoration.vue";
import { formatApiError } from "../../i18n/api-errors";

const props = defineProps<{ organizationId: string; source: GuestRegistryProfile | null }>();
const emit = defineEmits<{ changed: [] }>();
const { t, locale } = useI18n();
const fullName = (profile: GuestRegistryProfile) => `${profile.firstName} ${profile.lastName}`;
const sourceName = props.source ? fullName(props.source) : "";
const query = ref(Array.from(sourceName).length <= 200 ? sourceName : props.source?.lastName ?? "");
const appliedQuery = ref(query.value);
const candidates = ref<GuestRegistryProfile[] | null>(null);
type RegistryMergeReview=GuestRegistryMergePreview|OngoingGuestRegistryMergePreview|ClosedOverlapGuestRegistryMergePreview|OperationalOverlapGuestRegistryMergePreview;
const preview=ref<RegistryMergeReview|null>(null);
const includeOperationalOverlaps=ref(false),preserveOperationalRecord=ref(false),operationalDraft=ref<Record<string,string>>({});
const includeOngoing=ref(false),preserveOngoingRecords=ref(false),includeClosedOverlaps=ref(false),preserveClosedRecords=ref(false);
function isOngoingReview(review:RegistryMergeReview):review is OngoingGuestRegistryMergePreview {
  return "ongoingReferenceReview" in review && review.ongoingReferenceReview===true;
}
function isClosedReview(review:RegistryMergeReview):review is ClosedOverlapGuestRegistryMergePreview {
 return "closedOverlapReview" in review&&review.closedOverlapReview===true;
}
function isOperationalReview(review:RegistryMergeReview):review is OperationalOverlapGuestRegistryMergePreview {
 return "operationalOverlapReview" in review&&review.operationalOverlapReview===true;
}
const operationalPreview=computed(()=>preview.value&&isOperationalReview(preview.value)?preview.value:null);
const closedPreview=computed(()=>preview.value&&(isClosedReview(preview.value)||isOperationalReview(preview.value)&&preview.value.closedOverlapEventCount>0)?preview.value:null);
const operationalSelectionCurrent=computed(()=>!operationalPreview.value||operationalPreview.value.operationalOverlapEvents.every(event=>
 operationalPreview.value?.operationalChoices.some(choice=>choice.eventId===event.eventId&&choice.participationId===operationalDraft.value[event.eventId])));
function refreshOperationalReview():void {
 const reviewed=operationalPreview.value;
 if(!reviewed||busy.value)return;
 const choices=reviewed.operationalOverlapEvents.map(event=>({eventId:event.eventId,participationId:operationalDraft.value[event.eventId]??""}));
 if(choices.some(choice=>!choice.participationId))return;
 void run(()=>loadReview(reviewed.destination,choices));
}
const ongoingPreview=computed(()=>preview.value&&(isOngoingReview(preview.value)||isClosedReview(preview.value)||isOperationalReview(preview.value))?preview.value:null);
const needsOngoingAcknowledgement=computed(()=>!!preview.value&&(isOngoingReview(preview.value)||(isClosedReview(preview.value)||isOperationalReview(preview.value))&&preview.value.ongoingEventCount>0));
const history = ref<GuestRegistryMergeHistory | null>(null);
const correctionLabels=ref(false),correctionRelationships=ref(false);
const correctionMergeId=ref<string|null>(null);
const transferContacts = ref(false);
const retainMatchingContacts = ref(false);
const mergeRequests = new Map<string, string>();
const transferReferences = ref(false);
const transferLabels = ref(false);
const transferRelationships = ref(false);
const sourceReferences = ref<GuestRegistryReference[]>([]);
const destinationReferences = ref<GuestRegistryReference[]>([]);
const referenceRows = computed(() => [
  ...sourceReferences.value.map(reference=>({...reference,profile:"source"})),
  ...destinationReferences.value.map(reference=>({...reference,profile:"destination"})),
]);
const sourceContacts = ref<RegistryContact[]>([]);
const destinationContacts = ref<RegistryContact[]>([]);
type MergeContactRow = RegistryContact & { profile: "source" | "destination" };
const correctionReviewNotice = ref("");
const contactRows = computed<MergeContactRow[]>(() => [
  ...sourceContacts.value.map(contact=>({...contact,profile:"source" as const})),
  ...destinationContacts.value.map(contact=>({...contact,profile:"destination" as const})),
]);
type MergeRelationshipRow = GuestRegistryRelationship & { profile: "source" | "destination" };
const relationshipConflictRows = computed<MergeRelationshipRow[]>(() => {
  const reviewed = preview.value;
  if (!reviewed || !["relationship_self_link", "relationship_conflict"].includes(reviewed.blocker ?? "")) return [];
  const rows: MergeRelationshipRow[] = [
    ...reviewed.sourceRelationships.map(link => ({ ...link, profile: "source" as const })),
    ...reviewed.destinationRelationships.map(link => ({ ...link, profile: "destination" as const })),
  ];
  const seen = new Set<string>();
  return rows.filter(link => {
    const other = link.profile === "source" ? "destination" : "source";
    const conflicts = link.relatedPersonId === reviewed[other].personId || rows.some(candidate =>
      candidate.profile === other && !candidate.endedAt && candidate.relatedPersonId === link.relatedPersonId &&
      candidate.kind === link.kind && candidate.direction === link.direction);
    if (link.endedAt || !conflicts || seen.has(link.relationshipId)) return false;
    seen.add(link.relationshipId);
    return true;
  });
});
type MergeLabelRow = RegistryLabel & { profile: "source" | "destination" };
const labelConflictRows = computed<MergeLabelRow[]>(() => {
  const reviewed = preview.value;
  if (reviewed?.blocker !== "label_conflict") return [];
  const sourceIds = new Set(reviewed.sourceLabels.map(label => label.labelId));
  const destinationIds = new Set(reviewed.destinationLabels.map(label => label.labelId));
  return [
    ...reviewed.sourceLabels.filter(label => destinationIds.has(label.labelId)).map(label => ({ ...label, profile: "source" as const })),
    ...reviewed.destinationLabels.filter(label => sourceIds.has(label.labelId)).map(label => ({ ...label, profile: "destination" as const })),
  ];
});
const reviewHeading = ref<HTMLElement | null>(null);
let active = true;
let reviewGeneration=0,runGeneration=0;
onBeforeUnmount(() => { active = false;runGeneration+=1;clearMergeReview(); });
const offset = ref(0);
const nextOffset = ref<number | null>(null);
const busy = ref(false);
const error = ref("");
const nameFields = ["firstName", "lastName", "displayName", "preferredName"] as const;

async function run(operation: () => Promise<void>): Promise<void> {
  const generation=++runGeneration;
  busy.value = true;
  error.value = "";
  try {
    await operation();
  } catch (failure) {
    if (!active || generation!==runGeneration) return;
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) {
      clearMergeReview();
      candidates.value = null;
      preview.value = null;
      history.value = null;
      correctionMergeId.value = null;
      correctionReviewNotice.value = "";
      sourceContacts.value = [];
      destinationContacts.value = [];
      transferContacts.value = false;
      retainMatchingContacts.value = false;
      transferReferences.value = false;
      transferLabels.value = false;
      transferRelationships.value = false;
      sourceReferences.value = [];
      destinationReferences.value = [];
    }
    error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("registry.merge.failed");
  } finally {
    if(active&&generation===runGeneration)busy.value = false;
  }
}

async function load(pageOffset: number): Promise<void> {
  const generation=runGeneration;
  if (props.source) {
    const { data } = await api.searchGuestRegistry(props.organizationId, { query: appliedQuery.value, archived: false, offset: pageOffset });
    if(!active||generation!==runGeneration)return;
    candidates.value = data.people.filter(({ personId }) => personId !== props.source?.personId);
    nextOffset.value = data.nextOffset;
  } else {
    const { data } = await api.getGuestRegistryMerges(props.organizationId, pageOffset);
    if(!active||generation!==runGeneration)return;
    history.value = data;
    nextOffset.value = data.nextOffset;
  }
  offset.value = pageOffset;
}

function clearMergeReview():number {
  reviewGeneration+=1;
  mergeRequests.clear();
  preview.value = null;
  transferContacts.value = false;
  retainMatchingContacts.value = false;
  transferReferences.value = false;
  transferLabels.value = false;
  transferRelationships.value = false;
  sourceReferences.value = [];
  destinationReferences.value = [];
  sourceContacts.value = [];
  destinationContacts.value = [];
  preserveOngoingRecords.value=false;
  preserveClosedRecords.value=false;
  preserveOperationalRecord.value=false;operationalDraft.value={};
  return reviewGeneration;
}
function resetOngoingMode():void { clearMergeReview();error.value=""; }
function search(): void {
  appliedQuery.value = query.value.trim();
  clearMergeReview();
  void run(() => load(0));
}

async function loadReview(destination: GuestRegistryProfile,choices:OperationalRegistryChoice[]=[]): Promise<void> {
  const source = props.source;
  if (!active || !source) return;
  const generation=clearMergeReview(),viewRun=runGeneration,ongoing=includeOngoing.value,closed=includeClosedOverlaps.value,operational=includeOperationalOverlaps.value;
  const current=()=>active&&reviewGeneration===generation&&runGeneration===viewRun&&props.source?.personId===source.personId;
  try {
  const reviewed = (await (operational?api.previewOperationalOverlapGuestRegistryMerge(source.personId,destination.personId,choices):closed?api.previewClosedOverlapGuestRegistryMerge(source.personId,destination.personId):ongoing?api.previewOngoingGuestRegistryMerge(source.personId,destination.personId):api.previewGuestRegistryMerge(source.personId,destination.personId))).data;
  if (!current()) return;
  if ((!reviewed.blocker && reviewed.contactCount>0) || reviewed.blocker === "contact_conflict") {
    const [from,to] = await Promise.all([
      api.getGuestRegistryContacts(source.personId),api.getGuestRegistryContacts(destination.personId),
    ]);
    if (!current()) return;
    if (!from.data.canManage || !to.data.canManage) throw new ApiError("Contact access changed",403,"FORBIDDEN");
    sourceContacts.value = from.data.contacts;
    destinationContacts.value = to.data.contacts;
  }
  if (!reviewed.blocker && reviewed.referenceCount>0) {
    const [from,to] = await Promise.all([
      api.getGuestRegistryReferences(source.personId),api.getGuestRegistryReferences(destination.personId),
    ]);
    if (!current()) return;
    if (!from.data.canManage || !to.data.canManage) throw new ApiError("Reference access changed",403,"FORBIDDEN");
    sourceReferences.value = from.data.references;
    destinationReferences.value = to.data.references;
  }
  preview.value = reviewed;
  if(isOperationalReview(reviewed))operationalDraft.value=Object.fromEntries(reviewed.operationalChoices.map(choice=>[choice.eventId,choice.participationId]));
  await nextTick();if(current())reviewHeading.value?.focus();
  } catch(failure) { if(current())throw failure; }
}

function review(destination: GuestRegistryProfile): void {
  correctionReviewNotice.value = "";
  void run(() => loadReview(destination));
}

function canClearPrimary(contact: MergeContactRow): boolean {
  return contact.primary && contactRows.value.some(other =>
    other.contactId !== contact.contactId && other.kind === contact.kind && other.primary);
}

function clearPrimary(contact: MergeContactRow): void {
  const reviewed = preview.value;
  if (!active || busy.value || reviewed?.blocker !== "contact_conflict" || !canClearPrimary(contact)) return;
  const person = reviewed[contact.profile];
  if (!window.confirm(t("registry.merge.confirmClearPrimary", { name: fullName(person), value: contact.value }))) return;
  void run(async () => {
    // Invalidate the old review before editing; merge remains a separate, explicit command.
    preview.value = null;
    correctionReviewNotice.value = "";
    await api.updateGuestRegistryContact(person.personId, contact.contactId, {
      expectedRevision: contact.revision, consent: contact.consent, primary: false,
    });
    if (!active) return;
    correctionReviewNotice.value = t("registry.merge.primaryUpdated");
    await loadReview(reviewed.destination);
  });
}

function endConflictingRelationship(link: MergeRelationshipRow): void {
  const reviewed = preview.value;
  if (!active || busy.value || !reviewed || !relationshipConflictRows.value.some(row =>
    row.relationshipId === link.relationshipId && row.profile === link.profile)) return;
  const person = reviewed[link.profile];
  if (!window.confirm(t("registry.merge.confirmEndRelationship", {
    profile: t(`registry.merge.${link.profile}`), name: person.displayName || fullName(person),
    related: link.relatedDisplayName, kind: t(`registry.relationships.kind.${link.kind}`),
    direction: t(`registry.relationships.direction.${link.direction}`),
  }))) return;
  void run(async () => {
    preview.value = null;
    transferContacts.value = false;
    retainMatchingContacts.value = false;
    transferReferences.value = false;
    transferLabels.value = false;
    transferRelationships.value = false;
    correctionReviewNotice.value = "";
    await api.endGuestRegistryRelationship(person.personId, link.relationshipId);
    if (!active) return;
    correctionReviewNotice.value = t("registry.merge.relationshipEnded");
    await loadReview(reviewed.destination);
  });
}

function removeConflictingLabel(label: MergeLabelRow): void {
  const reviewed = preview.value;
  if (!active || busy.value || reviewed?.blocker !== "label_conflict" || !labelConflictRows.value.some(row =>
    row.profile === label.profile && row.labelId === label.labelId)) return;
  const person = reviewed[label.profile];
  const assignments = label.profile === "source" ? reviewed.sourceLabels : reviewed.destinationLabels;
  const remaining = assignments.filter(item => item.labelId !== label.labelId).map(item => item.labelId);
  if (!window.confirm(t("registry.merge.confirmRemoveLabel", {
    profile: t(`registry.merge.${label.profile}`), name: person.displayName || fullName(person), label: label.label,
  }))) return;
  void run(async () => {
    preview.value = null;
    transferContacts.value = false;
    retainMatchingContacts.value = false;
    transferReferences.value = false;
    transferLabels.value = false;
    transferRelationships.value = false;
    correctionReviewNotice.value = "";
    await api.setRegistryPersonLabels(person.personId, person.revision, remaining);
    if (!active) return;
    correctionReviewNotice.value = t("registry.merge.labelRemoved");
    await loadReview(reviewed.destination);
    if (!active) return;
    await nextTick();
    if (active) reviewHeading.value?.focus();
  });
}

function merge(): void {
  const resolution = preview.value;
  if (!active || busy.value || !resolution || resolution.blocker || (needsOngoingAcknowledgement.value&&!preserveOngoingRecords.value) || (!!closedPreview.value&&!preserveClosedRecords.value) || (isOperationalReview(resolution)&&(!preserveOperationalRecord.value||!operationalSelectionCurrent.value)) || (resolution.matchingContactsPresent && !retainMatchingContacts.value) || (resolution.contactCount>0 && !transferContacts.value) || (resolution.referenceCount>0 && !transferReferences.value) || (resolution.labelCount>0 && !transferLabels.value) || (resolution.relationshipCount>0 && !transferRelationships.value) ||
      !window.confirm(t("registry.merge.confirm", { source: fullName(resolution.source), destination: fullName(resolution.destination) }))) return;
  void run(async () => {
    const meaning = JSON.stringify([isOperationalReview(resolution),preserveOperationalRecord.value,isOperationalReview(resolution)?resolution.operationalChoices:null,isClosedReview(resolution),preserveClosedRecords.value,isOngoingReview(resolution),preserveOngoingRecords.value,resolution.reviewId, resolution.matchingContactsPresent, transferContacts.value, transferReferences.value, transferLabels.value, transferRelationships.value]);
    const key = mergeRequests.get(meaning) ?? crypto.randomUUID();
    mergeRequests.set(meaning, key);
    if(isOperationalReview(resolution))await api.commitOperationalOverlapGuestRegistryMerge(resolution,transferContacts.value,transferReferences.value,transferLabels.value,transferRelationships.value,key);
    else if(isClosedReview(resolution))await api.commitClosedOverlapGuestRegistryMerge(resolution,transferContacts.value,transferReferences.value,transferLabels.value,transferRelationships.value,key);
    else if(isOngoingReview(resolution))await api.commitOngoingGuestRegistryMerge(resolution,transferContacts.value,transferReferences.value,transferLabels.value,transferRelationships.value,key);
    else await api.commitGuestRegistryMerge(resolution,transferContacts.value,transferReferences.value,transferLabels.value,transferRelationships.value,key);
    if (!active) return;
    mergeRequests.clear();
    emit("changed");
  });
}

function restore(entry: GuestRegistryMergeHistory["merges"][number]): void {
  if (!window.confirm(t("registry.merge.confirmRestore", { source: entry.sourceName }))) return;
  void run(async () => {
    await api.restoreGuestRegistryMerge(props.organizationId, entry.mergeId);
    await load(offset.value);
    emit("changed");
  });
}

function reviewRestoration(entry:GuestRegistryMergeHistory["merges"][number],currentLabels=false,currentRelationships=false):void {
  correctionRelationships.value=currentRelationships;
  correctionLabels.value=currentLabels;
  error.value="";correctionMergeId.value=entry.mergeId;
}
function restorationApplied():void {
  correctionMergeId.value=null;
  void run(async()=>{await load(offset.value);emit("changed");});
}

function formatTime(value: string): string {
  return formatDateTime(value, locale.value);
}

onMounted(() => run(() => load(0)));
</script>

<template>
  <section class="registry-merge" aria-labelledby="registry-merge-heading">
    <h3 id="registry-merge-heading" ref="reviewHeading" tabindex="-1">{{ t(source ? "registry.merge.review" : "registry.merge.history") }}</h3>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-if="error && mergeRequests.size">{{ t("matchingContacts.retryHelp") }}</p>
    <p v-if="correctionReviewNotice" role="status">{{ correctionReviewNotice }}</p>
    <template v-if="source">
      <label class="checkbox-label"><input v-model="includeOperationalOverlaps" type="checkbox" :disabled="busy" @change="resetOngoingMode"> {{t('operationalRegistryOverlap.include')}}</label>
      <p v-if="includeOperationalOverlaps">{{t('operationalRegistryOverlap.help')}}</p>
      <label v-if="!includeOperationalOverlaps" class="checkbox-label"><input v-model="includeClosedOverlaps" type="checkbox" :disabled="busy" @change="resetOngoingMode"> {{ t("closedRegistryOverlap.include") }}</label>
      <p v-if="includeClosedOverlaps&&!includeOperationalOverlaps">{{t("closedRegistryOverlap.help")}}</p>
      <label v-if="!includeClosedOverlaps&&!includeOperationalOverlaps" class="checkbox-label"><input v-model="includeOngoing" type="checkbox" :disabled="busy" @change="resetOngoingMode"> {{ t("ongoingRegistryMerge.include") }}</label>
      <p v-if="!includeOperationalOverlaps" class="muted">{{ t("ongoingRegistryMerge.help") }}</p>
      <form @submit.prevent="search">
        <label>{{ t("registry.merge.destinationSearch") }} <input v-model="query" maxlength="200" :disabled="busy"></label>
        <button class="button button-secondary" type="submit" :disabled="busy">{{ t("registry.search") }}</button>
      </form>
      <ul v-if="candidates?.length">
        <li v-for="candidate in candidates" :key="candidate.personId">
          <span>{{ fullName(candidate) }}<template v-if="candidate.displayName"> · {{ candidate.displayName }}</template></span>
          <button class="button button-secondary" type="button" :disabled="busy"
            :aria-label="t('registry.merge.compareNamed', { name: candidate.displayName || fullName(candidate) })" @click="review(candidate)">
            {{ t("registry.merge.compare") }}
          </button>
        </li>
      </ul>
      <p v-else-if="candidates" class="muted">{{ t("registry.merge.noCandidates") }}</p>
      <section v-if="operationalPreview" class="operational-overlap-choices" :aria-label="t('operationalRegistryOverlap.selection')">
        <h4>{{t('operationalRegistryOverlap.selection')}}</h4>
        <p>{{t('operationalRegistryOverlap.prerequisites')}}</p>
        <fieldset v-for="event in operationalPreview.operationalOverlapEvents" :key="event.eventId">
          <legend>{{event.eventTitle}} ({{event.eventCode}}) · {{t(`events.status.${event.status}`)}}</legend>
          <p v-if="event.activeOperationalResolution">{{t('operationalRegistryOverlap.existingResolution')}}</p>
          <label>{{t('operationalRegistryOverlap.choose',{event:event.eventTitle})}}
            <select v-model="operationalDraft[event.eventId]" :disabled="busy||event.activeOperationalResolution" @change="preserveOperationalRecord=false">
              <option value="">{{t('operationalRegistryOverlap.noSelection')}}</option>
              <option v-for="record in event.participations" :key="record.participationId" :value="record.participationId" :disabled="record.status==='cancelled'">
                {{record.displayName||t('closedRegistryOverlap.record')}} · {{record.participationCode}} · {{t(`registry.participationStatus.${record.status}`)}}
              </option>
            </select>
          </label>
          <ul><li v-for="record in event.participations" :key="record.participationId">
            <strong>{{record.displayName||t('closedRegistryOverlap.record')}}</strong> · {{record.participationCode}} · {{t(`registry.participationStatus.${record.status}`)}}
            <span v-if="record.outstandingInvitations.length"> · {{t('operationalRegistryOverlap.invitations',{count:record.outstandingInvitations.length})}}</span>
            <span v-if="record.attendanceCount||record.credentialCount"> · {{t('operationalRegistryOverlap.physicalBlocker')}}</span>
          </li></ul>
        </fieldset>
        <button class="button button-secondary" type="button" :disabled="busy||!operationalPreview.operationalOverlapEvents.length||operationalPreview.operationalOverlapEvents.some(event=>!operationalDraft[event.eventId])" @click="refreshOperationalReview">{{t('operationalRegistryOverlap.reviewChoices')}}</button>
        <p v-if="!operationalSelectionCurrent" role="status">{{t('operationalRegistryOverlap.refreshRequired')}}</p>
      </section>
      <div v-if="preview" class="table-scroll registry-merge-review">
        <table class="data-table">
          <caption>{{ t("registry.merge.comparison") }}</caption>
          <thead><tr><th scope="col">{{ t("registry.merge.field") }}</th>
            <th scope="col">{{ t("registry.merge.source") }}</th>
            <th scope="col">{{ t("registry.merge.destination") }}</th></tr></thead>
          <tbody>
            <tr v-for="field in nameFields" :key="field">
              <th scope="row">{{ t(`registry.${field}`) }}</th>
              <td>{{ preview.source[field] ?? "—" }}</td>
              <td>{{ preview.destination[field] ?? "—" }}</td>
            </tr>
          </tbody>
        </table>
        <section v-if="preview.sourceLabels.length || preview.destinationLabels.length" :aria-label="t('registry.merge.labels')">
          <h4>{{ t("registry.merge.labels") }}</h4>
          <p>{{ t("registry.merge.labelImpact") }}</p>
          <table class="data-table">
            <thead><tr><th scope="col">{{ t("registry.merge.source") }}</th><th scope="col">{{ t("registry.merge.destination") }}</th></tr></thead>
            <tbody><tr><td><ul><li v-for="label in preview.sourceLabels" :key="label.labelId">{{ label.label }}<span v-if="label.retired"> · {{ t("registry.labels.retired") }}</span></li></ul></td>
              <td><ul><li v-for="label in preview.destinationLabels" :key="label.labelId">{{ label.label }}<span v-if="label.retired"> · {{ t("registry.labels.retired") }}</span></li></ul></td></tr></tbody>
          </table>
        </section>
        <section v-if="preview.sourceRelationships.length" :aria-label="t('registry.merge.relationships')">
          <h4>{{ t("registry.merge.relationships") }}</h4>
          <p>{{ t("registry.merge.relationshipImpact") }}</p>
          <table class="data-table"><thead><tr><th scope="col">{{ t("registry.merge.source") }}</th><th scope="col">{{ t("registry.merge.destination") }}</th></tr></thead>
            <tbody><tr><td><ul><li v-for="link in preview.sourceRelationships" :key="link.relationshipId">{{ link.relatedDisplayName }} · {{ t(`registry.relationships.kind.${link.kind}`) }} · {{ t(`registry.relationships.direction.${link.direction}`) }}</li></ul></td>
              <td><ul><li v-for="link in preview.destinationRelationships" :key="link.relationshipId">{{ link.relatedDisplayName }} · {{ t(`registry.relationships.kind.${link.kind}`) }} · {{ t(`registry.relationships.direction.${link.direction}`) }}</li></ul></td></tr></tbody>
          </table>
        </section>
        <p v-if="preview.blocker" role="status">{{ t(`registry.merge.blocker.${preview.blocker}`) }}</p>
        <section v-if="labelConflictRows.length" aria-labelledby="merge-label-conflict-heading">
          <h4 id="merge-label-conflict-heading">{{ t("registry.merge.labelConflictReview") }}</h4>
          <p>{{ t("registry.merge.labelConflictHelp") }}</p>
          <ul class="label-conflict-list">
            <li v-for="label in labelConflictRows" :key="label.profile + label.labelId" :data-label-profile="label.profile" :data-label-id="label.labelId">
              <strong>{{ t(`registry.merge.${label.profile}`) }} · {{ preview[label.profile].displayName || fullName(preview[label.profile]) }}</strong>
              <span>{{ label.label }}<template v-if="label.retired"> · {{ t("registry.labels.retired") }}</template></span>
              <button class="button button-secondary" type="button" :disabled="busy"
                :aria-label="t('registry.merge.removeLabelNamed', { label: label.label, profile: t(`registry.merge.${label.profile}`), name: preview[label.profile].displayName || fullName(preview[label.profile]) })"
                @click="removeConflictingLabel(label)">{{ t("registry.merge.removeLabel") }}</button>
            </li>
          </ul>
        </section>
        <section v-if="relationshipConflictRows.length" aria-labelledby="merge-relationship-conflict-heading">
          <h4 id="merge-relationship-conflict-heading">{{ t("registry.merge.relationshipConflictReview") }}</h4>
          <p>{{ t("registry.merge.relationshipConflictHelp") }}</p>
          <table class="data-table">
            <thead><tr><th scope="col">{{ t("registry.merge.relationshipProfile") }}</th>
              <th scope="col">{{ t("registry.relationships.relatedPerson") }}</th>
              <th scope="col">{{ t("registry.relationships.relationshipKind") }}</th>
              <th scope="col">{{ t("registry.relationships.relationshipDirection") }}</th>
              <th scope="col">{{ t("registry.relationships.end") }}</th></tr></thead>
            <tbody><tr v-for="link in relationshipConflictRows" :key="link.relationshipId">
              <td>{{ t(`registry.merge.${link.profile}`) }} · {{ preview[link.profile].displayName || fullName(preview[link.profile]) }}</td>
              <td>{{ link.relatedDisplayName }}</td><td>{{ t(`registry.relationships.kind.${link.kind}`) }}</td>
              <td>{{ t(`registry.relationships.direction.${link.direction}`) }}</td>
              <td><button class="button button-secondary" type="button" :disabled="busy"
                :aria-label="t('registry.merge.endRelationshipNamed', { profile: t(`registry.merge.${link.profile}`), name: preview[link.profile].displayName || fullName(preview[link.profile]), related: link.relatedDisplayName, kind: t(`registry.relationships.kind.${link.kind}`), direction: t(`registry.relationships.direction.${link.direction}`) })"
                @click="endConflictingRelationship(link)">{{ t("registry.merge.endRelationship") }}</button></td>
            </tr></tbody>
          </table>
        </section>
        <section v-if="preview.blocker === 'contact_conflict'" aria-labelledby="merge-contact-conflict-heading">
          <h4 id="merge-contact-conflict-heading">{{ t("registry.merge.contactConflictReview") }}</h4>
          <p>{{ t("registry.merge.contactConflictHelp") }}</p>
          <table class="data-table">
            <thead><tr>
              <th scope="col">{{ t("registry.merge.field") }}</th>
              <th scope="col">{{ t("registry.contacts.kind") }}</th>
              <th scope="col">{{ t("registry.contacts.value") }}</th>
              <th scope="col">{{ t("registry.contacts.consent") }}</th>
              <th scope="col">{{ t("common.actions") }}</th>
            </tr></thead>
            <tbody><tr v-for="contact in contactRows" :key="contact.contactId">
              <th scope="row">{{ t(`registry.merge.${contact.profile}`) }}</th>
              <td>{{ t(`registry.contacts.${contact.kind}`) }}</td>
              <td>{{ contact.value }}
                <small v-if="contact.primary">{{ t("registry.contacts.primary") }}</small>
                <small>{{ t(contact.verified ? "registry.contacts.verified" : "registry.contacts.unverified") }}</small>
              </td>
              <td>{{ t(`registry.contacts.consentValue.${contact.consent}`) }}</td>
              <td><button v-if="canClearPrimary(contact)" class="button button-secondary" type="button"
                :disabled="busy" :aria-label="t('registry.merge.clearPrimaryNamed', { value: contact.value, name: fullName(preview[contact.profile]) })"
                @click="clearPrimary(contact)">{{ t("registry.merge.clearPrimary") }}</button></td>
            </tr></tbody>
          </table>
        </section>
        <template v-if="!preview.blocker">
          <p>{{ t("registry.merge.resolution") }}</p>
          <template v-if="preview.contactCount">
            <h4>{{ t("registry.merge.contacts") }}</h4>
            <div class="table-scroll">
              <table class="data-table">
                <thead><tr>
                  <th scope="col">{{ t("registry.merge.field") }}</th>
                  <th scope="col">{{ t("registry.contacts.kind") }}</th>
                  <th scope="col">{{ t("registry.contacts.value") }}</th>
                  <th scope="col">{{ t("registry.contacts.consent") }}</th>
                </tr></thead>
                <tbody><tr v-for="contact in contactRows" :key="contact.contactId">
                  <td>{{ t(`registry.merge.${contact.profile}`) }}</td>
                  <td>{{ t(`registry.contacts.${contact.kind}`) }}</td>
                  <td>{{ contact.value }}
                    <small v-if="contact.primary">{{ t("registry.contacts.primary") }}</small>
                    <small>{{ t(contact.verified ? "registry.contacts.verified" : "registry.contacts.unverified") }}</small>
                  </td>
                  <td>{{ t(`registry.contacts.consentValue.${contact.consent}`) }}</td>
                </tr></tbody>
              </table>
            </div>
            <label><input v-model="transferContacts" type="checkbox" :disabled="busy"> {{ t("registry.merge.transferContacts") }}</label>
            <p>{{ t("registry.merge.contactCorrection") }}</p>
            <template v-if="preview.matchingContactsPresent">
              <p>{{ t("matchingContacts.retainedNotice") }}</p>
              <label><input v-model="retainMatchingContacts" type="checkbox" :disabled="busy"> {{ t("matchingContacts.retainConfirm") }}</label>
            </template>
          </template>
          <template v-if="preview.referenceCount">
            <h4>{{ t("registry.merge.references") }}</h4>
            <div class="table-scroll"><table class="data-table">
              <thead><tr>
                <th scope="col">{{ t("registry.merge.field") }}</th>
                <th scope="col">{{ t("registry.references.source") }}</th>
                <th scope="col">{{ t("registry.references.value") }}</th>
              </tr></thead>
              <tbody><tr v-for="reference in referenceRows" :key="reference.referenceId">
                <td>{{ t(`registry.merge.${reference.profile}`) }}</td><td>{{ reference.source }}</td><td>{{ reference.value }}</td>
              </tr></tbody>
            </table></div>
            <label><input v-model="transferReferences" type="checkbox" :disabled="busy"> {{ t("registry.merge.transferReferences") }}</label>
            <p>{{ t("registry.merge.referenceCorrection") }}</p>
          </template>
          <template v-if="preview.relationshipCount">
            <label><input v-model="transferRelationships" type="checkbox" :disabled="busy"> {{ t("registry.merge.transferRelationships") }}</label>
            <p>{{ t("registry.merge.relationshipCorrection") }}</p>
          </template>
          <template v-if="preview.labelCount">
            <label><input v-model="transferLabels" type="checkbox" :disabled="busy"> {{ t("registry.merge.transferLabels") }}</label>
            <p>{{ t("registry.merge.labelCorrection") }}</p>
          </template>
          <label v-if="operationalPreview" class="checkbox-label"><input v-model="preserveOperationalRecord" type="checkbox" :disabled="busy||!operationalSelectionCurrent">{{t('operationalRegistryOverlap.acknowledge')}}</label>
          <template v-if="ongoingPreview&&needsOngoingAcknowledgement">
            <h4>{{ t("ongoingRegistryMerge.events",{count:ongoingPreview.ongoingEventCount}) }}</h4>
            <ul><li v-for="event in ongoingPreview.ongoingEvents" :key="event.eventId">{{ event.title }} ({{ event.eventCode }}) · {{ t(`events.status.${event.status}`) }}</li></ul>
            <label class="checkbox-label"><input v-model="preserveOngoingRecords" type="checkbox" :disabled="busy"> {{ t("ongoingRegistryMerge.acknowledge") }}</label>
          </template>
          <section v-if="closedPreview" class="closed-overlap-review">
            <h4>{{t('closedRegistryOverlap.events',{count:closedPreview.closedOverlapEventCount})}}</h4>
            <p>{{t('closedRegistryOverlap.preservation')}}</p>
            <ul><li v-for="event in closedPreview.closedOverlapEvents" :key="event.eventId">
              <strong>{{event.eventTitle}} ({{event.eventCode}})</strong> · {{t(`events.status.${event.status}`)}}
              <p>{{t('registry.merge.source')}}: {{event.sourceParticipation.displayName||t('closedRegistryOverlap.record')}} · {{t(`registry.participationStatus.${event.sourceParticipation.status}`)}}</p>
              <ul><li v-for="record in event.destinationParticipations" :key="record.participationId">{{t('registry.merge.destination')}}: {{record.displayName||t('closedRegistryOverlap.record')}} · {{t(`registry.participationStatus.${record.status}`)}}</li></ul>
            </li></ul>
            <label class="checkbox-label"><input v-model="preserveClosedRecords" type="checkbox" :disabled="busy">{{t('closedRegistryOverlap.acknowledge')}}</label>
          </section>
          <template v-if="preview.historicalCount">
            <h4>{{ t(ongoingPreview?"ongoingRegistryMerge.sourceEvents":"registry.merge.historicalEvents") }}</h4>
            <p>{{ t(ongoingPreview?"ongoingRegistryMerge.preservation":"registry.merge.historicalImpact") }}</p>
            <ul>
              <li v-for="item in preview.historicalEvents" :key="item.eventId">
                {{ item.eventTitle }} ({{ item.eventCode }})
                · {{ t(`events.status.${item.eventStatus}`) }}
                · {{ t(`registry.participationStatus.${item.status}`) }}
              </li>
            </ul>
            <p v-if="preview.historicalCount > preview.historicalEvents.length">
              {{ t(ongoingPreview?"ongoingRegistryMerge.moreEvents":"registry.merge.moreHistoricalEvents", { shown: preview.historicalEvents.length, total: preview.historicalCount }) }}
            </p>
          </template>
          <button class="button button-primary" type="button" :disabled="busy || (!!operationalPreview && (!preserveOperationalRecord || !operationalSelectionCurrent)) || (needsOngoingAcknowledgement && !preserveOngoingRecords) || (!!closedPreview && !preserveClosedRecords) || (preview.matchingContactsPresent && !retainMatchingContacts) || (preview.contactCount>0 && !transferContacts) || (preview.referenceCount>0 && !transferReferences) || (preview.labelCount>0 && !transferLabels) || (preview.relationshipCount>0 && !transferRelationships)" @click="merge">{{ t("registry.merge.commit") }}</button>
        </template>
      </div>
    </template>
    <template v-else-if="history">
      <p v-if="!history.merges.length" class="muted">{{ t("registry.merge.noMerges") }}</p>
      <div v-else class="table-scroll">
        <table class="data-table">
          <thead><tr>
            <th scope="col">{{ t("registry.merge.source") }}</th>
            <th scope="col">{{ t("registry.merge.destination") }}</th>
            <th scope="col">{{ t("registry.merge.when") }}</th>
            <th scope="col">{{ t("common.actions") }}</th>
          </tr></thead>
          <tbody><tr v-for="entry in history.merges" :key="entry.mergeId">
            <td>{{ entry.sourceName }}</td>
            <td>{{ entry.destinationName }}</td>
            <td>{{ formatTime(entry.mergedAt) }}</td>
            <td>
              <template v-if="entry.operationalRecordsPreserved">
                <small>{{t('operationalRegistryOverlap.history',{count:entry.operationalOverlapEventCount})}}</small>
                <ul><li v-for="selection in entry.operationalSelections" :key="selection.eventId">
                  {{selection.eventTitle}} ({{selection.eventCode}}): {{selection.displayName||t('closedRegistryOverlap.record')}} · {{selection.participationCode}}
                </li></ul>
                <small v-if="(entry.operationalSelections?.length??0)<(entry.operationalOverlapEventCount??0)">{{t('operationalRegistryOverlap.restrictedHistory')}}</small>
              </template>
              <small v-else-if="entry.closedOverlapRecordsPreserved">{{t("closedRegistryOverlap.history",{count:entry.closedOverlapEventCount})}}</small>
              <small v-else-if="entry.ongoingReferencesPreserved">{{ t("ongoingRegistryMerge.history") }}</small>
              <span v-if="entry.restoredAt">{{ t("registry.merge.restored", { time: formatTime(entry.restoredAt) }) }}</span>
              <small v-if="entry.relationshipRestoration">{{ t("registry.restoration.relationshipEvidence",{returned:entry.relationshipRestoration.returnedRelationshipIds.length,kept:entry.relationshipRestoration.keptRelationshipIds.length,ended:entry.relationshipRestoration.endedRelationshipIds.length,missing:entry.relationshipRestoration.missingRelationshipIds.length}) }}</small>
              <small v-if="entry.labelRestoration">{{ t("registry.restoration.labelEvidence",{returned:entry.labelRestoration.returnedLabelIds.length,kept:entry.labelRestoration.keptLabelIds.length,removed:entry.labelRestoration.removedLabelIds.length}) }}</small>
              <small v-if="entry.restorationMode==='reviewed_current_state'">{{ t("registry.restoration.reviewed") }}</small>
              <template v-if="!entry.restoredAt">
                <button class="button button-secondary" type="button" :disabled="busy || correctionMergeId!==null" @click="restore(entry)">{{ t("registry.merge.restore") }}</button>
                <button class="button button-secondary" type="button" :disabled="busy || correctionMergeId!==null" @click="reviewRestoration(entry)">{{ t("registry.restoration.open") }}</button>
                <button class="button button-secondary" type="button" :disabled="busy || correctionMergeId!==null" @click="reviewRestoration(entry,true,true)">{{ t("registry.restoration.openRelationships") }}</button>
                <button class="button button-secondary" type="button" :disabled="busy || correctionMergeId!==null" @click="reviewRestoration(entry,true)">{{ t("registry.restoration.openLabels") }}</button>
              </template>
            </td>
          </tr></tbody>
        </table>
      </div>
    </template>
    <GuestRegistryRestoration v-if="correctionMergeId" :key="correctionMergeId" :organization-id="organizationId" :merge-id="correctionMergeId" :current-labels="correctionLabels" :current-relationships="correctionRelationships"
      @changed="restorationApplied" @close="correctionMergeId=null" />
    <div v-if="offset > 0 || nextOffset !== null">
      <button class="button button-secondary" type="button" :disabled="busy || offset === 0" @click="run(() => load(Math.max(0, offset - 50)))">
        {{ t("registry.previous") }}
      </button>
      <button class="button button-secondary" type="button" :disabled="busy || nextOffset === null" @click="run(() => load(nextOffset ?? 0))">
        {{ t("registry.next") }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.registry-merge { display: grid; gap: 0.75rem; margin-top: 1rem; min-width:0; overflow-wrap:anywhere; }
.registry-merge li > button { margin-inline-start: 0.5rem; }
.operational-overlap-choices { display:grid;gap:.75rem;min-width:0; }
.operational-overlap-choices fieldset { min-width:0;max-width:100%; }
.operational-overlap-choices select { min-width:0;width:100%;max-width:100%; }
.label-conflict-list { display:grid;gap:.75rem;list-style:none;padding:0; }
.label-conflict-list li { display:grid;gap:.5rem;padding:.75rem;border:1px solid var(--border);border-radius:8px;min-width:0; }
.label-conflict-list li > button { margin-inline-start:0;justify-self:start;max-width:100%;white-space:normal; }
#registry-merge-heading:focus { outline:2px solid var(--accent);outline-offset:3px; }
</style>
