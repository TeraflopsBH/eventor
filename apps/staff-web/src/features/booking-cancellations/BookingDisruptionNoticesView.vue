<script setup lang="ts">
import { formatDateTime } from "../../i18n/format";
import { computed, onBeforeUnmount, reactive, ref, watch } from "vue";
import BookingDateChange from "./BookingDateChange.vue";
import BookingNoticeEmail from "./BookingNoticeEmail.vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type BookingDisruptionNotice, type DisruptionBooking } from "../../api";
import { formatApiError } from "../../i18n/api-errors";

const props = defineProps<{ organizationId: string }>();
const { t, locale } = useI18n();
const bookings = ref<DisruptionBooking[]>([]);
const bookingId = ref("");
const query = ref("");
const appliedQuery = ref("");
const offset = ref(0);
const nextOffset = ref<number | null>(null);
const notices = ref<BookingDisruptionNotice[]>([]);
const noticeOffset = ref(0);
const nextNoticeOffset = ref<number | null>(null);
const draft = reactive({reasonCategory:"",publicSummary:"",affectedFrom:"",affectedUntil:""});
const parentBusy = ref(false);
const activeChild = ref("");
function childBusy(id:string,value:boolean){if(value)activeChild.value=id;else if(activeChild.value===id)activeChild.value="";}
const childDisabled=(id:string)=>parentBusy.value||!!activeChild.value&&activeChild.value!==id;
const busy = computed(() => parentBusy.value || !!activeChild.value);
let generation=0,active=true;
const valid=(token:number)=>active&&token===generation;
onBeforeUnmount(()=>{active=false;generation++;});
const error = ref("");
const notice = ref("");

function formatDate(value: string | null): string {
  return value ? formatDateTime(value, locale.value) : "—";
}

async function run(operation: () => Promise<void>): Promise<void> {
  if(busy.value)return;
  const token=generation;
  parentBusy.value = true;
  error.value = "";
  notice.value = "";
  try { await operation(); }
  catch (failure) {
    if(!valid(token))return;
    if (failure instanceof ApiError && [401,403].includes(failure.status)) {
      dateDenied(failure);
    }
    error.value = failure instanceof ApiError ? formatApiError(failure,t) : t("bookingDisruption.failed");
  } finally { if(valid(token))parentBusy.value = false; }
}

async function loadBookings(page: number): Promise<void> {
  const token=generation;
  const {data} = await api.searchDisruptionBookings(props.organizationId,appliedQuery.value,page);
  if(!valid(token))return;
  bookings.value = data.bookings;
  nextOffset.value = data.nextOffset;
  offset.value = page;
  bookingId.value = "";
  notices.value = [];
}

async function loadNotices(page: number): Promise<void> {
  const token=generation,selected=bookingId.value;
  const {data} = await api.getBookingDisruptionNotices(bookingId.value,page);
  if(!valid(token)||selected!==bookingId.value)return;
  notices.value = data.notices;
  nextNoticeOffset.value = data.nextOffset;
  noticeOffset.value = page;
}

function search(): void {
  appliedQuery.value = query.value.trim();
  void run(() => loadBookings(0));
}

function openBooking(): void {
  notices.value = [];
  Object.assign(draft,{reasonCategory:"",publicSummary:"",affectedFrom:"",affectedUntil:""});
  if (bookingId.value) void run(() => loadNotices(0));
}

function record(): void {
  if (!bookingId.value || !window.confirm(t("bookingDisruption.confirmRecord"))) return;
  const token=generation,selected=bookingId.value;
  void run(async () => {
    await api.recordBookingDisruptionNotice(bookingId.value,{
      reasonCategory:draft.reasonCategory.trim(),publicSummary:draft.publicSummary.trim(),
      affectedFrom:draft.affectedFrom ? new Date(draft.affectedFrom+"Z").toISOString() : null,
      affectedUntil:draft.affectedUntil ? new Date(draft.affectedUntil+"Z").toISOString() : null,
    });
    if(!valid(token)||selected!==bookingId.value)return;
    Object.assign(draft,{reasonCategory:"",publicSummary:"",affectedFrom:"",affectedUntil:""});
    await loadNotices(0);
    notice.value = t("bookingDisruption.recorded");
  });
}

function dateDenied(failure:ApiError){generation++;parentBusy.value=false;activeChild.value="";notice.value="";notices.value=[];bookings.value=[];bookingId.value="";nextOffset.value=null;nextNoticeOffset.value=null;Object.assign(draft,{reasonCategory:"",publicSummary:"",affectedFrom:"",affectedUntil:""});error.value=formatApiError(failure,t);}
watch(()=>props.organizationId,()=>{generation++;parentBusy.value=false;activeChild.value="";bookings.value=[];notices.value=[];bookingId.value="";nextOffset.value=null;nextNoticeOffset.value=null;query.value="";appliedQuery.value="";void run(()=>loadBookings(0));},{immediate:true});
</script>

<template>
  <section class="panel" aria-labelledby="booking-disruption-heading" :aria-busy="busy">
    <h3 id="booking-disruption-heading">{{ t("bookingDisruption.title") }}</h3>
    <p>{{ t("bookingDisruption.recordingScope") }}</p>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <form class="toolbar" @submit.prevent="search">
      <label>{{ t("bookingDisruption.bookingSearch") }}<input v-model="query" type="search" maxlength="80" :disabled="busy"></label>
      <button class="button button-secondary" type="submit" :disabled="busy">{{ t("registry.search") }}</button>
    </form>
    <p v-if="!busy && !bookings.length">{{ t("bookingDisruption.noBookings") }}</p>
    <template v-if="bookings.length">
      <label for="disruption-booking">{{ t("bookingDisruption.booking") }}</label>
      <select id="disruption-booking" v-model="bookingId" :disabled="busy" @change="openBooking">
        <option value="">{{ t("bookingDisruption.chooseBooking") }}</option>
        <option v-for="booking in bookings" :key="booking.bookingId" :value="booking.bookingId">{{ booking.bookingCode }}</option>
      </select>
    </template>
    <div v-if="offset>0 || nextOffset!==null" class="toolbar">
      <button type="button" class="button button-secondary" :disabled="busy || offset===0" @click="run(() => loadBookings(offset-50))">{{ t("registry.previous") }}</button>
      <button type="button" class="button button-secondary" :disabled="busy || nextOffset===null" @click="run(() => loadBookings(nextOffset ?? 0))">{{ t("registry.next") }}</button>
    </div>
    <template v-if="bookingId">
      <BookingDateChange :key="bookingId" :organization-id="organizationId" :booking-id="bookingId" :disabled="childDisabled('date')" @busy="childBusy('date',$event)" @denied="dateDenied"/>
      <h4>{{ t("bookingDisruption.record") }}</h4>
      <form class="form-grid" @submit.prevent="record">
        <label>{{ t("bookingDisruption.category") }}<input v-model="draft.reasonCategory" required pattern="[a-z][a-z0-9_.\-]{1,79}" maxlength="80" :disabled="busy"></label>
        <label>{{ t("bookingDisruption.summary") }}<textarea v-model="draft.publicSummary" required maxlength="2000" rows="3" :disabled="busy"></textarea></label>
        <label>{{ t("bookingDisruption.fromUtc") }}<input v-model="draft.affectedFrom" type="datetime-local" :disabled="busy"></label>
        <label>{{ t("bookingDisruption.untilUtc") }}<input v-model="draft.affectedUntil" type="datetime-local" :disabled="busy"></label>
        <button type="submit" class="button button-primary" :disabled="busy || !draft.reasonCategory.trim() || !draft.publicSummary.trim()">{{ t("bookingDisruption.record") }}</button>
      </form>
      <h4>{{ t("bookingDisruption.history") }}</h4>
      <p v-if="!notices.length">{{ t("bookingDisruption.empty") }}</p>
      <ol class="history-list">
        <li v-for="item in notices" :key="item.noticeId">
          <strong>{{ item.noticeCode }}</strong> · {{ item.reasonCategory }}
          <p class="disruption-summary">{{ item.publicSummary }}</p>
          <p>{{ formatDate(item.affectedFrom) }} – {{ formatDate(item.affectedUntil) }}</p>
          <time :datetime="item.issuedAt">{{ formatDate(item.issuedAt) }}</time>
          <BookingNoticeEmail :organization-id="organizationId" :booking-id="bookingId" :notice-id="item.noticeId" :disabled="childDisabled(item.noticeId)" @busy="childBusy(item.noticeId,$event)" @denied="dateDenied"/>
        </li>
      </ol>
      <div v-if="noticeOffset>0 || nextNoticeOffset!==null" class="toolbar">
        <button type="button" class="button button-secondary" :disabled="busy || noticeOffset===0" @click="run(() => loadNotices(noticeOffset-50))">{{ t("registry.previous") }}</button>
        <button type="button" class="button button-secondary" :disabled="busy || nextNoticeOffset===null" @click="run(() => loadNotices(nextNoticeOffset ?? 0))">{{ t("registry.next") }}</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.disruption-summary { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
