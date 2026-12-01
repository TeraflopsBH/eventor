<script setup lang="ts">
import { computed, nextTick, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type DisruptionBooking } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { formatDateTime } from "../../i18n/format";
import { zonedLocalDateTimeToIso } from "../../local-date-time";

const props = defineProps<{ organizationId: string }>();
const emit = defineEmits<{ created: [grantId: string]; denied: [failure: ApiError] }>();
const { t, locale } = useI18n();
type Input = Parameters<typeof api.proposeBookingCollaboration>[1];
type Review = { kind: "link" | "notice"; bookingId: string; bookingCode: string; body: Input; key: string };
const kind = ref<"link" | "notice">("link");
const opened = ref(false), busy = ref(false), attempted = ref(false);
const error = ref(""), notice = ref(""), query = ref(""), appliedQuery = ref("");
const bookings = ref<DisruptionBooking[]>([]), bookingId = ref("");
const offset = ref(0), next = ref<number | null>(null), review = ref<Review | null>(null);
const reviewHeading = ref<HTMLElement | null>(null);
const noticeMode = computed(() => (review.value?.kind ?? kind.value) === "notice");
const draft = reactive({ recipient: "", purpose: "", from: "", until: "", noExpiry: false });
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

async function search(page = 0) {
  if (busy.value || review.value) return;
  busy.value = true; error.value = "";
  try {
    const { data } = await api.searchBookingReferences(props.organizationId, appliedQuery.value, page);
    bookings.value = data.bookings; next.value = data.nextOffset; offset.value = page; bookingId.value = "";
  } catch (failure) {
    bookings.value = []; bookingId.value = "";
    error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("bookingProposal.failed");
  } finally { busy.value = false; }
}
function start() { opened.value = true; notice.value = ""; appliedQuery.value = ""; void search(); }
function filter() { appliedQuery.value = query.value.trim(); void search(); }
async function prepare() {
  error.value = "";
  const booking = bookings.value.find(item => item.bookingId === bookingId.value);
  const recipient = draft.recipient.trim().toLowerCase(), purpose = draft.purpose.trim();
  try {
    if (!booking || !uuid.test(recipient) || recipient === props.organizationId.toLowerCase() || !purpose || /[\p{Cc}\p{Cs}]/u.test(purpose)) throw new Error("invalid");
    const validFrom = zonedLocalDateTimeToIso(draft.from, "UTC");
    const validUntil = draft.noExpiry ? null : zonedLocalDateTimeToIso(draft.until, "UTC");
    if (validUntil !== null && Date.parse(validUntil) <= Date.parse(validFrom)) throw new Error("invalid");
    review.value = { kind: kind.value, bookingId: booking.bookingId, bookingCode: booking.bookingCode,
      body: { granteeOrganizationId: recipient, purpose, validFrom, validUntil }, key: crypto.randomUUID() };
    attempted.value = false; await nextTick(); reviewHeading.value?.focus();
  } catch { error.value = t("bookingProposal.invalid"); }
}
async function submit() {
  const selected = review.value;
  if (!selected || busy.value) return;
  busy.value = true; attempted.value = true; error.value = "";
  try {
    const propose = selected.kind === "notice" ? api.proposeBookingDisruptionSharing : api.proposeBookingCollaboration;
    const { data } = await propose(selected.bookingId, selected.body, selected.key);
    review.value = null; attempted.value = false; opened.value = false; kind.value = "link";
    Object.assign(draft, { recipient: "", purpose: "", from: "", until: "", noExpiry: false });
    bookings.value = []; bookingId.value = ""; query.value = "";
    notice.value = t("bookingProposal.created"); emit("created", data.grantId);
  } catch (failure) {
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) {
      review.value = null; bookings.value = []; bookingId.value = ""; opened.value = false;
      Object.assign(draft, { recipient: "", purpose: "", from: "", until: "", noExpiry: false });
      error.value = formatApiError(failure, t);
      emit("denied", failure);
    } else if (failure instanceof ApiError && [400, 404, 422].includes(failure.status)) {
      attempted.value = false; error.value = formatApiError(failure, t);
    } else {
      error.value = t("bookingProposal.uncertain");
    }
  } finally { busy.value = false; }
}
</script>

<template>
  <section class="booking-proposal" :aria-busy="busy" aria-labelledby="booking-proposal-heading">
    <h4 id="booking-proposal-heading">{{ t(noticeMode ? "bookingProposal.noticeTitle" : "bookingProposal.title") }}</h4>
    <p>{{ t(noticeMode ? "bookingProposal.noticeHelp" : "bookingProposal.help") }}</p>
    <label for="proposal-kind">{{ t("bookingProposal.permission") }}</label>
    <select id="proposal-kind" v-model="kind" :disabled="busy || !!review">
      <option value="link">{{ t("collaborationGrants.bookingLinkAction") }}</option>
      <option value="notice">{{ t("collaborationGrants.bookingNoticeAction") }}</option>
    </select>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <button v-if="!opened" type="button" class="button button-secondary" :disabled="busy" @click="start">{{ t(noticeMode ? "bookingProposal.noticeStart" : "bookingProposal.start") }}</button>
    <template v-else-if="!review">
      <form class="toolbar" @submit.prevent="filter">
        <label>{{ t("bookingDisruption.bookingSearch") }}<input v-model="query" type="search" maxlength="80" :disabled="busy"></label>
        <button type="submit" class="button button-secondary" :disabled="busy">{{ t("registry.search") }}</button>
      </form>
      <p v-if="!busy && !bookings.length">{{ t("bookingProposal.noBookings") }}</p>
      <div v-if="offset || next !== null" class="toolbar">
        <button type="button" class="button button-secondary" :disabled="busy || !offset" @click="search(offset - 50)">{{ t("registry.previous") }}</button>
        <button type="button" class="button button-secondary" :disabled="busy || next === null" @click="search(next ?? 0)">{{ t("registry.next") }}</button>
      </div>
      <form v-if="bookings.length" class="proposal-form" @submit.prevent="prepare">
        <label for="proposal-booking">{{ t("bookingDisruption.booking") }}</label>
        <select id="proposal-booking" v-model="bookingId" required :disabled="busy">
          <option value="">{{ t("bookingDisruption.chooseBooking") }}</option>
          <option v-for="booking in bookings" :key="booking.bookingId" :value="booking.bookingId">{{ booking.bookingCode }}</option>
        </select>
        <label>{{ t("bookingProposal.recipient") }}<input v-model="draft.recipient" required maxlength="36" autocomplete="off" :disabled="busy" aria-describedby="booking-proposal-recipient-help"></label>
        <p id="booking-proposal-recipient-help" class="fine-print">{{ t("bookingProposal.recipientHelp") }}</p>
        <label>{{ t("bookingProposal.purpose") }}<input v-model="draft.purpose" required maxlength="1000" :disabled="busy"></label>
        <label>{{ t("bookingProposal.fromUtc") }}<input v-model="draft.from" type="datetime-local" required :disabled="busy"></label>
        <label class="expiry-choice"><input v-model="draft.noExpiry" type="checkbox" :disabled="busy"> {{ t("bookingProposal.noExpiry") }}</label>
        <label v-if="!draft.noExpiry">{{ t("bookingProposal.untilUtc") }}<input v-model="draft.until" type="datetime-local" required :disabled="busy"></label>
        <button type="submit" class="button button-primary" :disabled="busy">{{ t(noticeMode ? "bookingProposal.noticeReview" : "bookingProposal.review") }}</button>
      </form>
      <button type="button" class="button button-secondary" :disabled="busy" @click="opened = false">{{ t("common.cancel") }}</button>
    </template>
    <section v-else class="proposal-review" aria-labelledby="booking-proposal-review-heading">
      <h5 id="booking-proposal-review-heading" ref="reviewHeading" tabindex="-1">{{ t(noticeMode ? "bookingProposal.noticeReview" : "bookingProposal.review") }}</h5>
      <dl>
        <dt>{{ t("bookingDisruption.booking") }}</dt><dd>{{ review.bookingCode }}</dd>
        <dt>{{ t("bookingProposal.recipient") }}</dt><dd><code>{{ review.body.granteeOrganizationId }}</code></dd>
        <dt>{{ t("bookingProposal.purpose") }}</dt><dd>{{ review.body.purpose }}</dd>
        <dt>{{ t("collaborationGrants.actionsTitle") }}</dt><dd>{{ t(noticeMode ? "collaborationGrants.bookingNoticeAction" : "collaborationGrants.bookingLinkAction") }}</dd>
        <dt>{{ t("bookingProposal.fromUtc") }}</dt><dd>{{ formatDateTime(review.body.validFrom, locale, "UTC") }}</dd>
        <dt>{{ t("bookingProposal.untilUtc") }}</dt><dd>{{ review.body.validUntil ? formatDateTime(review.body.validUntil, locale, "UTC") : t("collaborationGrants.noExpiry") }}</dd>
      </dl>
      <p>{{ t(noticeMode ? "bookingProposal.noticeReviewHelp" : "bookingProposal.reviewHelp") }}</p>
      <div class="toolbar">
        <button type="button" class="button button-primary" :disabled="busy" @click="submit">{{ t(attempted ? "bookingProposal.retry" : "bookingProposal.submit") }}</button>
        <button v-if="!attempted" type="button" class="button button-secondary" :disabled="busy" @click="review = null">{{ t("common.edit") }}</button>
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
