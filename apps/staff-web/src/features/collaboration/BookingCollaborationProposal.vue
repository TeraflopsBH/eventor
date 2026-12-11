<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type DisruptionBooking } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { formatDateTime } from "../../i18n/format";
import { zonedLocalDateTimeToIso } from "../../local-date-time";
import { partnerTokenFromLink } from "./partner-introduction-link";

const props = defineProps<{ organizationId: string; initialIntroductionToken?: string; disabled?: boolean }>();
const emit = defineEmits<{ created: [grantId: string]; denied: [failure: ApiError] }>();
const { t, locale } = useI18n();
type Input = Parameters<typeof api.proposeIntroducedBookingCollaboration>[1];
type Review = { kind: "link" | "notice"; bookingId: string; bookingCode: string; recipientOrganizationId: string; recipientName: string; sharedAt: string; introductionExpiresAt: string; body: Input; key: string };
const kind = ref<"link" | "notice">("link");
const opened = ref(false), busy = ref(false), attempted = ref(false);
const error = ref(""), notice = ref(""), query = ref(""), appliedQuery = ref("");
const bookings = ref<DisruptionBooking[]>([]), bookingId = ref("");
const offset = ref(0), next = ref<number | null>(null), review = ref<Review | null>(null);
const reviewHeading = ref<HTMLElement | null>(null), recipientInput = ref<HTMLInputElement | null>(null);
const noticeMode = computed(() => (review.value?.kind ?? kind.value) === "notice");
const draft = reactive({ recipient: "", purpose: "", from: "", until: "", noExpiry: false });
let active = true, generation = 0;
const context = () => ({ generation, organizationId: props.organizationId });
const valid = (scope: ReturnType<typeof context>) => active && scope.generation === generation && scope.organizationId === props.organizationId;
function clear() {
  review.value = null; bookings.value = []; bookingId.value = ""; opened.value = false; attempted.value = false;
  Object.assign(draft, { recipient: "", purpose: "", from: "", until: "", noExpiry: false });
  kind.value = "link"; query.value = ""; appliedQuery.value = ""; offset.value = 0; next.value = null;
  error.value = ""; notice.value = ""; busy.value = false;
  if (recipientInput.value) recipientInput.value.value = "";
}
function denied(failure: ApiError) { clear(); error.value = formatApiError(failure, t); emit("denied", failure); }
function leave() { generation++; clear(); }
watch(() => [props.organizationId, props.initialIntroductionToken], leave);
onMounted(() => { window.addEventListener("pagehide", leave); });
onBeforeUnmount(() => { active = false; leave(); window.removeEventListener("pagehide", leave); });

async function search(page = 0) {
  if (busy.value || props.disabled || review.value) return;
  const scope = context();
  busy.value = true; error.value = "";
  try {
    const { data } = await api.searchBookingReferences(scope.organizationId, appliedQuery.value, page); if (!valid(scope)) return;
    bookings.value = data.bookings; next.value = data.nextOffset; offset.value = page; bookingId.value = "";
  } catch (failure) {
    if (!valid(scope)) return;
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) { denied(failure); return; }
    bookings.value = []; bookingId.value = "";
    error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("bookingProposal.failed");
  } finally { if (valid(scope)) busy.value = false; }
}
function start() { if (busy.value || props.disabled) return; opened.value = true; notice.value = ""; appliedQuery.value = ""; void search(); }
function filter() { appliedQuery.value = query.value.trim(); void search(); }
async function prepare() {
  if (busy.value || props.disabled) return;
  const scope = context(), chosenKind = kind.value;
  error.value = "";
  const booking = bookings.value.find(item => item.bookingId === bookingId.value);
  const introductionToken = props.initialIntroductionToken ?? partnerTokenFromLink(draft.recipient, window.location.origin), purpose = draft.purpose.trim();
  busy.value = true;
  try {
    if (!booking || !introductionToken || !purpose || /[\p{Cc}\p{Cs}]/u.test(purpose)) throw new Error("invalid");
    const validFrom = zonedLocalDateTimeToIso(draft.from, "UTC");
    const validUntil = draft.noExpiry ? null : zonedLocalDateTimeToIso(draft.until, "UTC");
    if (validUntil !== null && Date.parse(validUntil) <= Date.parse(validFrom)) throw new Error("invalid");
    const intent = { introductionToken, proposalKind: chosenKind === "notice" ? "disruption_notice" as const : "booking_link" as const, purpose, validFrom, validUntil };
    const { data } = await api.previewBookingPartnerIntroduction(booking.bookingId, intent); if (!valid(scope)) return;
    if (data.bookingId !== booking.bookingId || data.proposalKind !== intent.proposalKind || data.recipientOrganizationId === scope.organizationId || data.purpose !== purpose || data.validFrom !== validFrom || data.validUntil !== validUntil || !/^[a-f0-9]{64}$/.test(data.reviewFingerprint)) throw new Error("Invalid introduction review");
    review.value = { kind: chosenKind, bookingId: data.bookingId, bookingCode: data.bookingCode, recipientOrganizationId: data.recipientOrganizationId,
      recipientName: data.recipientDisplayName, sharedAt: data.sharedAt, introductionExpiresAt: data.expiresAt,
      body: { ...intent, reviewFingerprint: data.reviewFingerprint, proposalConfirmed: true }, key: crypto.randomUUID() };
    attempted.value = false; await nextTick(); if (valid(scope)) reviewHeading.value?.focus();
  } catch (failure) {
    if (!valid(scope)) return;
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) denied(failure);
    else error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("partnerIntroductions.invalidProposal");
  } finally { if (valid(scope)) busy.value = false; }
}
async function submit() {
  const selected = review.value;
  if (!selected || busy.value || props.disabled) return;
  const scope = context();
  busy.value = true; attempted.value = true; error.value = "";
  try {
    const { data } = await api.proposeIntroducedBookingCollaboration(selected.bookingId, selected.body, selected.key); if (!valid(scope)) return;
    if (data.grantorOrganizationId !== scope.organizationId || data.granteeOrganizationId !== selected.recipientOrganizationId || data.bookingId !== selected.bookingId) throw new Error("Unexpected introduced proposal receipt");
    clear();
    notice.value = t("bookingProposal.created"); emit("created", data.grantId);
  } catch (failure) {
    if (!valid(scope)) return;
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) {
      denied(failure);
    } else if (failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 429 && failure.code !== "REQUEST_IN_PROGRESS") {
      review.value = null; attempted.value = false; error.value = formatApiError(failure, t);
    } else {
      error.value = t("bookingProposal.uncertain");
    }
  } finally { if (valid(scope)) busy.value = false; }
}
</script>

<template>
  <section class="booking-proposal" :aria-busy="busy" aria-labelledby="booking-proposal-heading">
    <h4 id="booking-proposal-heading">{{ t(noticeMode ? "bookingProposal.noticeTitle" : "bookingProposal.title") }}</h4>
    <p>{{ t("partnerIntroductions.proposalHelp") }}</p>
    <label for="proposal-kind">{{ t("bookingProposal.permission") }}</label>
    <select id="proposal-kind" v-model="kind" :disabled="busy || props.disabled || !!review">
      <option value="link">{{ t("collaborationGrants.bookingLinkAction") }}</option>
      <option value="notice">{{ t("collaborationGrants.bookingNoticeAction") }}</option>
    </select>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <button v-if="!opened" type="button" class="button button-secondary" :disabled="busy || props.disabled" @click="start">{{ t(noticeMode ? "bookingProposal.noticeStart" : "bookingProposal.start") }}</button>
    <template v-else-if="!review">
      <form class="toolbar" @submit.prevent="filter">
        <label>{{ t("bookingDisruption.bookingSearch") }}<input v-model="query" type="search" maxlength="80" :disabled="busy || props.disabled"></label>
        <button type="submit" class="button button-secondary" :disabled="busy || props.disabled">{{ t("registry.search") }}</button>
      </form>
      <p v-if="!busy && !bookings.length">{{ t("bookingProposal.noBookings") }}</p>
      <div v-if="offset || next !== null" class="toolbar">
        <button type="button" class="button button-secondary" :disabled="busy || props.disabled || !offset" @click="search(offset - 50)">{{ t("registry.previous") }}</button>
        <button type="button" class="button button-secondary" :disabled="busy || props.disabled || next === null" @click="search(next ?? 0)">{{ t("registry.next") }}</button>
      </div>
      <form v-if="bookings.length" class="proposal-form" @submit.prevent="prepare">
        <label for="proposal-booking">{{ t("bookingDisruption.booking") }}</label>
        <select id="proposal-booking" v-model="bookingId" required :disabled="busy || props.disabled">
          <option value="">{{ t("bookingDisruption.chooseBooking") }}</option>
          <option v-for="booking in bookings" :key="booking.bookingId" :value="booking.bookingId">{{ booking.bookingCode }}</option>
        </select>
        <template v-if="!props.initialIntroductionToken">
          <label>{{ t("partnerIntroductions.receivedLink") }}<input ref="recipientInput" v-model="draft.recipient" type="url" required maxlength="2048" autocomplete="off" :disabled="busy || props.disabled" aria-describedby="booking-proposal-recipient-help"></label>
          <p id="booking-proposal-recipient-help" class="fine-print">{{ t("partnerIntroductions.receivedHelp") }}</p>
        </template>
        <p v-else>{{ t("partnerIntroductions.linkReceived") }}</p>
        <label>{{ t("bookingProposal.purpose") }}<input v-model="draft.purpose" required maxlength="1000" :disabled="busy || props.disabled"></label>
        <label>{{ t("bookingProposal.fromUtc") }}<input v-model="draft.from" type="datetime-local" required :disabled="busy || props.disabled"></label>
        <label class="expiry-choice"><input v-model="draft.noExpiry" type="checkbox" :disabled="busy || props.disabled"> {{ t("bookingProposal.noExpiry") }}</label>
        <label v-if="!draft.noExpiry">{{ t("bookingProposal.untilUtc") }}<input v-model="draft.until" type="datetime-local" required :disabled="busy || props.disabled"></label>
        <button type="submit" class="button button-primary" :disabled="busy || props.disabled">{{ t(noticeMode ? "bookingProposal.noticeReview" : "bookingProposal.review") }}</button>
      </form>
      <button type="button" class="button button-secondary" :disabled="busy || props.disabled" @click="opened = false">{{ t("common.cancel") }}</button>
    </template>
    <section v-else class="proposal-review" aria-labelledby="booking-proposal-review-heading">
      <h5 id="booking-proposal-review-heading" ref="reviewHeading" tabindex="-1">{{ t(noticeMode ? "bookingProposal.noticeReview" : "bookingProposal.review") }}</h5>
      <dl>
        <dt>{{ t("bookingDisruption.booking") }}</dt><dd>{{ review.bookingCode }}</dd>
        <dt>{{ t("partnerIntroductions.sharedName") }}</dt><dd>{{ review.recipientName }}</dd>
        <dt>{{ t("partnerIntroductions.sharedAt") }}</dt><dd>{{ formatDateTime(review.sharedAt, locale, "UTC") }}</dd>
        <dt>{{ t("partnerIntroductions.expiry") }}</dt><dd>{{ formatDateTime(review.introductionExpiresAt, locale, "UTC") }}</dd>
        <dt>{{ t("bookingProposal.purpose") }}</dt><dd>{{ review.body.purpose }}</dd>
        <dt>{{ t("collaborationGrants.actionsTitle") }}</dt><dd>{{ t(noticeMode ? "collaborationGrants.bookingNoticeAction" : "collaborationGrants.bookingLinkAction") }}</dd>
        <dt>{{ t("bookingProposal.fromUtc") }}</dt><dd>{{ formatDateTime(review.body.validFrom, locale, "UTC") }}</dd>
        <dt>{{ t("bookingProposal.untilUtc") }}</dt><dd>{{ review.body.validUntil ? formatDateTime(review.body.validUntil, locale, "UTC") : t("collaborationGrants.noExpiry") }}</dd>
      </dl>
      <p>{{ t(noticeMode ? "bookingProposal.noticeReviewHelp" : "bookingProposal.reviewHelp") }}</p>
      <div class="toolbar">
        <button type="button" class="button button-primary" :disabled="busy || props.disabled" @click="submit">{{ t(attempted ? "bookingProposal.retry" : "bookingProposal.submit") }}</button>
        <button v-if="!attempted" type="button" class="button button-secondary" :disabled="busy || props.disabled" @click="review = null">{{ t("common.edit") }}</button>
      </div>
    </section>
  </section>
</template>

<style scoped>
.booking-proposal,.proposal-form,.proposal-review { display:grid;gap:.75rem;min-width:0;overflow-wrap:anywhere; }
.booking-proposal { padding:1rem;border:1px solid var(--border);border-radius:9px; }
.toolbar { display:flex;flex-wrap:wrap;gap:.6rem; }
dl { display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:.6rem;margin:0; }
dd { margin:0;min-width:0; }dt { color:var(--muted); }
.expiry-choice { display:flex;align-items:center;gap:.6rem; }
.expiry-choice input { width:auto;flex:none;margin:0; }
h5:focus { outline:2px solid var(--accent);outline-offset:3px; }
@media(max-width:600px){dl { grid-template-columns:minmax(0,1fr); }dd { margin-bottom:.5rem; }}
</style>
