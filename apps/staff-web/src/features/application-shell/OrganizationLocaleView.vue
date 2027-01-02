<script setup lang="ts">
import { defineAsyncComponent, onMounted, ref, type Ref } from "vue";
import {useI18n} from "vue-i18n";
import ChecklistTemplatesWorkspace from "../checklist-templates/ChecklistTemplatesWorkspace.vue";
import { api } from "../../api";
import CollaborationGrantsView from "../collaboration/CollaborationGrantsView.vue";
import OrganizationProfileView from "../organization-settings/OrganizationProfileView.vue";
import OrganizationAccessView from "../organization-access/OrganizationAccessView.vue";
import type { SupportedLocale } from "../../i18n";

const props = defineProps<{
  organizationId: string;
  canConfigureDelivery?: boolean;
  canManageCollaboration?:boolean;
  loadDelivery: () => Promise<void>;
  onProfileChanged: () => Promise<void>;
  busy: Ref<boolean>;
  pageNotice: Ref<string>;
  showError: (error: unknown) => void;
  translate: (key: string) => string;
  onDefaultLocaleChanged: (locale: SupportedLocale) => void;
}>();

const EmailStudioWorkspace=defineAsyncComponent(()=>import('../template-studio/EmailStudioWorkspace.vue'));
const showEmailStudio=ref(false),emailStudioRef=ref<{requestLeave():boolean;clearPrivateView():void}|null>(null);
function toggleEmailStudio(){if(showEmailStudio.value&&!requestLeave())return;showEmailStudio.value=!showEmailStudio.value;}

const defaultLocale = ref<SupportedLocale>("en");
const canManage = ref(false);
const loading = ref(false);
const showAccess = ref(false);
const showCollaboration=ref(false);
const showDelivery = ref(false);
const {locale}=useI18n();
const showTemplates=ref(false),templatesRef=ref<InstanceType<typeof ChecklistTemplatesWorkspace>|null>(null);
function requestLeave(){return (templatesRef.value?.requestLeave()??true)&&(emailStudioRef.value?.requestLeave()??true);}
function clearPrivateView(){templatesRef.value?.clearPrivateView();emailStudioRef.value?.clearPrivateView();showTemplates.value=false;showEmailStudio.value=false;}
function toggleTemplates(){if(!requestLeave())return;showTemplates.value=!showTemplates.value;}
defineExpose({requestLeave,clearPrivateView});

async function toggleDelivery(): Promise<void> {
  showDelivery.value = !showDelivery.value;
  if (showDelivery.value) {
    try { await props.loadDelivery(); } catch (error) { props.showError(error); }
  }
}

function profileSaved():void {
  props.pageNotice.value=props.translate("organizationSettings.saved");
  void props.onProfileChanged();
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    const result = await api.getOrganizationLocale();
    defaultLocale.value = result.data.defaultLocale;
    canManage.value = result.data.canManage;
  } catch (error) {
    props.showError(error);
  } finally {
    loading.value = false;
  }
}

async function save(): Promise<void> {
  if (!canManage.value || props.busy.value) return;
  props.busy.value = true;
  try {
    const result = await api.setOrganizationLocale(defaultLocale.value);
    defaultLocale.value = result.data.defaultLocale;
    props.onDefaultLocaleChanged(result.data.defaultLocale);
    props.pageNotice.value = props.translate("localeSettings.organizationSaved");
  } catch (error) {
    props.showError(error);
  } finally {
    props.busy.value = false;
  }
}

onMounted(() => { void load(); });
</script>

<template>
  <section class="workspace-section">
    <div class="section-heading">
      <p class="eyebrow">{{ $t("localeSettings.eyebrow") }}</p>
      <h2>{{ $t("localeSettings.title") }}</h2>
      <p class="muted">{{ $t("localeSettings.description") }}</p>
    </div>
    <div v-if="loading" class="loading-panel" aria-live="polite">{{ $t("app.checkingSession") }}</div>
    <div v-else class="panel">
      <label>
        {{ $t("localeSettings.organizationDefault") }}
        <select v-model="defaultLocale" :disabled="!canManage || busy.value">
          <option value="bs-BA">{{ $t("localeSettings.bosnian") }}</option>
          <option value="en">{{ $t("localeSettings.english") }}</option>
        </select>
      </label>
      <p class="fine-print">{{ canManage ? $t("localeSettings.organizationHelp") : $t("localeSettings.permissionRequired") }}</p>
      <button v-if="canManage" class="button button-primary" :disabled="busy.value" @click="save">
        {{ $t("localeSettings.saveOrganization") }}
      </button>
    </div>
    <button v-if="canManage" class="button button-secondary" :aria-expanded="showTemplates" @click="toggleTemplates">{{locale==='bs-BA'?'Predlošci kontrolnih lista':'Checklist templates'}}</button>
    <ChecklistTemplatesWorkspace v-if="showTemplates&&canManage" ref="templatesRef" :organization-id="organizationId" manage-only />
    <button v-if="canManage" type="button" class="button button-secondary" :aria-expanded="showEmailStudio" @click="toggleEmailStudio">{{locale==='bs-BA'?'Predlošci i vizuelni identitet — email':'Templates & Branding — email'}}</button>
    <EmailStudioWorkspace v-if="showEmailStudio&&canManage" ref="emailStudioRef" :key="organizationId" :organization-id="organizationId" />
    <OrganizationProfileView :key="organizationId" :organization-id="organizationId" @saved="profileSaved" />
    <button v-if="canManage" type="button" class="button button-secondary" :aria-expanded="showAccess" @click="showAccess = !showAccess">
      {{ $t("organizationAccess.title") }}
    </button>
    <button v-if="canConfigureDelivery" type="button" class="button button-secondary" :aria-expanded="showDelivery" @click="toggleDelivery">
      {{ $t("localeSettings.emailSettings") }}
    </button>
    <button v-if="canManageCollaboration" type="button" class="button button-secondary" :aria-expanded="showCollaboration" aria-controls="collaboration-grant-workspace" @click="showCollaboration=!showCollaboration">{{ $t("collaborationGrants.title") }}</button>
    <CollaborationGrantsView v-if="canManageCollaboration && showCollaboration" :key="organizationId" :organization-id="organizationId" />
    <slot v-if="showDelivery && canConfigureDelivery" name="delivery" />
    <OrganizationAccessView v-if="canManage && showAccess" :key="organizationId" :organization-id="organizationId" />
  </section>
</template>
