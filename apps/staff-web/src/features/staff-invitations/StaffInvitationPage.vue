<script setup lang="ts">
import { onBeforeUnmount, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type StaffMembershipInvitationReview, type StaffMembershipInvitationAcceptance } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { formatDateTime } from "../../i18n/format";
const props = defineProps<{ token: string | null; invalid: boolean; disabled: boolean }>();
const emit = defineEmits<{ accepted: []; denied: [failure: ApiError] }>();
const { t, locale } = useI18n();
const review = ref<StaffMembershipInvitationReview | null>(null);
const receipt = ref<StaffMembershipInvitationAcceptance | null>(null);
const busy = ref(false), confirmed = ref(false), error = ref("");
let active = true, acceptanceKey: string | null = null;
onBeforeUnmount(() => { active = false; review.value = null; acceptanceKey = null; });
function failure(value: unknown) {
  if (!active) return;
  error.value = value instanceof ApiError ? formatApiError(value, t) : t("staffInvitations.failed");
  if (value instanceof ApiError && [401, 403].includes(value.status)) {
    review.value = null; acceptanceKey = null; emit("denied", value);
  } else if (value instanceof ApiError && value.status === 412) {
    review.value = null; confirmed.value = false; acceptanceKey = null;
  }
}
async function preview() {
  if (!active || busy.value || props.disabled || !props.token || receipt.value) return;
  busy.value = true; error.value = ""; review.value = null; confirmed.value = false; acceptanceKey = null;
  try {
    const { data } = await api.previewStaffMembershipInvitation(props.token);
    if (active) review.value = data;
  } catch (value) { failure(value); }
  finally { busy.value = false; }
}
async function accept() {
  if (!active || busy.value || props.disabled || !props.token || !review.value || !confirmed.value || receipt.value) return;
  busy.value = true; error.value = "";
  acceptanceKey ??= crypto.randomUUID();
  try {
    const { data } = await api.acceptStaffMembershipInvitation({ invitationToken: props.token, reviewFingerprint: review.value.reviewFingerprint, accepted: true }, acceptanceKey);
    if (!active) return;
    receipt.value = data; review.value = null; acceptanceKey = null; emit("accepted");
  } catch (value) { failure(value); }
  finally { busy.value = false; }
}
</script>
<template>
  <section class="panel staff-invitation" aria-labelledby="staff-invitation-title" :aria-busy="busy">
    <h2 id="staff-invitation-title">{{ t("staffInvitations.joinTitle") }}</h2>
    <p>{{ t("staffInvitations.joinHelp") }}</p>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <template v-if="receipt">
      <p role="status">{{ t("staffInvitations.joined", { organization: receipt.organizationName }) }}</p>
      <p>{{ t("staffInvitations.afterJoin") }}</p>
    </template>
    <p v-else-if="invalid || !token" role="status">{{ t("staffInvitations.missingLink") }}</p>
    <template v-else>
      <button v-if="!review" type="button" class="button button-primary" :disabled="busy || disabled" @click="preview">{{ t("staffInvitations.review") }}</button>
      <form v-else @submit.prevent="accept">
        <dl>
          <dt>{{ t("staffInvitations.organization") }}</dt><dd>{{ review.organizationName }}</dd>
          <dt>{{ t("staffInvitations.email") }}</dt><dd>{{ review.recipientEmail }}</dd>
          <dt>{{ t("staffInvitations.expiry") }}</dt><dd>{{ formatDateTime(review.expiresAt, locale) }}</dd>
        </dl>
        <label class="confirmation"><input v-model="confirmed" type="checkbox" :disabled="busy || disabled">{{ t("staffInvitations.joinConfirm") }}</label>
        <button class="button button-primary" type="submit" :disabled="busy || disabled || !confirmed">{{ t("staffInvitations.accept") }}</button>
        <p>{{ t("staffInvitations.retryHelp") }}</p>
      </form>
    </template>
    <a href="/">{{ t("staffInvitations.returnWorkspace") }}</a>
  </section>
</template>
<style scoped>
.staff-invitation, form { display:grid;gap:1rem;min-width:0;overflow-wrap:anywhere; }
dd { margin-inline-start:0; } dt { font-weight:600; }
.confirmation { display:flex;gap:.5rem;align-items:start; } .confirmation input { inline-size:auto; }
</style>
