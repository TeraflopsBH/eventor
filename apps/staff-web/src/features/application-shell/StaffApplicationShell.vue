<script setup lang="ts">
import { computed, type Ref, type WritableComputedRef } from "vue";
import type { SupportedLocale } from "../../i18n";
import type { StaffTab, useStaffSession } from "./useStaffSession";

type Workspace = ReturnType<typeof useStaffSession> & {
  busy: Ref<boolean>;
  pageError: Ref<string>;
  pageNotice: Ref<string>;
  activeTab: Ref<StaffTab>;
  locale: WritableComputedRef<string>;
  localeOptions: Array<{ value: SupportedLocale; label: string }>;
  openInquiryWorkspace: () => Promise<void>;
  openBookingApprovalPolicies: () => Promise<void>;
  openBookingPriceLists: () => Promise<void>;
  openBookingCancellationPolicies: () => Promise<void>;
  openBookingTaxProfiles: () => Promise<void>;
  openBookingForms: () => Promise<void>;
  openEvents: () => Promise<void>;
};

const props = defineProps<{ workspace: Workspace;focusedView?:boolean }>();
const {
  principal, loadingSession, loginForm, selectedOrganization, signIn, signOut,
  busy, pageError, pageNotice, activeTab, locale, localeOptions,
  openInquiryWorkspace, openBookingApprovalPolicies, openBookingPriceLists,
  openBookingCancellationPolicies, openBookingTaxProfiles, openBookingForms, openEvents,
} = props.workspace;
const canOpen = (tab: StaffTab) => props.workspace.workspaces.value.includes(tab);
const sectionKeys: Record<StaffTab,string> = {
  checklist:"checklist",admission:"admission",allocation:"allocation",venues:"venues",
  delivery:"delivery",campaign:"campaigns",inquiries:"inquiries",approvals:"approvals",prices:"prices",
  cancellations:"cancellations",taxes:"taxes",forms:"bookingForms",events:"events",settings:"settings",
  "booking-changes":"bookingChanges","event-guests":"eventGuests","guest-registry":"guestRegistry","guest-invitations":"guestInvitations",
};
const sectionKey = computed(() => sectionKeys[activeTab.value]);
const selectedLocale = computed({
  get: () => locale.value as SupportedLocale,
  set: (value: SupportedLocale) => {
    locale.value = value;
    void props.workspace.saveLocalePreference(value);
  },
});
</script>

<template>
<main class="app-shell">
    <header class="topbar">
      <a class="brand" href="/"  :aria-label="$t('app.staffHome')">
        <span class="brand-mark">E</span>
        <span>EVENTOR <small>{{ $t("app.staffWorkspace") }}</small></span>
      </a>
      <label class="locale-picker">{{ $t("app.language") }} <select v-model="selectedLocale"><option v-for="option in localeOptions" :key="option.value" :value="option.value">{{ option.label }}</option></select></label>
      <button v-if="principal?.userLocale" class="button button-quiet" :disabled="busy" @click="props.workspace.useOrganizationLocalePreference">{{ $t("localeSettings.useOrganization") }}</button>
      <label v-if="principal && (principal.memberships?.length ?? 0)>1">{{ $t("auth.workspace") }}
        <select :value="principal.organizationId" :aria-label="$t('auth.workspace')" :disabled="busy" @change="props.workspace.switchOrganization(($event.target as HTMLSelectElement).value)">
          <option v-for="membership in principal.memberships" :key="membership.membershipId" :value="membership.organizationId">{{membership.organizationName}}</option>
        </select>
      </label>
      <span v-if="principal?.platformAdmin" class="pill">{{ $t("auth.platformAdmin") }}</span>
      <div v-if="principal" class="account">
        <div class="account-copy">
          <strong>{{ selectedOrganization }}</strong>
          <span>{{ $t("app.authenticatedSession") }}</span>
        </div>
        <button class="button button-quiet" :disabled="busy" @click="signOut">{{ $t("app.signOut") }}</button>
      </div>
    </header>

    <section v-if="loadingSession" class="loading-panel" aria-live="polite">
      <span class="spinner"></span> {{ $t("app.checkingSession") }}
    </section>

    <section v-else-if="!principal" class="login-layout">
      <div class="intro-panel">
        <p class="eyebrow">{{ $t("auth.platformEyebrow") }}</p>
        <h1>{{ $t("auth.headline") }}</h1>
        <p class="muted">{{ $t("auth.description") }}</p>
        <div class="security-note"><span class="status-dot"></span> {{ $t("auth.security") }}</div>
      </div>
      <form class="panel login-panel" :aria-busy="busy" @submit.prevent="signIn">
        <p class="eyebrow">{{ $t("auth.staffAccess") }}</p>
        <h2>{{ $t("auth.signIn") }}</h2>
        <label>{{ $t("auth.email") }}<input v-model="loginForm.email" :disabled="busy" type="email" @input="props.workspace.clearLoginSelection" autocomplete="username" required maxlength="320" /></label>
        <label v-if="props.workspace.loginOrganizations.value.length">{{ $t("auth.chooseWorkspace") }}
          <select v-model="loginForm.organizationId" :disabled="busy" :aria-label="$t('auth.chooseWorkspace')" required><option value="" disabled>{{ $t("auth.chooseWorkspace") }}</option>
            <option v-for="organization in props.workspace.loginOrganizations.value" :key="organization.organizationId" :value="organization.organizationId">{{organization.organizationName}}</option>
          </select>
        </label>
        <label>{{ $t("auth.password") }}<input v-model="loginForm.password" :disabled="busy" type="password" autocomplete="current-password" required minlength="12" maxlength="1024" /></label>
        <button class="button button-primary full-width" type="submit" :disabled="busy">
          {{ busy ? $t("auth.signingIn") : $t("auth.signInSecurely") }}
        </button>
        <p class="fine-print">{{ $t("auth.passwordNote") }}</p>
      </form>
    </section>

    <template v-else>
      <section v-if="!focusedView" class="welcome-row">
        <div>
          <p class="eyebrow">{{ $t("workspace.organization") }}</p>
          <h1>{{ $t("workspace.section", { section: $t(`navigation.${sectionKey}`) }) }}</h1>
          <p class="muted">{{ $t(`workspace.sections.${sectionKey}`) }}</p>
        </div>
        <div class="session-chip"><span class="status-dot"></span> {{ $t("workspace.active") }}</div>
      </section>

      <nav v-if="!focusedView" class="tabs" :aria-label="$t('app.workspaceSections')">
        <button v-if="canOpen('venues')" :disabled="busy" :class="{ active: activeTab === 'venues' }" @click="activeTab = 'venues'">{{ $t("navigation.venues") }}</button>
        <button v-if="canOpen('campaign')" :disabled="busy" :class="{ active: activeTab === 'campaign' }" @click="activeTab = 'campaign'">{{ $t("navigation.campaigns") }}</button>
        <button v-if="canOpen('admission')" :disabled="busy" :class="{ active: activeTab === 'admission' }" @click="activeTab = 'admission'">{{ $t("admission.title") }}</button>
        <button v-if="canOpen('allocation')" :disabled="busy" :class="{ active: activeTab === 'allocation' }" @click="activeTab = 'allocation'">{{ $t("allocation.title") }}</button>
        <button v-if="canOpen('event-guests')" :disabled="busy" :class="{ active: activeTab === 'event-guests' }" @click="activeTab = 'event-guests'">{{ $t("navigation.eventGuests") }}</button>
        <button v-if="canOpen('guest-registry')" :disabled="busy" :class="{ active: activeTab === 'guest-registry' }" @click="activeTab = 'guest-registry'">{{ $t("navigation.guestRegistry") }}</button>
        <button v-if="canOpen('guest-invitations')" :disabled="busy" :class="{ active: activeTab === 'guest-invitations' }" @click="activeTab = 'guest-invitations'">{{ $t("navigation.guestInvitations") }}</button>
        <button v-if="canOpen('events')" :disabled="busy" :class="{ active: activeTab === 'events' }" @click="openEvents">{{ $t("navigation.events") }}</button>
        <button v-if="canOpen('checklist')" :disabled="busy" :class="{ active: activeTab === 'checklist' }" @click="activeTab='checklist'">{{ $t("checklist.title") }}</button>
        <button v-if="canOpen('inquiries')" :disabled="busy" :class="{ active: activeTab === 'inquiries' }" @click="openInquiryWorkspace">{{ $t("navigation.inquiries") }}</button>
        <button v-if="canOpen('approvals')" :disabled="busy" :class="{ active: activeTab === 'approvals' }" @click="openBookingApprovalPolicies">{{ $t("navigation.approvals") }}</button>
        <button v-if="canOpen('forms')" :disabled="busy" :class="{ active: activeTab === 'forms' }" @click="openBookingForms">{{ $t("navigation.bookingForms") }}</button>
        <button v-if="canOpen('prices')" :disabled="busy" :class="{ active: activeTab === 'prices' }" @click="openBookingPriceLists">{{ $t("navigation.prices") }}</button>
        <button v-if="canOpen('booking-changes')" :disabled="busy" :class="{ active: activeTab === 'booking-changes' }" @click="activeTab = 'booking-changes'">{{ $t("navigation.bookingChanges") }}</button>
        <button v-if="canOpen('cancellations')" :disabled="busy" :class="{ active: activeTab === 'cancellations' }" @click="openBookingCancellationPolicies">{{ $t("navigation.cancellations") }}</button>
        <button v-if="canOpen('taxes')" :disabled="busy" :class="{ active: activeTab === 'taxes' }" @click="openBookingTaxProfiles">{{ $t("navigation.taxes") }}</button>
        <button v-if="canOpen('settings')" :disabled="busy" :class="{ active: activeTab === 'settings' }" @click="activeTab = 'settings'">{{ $t("navigation.settings") }}</button>
      </nav>

      
      <slot />
    </template>

    <div v-if="pageError" class="message message-error" role="alert">{{ pageError }}</div>
    <div v-if="pageNotice" class="message message-success" role="status">{{ pageNotice }}</div>

    <footer class="footer"><span>{{ $t("app.footerBrand") }}</span><span>{{ $t("app.footerDescription") }}</span></footer>
  </main>
</template>
