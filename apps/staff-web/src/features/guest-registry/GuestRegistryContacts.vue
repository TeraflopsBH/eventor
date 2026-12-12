<script setup lang="ts">
import { formatDateTime } from "../../i18n/format";
import { onBeforeUnmount, onMounted, reactive, ref } from "vue";
import { useI18n } from "vue-i18n";
import { api, ApiError, type RegistryContact, type RegistryContactConsent, type RegistryContactDirectory, type RegistryContactVerification } from "../../api";
import { formatApiError } from "../../i18n/api-errors";

const props = defineProps<{ personId: string; active: boolean }>();
const { t, locale } = useI18n();
const directory = ref<RegistryContactDirectory | null>(null);
const busy = ref(false);
const error = ref("");
const editorOpen = ref(false);
const editing = ref<RegistryContact | null>(null);
const verifying = ref<RegistryContact | null>(null);
const editRequests = new Map<string, string>();
let mounted = true;
onBeforeUnmount(() => { mounted = false; editRequests.clear(); form.value = ""; directory.value = null; editing.value = null; verifying.value = null; });
const verificationMethod = ref<RegistryContactVerification>("in_person");
const consents: RegistryContactConsent[] = ["unknown", "permitted", "restricted", "withdrawn"];
const form = reactive<{ kind: RegistryContact["kind"]; value: string; consent: RegistryContactConsent; primary: boolean }>({
  kind: "email", value: "", consent: "unknown", primary: false,
});

async function load(): Promise<void> {
  const { data } = await api.getGuestRegistryContacts(props.personId);
  if (mounted) directory.value = data;
}

async function run(operation: () => Promise<void>): Promise<void> {
  if (!mounted || busy.value) return;
  busy.value = true;
  error.value = "";
  try {
    await operation();
  } catch (failure) {
    if (!mounted) return;
    if (failure instanceof ApiError && [401, 403].includes(failure.status)) {
      directory.value = null;
      closeEditor();
      verifying.value = null;
    }
    error.value = failure instanceof ApiError ? formatApiError(failure, t) : t("registry.contacts.failed");
  } finally {
    busy.value = false;
  }
}

function openEditor(contact: RegistryContact | null): void {
  if (!mounted || busy.value || !props.active) return;
  editRequests.clear();
  editing.value = contact;
  Object.assign(form, {
    kind: contact?.kind ?? "email", value: "",
    consent: contact?.consent ?? "unknown", primary: contact?.primary ?? false,
  });
  editorOpen.value = true;
}

function closeEditor(): void {
  editRequests.clear();
  form.value = "";
  editing.value = null;
  editorOpen.value = false;
}

function save(): Promise<void> {
  if (!mounted || busy.value || !props.active) return Promise.resolve();
  if (editing.value && editing.value.matchingCount > 1 && form.consent === "withdrawn" && editing.value.consent !== "withdrawn"
    && !window.confirm(t("matchingContacts.withdrawConfirm", { count: editing.value.matchingCount, value: editing.value.value }))) return Promise.resolve();
  const preferences = { consent: form.consent, primary: form.primary && form.consent !== "withdrawn" };
  return run(async () => {
    if (editing.value) {
      const body = { ...preferences, expectedRevision: editing.value.revision };
      const meaning = JSON.stringify([props.personId, editing.value.contactId, body]);
      const key = editRequests.get(meaning) ?? crypto.randomUUID();
      editRequests.set(meaning, key);
      await api.updateGuestRegistryContact(props.personId, editing.value.contactId, body, key);
    } else {
      await api.createGuestRegistryContact(props.personId, { ...preferences, value: form.value.trim(), kind: form.kind });
    }
    if (!mounted) return;
    closeEditor();
    await load();
  });
}

function openVerification(contact: RegistryContact): void {
  verifying.value = contact;
  verificationMethod.value = "in_person";
}

function recordVerification(): Promise<void> {
  const contact = verifying.value;
  if (!contact) return Promise.resolve();
  return run(async () => {
    await api.setGuestRegistryContactVerification(props.personId, contact.contactId, contact.revision, verificationMethod.value);
    if (!mounted) return;
    verifying.value = null;
    await load();
  });
}

function revokeVerification(contact: RegistryContact): void {
  if (!window.confirm(t("registry.contacts.confirmRevokeVerification"))) return;
  void run(async () => {
    await api.setGuestRegistryContactVerification(props.personId, contact.contactId, contact.revision, null);
    if (!mounted) return;
    await load();
  });
}

function verificationTime(value: string): string {
  return formatDateTime(value, locale.value);
}

onMounted(() => run(load));
</script>

<template>
  <section class="registry-contacts" aria-labelledby="registry-contacts-heading">
    <h4 id="registry-contacts-heading">{{ t("registry.contacts.title") }}</h4>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <p v-if="error && editRequests.size">{{ t("matchingContacts.retryHelp") }}</p>
    <p v-if="directory && !directory.contacts.length" class="muted">{{ t("registry.contacts.none") }}</p>
    <div v-else-if="directory" class="table-scroll" tabindex="0" :aria-label="t('registry.contacts.title')">
      <table class="data-table">
        <thead><tr>
          <th scope="col">{{ t("registry.contacts.kind") }}</th>
          <th scope="col">{{ t("registry.contacts.value") }}</th>
          <th scope="col">{{ t("registry.contacts.consent") }}</th>
          <th scope="col">{{ t("common.actions") }}</th>
        </tr></thead>
        <tbody>
          <tr v-for="contact in directory.contacts" :key="contact.contactId">
            <td>{{ t(`registry.contacts.${contact.kind}`) }}</td>
            <td>{{ contact.value }}<small v-if="contact.matchingCount > 1"> · {{ t("matchingContacts.groupCount", { count: contact.matchingCount }) }}</small>
              <small v-if="contact.primary">{{ t("registry.contacts.primary") }}</small>
              <small v-if="!contact.verified">{{ t("registry.contacts.unverified") }}</small>
              <small v-else-if="contact.verification">
                {{ t("registry.contacts.confirmedWith", {
                  method: t(`registry.contacts.method.${contact.verification.method}`),
                  time: verificationTime(contact.verification.at),
                }) }}
              </small>
              <small v-else>{{ t("registry.contacts.verified") }}</small>
            </td>
            <td>{{ t(`registry.contacts.consentValue.${contact.consent}`) }}</td>
            <td><div class="contact-actions">
              <button v-if="active && directory.canManage" type="button" class="button button-secondary"
                :disabled="busy || editorOpen || !!verifying" @click="openEditor(contact)">{{ t("common.edit") }}</button>
              <template v-if="active && directory.canVerify">
                <button v-if="contact.verified" type="button" class="button button-secondary"
                  :disabled="busy || editorOpen || !!verifying" @click="revokeVerification(contact)">
                  {{ t("registry.contacts.revokeVerification") }}
                </button>
                <button v-else-if="contact.consent !== 'withdrawn' && !verifying" type="button" class="button button-secondary"
                  :disabled="busy || editorOpen" @click="openVerification(contact)">
                  {{ t("registry.contacts.verify") }}
                </button>
              </template>
            </div></td>
          </tr>
        </tbody>
      </table>
    </div>
    <button v-if="active && directory?.canManage && !editorOpen && !verifying" class="button button-primary" type="button" :disabled="busy" @click="openEditor(null)">{{ t("registry.contacts.add") }}</button>
    <form v-if="verifying" class="registry-contacts" @submit.prevent="recordVerification">
      <p>{{ t("registry.contacts.verificationPrompt", { value: verifying.value }) }}</p>
      <div>
        <label for="contact-verification-method">{{ t("registry.contacts.verificationMethod") }}</label>
        <select id="contact-verification-method" v-model="verificationMethod" :disabled="busy">
          <option value="in_person">{{ t("registry.contacts.method.in_person") }}</option>
          <option v-if="verifying.kind === 'phone'" value="callback">{{ t("registry.contacts.method.callback") }}</option>
        </select>
      </div>
      <div class="contact-actions">
        <button class="button button-primary" type="submit" :disabled="busy">{{ t("registry.contacts.recordVerification") }}</button>
        <button class="button button-secondary" type="button" :disabled="busy" @click="verifying = null">{{ t("common.cancel") }}</button>
      </div>
    </form>
    <form v-if="editorOpen" class="registry-contacts" @submit.prevent="save">
      <div v-if="!editing">
        <label for="contact-kind">{{ t("registry.contacts.kind") }}</label>
        <select id="contact-kind" v-model="form.kind" :disabled="busy">
          <option value="email">{{ t("registry.contacts.email") }}</option>
          <option value="phone">{{ t("registry.contacts.phone") }}</option>
        </select>
        <label for="contact-value">{{ t("registry.contacts.value") }}</label>
        <input id="contact-value" v-model="form.value" :disabled="busy" :type="form.kind === 'email' ? 'email' : 'tel'" required maxlength="320">
      </div>
      <div>
        <label for="contact-consent">{{ t("registry.contacts.consent") }}</label>
        <select id="contact-consent" v-model="form.consent" :disabled="busy">
          <option v-for="consent in consents" :key="consent" :value="consent" :disabled="!!editing && editing.matchingCount > 1 && consent !== editing.consent && consent !== 'withdrawn'">{{ t(`registry.contacts.consentValue.${consent}`) }}</option>
        </select>
      </div>
      <p v-if="editing && editing.matchingCount > 1">{{ t("matchingContacts.groupHelp", { count: editing.matchingCount }) }}</p>
      <label><input v-model="form.primary" type="checkbox" :disabled="busy || form.consent === 'withdrawn'"> {{ t("registry.contacts.primary") }}</label>
      <div class="contact-actions">
        <button class="button button-primary" type="submit" :disabled="busy">{{ t("common.save") }}</button>
        <button class="button button-secondary" type="button" :disabled="busy" @click="closeEditor">{{ t("common.cancel") }}</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.registry-contacts { display: grid; gap: 0.75rem; min-inline-size:0; overflow-wrap:anywhere; }
.table-scroll { min-inline-size:0; max-inline-size:100%; overflow-x:auto; }
.table-scroll:focus-visible { outline:2px solid currentColor; outline-offset:3px; }
.data-table { min-inline-size:36rem; inline-size:100%; }
.data-table th:first-child, .data-table td:first-child { min-inline-size:6rem; white-space:nowrap; }
.data-table small { display:block; margin-block-start:.25rem; }
.contact-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
