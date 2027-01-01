<script setup lang="ts">
import AdmissionWorkspace from './features/admission/AdmissionWorkspace.vue';
import EventChecklistWorkspace from './features/checklist/TaskOperationsWorkspace.vue';
import VenueWorkspace from './features/venues/VenueWorkspace.vue';
import ManualAllocationWorkspace from './features/allocation/ManualAllocationWorkspace.vue';
import StaffEnrollmentPage from './features/staff-invitations/StaffEnrollmentPage.vue';
import {consumeStaffEnrollment,staffEnrollmentPath,staffEnrollmentResumePath} from './features/staff-invitations/staff-enrollment-link';
import StaffInvitationPage from "./features/staff-invitations/StaffInvitationPage.vue";
import { consumeStaffInvitation, staffInvitationPath, staffInvitationResumePath } from "./features/staff-invitations/staff-invitation-link";
import BookingAmendmentFulfillmentPage from './features/booking-amendment-fulfillment/BookingAmendmentFulfillmentPage.vue';
import PartnerIntroductionPage from "./features/collaboration/PartnerIntroductionPage.vue";
import { consumePartnerIntroduction, partnerIntroductionPath, partnerIntroductionResumePath } from "./features/collaboration/partner-introduction-link";
import { storedStaffLocale } from "./i18n/staff-locale";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import type { SupportedLocale } from "./i18n";
import BookingAmendmentApprovalPage from './features/booking-amendment-approvals/BookingAmendmentApprovalPage.vue';
import PublicBookingOfferPage from "./features/public-booking-offers/PublicBookingOfferPage.vue";
import PublicBookingFormPage from "./features/public-booking-forms/PublicBookingFormPage.vue";
import GuestInvitationPage from "./features/guest-invitations/GuestInvitationPage.vue";
import PublicBookingCancellationPage from "./features/booking-cancellations/PublicBookingCancellationPage.vue";
import EventGuestListView from "./features/event-guests/EventGuestListView.vue";
import GuestRegistryView from "./features/guest-registry/GuestRegistryView.vue";
import GuestInvitationManagementView from "./features/guest-invitations/GuestInvitationManagementView.vue";
import StaffApplicationShell from "./features/application-shell/StaffApplicationShell.vue";
import OrganizationLocaleView from "./features/application-shell/OrganizationLocaleView.vue";
import { useStaffSession, type StaffTab } from "./features/application-shell/useStaffSession";
import { useBookingInquiries } from "./features/booking-inquiries/useBookingInquiries";
import { useBookingDraft } from "./features/booking-drafts/useBookingDraft";
import { useBookingOffers } from "./features/booking-offers/useBookingOffers";
import { useBookingPriceLists } from "./features/booking-prices/useBookingPriceLists";
import { useBookingTaxProfiles } from "./features/booking-taxes/useBookingTaxProfiles";
import { useBookingApprovalPolicies } from "./features/booking-approvals/useBookingApprovalPolicies";
import { useBookingCancellationPolicies } from "./features/booking-cancellations/useBookingCancellationPolicies";
import { useBookingCancellationRequests } from "./features/booking-cancellations/useBookingCancellationRequests";
import BookingInquiryView from "./features/booking-inquiries/BookingInquiryView.vue";
import BookingPriceListsView from "./features/booking-prices/BookingPriceListsView.vue";
import BookingTaxProfilesView from "./features/booking-taxes/BookingTaxProfilesView.vue";
import BookingApprovalPoliciesView from "./features/booking-approvals/BookingApprovalPoliciesView.vue";
import BookingDisruptionNoticesView from "./features/booking-cancellations/BookingDisruptionNoticesView.vue";
import BookingCancellationPoliciesView from "./features/booking-cancellations/BookingCancellationPoliciesView.vue";
import { useCampaigns } from "./features/campaigns/useCampaigns";
import CampaignWorkspaceView from "./features/campaigns/CampaignWorkspaceView.vue";
import { useEmailDelivery } from "./features/email-delivery/useEmailDelivery";
import EmailDeliveryView from "./features/email-delivery/EmailDeliveryView.vue";
import CommercialBookingWorkspaceView from "./features/booking-drafts/CommercialBookingWorkspaceView.vue";
import { api } from "./api";
import { useBookingForms } from "./features/booking-forms/useBookingForms";
import BookingFormsView from "./features/booking-forms/BookingFormsView.vue";
import { useOrganizerEvents } from "./features/events/useOrganizerEvents";
import EventManagementView from "./features/events/EventManagementView.vue";

const { locale, t } = useI18n();
const translate = (key: string, params?: Record<string, string | number>): string => t(key as never, params as never);
watch(locale, (value) => { document.documentElement.lang = value; }, { immediate: true });
const localeOptions: Array<{ value: SupportedLocale; label: string }> = [
  { value: "bs-BA", label: "Bosanski" },
  { value: "en", label: "English" },
];

const isStaffEnrollmentPage=window.location.pathname.replace(/\/$/,"")===staffEnrollmentPath;
const privateEnrollment=consumeStaffEnrollment(window.location,window.history);
const enrollmentToken=ref(privateEnrollment.token),enrollmentInvalid=ref(privateEnrollment.invalid),enrollmentSignIn=ref(false),enrollmentAccepted=ref(false),enrollmentGeneration=ref(0);
privateEnrollment.token=null;
function changedEnrollment(){if(!isStaffEnrollmentPage)return;const value=consumeStaffEnrollment(window.location,window.history);enrollmentToken.value=value.token;enrollmentInvalid.value=value.invalid;value.token=null;enrollmentAccepted.value=false;enrollmentSignIn.value=false;enrollmentGeneration.value++;}
function enrollmentJoined(){enrollmentAccepted.value=true;enrollmentToken.value=null;}
function enrollmentLogin(){enrollmentSignIn.value=true;void refreshSession();}
const isStaffInvitationPage = window.location.pathname.replace(/\/$/, "") === staffInvitationPath;
const privateStaffInvitation = consumeStaffInvitation(window.location, window.history);
const staffInvitationToken = ref(privateStaffInvitation.token);
const staffInvitationInvalid = ref(privateStaffInvitation.invalid);
privateStaffInvitation.token = null;
const staffInvitationAccepted = ref(false);
const staffInvitationGeneration = ref(0);
function changedStaffInvitation() {
  if (!isStaffInvitationPage) return;
  const continuation = consumeStaffInvitation(window.location, window.history);
  staffInvitationToken.value = continuation.token;
  staffInvitationInvalid.value = continuation.invalid;
  continuation.token = null;
  staffInvitationAccepted.value = false;
  staffInvitationGeneration.value++;
}
function staffInvitationJoined() { staffInvitationAccepted.value = true; staffInvitationToken.value = null; }
const isPartnerIntroductionPage = window.location.pathname.replace(/\/$/, "") === partnerIntroductionPath;
const privateIntroduction = consumePartnerIntroduction(window.location, window.history);
const introductionToken = ref(privateIntroduction.token);
const introductionInvalid = ref(privateIntroduction.invalid);
function clearPrivateContinuation() { eventWorkspaceRef.value?.clearPrivateView(); checklistWorkspaceRef.value?.clearPrivateView(); organizationSettingsRef.value?.clearPrivateView(); admissionWorkspaceRef.value?.clearPrivateView(); enrollmentToken.value=null;enrollmentInvalid.value=false;enrollmentGeneration.value++; introductionToken.value = null; introductionInvalid.value = false; staffInvitationToken.value = null; staffInvitationInvalid.value = false; }
function restoredPrivatePage(event: PageTransitionEvent) { if ((isPartnerIntroductionPage || isStaffInvitationPage || isStaffEnrollmentPage) && event.persisted) window.location.reload(); }
function introductionDenied(failure: import("./api").ApiError) { clearPrivateContinuation(); showError(failure); }
const fulfillmentPath=window.location.pathname.match(/^\/staff\/booking-offers\/([0-9a-fA-F-]{36})\/fulfillment\/?$/);
const fulfillmentOfferId=fulfillmentPath?.[1]?.toLowerCase()??null;
const approvalPath=window.location.pathname.match(/^\/staff\/booking-offers\/([0-9a-fA-F-]{36})\/approval\/?$/);
const approvalOfferId=approvalPath?.[1]?.toLowerCase()??null;
const approvalIssueId=new URLSearchParams(window.location.search).get('issueId')?.toLowerCase()??undefined;
const isPublicOfferPage = /^\/offers\/[0-9a-fA-F-]{36}\/?$/.test(window.location.pathname);
const isPublicBookingFormPage = /^\/book\/[A-Za-z0-9][A-Za-z0-9-]{1,79}\/[A-Za-z0-9][A-Za-z0-9_-]{1,79}\/?$/.test(window.location.pathname);
const isGuestInvitationPage = /(?:^|\/)guest\/invitation\/?$/.test(window.location.pathname);
const isPublicBookingCancellationRequestPage = /^\/booking\/cancellation\/?$/.test(window.location.pathname);
const isPublicBookingCancellationStatusPage = /^\/booking\/cancellation-status\/?$/.test(window.location.pathname);
if (!isPublicOfferPage && !isPublicBookingFormPage && !isGuestInvitationPage
    && !isPublicBookingCancellationRequestPage && !isPublicBookingCancellationStatusPage) {
  const savedLocale = storedStaffLocale();
  if (savedLocale) locale.value = savedLocale;
}
const activeTab = ref<StaffTab>("events");
const venueWorkspaceRef=ref<InstanceType<typeof VenueWorkspace>|null>(null);
const admissionWorkspaceRef=ref<InstanceType<typeof AdmissionWorkspace>|null>(null);
const checklistWorkspaceRef=ref<InstanceType<typeof EventChecklistWorkspace>|null>(null);
const organizationSettingsRef=ref<InstanceType<typeof OrganizationLocaleView>|null>(null);
const allocationWorkspaceRef=ref<InstanceType<typeof ManualAllocationWorkspace>|null>(null);
const eventWorkspaceRef=ref<InstanceType<typeof EventManagementView>|null>(null);
const busy = ref(false);
const pageError = ref("");
const pageNotice = ref("");

let resetWorkspace: () => void = () => {};
let reconcilingWorkspaces=false;
const staffSessionState = useStaffSession({
  api, busy, pageError, pageNotice, clearMessages,
  resetWorkspace: () => resetWorkspace(),
  translate,
  applyLocale: (value) => { locale.value = value as SupportedLocale; },
  clearPrivateContinuation,
  organizationSwitchPath:()=>isStaffEnrollmentPage?(enrollmentAccepted.value?"/":staffEnrollmentResumePath(enrollmentToken.value)):isStaffInvitationPage?(staffInvitationAccepted.value?"/":staffInvitationResumePath(staffInvitationToken.value)):isPartnerIntroductionPage?partnerIntroductionResumePath(introductionToken.value):fulfillmentOfferId?'/staff/booking-offers/'+encodeURIComponent(fulfillmentOfferId)+'/fulfillment'+(approvalIssueId?'?issueId='+encodeURIComponent(approvalIssueId):''):approvalOfferId?'/staff/booking-offers/'+encodeURIComponent(approvalOfferId)+'/approval'+(approvalIssueId?'?issueId='+encodeURIComponent(approvalIssueId):''):'/',
  applyWorkspaces: (workspaces) => {
    reconcilingWorkspaces=true;
    try{if (!workspaces.includes(activeTab.value) || activeTab.value === "delivery") activeTab.value = workspaces.find(tab => tab !== "delivery") ?? "settings";}
    finally{reconcilingWorkspaces=false;}
  },
});
const { principal, showError, refreshSession } = staffSessionState;

function applyOrganizationDefaultLocale(value: SupportedLocale): void {
  if (principal.value?.userLocale === null) locale.value = value;
}
const organizationLocaleWorkspace = { busy, pageNotice };


const canReadBookingDraft = computed(() =>
  inquiryCapabilities.value.canReadDraft && Boolean(inquiryDetail.value?.bookingDraft),
);

function clearMessages(): void {
  pageError.value = "";
  pageNotice.value = "";
}

watch(activeTab,(next,previous)=>{
  if(previous==='settings'&&next!==previous&&!reconcilingWorkspaces&&organizationSettingsRef.value&&!organizationSettingsRef.value.requestLeave()){activeTab.value=previous;return;}
  if(previous==='checklist'&&next!==previous&&!reconcilingWorkspaces&&checklistWorkspaceRef.value&&!checklistWorkspaceRef.value.requestLeave()){activeTab.value=previous;return;}
  if(previous==='admission'&&next!==previous)admissionWorkspaceRef.value?.clearPrivateView();
  if(previous==='allocation'&&next!==previous&&!reconcilingWorkspaces&&allocationWorkspaceRef.value&&!allocationWorkspaceRef.value.requestLeave()){activeTab.value=previous;return;}
  if(previous==='events'&&next!==previous&&!reconcilingWorkspaces&&eventWorkspaceRef.value&&!eventWorkspaceRef.value.requestLeave()){activeTab.value=previous;return;}
  if(previous==='venues'&&next!==previous&&!reconcilingWorkspaces&&venueWorkspaceRef.value&&!venueWorkspaceRef.value.requestLeave()){
    activeTab.value=previous;return;
  }
  clearMessages();
},{flush:'sync'});

let resetBookingDraftState = (): void => {};

function clearBookingDraftState(): void {
  resetBookingDraftState();
  bookingOfferState.reset();
}

const bookingInquiryState = useBookingInquiries({
  principal, busy, activeTab, pageError, pageNotice, api,
  clearMessages, showError, clearBookingDraftState, translate,
});
const bookingInquiryWorkspace = { ...bookingInquiryState, principal, busy, canReadBookingDraft };
const {
  inquiryDetail, inquiryCapabilities, refreshInquiryDetailData, openInquiryWorkspace,
  reset: resetBookingInquiries,
} = bookingInquiryState;

const bookingDraftState = useBookingDraft({
  api,
  busy,
  pageError,
  pageNotice,
  canManageDraftPermission: computed(() => inquiryCapabilities.value.canManageDraft),
  clearMessages,
  showError,
  refreshInquiryDetail: refreshInquiryDetailData,
  translate,
});
resetBookingDraftState = bookingDraftState.reset;


const bookingDraftDetail = bookingDraftState.detail;
const refreshBookingDraft = bookingDraftState.refresh;
const bookingOfferState = useBookingOffers({
  api, busy, pageError, pageNotice, principal, bookingDraftDetail,
  clearMessages, showError, refreshBookingDraft, refreshInquiryDetail: refreshInquiryDetailData, translate,
});
const commercialBookingWorkspace = { ...bookingDraftState, ...bookingOfferState, busy };

const bookingTaxProfileState = useBookingTaxProfiles({
  api, busy, pageError, pageNotice, activeTab, clearMessages, showError, translate,
});
const bookingTaxProfilesWorkspace = { ...bookingTaxProfileState, busy };
const { publishedTaxProfileRevisions, loadBookingTaxProfiles } = bookingTaxProfileState;

const bookingPriceListState = useBookingPriceLists({
  api, busy, pageError, pageNotice, activeTab, clearMessages, showError,
  publishedTaxProfileRevisions, loadBookingTaxProfiles, translate,
});
const bookingPriceListsWorkspace = { ...bookingPriceListState, busy };


const bookingApprovalPolicyState = useBookingApprovalPolicies({
  api, busy, pageError, pageNotice, activeTab, clearMessages, showError, translate,
});
const bookingApprovalPoliciesWorkspace = { ...bookingApprovalPolicyState, busy };


const bookingFormState = useBookingForms({ api, busy, pageError, pageNotice, clearMessages, showError, translate });
const organizerEventState = useOrganizerEvents({
  api,
  activeTab,
  organizationId: computed(() => principal.value?.organizationId ?? ""),
  busy,
  pageError,
  pageNotice,
  clearMessages,
  showError,
  translate,
});
const organizerEventsWorkspace = { ...organizerEventState, busy };
watch(staffSessionState.loadingSession, (loading) => {
  if (loading || !principal.value || isPartnerIntroductionPage || isStaffInvitationPage || isStaffEnrollmentPage || approvalOfferId || fulfillmentOfferId) return;
  const initialLoad = {
    events: organizerEventState.refresh,
    inquiries: openInquiryWorkspace,
    approvals: bookingApprovalPolicyState.openBookingApprovalPolicies,
    forms: bookingFormState.open,
    prices: bookingPriceListState.openBookingPriceLists,
    cancellations: openBookingCancellationWorkspace,
    taxes: bookingTaxProfileState.openBookingTaxProfiles,
  }[activeTab.value as "events" | "inquiries" | "approvals" | "forms" | "prices" | "cancellations" | "taxes"];
  if (initialLoad) void initialLoad();
});

const bookingFormsWorkspace = { ...bookingFormState, busy };

const bookingCancellationPolicyState = useBookingCancellationPolicies({
  api, busy, pageError, pageNotice, activeTab, clearMessages, showError, translate,
});
const bookingCancellationRequestState = useBookingCancellationRequests({
  api, busy, pageError, pageNotice, clearMessages, showError, translate,
});
const bookingCancellationRequestsWorkspace = { ...bookingCancellationRequestState, busy };
const bookingCancellationPoliciesWorkspace = {
  ...bookingCancellationPolicyState, requests: bookingCancellationRequestsWorkspace, busy,
};
async function openBookingCancellationWorkspace(): Promise<void> {
  await bookingCancellationPolicyState.openBookingCancellationPolicies();
  await bookingCancellationRequestState.open();
}

const campaignState = useCampaigns({
  api, busy, pageError, pageNotice, clearMessages, showError, translate,
});
const emailDeliveryState = useEmailDelivery({
  api, busy, pageError, pageNotice, clearMessages, showError, translate,
});
const { configuration } = emailDeliveryState;
resetWorkspace = (): void => {
  eventWorkspaceRef.value?.clearPrivateView();
  checklistWorkspaceRef.value?.clearPrivateView(); organizationSettingsRef.value?.clearPrivateView();
  admissionWorkspaceRef.value?.clearPrivateView();
  emailDeliveryState.reset();
  campaignState.reset();
  resetBookingInquiries();
  organizerEventState.reset();
};
const staffShellWorkspace = {
  ...staffSessionState, busy, pageError, pageNotice, activeTab, locale, localeOptions,
  openInquiryWorkspace,
  openBookingApprovalPolicies: bookingApprovalPolicyState.openBookingApprovalPolicies,
  openBookingPriceLists: bookingPriceListState.openBookingPriceLists,
  openBookingCancellationPolicies: openBookingCancellationWorkspace,
  openBookingTaxProfiles: bookingTaxProfileState.openBookingTaxProfiles,
  openBookingForms: async () => { activeTab.value = "forms"; await bookingFormState.open(); },
  openEvents: async () => { activeTab.value = "events"; await organizerEventState.open(); },
};
const campaignWorkspace = { ...campaignState, busy, configuration };
const emailDeliveryWorkspace = { ...emailDeliveryState, busy };



async function openBookingDraft(): Promise<void> {
  const draftReference = inquiryDetail.value?.bookingDraft;
  await bookingDraftState.open(draftReference?.draftId, inquiryCapabilities.value.canReadDraft);
}






























onMounted(() => {
  if (isStaffEnrollmentPage) window.addEventListener("hashchange",changedEnrollment);
  if (isStaffInvitationPage) window.addEventListener("hashchange", changedStaffInvitation);
  if (isPartnerIntroductionPage || isStaffInvitationPage || isStaffEnrollmentPage) { window.addEventListener("pagehide", clearPrivateContinuation); window.addEventListener("pageshow", restoredPrivatePage); }
  if (!isPublicOfferPage && !isPublicBookingFormPage && !isGuestInvitationPage
      && !isPublicBookingCancellationRequestPage && !isPublicBookingCancellationStatusPage && !isStaffEnrollmentPage) void refreshSession();
});

onBeforeUnmount(() => { window.removeEventListener("hashchange",changedEnrollment);clearPrivateContinuation(); window.removeEventListener("hashchange", changedStaffInvitation); window.removeEventListener("pagehide", clearPrivateContinuation); window.removeEventListener("pageshow", restoredPrivatePage); });
</script>


<template>
  <PublicBookingFormPage v-if="isPublicBookingFormPage" />
  <PublicBookingOfferPage v-else-if="isPublicOfferPage" />
  <GuestInvitationPage v-else-if="isGuestInvitationPage" />
  <PublicBookingCancellationPage v-else-if="isPublicBookingCancellationRequestPage" mode="request" />
  <PublicBookingCancellationPage v-else-if="isPublicBookingCancellationStatusPage" mode="status" />
  <StaffEnrollmentPage v-else-if="isStaffEnrollmentPage&&!enrollmentSignIn" :key="enrollmentGeneration" :token="enrollmentToken" :invalid="enrollmentInvalid" :signed-in="false" :disabled="false" @signin="enrollmentLogin" @accepted="enrollmentJoined" @denied="clearPrivateContinuation" />
  <StaffApplicationShell v-else :workspace="staffShellWorkspace" :focused-view="isStaffEnrollmentPage||isStaffInvitationPage||isPartnerIntroductionPage||!!approvalOfferId||!!fulfillmentOfferId">
    <StaffEnrollmentPage v-if="isStaffEnrollmentPage&&principal&&!enrollmentAccepted" :key="principal.organizationId+principal.membershipId+enrollmentGeneration" :token="enrollmentToken" :invalid="enrollmentInvalid" :signed-in="true" :disabled="busy" @accepted="enrollmentJoined" @denied="introductionDenied" />
    <section v-else-if="isStaffEnrollmentPage&&principal&&enrollmentAccepted" class="panel"><p>{{t('staffEnrollment.afterJoin')}}</p><a href="/">{{t('staffInvitations.returnWorkspace')}}</a></section>
    <StaffInvitationPage v-else-if="isStaffInvitationPage && principal" :key="principal.organizationId+principal.membershipId+staffInvitationGeneration" :token="staffInvitationToken" :invalid="staffInvitationInvalid" :disabled="busy" @accepted="staffInvitationJoined" @denied="introductionDenied" />
    <PartnerIntroductionPage v-else-if="isPartnerIntroductionPage && principal" :key="principal.organizationId+principal.membershipId" :organization-id="principal.organizationId" :token="introductionToken" :invalid="introductionInvalid" :can-manage="staffSessionState.canManageCollaboration.value" :disabled="busy" @denied="introductionDenied" />
    <BookingAmendmentFulfillmentPage v-else-if="fulfillmentOfferId&&principal" :key="principal.organizationId+principal.membershipId" :organization-id="principal.organizationId" :membership-id="principal.membershipId" :offer-id="fulfillmentOfferId" :issue-id="approvalIssueId" :disabled="busy" @busy="busy=$event"/>
    <BookingAmendmentApprovalPage v-else-if="approvalOfferId&&principal" :key="principal.organizationId+principal.membershipId" :organization-id="principal.organizationId" :membership-id="principal.membershipId" :offer-id="approvalOfferId" :issue-id="approvalIssueId" :disabled="busy" @busy="busy=$event"/>
    <EmailDeliveryView v-else-if="activeTab === 'delivery'" :workspace="emailDeliveryWorkspace" />
    <VenueWorkspace v-else-if="activeTab==='venues'&&principal" ref="venueWorkspaceRef" :key="principal.organizationId+principal.membershipId" :organization-id="principal.organizationId" />
    <AdmissionWorkspace v-else-if="activeTab==='admission'&&principal" ref="admissionWorkspaceRef" :key="principal.organizationId+principal.membershipId" :organization-id="principal.organizationId" />
    <EventChecklistWorkspace v-else-if="activeTab==='checklist'&&principal" ref="checklistWorkspaceRef" :key="principal.organizationId+principal.membershipId" :organization-id="principal.organizationId" />
    <ManualAllocationWorkspace v-else-if="activeTab==='allocation'&&principal" ref="allocationWorkspaceRef" :key="principal.organizationId+principal.membershipId" :organization-id="principal.organizationId" />
    <EventGuestListView v-else-if="activeTab === 'event-guests'" :organization-id="principal?.organizationId ?? ''" />
    <GuestRegistryView v-else-if="activeTab === 'guest-registry'" :organization-id="principal?.organizationId ?? ''" />
    <GuestInvitationManagementView v-else-if="activeTab === 'guest-invitations'" :organization-id="principal?.organizationId ?? ''" />
    <BookingInquiryView
        v-else-if="activeTab === 'inquiries'"
        :workspace="bookingInquiryWorkspace"
        @open-booking-draft="openBookingDraft"
      >
        <template #booking-draft-editor>
          <CommercialBookingWorkspaceView section="draft-editor" :workspace="commercialBookingWorkspace" />
        </template>
        <template #booking-offer-workspace>
          <CommercialBookingWorkspaceView section="offer-workspace" :workspace="commercialBookingWorkspace" />
        </template>
      </BookingInquiryView>


      <BookingFormsView v-else-if="activeTab === 'forms'" :workspace="bookingFormsWorkspace" />
      <EventManagementView ref="eventWorkspaceRef" :key="(principal?.organizationId??'')+(principal?.membershipId??'')" :can-create="staffSessionState.canCreateEvents.value" :organization-id="principal?.organizationId ?? ''" v-else-if="activeTab === 'events'" :workspace="organizerEventsWorkspace" :t="translate" />

      <BookingPriceListsView v-else-if="activeTab === 'prices'" :workspace="bookingPriceListsWorkspace" />

      <BookingApprovalPoliciesView v-else-if="activeTab === 'approvals'" :workspace="bookingApprovalPoliciesWorkspace" />

      <BookingTaxProfilesView v-else-if="activeTab === 'taxes'" :workspace="bookingTaxProfilesWorkspace" />

      <BookingDisruptionNoticesView v-else-if="activeTab === 'booking-changes' && principal" :key="principal.organizationId" :organization-id="principal.organizationId" />

      <BookingCancellationPoliciesView v-else-if="activeTab === 'cancellations' && principal" :organization-id="principal.organizationId" :workspace="bookingCancellationPoliciesWorkspace" />

      <OrganizationLocaleView ref="organizationSettingsRef" v-else-if="activeTab === 'settings' && principal" :organization-id="principal.organizationId" :busy="organizationLocaleWorkspace.busy" :page-notice="organizationLocaleWorkspace.pageNotice" :show-error="showError" :translate="translate" :on-default-locale-changed="applyOrganizationDefaultLocale" :on-profile-changed="refreshSession" :can-manage-collaboration="staffSessionState.canManageCollaboration.value" :can-configure-delivery="staffSessionState.workspaces.value.includes('delivery')" :load-delivery="emailDeliveryState.loadConfiguration">
        <template #delivery><EmailDeliveryView :workspace="emailDeliveryWorkspace" /></template>
      </OrganizationLocaleView>

      <CampaignWorkspaceView v-else :workspace="campaignWorkspace" />
    
  </StaffApplicationShell>
</template>
