// Navigation hints only. Every read/write keeps its own scoped authorization.
export const staffWorkspaces = ["venues", "events", "checklist", "allocation", "admission", "event-guests", "guest-registry", "guest-invitations", "inquiries", "delivery", "campaign", "approvals", "forms", "prices", "cancellations", "booking-changes", "taxes", "settings"] as const;
export type StaffWorkspace = typeof staffWorkspaces[number];
export interface WorkspaceGrant { permission_code: string; scope_kind: string }
export function availableStaffWorkspaces(grants: readonly WorkspaceGrant[]): StaffWorkspace[] {
  const has = (codes: readonly string[], scopes = ["organization", "event"]) =>
    grants.some(grant => scopes.includes(grant.scope_kind) && codes.includes(grant.permission_code));
  const organization = (codes: readonly string[]) => has(codes, ["organization"]);
  const booking = organization(["booking.manage"]);
  const allowed: Record<StaffWorkspace, boolean> = {
    venues: has(["venue.read", "venue.manage"], ["organization", "venue", "space"]),
    events: has(["event.manage"]),
    checklist: has(["task.assign"]) || has(["task.perform"],["organization","task"]),
    admission: has(["checkin.manage"]),
    allocation: has(["allocation.manage"]) && has(["guest.read"]),
    "event-guests": has(["guest.read", "guest.manage"]),
    "guest-registry": organization(["guest.registry.read", "guest.registry.manage"]),
    "guest-invitations": has(["invitation.manage"]),
    inquiries: has(["booking.inquiry.read"], ["organization", "venue", "space", "booking"]),
    delivery: organization(["organization.delivery.manage"]),
    campaign: has(["event.notifications.send"]),
    "booking-changes": has(["booking.manage"], ["organization", "booking"]),
    approvals: booking, forms: booking, prices: booking, cancellations: booking, taxes: booking,
    settings: true,
  };
  return staffWorkspaces.filter(workspace => allowed[workspace]);
}

export function availableStaffCapabilities(grants:readonly WorkspaceGrant[]):{manageCollaboration:boolean;createEvents:boolean}{
  return{createEvents:grants.some(grant=>grant.scope_kind==="organization" && grant.permission_code==="event.manage"),manageCollaboration:grants.some(grant=>grant.scope_kind==="organization" && grant.permission_code==="collaboration.manage")};
}
