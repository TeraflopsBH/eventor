<script setup lang="ts">
import StaffEnrollmentsView from "../staff-invitations/StaffEnrollmentsView.vue";
import MemberAccessInspection from "./MemberAccessInspection.vue";
import OperationalRoleControls from "./OperationalRoleControls.vue";
import StaffInvitationsView from "../staff-invitations/StaffInvitationsView.vue";
import { generatedReferenceCode } from "../../reference-code";
import { formatDateTime } from "../../i18n/format";
import { unambiguousZonedLocalDateTimeToIso } from "../../local-date-time";
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import {
  api, ApiError, type OrganizationAccessGrant, type OrganizationAccessMember,
  type OrganizationAccessRole, type OrganizationPermission, type TenantAccessInspection,
} from "../../api";
import { formatApiError } from "../../i18n/api-errors";

const props = defineProps<{ organizationId: string }>();
let active = true;
onBeforeUnmount(() => { active = false; });
const { t, locale } = useI18n();
const roles = ref<OrganizationAccessRole[]>([]);
const permissions = ref<OrganizationPermission[]>([]);
const members = ref<OrganizationAccessMember[]>([]);
const offset = ref(0);
const memberQuery = ref("");
const appliedMemberQuery = ref("");
const nextOffset = ref<number | null>(null);
const loaded = ref(false);
const busy = ref(false);
const operationalBusy = ref(false);
const inspectionMember=ref<string|null>(null),inspectionEpoch=ref(0);
const inspectedMember=computed(()=>members.value.find(member=>member.membershipId===inspectionMember.value));
const operationalMember = ref<string>();
const operationalActor = ref<string | null>(null);
const error = ref("");
const showRoleForm = ref(false);
const grantMember = ref<OrganizationAccessMember | null>(null);
const events = ref<{ eventId: string; eventCode: string; title: string }[]>([]);
const grantDraft = reactive({ roleId: "", eventId: "", limited: false, expires: "" });
const grantTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const eventRoles = computed(() => roles.value.filter((role) => role.scope === "event" && !role.retiredAt));
const notice = ref("");
const permissionFilter = ref("");
const roleDraft = reactive({ code: "", name: "", description: "", permissionCodes: [] as string[] });
const eventPermissions = computed(() => permissions.value.filter((permission) => permission.scope === "event"));
const filteredEventPermissions = computed(() => {
  const query = permissionFilter.value.trim().toLowerCase();
  return eventPermissions.value.filter((permission) =>
    permission.code.toLowerCase().includes(query) || permission.description.toLowerCase().includes(query));
});
const permissionByCode = computed(() => new Map(permissions.value.map((item) => [item.code, item])));

function describeScope(grant: OrganizationAccessGrant): string {
  const scope = t(`organizationAccess.scopes.${grant.scope}`);
  const target = grant.scopeName ?? grant.scopeId;
  return target ? t("organizationAccess.scopedTo", { scope, target }) : scope;
}

function expiry(value: string): string {
  const date = formatDateTime(value, locale.value);
  return t("organizationAccess.expires", { date });
}

function showFailure(failure: unknown): void {
  if (failure instanceof ApiError && [401, 403].includes(failure.status)) {
    members.value = [];
    roles.value = [];
    permissions.value = [];
    loaded.value = false;
    showRoleForm.value = false;
    grantMember.value = null;
    inspectionMember.value=null;
    operationalMember.value = undefined;
    operationalActor.value = null;
    notice.value = "";
  }
  error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("organizationAccess.failed");
}

async function load(page: number): Promise<void> {
  if (busy.value) return;
  inspectionMember.value=null;
  busy.value = true;
  error.value = "";
  try {
    const membersRequest = api.listOrganizationAccessMembers(props.organizationId, page, appliedMemberQuery.value);
    if (loaded.value) {
      const { data } = await membersRequest;
      members.value = data.members;
      nextOffset.value = data.nextOffset;
    } else {
      const [membersResult, roleResult, permissionResult] = await Promise.all([
        membersRequest, api.listOrganizationAccessRoles(props.organizationId), api.listOrganizationPermissions(props.organizationId),
      ]);
      members.value = membersResult.data.members;
      nextOffset.value = membersResult.data.nextOffset;
      roles.value = roleResult.data;
      permissions.value = permissionResult.data;
      loaded.value = true;
    }
    offset.value = page;
  } catch (failure) {
    showFailure(failure);
  } finally {
    busy.value = false;
  }
}

async function refreshOperationalDirectory(): Promise<void> {
  try {
    const [memberResult, roleResult] = await Promise.all([
      api.listOrganizationAccessMembers(props.organizationId, offset.value, appliedMemberQuery.value),
      api.listOrganizationAccessRoles(props.organizationId),
    ]);
    if (!active) return;
    inspectionEpoch.value++;
    members.value = memberResult.data.members;
    nextOffset.value = memberResult.data.nextOffset;
    roles.value = roleResult.data;
  } catch (failure) { if (active) showFailure(failure); }
}

function searchMembers(): void {
  inspectionMember.value=null;
  appliedMemberQuery.value = memberQuery.value.trim();
  grantMember.value = null;
  void load(0);
}

async function createRole(): Promise<void> {
  if (busy.value || !roleDraft.name.trim() || !roleDraft.permissionCodes.length) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await api.createOrganizationEventRole(props.organizationId, {
      code: roleDraft.code.trim().toUpperCase() || (roleDraft.code = generatedReferenceCode("ROLE")), name: roleDraft.name.trim(),
      description: roleDraft.description.trim(), permissionCodes: roleDraft.permissionCodes,
    });
    notice.value = t("organizationAccess.roleCreated");
    showRoleForm.value = false;
    Object.assign(roleDraft, { code: "", name: "", description: "", permissionCodes: [] });
    permissionFilter.value = "";
    roles.value = (await api.listOrganizationAccessRoles(props.organizationId)).data;
  } catch (failure) {
    showFailure(failure);
  } finally {
    busy.value = false;
  }
}

async function retireRole(role: OrganizationAccessRole): Promise<void> {
  if (busy.value || !window.confirm(t("organizationAccess.confirmRetire", { role: role.name }))) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await api.retireOrganizationEventRole(props.organizationId, role.roleId);
    roles.value = (await api.listOrganizationAccessRoles(props.organizationId)).data;
    inspectionEpoch.value++;
    notice.value = t("organizationAccess.roleRetired");
  } catch (failure) {
    showFailure(failure);
  } finally {
    busy.value = false;
  }
}

async function changeMemberAccess(member: OrganizationAccessMember): Promise<void> {
  if (busy.value || !["active", "suspended"].includes(member.status)) return;
  const status = member.status === "active" ? "suspended" : "active";
  const confirmation = status === "suspended" ? "organizationAccess.confirmSuspend" : "organizationAccess.confirmRestore";
  if (!window.confirm(t(confirmation, { member: member.displayName }))) return;
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    await api.setOrganizationMemberAccess(props.organizationId, member.membershipId, status, member.revision);
    const { data } = await api.listOrganizationAccessMembers(props.organizationId, offset.value, appliedMemberQuery.value);
    members.value = data.members;
    nextOffset.value = data.nextOffset;
    grantMember.value = null;
    inspectionEpoch.value++;
    notice.value = t(status === "suspended" ? "organizationAccess.memberSuspended" : "organizationAccess.memberRestored");
  } catch (failure) {
    showFailure(failure);
    if (failure instanceof ApiError && failure.status === 401) window.location.reload();
  } finally {
    busy.value = false;
  }
}

async function openGrant(member: OrganizationAccessMember): Promise<void> {
  busy.value = true;
  error.value = "";
  notice.value = "";
  grantMember.value = null;
  try {
    events.value = (await api.listOrganizationAccessEvents(props.organizationId)).data;
    Object.assign(grantDraft, { roleId: "", eventId: "", limited: false, expires: "" });
    grantMember.value = member;
    await nextTick();document.getElementById("event-role-assignment-heading")?.focus();
  } catch (failure) {
    showFailure(failure);
  } finally {
    busy.value = false;
  }
}

async function changeGrant(member: OrganizationAccessMember, grant?: OrganizationAccessGrant): Promise<void> {
  if (!active || busy.value) return;
  if (grant && !window.confirm(t("organizationAccess.confirmRevoke", { role: grant.roleName, member: member.displayName }))) return;
  let expiresAt: string | null = null;
  if (!grant && grantDraft.limited) {
    try {
      expiresAt = unambiguousZonedLocalDateTimeToIso(grantDraft.expires, grantTimezone);
      if (Date.parse(expiresAt) <= Date.now()) throw new Error("Past expiry");
    } catch {
      error.value = t("organizationAccess.invalidExpiry");
      return;
    }
  }
  busy.value = true;
  error.value = "";
  notice.value = "";
  try {
    if (grant) {
      await api.revokeMemberEventRole(props.organizationId, member.membershipId, grant.grantId);
    } else {
      await api.grantMemberEventRole(props.organizationId, member.membershipId, grantDraft.roleId, grantDraft.eventId, expiresAt);
    }
    if (!active) return;
    const { data } = await api.listOrganizationAccessMembers(props.organizationId, offset.value, appliedMemberQuery.value);
    if (!active) return;
    members.value = data.members;
    nextOffset.value = data.nextOffset;
    grantMember.value = null;
    inspectionEpoch.value++;
    notice.value = t(grant ? "organizationAccess.grantRevoked" : "organizationAccess.grantSaved");
  } catch (failure) {
    if (active) showFailure(failure);
  } finally {
    busy.value = false;
  }
}

async function inspectMember(member:OrganizationAccessMember):Promise<void>{
  inspectionMember.value=member.membershipId;
  await nextTick();document.getElementById("member-access-inspection-heading")?.focus();
}
async function inspectOperational():Promise<void>{
  if(!inspectedMember.value)return;
  operationalMember.value=inspectedMember.value.membershipId;
  await nextTick();document.getElementById("operational-roles-heading")?.focus();
}
function revokeInspectedEvent(source:TenantAccessInspection["sources"][number]):void {
  const member=inspectedMember.value;
  if(!member||source.scope!=="event"||source.state!=="active")return;
  // The inspector may have a newer source than the paged directory. The owning
  // command still rechecks the exact target/grant and current actor authority.
  void changeGrant(member,{grantId:source.grantId,roleId:source.roleId,roleName:source.roleName,
    scope:"event",scopeId:source.scopeId,scopeName:source.eventTitle,eventId:source.eventId,expiresAt:source.expiresAt});
}

onMounted(() => { void load(0); });
</script>

<template>
  <section class="panel organization-access" aria-labelledby="organization-access-heading" :aria-busy="busy">
    <h3 id="organization-access-heading">{{ t("organizationAccess.title") }}</h3>
    <p v-if="error" class="form-error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <button v-if="error" class="button button-secondary" type="button" :disabled="busy || operationalBusy" @click="load(offset)">
      {{ t("organizationAccess.retry") }}
    </button>
    <template v-if="loaded">
      <StaffEnrollmentsView :key="organizationId" :organization-id="organizationId" :disabled="busy || operationalBusy" />
      <StaffInvitationsView :key="organizationId" :organization-id="organizationId" :disabled="busy || operationalBusy" />
      <OperationalRoleControls :key="`${organizationId}:${operationalMember ?? ''}`" :organization-id="organizationId"
        :membership-id="operationalMember" :disabled="busy" @busy="operationalBusy = $event" @eligible="operationalActor = $event"
        @changed="refreshOperationalDirectory" />
      <MemberAccessInspection v-if="inspectionMember && inspectedMember" :key="`${organizationId}:${inspectionMember}:${inspectionEpoch}`"
        :organization-id="organizationId" :membership-id="inspectionMember" :disabled="busy || operationalBusy"
        :can-manage-operational="!!operationalActor && inspectionMember!==operationalActor"
        :can-assign-event-role="inspectedMember.status==='active' && eventRoles.length>0"
        @close="inspectionMember=null" @denied="showFailure" @operational="inspectOperational" @assign-event="openGrant(inspectedMember)" @revoke-event="revokeInspectedEvent" />
      <h4>{{ t("organizationAccess.members") }}</h4>
      <form class="access-pagination" @submit.prevent="searchMembers">
        <label for="organization-member-search">{{ t("organizationAccess.memberSearch") }}</label>
        <input id="organization-member-search" v-model="memberQuery" type="search" maxlength="200" :disabled="busy || operationalBusy">
        <button class="button button-secondary" type="submit" :disabled="busy || operationalBusy">{{ t("organizationAccess.findMembers") }}</button>
      </form>
      <p v-if="!members.length">{{ t("organizationAccess.noMembers") }}</p>
      <div v-else class="table-scroll" tabindex="0" :aria-label="t('organizationAccess.members')">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">{{ t("registry.displayName") }}</th>
              <th scope="col">{{ t("organizationAccess.status") }}</th>
              <th scope="col">{{ t("organizationAccess.activeGrants") }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="member in members" :key="member.membershipId">
              <th scope="row">{{ member.displayName }}</th>
              <td>
                <span>{{ t(`organizationAccess.statuses.${member.status}`) }}</span>
                <small v-if="member.hostManaged" class="muted block">{{ t("organizationAccess.hostManaged") }}</small>
                <button v-if="!member.hostManaged && ['active','suspended'].includes(member.status)" class="button button-secondary" type="button"
                  :disabled="busy || operationalBusy" @click="changeMemberAccess(member)">
                  {{ t(member.status === 'active' ? "organizationAccess.suspendMember" : "organizationAccess.restoreMember") }}
                </button>
              </td>
              <td>
                <button type="button" class="button button-secondary" :disabled="busy || operationalBusy" @click="inspectMember(member)">{{ t("accessInspection.open") }}</button>
                <button v-if="operationalActor && member.membershipId !== operationalActor" class="button button-secondary" type="button"
                  :disabled="busy || operationalBusy" @click="operationalMember = member.membershipId">{{ t("operationalRoles.select") }}</button>
                <span v-if="!member.grants.length">{{ t("organizationAccess.noGrants") }}</span>
                <ul v-else>
                  <li v-for="grant in member.grants" :key="grant.grantId">
                    {{ grant.roleName }} · {{ describeScope(grant) }}
                    <small v-if="grant.expiresAt"> · {{ expiry(grant.expiresAt) }}</small>
                    <button v-if="grant.scope === 'event'" class="button button-secondary" type="button" :disabled="busy || operationalBusy"
                      @click="changeGrant(member, grant)">{{ t("organizationAccess.revokeGrant") }}</button>
                  </li>
                </ul>
                <button v-if="member.status === 'active' && eventRoles.length" class="button button-secondary" type="button"
                  :disabled="busy || operationalBusy" @click="openGrant(member)">{{ t("organizationAccess.assignRole") }}</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="offset > 0 || nextOffset !== null" class="access-pagination">
        <button class="button button-secondary" type="button" :disabled="busy || operationalBusy || offset === 0" @click="load(offset - 50)">
          {{ t("registry.previous") }}
        </button>
        <button class="button button-secondary" type="button" :disabled="busy || operationalBusy || nextOffset === null" @click="load(nextOffset ?? 0)">
          {{ t("registry.next") }}
        </button>
      </div>
      <form v-if="grantMember" class="event-role-form" @submit.prevent="changeGrant(grantMember)">
        <h4 id="event-role-assignment-heading" tabindex="-1">{{ t("organizationAccess.assignFor", { member: grantMember.displayName }) }}</h4>
        <label for="member-event-role">{{ t("organizationAccess.roleName") }}</label>
          <select id="member-event-role" v-model="grantDraft.roleId" required :disabled="busy || operationalBusy">
            <option value="" disabled>{{ t("organizationAccess.chooseRole") }}</option>
            <option v-for="role in eventRoles" :key="role.roleId" :value="role.roleId">{{ role.name }}</option>
          </select>
        <label for="member-event-scope">{{ t("organizationAccess.event") }}</label>
          <select id="member-event-scope" v-model="grantDraft.eventId" required :disabled="busy || operationalBusy">
            <option value="" disabled>{{ t("organizationAccess.chooseEvent") }}</option>
            <option v-for="event in events" :key="event.eventId" :value="event.eventId">{{ event.title }} ({{ event.eventCode }})</option>
          </select>
        <label class="grant-limit"><input v-model="grantDraft.limited" type="checkbox" :disabled="busy || operationalBusy" @change="error = ''"> {{ t("organizationAccess.limitGrant") }}</label>
        <label v-if="grantDraft.limited" for="member-grant-expiry">{{ t("organizationAccess.grantExpiry", { timezone: grantTimezone }) }}</label>
        <input v-if="grantDraft.limited" id="member-grant-expiry" v-model="grantDraft.expires" type="datetime-local" required
          :disabled="busy || operationalBusy" aria-describedby="member-grant-expiry-help" @input="error = ''">
        <p id="member-grant-expiry-help">{{ t(grantDraft.limited ? "organizationAccess.expiryHelp" : "organizationAccess.noExpiryHelp") }}</p>
        <button class="button button-primary" type="submit" :disabled="busy || operationalBusy || !grantDraft.roleId || !grantDraft.eventId">
          {{ t("organizationAccess.saveGrant") }}
        </button>
        <button class="button button-secondary" type="button" :disabled="busy || operationalBusy" @click="grantMember = null">{{ t("common.cancel") }}</button>
      </form>
      <h4>{{ t("organizationAccess.roles") }}</h4>
      <button v-if="eventPermissions.length" class="button button-secondary" type="button" :aria-expanded="showRoleForm"
        :disabled="busy || operationalBusy" @click="showRoleForm = !showRoleForm">{{ t("organizationAccess.createRole") }}</button>
      <form v-if="showRoleForm" class="event-role-form" @submit.prevent="createRole">
        <label>{{ t("organizationAccess.roleCode") }}
          <input v-model="roleDraft.code" :placeholder="t('common.generatedCode')" maxlength="40" pattern="[A-Za-z0-9][A-Za-z0-9_\-]{0,39}">
        </label>
        <label>{{ t("organizationAccess.roleName") }}<input v-model="roleDraft.name" required maxlength="120"></label>
        <label>{{ t("organizationAccess.roleDescription") }}<input v-model="roleDraft.description" maxlength="500"></label>
        <fieldset>
          <legend>{{ t("organizationAccess.eventPermissions") }}</legend>
          <label>{{ t("organizationAccess.searchPermissions") }}<input v-model="permissionFilter" type="search"></label>
          <p aria-live="polite">{{ t("organizationAccess.selectedCount", { count: roleDraft.permissionCodes.length }) }}</p>
          <div class="event-role-permissions">
            <label v-for="permission in filteredEventPermissions" :key="permission.code">
              <input v-model="roleDraft.permissionCodes" type="checkbox" :value="permission.code" :disabled="busy || operationalBusy">
              {{ permission.description }} · <code>{{ permission.code }}</code>
            </label>
            <p v-if="!filteredEventPermissions.length">{{ t("organizationAccess.noMatches") }}</p>
          </div>
        </fieldset>
        <button class="button button-primary" type="submit" :disabled="busy || operationalBusy || !roleDraft.name.trim() || !roleDraft.permissionCodes.length">
          {{ t("organizationAccess.saveRole") }}
        </button>
      </form>
      <p v-if="!roles.length">{{ t("organizationAccess.noRoles") }}</p>
      <details v-for="role in roles" :key="role.roleId">
        <summary>{{ role.name }} · {{ t(`organizationAccess.scopes.${role.scope}`) }}</summary>
        <p v-if="role.retiredAt">{{ t("organizationAccess.retired") }}</p>
        <p v-if="role.description">{{ role.description }}</p>
        <button v-if="role.scope === 'event' && !role.systemPreset && !role.retiredAt" type="button"
          class="button button-secondary" :disabled="busy || operationalBusy" @click="retireRole(role)">{{ t("organizationAccess.retireRole") }}</button>
        <p v-if="!role.permissionCodes.length">{{ t("organizationAccess.noPermissions") }}</p>
        <ul v-else>
          <li v-for="code in role.permissionCodes" :key="code">
            <code>{{ code }}</code><template v-if="permissionByCode.has(code)"> · {{ permissionByCode.get(code)?.description }}</template>
          </li>
        </ul>
      </details>
    </template>
  </section>
</template>

<style scoped>
.organization-access { margin-block-start: 1rem; min-inline-size:0; overflow-wrap:anywhere; }
.table-scroll { max-inline-size:100%; min-inline-size:0; overflow-x:auto; }
.table-scroll:focus-visible { outline:2px solid currentColor; outline-offset:3px; }
.data-table { inline-size:100%; min-inline-size:38rem; }
.access-pagination { display: flex; flex-wrap: wrap; gap: 0.75rem; }
summary { cursor: pointer; }
.event-role-form { display: grid; gap: 0.75rem; margin-block: 0.75rem; }
.event-role-form .grant-limit { display:flex;align-items:center;gap:.5rem; }
.grant-limit input { inline-size:auto;margin:0; }
.event-role-permissions { max-block-size: 16rem; overflow: auto; }
.event-role-permissions label { display: block; padding-block: 0.25rem; }
.event-role-permissions input { inline-size: auto; }
</style>
