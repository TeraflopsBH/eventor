<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type StaffMembershipInvitationListEntry } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { formatDateTime } from "../../i18n/format";
import { unambiguousZonedLocalDateTimeToIso } from "../../local-date-time";
import { staffInvitationLink } from "./staff-invitation-link";
const props = defineProps<{ organizationId: string; disabled: boolean }>();
const { t, locale } = useI18n();
const rows = ref<StaffMembershipInvitationListEntry[]>([]);
const busy = ref(false), denied = ref(false), error = ref(""), notice = ref("");
const email = ref(""), expires = ref(""), confirmed = ref(false);
const replacement = ref<string | null>(null), privateLink = ref("");
const offset = ref(0), nextOffset = ref<number | null>(null);
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
type Issue = Parameters<typeof api.issueStaffMembershipInvitation>[1];
let pending: { body: Issue; key: string } | null = null, active = true;
function clearPrivate() { privateLink.value = ""; }
onBeforeUnmount(() => { active = false; clearPrivate(); rows.value = []; pending = null; });
function failure(value: unknown) {
  if (!active) return;
  clearPrivate();
  if (value instanceof ApiError && [401, 403].includes(value.status)) {
    denied.value = true; rows.value = []; email.value = ""; expires.value = ""; confirmed.value = false; pending = null;
  }
  error.value = value instanceof ApiError ? formatApiError(value, t) : t("staffInvitations.failed");
}
async function refresh(page: number) {
  const { data } = await api.listStaffMembershipInvitations(props.organizationId, page);
  if (!active) return;
  rows.value = data.invitations; offset.value = page; nextOffset.value = data.nextOffset;
}
async function load(page: number) {
  if (!active || busy.value || props.disabled) return;
  busy.value = true; error.value = ""; clearPrivate();
  try { await refresh(page); if (active) denied.value = false; }
  catch (value) { failure(value); }
  finally { busy.value = false; }
}
async function issue() {
  if (!active || busy.value || props.disabled || denied.value || !confirmed.value) return;
  if (!pending) {
    let expiresAt: string;
    try {
      expiresAt = unambiguousZonedLocalDateTimeToIso(expires.value, timezone);
      if (Date.parse(expiresAt) <= Date.now()) throw new Error("Past expiry");
    } catch { error.value = t("staffInvitations.invalidExpiry"); return; }
    pending = { key: crypto.randomUUID(), body: { recipientEmail: email.value.trim(), expiresAt, replacesInvitationId: replacement.value, privateSharingConfirmed: true } };
  }
  busy.value = true; error.value = ""; notice.value = ""; clearPrivate();
  try {
    const { data } = await api.issueStaffMembershipInvitation(props.organizationId, pending.body, pending.key);
    if (!active) return;
    // Refresh current authority before exposing the recovered private link.
    await refresh(0);
    if (!active) return;
    privateLink.value = staffInvitationLink(data.invitationToken, window.location.origin);
    pending = null; email.value = ""; expires.value = ""; replacement.value = null; confirmed.value = false;
    notice.value = t("staffInvitations.prepared");
  } catch (value) {
    if (value instanceof ApiError && value.status >= 400 && value.status < 500) pending = null;
    failure(value);
  } finally { busy.value = false; }
}
async function recover(row: StaffMembershipInvitationListEntry) {
  if (!active || busy.value || props.disabled || denied.value) return;
  busy.value = true; error.value = ""; clearPrivate();
  try {
    const { data } = await api.recoverStaffMembershipInvitationLink(row.invitationId);
    if (active) privateLink.value = staffInvitationLink(data.invitationToken, window.location.origin);
  } catch (value) { failure(value); }
  finally { busy.value = false; }
}
function replace(row: StaffMembershipInvitationListEntry) {
  if (busy.value || props.disabled || pending) return;
  clearPrivate(); email.value = row.recipientEmail; replacement.value = row.invitationId; expires.value = ""; confirmed.value = false;
}
async function revoke(row: StaffMembershipInvitationListEntry) {
  if (!active || busy.value || props.disabled || denied.value || !window.confirm(t("staffInvitations.revokeConfirm"))) return;
  busy.value = true; error.value = ""; clearPrivate();
  try {
    await api.revokeStaffMembershipInvitation(row.invitationId, crypto.randomUUID());
    if (!active) return;
    await refresh(offset.value);
  } catch (value) { failure(value); }
  finally { busy.value = false; }
}
function resetForm() {
  if (busy.value || pending) return;
  replacement.value = null; email.value = ""; expires.value = ""; confirmed.value = false; clearPrivate();
}
onMounted(() => { void load(0); });
</script>
<template>
  <section class="staff-invitations" aria-labelledby="staff-invitations-heading" :aria-busy="busy">
    <h4 id="staff-invitations-heading">{{ t("staffInvitations.title") }}</h4>
    <p>{{ t("staffInvitations.help") }}</p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <button type="button" class="button button-secondary" :disabled="busy || disabled" @click="load(offset)">{{ t("staffInvitations.refresh") }}</button>
    <template v-if="!denied">
      <form @submit.prevent="issue">
        <p v-if="replacement">{{ t("staffInvitations.replacementHelp") }}</p>
        <fieldset :disabled="busy || disabled || !!pending">
          <label for="staff-invitation-email">{{ t("staffInvitations.email") }}</label>
          <input id="staff-invitation-email" v-model="email" type="email" required maxlength="320" :readonly="!!replacement" autocomplete="off">
          <label for="staff-invitation-expiry">{{ t("staffInvitations.expiryInput", { timezone }) }}</label>
          <input id="staff-invitation-expiry" v-model="expires" type="datetime-local" required>
          <label class="confirmation"><input v-model="confirmed" type="checkbox">{{ t("staffInvitations.sharingConfirm") }}</label>
        </fieldset>
        <button class="button button-primary" type="submit" :disabled="busy || disabled || !confirmed">{{ t(pending ? "staffInvitations.retryIssue" : "staffInvitations.prepare") }}</button>
        <p v-if="pending">{{ t("staffInvitations.retryHelp") }}</p>
        <button type="button" class="button button-secondary" :disabled="busy || disabled || !!pending" @click="resetForm">{{ t("common.cancel") }}</button>
      </form>
      <div v-if="privateLink" class="private-link">
        <label for="staff-invitation-link">{{ t("staffInvitations.privateLink") }}</label>
        <input id="staff-invitation-link" :value="privateLink" readonly autocomplete="off" @focus="($event.target as HTMLInputElement).select()">
        <p>{{ t("staffInvitations.privateHelp") }}</p>
        <button type="button" class="button button-secondary" @click="clearPrivate">{{ t("staffInvitations.hideLink") }}</button>
      </div>
      <p v-if="!rows.length">{{ t("staffInvitations.empty") }}</p>
      <p v-else id="staff-invitation-table-help">{{ t("staffInvitations.tableHelp") }}</p>
      <div v-if="rows.length" class="table-scroll" tabindex="0" :aria-label="t('staffInvitations.title')" aria-describedby="staff-invitation-table-help"><table class="data-table">
        <thead><tr><th scope="col">{{ t("staffInvitations.email") }}</th><th scope="col">{{ t("staffInvitations.expiry") }}</th><th scope="col">{{ t("organizationAccess.status") }}</th><th scope="col">{{ t("staffInvitations.actions") }}</th></tr></thead>
        <tbody><tr v-for="row in rows" :key="row.invitationId">
          <th scope="row">{{ row.recipientEmail }}</th><td>{{ formatDateTime(row.expiresAt, locale) }}</td>
          <td>{{ t(row.acceptedAt ? "staffInvitations.accepted" : row.revokedAt ? "staffInvitations.revoked" : Date.parse(row.expiresAt) <= Date.now() ? "staffInvitations.expired" : "staffInvitations.pending") }}</td>
          <td class="actions">
            <button v-if="row.canRecover" class="button button-secondary" type="button" :disabled="busy || disabled" @click="recover(row)">{{ t("staffInvitations.recover") }}</button>
            <button v-if="row.canReplace" class="button button-secondary" type="button" :disabled="busy || disabled || !!pending" @click="replace(row)">{{ t("staffInvitations.replace") }}</button>
            <button v-if="row.canRevoke" class="button button-secondary" type="button" :disabled="busy || disabled" @click="revoke(row)">{{ t("staffInvitations.revoke") }}</button>
          </td>
        </tr></tbody>
      </table></div>
      <div class="actions" v-if="offset > 0 || nextOffset !== null">
        <button type="button" :disabled="busy || disabled || offset === 0" @click="load(offset - 50)">{{ t("registry.previous") }}</button>
        <button type="button" :disabled="busy || disabled || nextOffset === null" @click="load(nextOffset ?? 0)">{{ t("registry.next") }}</button>
      </div>
    </template>
  </section>
</template>
<style scoped>
.staff-invitations, form, fieldset, .private-link { display:grid;gap:.75rem;min-width:0; }
.staff-invitations { margin-block:1.5rem;overflow-wrap:anywhere; }
fieldset { border:0;padding:0;margin:0; }
.table-scroll { overflow-x:auto;max-inline-size:100%; }
.table-scroll:focus-visible { outline:2px solid currentColor;outline-offset:3px; }
table { min-inline-size:42rem; } th, td { text-align:start;vertical-align:top; }
.actions { display:flex;flex-wrap:wrap;gap:.5rem; }
.confirmation { display:flex;align-items:start;gap:.5rem; } .confirmation input { inline-size:auto; }
</style>
