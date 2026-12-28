import { acknowledgeStaffLocale, pendingStaffLocale, queueStaffLocale, rememberStaffLocale } from "../../i18n/staff-locale";
import { computed, reactive, ref, type Ref } from "vue";
import { ApiError, type Principal } from "../../api";
import { formatApiError } from "../../i18n/api-errors";

export type StaffTab = "checklist" | "admission" | "allocation" | "venues" | "delivery" | "campaign" | "inquiries" | "approvals" | "prices" | "cancellations"
  | "booking-changes" | "taxes" | "forms" | "guest-invitations" | "guest-registry" | "event-guests" | "events" | "settings";

interface StaffSessionDependencies {
  api: typeof import("../../api").api;
  busy: Ref<boolean>;
  pageError: Ref<string>;
  pageNotice: Ref<string>;
  clearMessages: () => void;
  resetWorkspace: () => void;
  translate: (key: string, params?: Record<string, string | number>) => string;
  applyLocale: (locale: string) => void;
  applyWorkspaces: (workspaces: StaffTab[]) => void;
  organizationSwitchPath?: () => string;
  clearPrivateContinuation?: () => void;
}

export function useStaffSession({
  api, busy, pageError, pageNotice, clearMessages, resetWorkspace, translate, applyLocale, applyWorkspaces, organizationSwitchPath, clearPrivateContinuation,
}: StaffSessionDependencies) {
  const principal = ref<Principal | null>(null);
  const loadingSession = ref(true);
  const workspaces = ref<StaffTab[]>([]);
  const canManageCollaboration=ref(false);
  const canCreateEvents=ref(false);
  let preferenceWrites: Promise<void> = Promise.resolve();
  const loginForm = reactive({ email: "", password: "", organizationId: "" });
  const loginOrganizations=ref<{organizationId:string;organizationName:string}[]>([]);
  const selectedOrganization = computed(() =>
    principal.value?.memberships?.find((membership) => membership.selected)?.organizationName
    ?? principal.value?.organizationId
    ?? "",
  );

  function showError(error: unknown): void {
    if (error instanceof ApiError) {
      if (error.status === 403) clearPrivateContinuation?.();
      if (error.code === "UNAUTHENTICATED") {
        if (principal.value) clearPrivateContinuation?.();
        principal.value = null;
        canCreateEvents.value = false;
        resetWorkspace();
        pageError.value = translate("auth.sessionExpired");
        return;
      }
      pageError.value = formatApiError(error, translate);
      return;
    }
    pageError.value = error instanceof Error ? error.message : translate("common.unexpectedError");
  }

  async function refreshSession(): Promise<void> {
    loadingSession.value = true;
    canManageCollaboration.value=false;
    canCreateEvents.value=false;
    try {
      const result = await api.me();
      principal.value = result.data;
      const pending = pendingStaffLocale(result.data.userId);
      let preferred = result.data.userLocale ?? result.data.organizationDefaultLocale ?? "en";
      if (pending) {
        preferred = pending.locale;
        try {
          const saved = await api.updateUserLocale(pending.locale);
          principal.value.userLocale = saved.data.userLocale;
          acknowledgeStaffLocale(pending);
        } catch (error) { showError(error); }
      }
      applyLocale(preferred);
      rememberStaffLocale(preferred);
      const available = await api.getStaffWorkspaces();
      workspaces.value = available.data.workspaces;
      canManageCollaboration.value=available.data.capabilities?.manageCollaboration===true;
      canCreateEvents.value=available.data.capabilities?.createEvents===true;
      applyWorkspaces(workspaces.value);

    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        if (principal.value) clearPrivateContinuation?.();
        principal.value = null;
        canCreateEvents.value = false;
      } else {
        showError(error);
      }
    } finally {
      loadingSession.value = false;
    }
  }

  async function signIn(): Promise<void> {
    clearMessages();
    busy.value = true;
    try {
      const result=await api.login({
        email: loginForm.email.trim(),password:loginForm.password,
        ...(loginForm.organizationId?{organizationId:loginForm.organizationId}:{}),
      });
      if("organizationSelectionRequired" in result.data) {
        loginOrganizations.value=result.data.organizations;
        loginForm.organizationId="";
        return;
      }
      loginOrganizations.value=[];
      loginForm.password = "";
      await refreshSession();
      if (principal.value) pageNotice.value = translate("auth.signedIn");
    } catch (error) {
      showError(error);
    } finally {
      busy.value = false;
    }
  }

  async function saveLocalePreference(locale: string): Promise<void> {
    if (locale !== "bs-BA" && locale !== "en") return;
    const userId = principal.value?.userId ?? null;
    const pending = queueStaffLocale(locale, userId);
    if (!userId) return;
    preferenceWrites = preferenceWrites.then(async () => {
      if (principal.value?.userId !== userId) return;
      try {
        const result = await api.updateUserLocale(locale);
        if (principal.value?.userId === userId) principal.value.userLocale = result.data.userLocale;
        acknowledgeStaffLocale(pending);
        pageNotice.value = translate("localeSettings.userSaved");
      } catch (error) { showError(error); }
    });
    await preferenceWrites;
  }

  async function useOrganizationLocalePreference(): Promise<void> {
    if (!principal.value) return;
    try {
      const organization = await api.getOrganizationLocale();
      await api.updateUserLocale(null);
      principal.value.userLocale = null;
      principal.value.organizationDefaultLocale = organization.data.defaultLocale;
      applyLocale(organization.data.defaultLocale);
      rememberStaffLocale(organization.data.defaultLocale);
      const pending = pendingStaffLocale(principal.value.userId);
      if (pending) acknowledgeStaffLocale(pending);
      pageNotice.value = translate("localeSettings.followOrganization");
    } catch (error) {
      showError(error);
    }
  }

  function clearLoginSelection():void {
    loginOrganizations.value=[];loginForm.organizationId="";loginForm.password="";
  }
  async function switchOrganization(organizationId:string):Promise<void> {
    if(busy.value||organizationId===principal.value?.organizationId)return;
    clearMessages();busy.value=true;
    try {
      await api.switchStaffOrganization(organizationId);
      principal.value=null;canCreateEvents.value=false;resetWorkspace();
      const target=organizationSwitchPath?.()??"/";
      const safeTarget=target.startsWith("/")&&!target.startsWith("//")?target:"/";
      const destination=new URL(safeTarget,window.location.origin);
      // A new fragment on the same path is only a same-document navigation.
      // Every workspace change must rebuild the session and scoped components.
      if(destination.pathname===window.location.pathname && destination.search===window.location.search){
        window.history.replaceState(null,"",safeTarget);
        window.location.reload();
      }else window.location.replace(safeTarget);
    } catch(error){showError(error);busy.value=false;}
  }
  async function signOut(): Promise<void> {
    clearPrivateContinuation?.();
    principal.value = null;
    canCreateEvents.value = false;
    resetWorkspace();
    clearMessages();
    busy.value = true;
    try {
      await api.logout();
      clearLoginSelection();
      principal.value = null;
      canCreateEvents.value = false;
      resetWorkspace();
      pageNotice.value = translate("auth.signedOut");
    } catch (error) {
      showError(error);
    } finally {
      busy.value = false;
    }
  }

  return { principal, loadingSession, workspaces, canManageCollaboration, canCreateEvents, loginOrganizations, clearLoginSelection, switchOrganization, loginForm, selectedOrganization, showError, refreshSession, signIn, signOut, saveLocalePreference, useOrganizationLocalePreference };
}
