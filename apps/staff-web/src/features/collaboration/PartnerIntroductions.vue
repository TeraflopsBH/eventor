<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type PartnerIntroduction, type PartnerIntroductionLink } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { formatDateTime } from "../../i18n/format";
import { zonedLocalDateTimeToIso } from "../../local-date-time";
import { partnerIntroductionLink } from "./partner-introduction-link";

const props = defineProps<{ organizationId: string }>();
const emit = defineEmits<{ denied: [failure: ApiError] }>();
const { t, locale } = useI18n();
const origin = window.location.origin;
const introductions = ref<PartnerIntroduction[] | null>(null), selectedLink = ref<PartnerIntroductionLink | null>(null);
const expiry = ref(""), confirmed = ref(false), busy = ref(false), error = ref(""), notice = ref("");
const offset = ref(0), nextOffset = ref<number | null>(null), linkInput = ref<HTMLInputElement | null>(null);
const pendingIssue = ref<{ key: string; body: { expiresAt: string; identitySharingConfirmed: true } } | null>(null);
const pendingRevoke = ref<{ key: string; introductionId: string } | null>(null);
let active = true, generation = 0;
const context = () => ({ organizationId: props.organizationId, generation });
const valid = (scope: ReturnType<typeof context>) => active && scope.generation === generation && scope.organizationId === props.organizationId;
const stamp = (value: string) => formatDateTime(value, locale.value, "UTC");

function clear() {
  introductions.value = null; selectedLink.value = null; expiry.value = ""; confirmed.value = false;
  pendingIssue.value = null; pendingRevoke.value = null; error.value = ""; notice.value = "";
  offset.value = 0; nextOffset.value = null; busy.value = false;
  if (linkInput.value) linkInput.value.value = "";
}
function failed(failure: unknown, uncertain: boolean) {
  if (failure instanceof ApiError && [401, 403].includes(failure.status)) {
    clear(); error.value = formatApiError(failure, t); emit("denied", failure); return;
  }
  const definitive = failure instanceof ApiError && failure.status >= 400 && failure.status < 500 && failure.status !== 429 && failure.code !== "REQUEST_IN_PROGRESS";
  if (definitive) { pendingIssue.value = null; pendingRevoke.value = null; confirmed.value = false; }
  error.value = uncertain && !definitive ? t("partnerIntroductions.uncertain") : failure instanceof ApiError ? formatApiError(failure, t) : t("partnerIntroductions.failed");
}
async function load(page = 0, internal = false) {
  if (!internal && (busy.value || pendingIssue.value || pendingRevoke.value)) return;
  const scope = context(); if (!internal) busy.value = true;
  try {
    const { data } = await api.listPartnerIntroductions(scope.organizationId, page); if (!valid(scope)) return;
    if (data.organizationId !== scope.organizationId) throw new Error("Unexpected introduction list scope");
    introductions.value = data.introductions; offset.value = page; nextOffset.value = data.nextOffset;
    const current = selectedLink.value && data.introductions.find(item => item.introductionId === selectedLink.value?.introductionId);
    if (current && !current.canRecover) selectedLink.value = null;
  } catch (failure) { if (valid(scope)) failed(failure, false); }
  finally { if (valid(scope) && !internal) busy.value = false; }
}
function chooseLink(data: PartnerIntroductionLink) {
  if (data.organizationId !== props.organizationId || !data.canRecover) throw new Error("Unexpected introduction link scope");
  partnerIntroductionLink(data.introductionToken, origin);
  selectedLink.value = data;
}
async function issue() {
  if (busy.value || pendingRevoke.value) return;
  if (!pendingIssue.value) {
    if (!confirmed.value) return;
    try {
      const expiresAt = zonedLocalDateTimeToIso(expiry.value, "UTC");
      if (Date.parse(expiresAt) <= Date.now()) throw new Error("Past expiry");
      pendingIssue.value = { key: crypto.randomUUID(), body: { expiresAt, identitySharingConfirmed: true } };
    } catch { error.value = t("partnerIntroductions.invalidExpiry"); return; }
  }
  const chosen = pendingIssue.value, scope = context(); busy.value = true; error.value = ""; notice.value = ""; selectedLink.value = null;
  try {
    const { data } = await api.issuePartnerIntroduction(scope.organizationId, chosen.body, chosen.key); if (!valid(scope)) return;
    chooseLink(data); pendingIssue.value = null; confirmed.value = false; notice.value = t("partnerIntroductions.created");
    await load(0, true);
  } catch (failure) { if (valid(scope)) failed(failure, true); }
  finally { if (valid(scope)) busy.value = false; }
}
async function recover(item: PartnerIntroduction) {
  if (busy.value || pendingIssue.value || pendingRevoke.value || !item.canRecover) return;
  const scope = context(); busy.value = true; error.value = ""; notice.value = ""; selectedLink.value = null;
  try {
    const { data } = await api.recoverPartnerIntroduction(item.introductionId); if (!valid(scope)) return;
    if (data.introductionId !== item.introductionId) throw new Error("Unexpected recovered introduction");
    chooseLink(data); notice.value = t("partnerIntroductions.recovered"); await nextTick(); if (valid(scope)) linkInput.value?.focus();
  } catch (failure) { if (valid(scope)) failed(failure, false); }
  finally { if (valid(scope)) busy.value = false; }
}
async function revoke(item?: PartnerIntroduction) {
  if (busy.value || pendingIssue.value) return;
  if (!pendingRevoke.value) {
    if (!item?.canRevoke || !window.confirm(t("partnerIntroductions.revokeConfirm", { date: stamp(item.issuedAt), expiry: stamp(item.expiresAt) }))) return;
    pendingRevoke.value = { key: crypto.randomUUID(), introductionId: item.introductionId };
  }
  const chosen = pendingRevoke.value, scope = context(); busy.value = true; error.value = ""; notice.value = ""; selectedLink.value = null;
  try {
    const { data } = await api.revokePartnerIntroduction(chosen.introductionId, chosen.key); if (!valid(scope)) return;
    if (data.organizationId !== scope.organizationId || data.introductionId !== chosen.introductionId || !data.revokedAt) throw new Error("Unexpected introduction revocation");
    pendingRevoke.value = null; notice.value = t("partnerIntroductions.revokedResult"); await load(offset.value, true);
  } catch (failure) { if (valid(scope)) failed(failure, true); }
  finally { if (valid(scope)) busy.value = false; }
}
async function copy() {
  const selected = selectedLink.value; if (!selected || busy.value) return;
  const scope = context(), value = partnerIntroductionLink(selected.introductionToken, origin);
  try { await navigator.clipboard.writeText(value); if (valid(scope)) notice.value = t("partnerIntroductions.copied"); }
  catch { if (valid(scope)) { linkInput.value?.focus(); linkInput.value?.select(); notice.value = t("partnerIntroductions.selectCopy"); } }
}
function leave() { generation++; clear(); }
function restored(event: PageTransitionEvent) { if (event.persisted) window.location.reload(); }
watch(() => props.organizationId, () => { leave(); void load(); });
onMounted(() => { window.addEventListener("pagehide", leave); window.addEventListener("pageshow", restored); void load(); });
onBeforeUnmount(() => { active = false; leave(); window.removeEventListener("pagehide", leave); window.removeEventListener("pageshow", restored); });
</script>

<template>
  <section class="partner-introductions" aria-labelledby="partner-introduction-heading" :aria-busy="busy">
    <h4 id="partner-introduction-heading">{{ t("partnerIntroductions.title") }}</h4>
    <p>{{ t("partnerIntroductions.help") }}</p>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <form class="introduction-form" @submit.prevent="issue">
      <label>{{ t("partnerIntroductions.expiry") }}<input v-model="expiry" type="datetime-local" required :disabled="busy || !!pendingIssue || !!pendingRevoke"></label>
      <label class="confirmation"><input v-model="confirmed" type="checkbox" :disabled="busy || !!pendingIssue || !!pendingRevoke">{{ t("partnerIntroductions.confirmation") }}</label>
      <button type="submit" class="button button-primary" :disabled="busy || !!pendingRevoke || (!pendingIssue && !confirmed)">{{ t(pendingIssue ? "partnerIntroductions.retryCreate" : "partnerIntroductions.create") }}</button>
    </form>
    <section v-if="selectedLink" class="shared-link" :aria-label="t('partnerIntroductions.privateLink')">
      <p><strong>{{ selectedLink.capturedName }}</strong> · {{ t("partnerIntroductions.expires") }} {{ stamp(selectedLink.expiresAt) }}</p>
      <label>{{ t("partnerIntroductions.privateLink") }}<input ref="linkInput" :value="partnerIntroductionLink(selectedLink.introductionToken, origin)" readonly autocomplete="off" spellcheck="false" @focus="linkInput?.select()"></label>
      <button type="button" class="button button-secondary" :disabled="busy" @click="copy">{{ t("partnerIntroductions.copy") }}</button>
    </section>
    <button type="button" class="button button-secondary" :disabled="busy || !!pendingIssue || !!pendingRevoke" @click="load(offset)">{{ t("partnerIntroductions.reload") }}</button>
    <button v-if="pendingRevoke" type="button" class="button button-secondary" :disabled="busy" @click="revoke()">{{ t("partnerIntroductions.retryRevoke") }}</button>
    <p v-if="introductions?.length === 0">{{ t("partnerIntroductions.empty") }}</p>
    <ul v-if="introductions?.length" class="introduction-list" :aria-label="t('partnerIntroductions.history')">
      <li v-for="item in introductions" :key="item.introductionId" :data-introduction-id="item.introductionId">
        <strong>{{ item.capturedName }}</strong>
        <p>{{ t("partnerIntroductions.sharedAt") }} {{ stamp(item.issuedAt) }} · {{ t("partnerIntroductions.expires") }} {{ stamp(item.expiresAt) }}</p>
        <p v-if="item.revokedAt">{{ t("partnerIntroductions.revoked") }} {{ stamp(item.revokedAt) }}</p>
        <div class="toolbar">
          <button v-if="item.canRecover" type="button" class="button button-secondary" :disabled="busy || !!pendingIssue || !!pendingRevoke" @click="recover(item)">{{ t("partnerIntroductions.recover") }}</button>
          <button v-if="item.canRevoke" type="button" class="button button-secondary" :disabled="busy || !!pendingIssue || !!pendingRevoke" @click="revoke(item)">{{ t("partnerIntroductions.revoke") }}</button>
        </div>
      </li>
    </ul>
    <div v-if="offset || nextOffset !== null" class="toolbar">
      <button type="button" class="button button-secondary" :disabled="busy || !!pendingIssue || !!pendingRevoke || !offset" @click="load(offset - 50)">{{ t("registry.previous") }}</button>
      <button type="button" class="button button-secondary" :disabled="busy || !!pendingIssue || !!pendingRevoke || nextOffset === null" @click="load(nextOffset ?? 0)">{{ t("registry.next") }}</button>
    </div>
  </section>
</template>

<style scoped>
.partner-introductions,.introduction-form,.shared-link { display:grid;gap:.75rem;min-width:0;overflow-wrap:anywhere; }
.partner-introductions { padding:1rem;border:1px solid var(--border);border-radius:9px; }
.confirmation,.toolbar { display:flex;flex-wrap:wrap;align-items:center;gap:.6rem; }
.confirmation input { width:auto;flex:none; }
.introduction-list { display:grid;gap:.8rem;list-style:none;padding:0; }
.introduction-list li { border-top:1px solid var(--border);padding-top:.8rem;min-width:0; }
</style>
