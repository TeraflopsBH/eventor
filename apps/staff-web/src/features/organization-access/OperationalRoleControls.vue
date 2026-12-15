<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type OperationalRoleCommand, type OperationalRoleContext, type OperationalRoleReview, type OperationalPermissionCode } from "../../api";
import { formatApiError } from "../../i18n/api-errors";
import { formatDateTime } from "../../i18n/format";
import { unambiguousZonedLocalDateTimeToIso } from "../../local-date-time";
const props = defineProps<{ organizationId: string; membershipId?: string; disabled?: boolean }>();
const emit = defineEmits<{ changed: []; busy: [value: boolean]; eligible: [actorMembershipId: string | null] }>();
const { t, locale } = useI18n();
let active = true;
const context = ref<OperationalRoleContext | null>(null), busy = ref(false), error = ref(""), notice = ref("");
const rolePage = ref(0), assignmentPage = ref(0), review = ref<OperationalRoleReview | null>(null), accepted = ref(false);
const pending = ref<{ key: string; body: OperationalRoleCommand } | null>(null);
const draft = reactive({ name: "", description: "", codes: [] as OperationalPermissionCode[], acknowledged: false });
const choice = reactive({ roleId: "", limited: true, expires: "" });
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const directory = computed(() => context.value?.available ? context.value : null);
const selectedRole = computed(() => directory.value?.roles.find(role => role.roleId === choice.roleId));
watch(() => selectedRole.value?.ceilingExpiresAt, expiry => {
  if (expiry) choice.limited = true;
  review.value = null; accepted.value = false;
});
const canReview = computed(() => directory.value?.member?.status === "active" && directory.value.member.membershipId !== directory.value.actorMembershipId && selectedRole.value?.canAssign);
const date = (value: string | null) => value ? formatDateTime(value, locale.value) : t("operationalRoles.indefinite");
function setBusy(value: boolean) { busy.value = value; emit("busy", value); }
function discard() { pending.value = null; review.value = null; accepted.value = false; }
function failure(value: unknown) {
  if (value instanceof ApiError && [401, 403].includes(value.status)) {
    context.value = null; discard(); Object.assign(draft, { name: "", description: "", codes: [], acknowledged: false });
    Object.assign(choice, { roleId: "", limited: true, expires: "" }); notice.value = ""; emit("eligible", null);
  } else if (value instanceof ApiError && value.status < 500) discard();
  error.value = value instanceof ApiError ? formatApiError(value, t) : t("organizationAccess.failed");
}
async function refresh() {
  const result = await api.getOperationalRoleContext(props.organizationId, props.membershipId, rolePage.value, assignmentPage.value);
  if (!active) return;
  context.value = result.data; emit("eligible", result.data.available ? result.data.actorMembershipId : null);
}
async function load(roles = rolePage.value, assignments = assignmentPage.value) {
  if (!active || busy.value || props.disabled || pending.value) return;
  setBusy(true); error.value = ""; review.value = null; accepted.value = false;
  rolePage.value = roles; assignmentPage.value = assignments;
  try { await refresh(); } catch (value) { if (active) failure(value); } finally { if (active) setBusy(false); }
}
async function run(body?: OperationalRoleCommand) {
  if (!active || busy.value || props.disabled) return;
  if (body && !pending.value) pending.value = { key: crypto.randomUUID(), body: structuredClone(body) };
  const operation = pending.value; if (!operation) return;
  setBusy(true); error.value = ""; notice.value = "";
  try {
    await api.writeOperationalRole(props.organizationId, operation.body, operation.key);
    if (!active || pending.value !== operation) return;
    discard(); Object.assign(draft, { name: "", description: "", codes: [], acknowledged: false });
    choice.roleId = ""; choice.expires = "";
    notice.value = t("operationalRoles.recorded"); emit("changed");
    try { await refresh(); } catch (value) { if (active) failure(value); }
  } catch (value) { if (active && pending.value === operation) failure(value); }
  finally { if (active) setBusy(false); }
}
function create() {
  if (!draft.name.trim() || !draft.codes.length || !draft.acknowledged) return;
  void run({ action: "create", choices: { name: draft.name.trim(), description: draft.description.trim() || null,
    permissionCodes: [...draft.codes], reviewed: true, resolution: "create_ordinary_operational_role" } });
}
async function prepare() {
  if (busy.value || props.disabled || pending.value || !canReview.value || !props.membershipId) return;
  let expiresAt: string | null = null;
  try {
    if (choice.limited) { expiresAt = unambiguousZonedLocalDateTimeToIso(choice.expires, timezone); if (Date.parse(expiresAt) <= Date.now()) throw Error("past"); }
    else if (selectedRole.value?.ceilingExpiresAt) throw Error("finite issuer");
  } catch { error.value = t("organizationAccess.invalidExpiry"); return; }
  setBusy(true); error.value = ""; review.value = null; accepted.value = false;
  try {
    const result = await api.reviewOperationalRoleAssignment(props.organizationId, { membershipId: props.membershipId, roleId: choice.roleId, expiresAt });
    if (active) review.value = result.data;
  } catch (value) { if (active) failure(value); } finally { if (active) setBusy(false); }
}
function grant() {
  const current = review.value; if (!current || !accepted.value || current.alreadyAssigned) return;
  void run({ action: "grant", choices: { membershipId: current.member.membershipId, roleId: current.role.roleId,
    expiresAt: current.expiresAt, reviewFingerprint: current.reviewFingerprint, reviewed: true, resolution: "assign_ordinary_organization_role" } });
}
function revoke(grantId: string, roleName: string) {
  if (!props.membershipId || !window.confirm(t("operationalRoles.confirmRevoke", { role: roleName, member: directory.value?.member?.displayName ?? "" }))) return;
  void run({ action: "revoke", choices: { membershipId: props.membershipId, grantId, reviewed: true, resolution: "revoke_only_this_operational_assignment" } });
}
function retire(roleId: string, name: string) {
  if (!window.confirm(t("organizationAccess.confirmRetire", { role: name }))) return;
  void run({ action: "retire", choices: { roleId, reviewed: true, resolution: "retire_operational_definition_only" } });
}
onMounted(() => { void load(); });
onBeforeUnmount(() => { active = false; context.value = null; discard(); draft.codes = []; draft.name = ""; draft.description = ""; choice.expires = ""; emit("busy", false); });
</script>

<template>
  <section class="operational-roles" aria-labelledby="operational-roles-heading" :aria-busy="busy">
    <h4 id="operational-roles-heading" tabindex="-1">{{ t("operationalRoles.title") }}</h4>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div v-if="pending" role="status">
      <p>{{ t("operationalRoles.uncertain") }}</p>
      <button type="button" class="button button-primary" :disabled="disabled || busy" @click="run()">{{ t("operationalRoles.retryExact") }}</button>
      <button type="button" class="button button-secondary" :disabled="disabled || busy" @click="discard">{{ t("common.cancel") }}</button>
    </div>
    <button v-if="error && !pending" type="button" class="button button-secondary" :disabled="disabled || busy" @click="load()">{{ t("organizationAccess.retry") }}</button>
    <p v-if="context && !context.available">{{ t("operationalRoles.unavailable") }}</p>
    <template v-if="directory">
      <p>{{ t("operationalRoles.scopeHelp") }}</p>
      <fieldset :disabled="disabled || busy || !!pending">
        <legend>{{ t("operationalRoles.create") }}</legend>
        <form class="role-form" @submit.prevent="create">
          <label>{{ t("operationalRoles.roleName") }}<input v-model="draft.name" required maxlength="120"></label>
          <label>{{ t("operationalRoles.description") }}<input v-model="draft.description" maxlength="500"></label>
          <label v-for="permission in directory.permissions" :key="permission.code" class="check">
            <input v-model="draft.codes" type="checkbox" :value="permission.code" :disabled="!permission.canDelegate">
            <span>{{ t(`operationalRoles.permissions.${permission.code.replaceAll('.', '_')}`) }} · {{ t("operationalRoles.ceiling", { date: date(permission.ceilingExpiresAt) }) }}</span>
          </label>
          <label class="check"><input v-model="draft.acknowledged" type="checkbox">{{ t("operationalRoles.confirmDefinition") }}</label>
          <button type="submit" class="button button-primary" :disabled="!draft.name.trim() || !draft.codes.length || !draft.acknowledged">{{ t("operationalRoles.savePreset") }}</button>
        </form>
      </fieldset>
      <details v-for="role in directory.roles" :key="role.roleId">
        <summary>{{ role.name }} · {{ t("organizationAccess.scopes.organization") }}</summary>
        <p v-if="role.description">{{ role.description }}</p>
        <ul><li v-for="code in role.permissionCodes" :key="code">{{ t(`operationalRoles.permissions.${code.replaceAll('.', '_')}`) }}</li></ul>
        <p v-if="!role.validDefinition">{{ t("operationalRoles.changedDefinition") }}</p>
        <p v-else-if="role.retiredAt">{{ t("organizationAccess.retired") }}</p>
        <button v-else type="button" class="button button-secondary" :disabled="disabled || busy || !!pending" @click="retire(role.roleId, role.name)">{{ t("organizationAccess.retireRole") }}</button>
      </details>
      <div class="actions" v-if="rolePage || directory.nextRoleOffset !== null">
        <button type="button" :disabled="disabled || busy || !!pending || !rolePage" @click="load(Math.max(0, rolePage - 50))">{{ t("registry.previous") }}</button>
        <button type="button" :disabled="disabled || busy || !!pending || directory.nextRoleOffset === null" @click="load(directory.nextRoleOffset ?? 0)">{{ t("registry.next") }}</button>
      </div>
      <p v-if="!directory.member">{{ t("operationalRoles.selectMember") }}</p>
      <template v-else>
        <h5>{{ t("organizationAccess.assignFor", { member: directory.member.displayName }) }}</h5>
        <fieldset v-if="directory.member.membershipId !== directory.actorMembershipId && directory.member.status === 'active'" :disabled="disabled || busy || !!pending">
          <legend>{{ t("operationalRoles.reviewAssignment") }}</legend>
          <form class="role-form" @submit.prevent="prepare">
            <label>{{ t("operationalRoles.roleName") }}<select v-model="choice.roleId" required @change="review = null; accepted = false">
              <option value="" disabled>{{ t("organizationAccess.chooseRole") }}</option>
              <option v-for="role in directory.roles.filter(role => role.canAssign)" :key="role.roleId" :value="role.roleId">{{ role.name }}</option>
            </select></label>
            <label class="check"><input v-model="choice.limited" type="checkbox" :disabled="!!selectedRole?.ceilingExpiresAt" @change="review = null; accepted = false">{{ t("organizationAccess.limitGrant") }}</label>
            <label v-if="choice.limited">{{ t("organizationAccess.grantExpiry", { timezone }) }}<input v-model="choice.expires" type="datetime-local" required @input="review = null; accepted = false"></label>
            <p v-if="selectedRole">{{ t("operationalRoles.ceiling", { date: date(selectedRole.ceilingExpiresAt) }) }}</p>
            <p>{{ t("organizationAccess.expiryHelp") }}</p>
            <button type="submit" class="button button-secondary" :disabled="!canReview">{{ t("operationalRoles.reviewAssignment") }}</button>
          </form>
          <div v-if="review" class="review">
            <p>{{ review.member.displayName }} · {{ review.role.name }} · {{ t("organizationAccess.scopes.organization") }}</p>
            <ul><li v-for="code in review.role.permissionCodes" :key="code">{{ t(`operationalRoles.permissions.${code.replaceAll('.', '_')}`) }}</li></ul>
            <p>{{ t("operationalRoles.ends", { date: date(review.expiresAt) }) }}</p>
            <p v-if="review.alreadyAssigned">{{ t("operationalRoles.alreadyAssigned") }}</p>
            <template v-else>
              <label class="check"><input v-model="accepted" type="checkbox">{{ t("operationalRoles.confirmAssignment") }}</label>
              <button type="button" class="button button-primary" :disabled="!accepted" @click="grant">{{ t("operationalRoles.assign") }}</button>
            </template>
          </div>
        </fieldset>
        <h5>{{ t("operationalRoles.history") }}</h5>
        <p v-if="!directory.assignments.length">{{ t("organizationAccess.noGrants") }}</p>
        <ul><li v-for="assignment in directory.assignments" :key="assignment.grantId">
          {{ assignment.roleName }} · {{ t("operationalRoles.ends", { date: date(assignment.expiresAt) }) }}
          <span v-if="assignment.revokedAt"> · {{ t("operationalRoles.revoked", { date: date(assignment.revokedAt) }) }}</span>
          <span v-else-if="assignment.expiresAt && Date.parse(assignment.expiresAt) <= Date.now()"> · {{ t("operationalRoles.expired") }}</span>
          <button v-if="assignment.canRevoke" type="button" class="button button-secondary" :disabled="disabled || busy || !!pending" @click="revoke(assignment.grantId, assignment.roleName)">{{ t("operationalRoles.revoke") }}</button>
        </li></ul>
        <div class="actions" v-if="assignmentPage || directory.nextAssignmentOffset !== null">
          <button type="button" :disabled="disabled || busy || !!pending || !assignmentPage" @click="load(rolePage, Math.max(0, assignmentPage - 50))">{{ t("registry.previous") }}</button>
          <button type="button" :disabled="disabled || busy || !!pending || directory.nextAssignmentOffset === null" @click="load(rolePage, directory.nextAssignmentOffset ?? 0)">{{ t("registry.next") }}</button>
        </div>
      </template>
    </template>
  </section>
</template>
<style scoped>
.operational-roles { min-inline-size:0; overflow-wrap:anywhere; margin-block:1rem; }
.role-form { display:grid; gap:.75rem; }
fieldset, .review { min-inline-size:0; margin-block:.75rem; }
.check { display:flex; align-items:center; gap:.5rem; }
.check input { inline-size:auto; margin:0; }
input, select { max-inline-size:100%; min-inline-size:0; }
.actions { display:flex; flex-wrap:wrap; gap:.75rem; }
summary { cursor:pointer; }
</style>
