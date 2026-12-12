export const staffInvitationPath = "/staff/membership-invitation";
const tokenPattern = /^evsi1_[A-Za-z0-9_-]{43}$/;

export function staffInvitationLink(token: string, origin: string): string {
  if (!tokenPattern.test(token)) throw new Error("Invalid private staff invitation credential");
  const url = new URL(staffInvitationPath, origin);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid staff origin");
  url.hash = new URLSearchParams({ invite: token }).toString();
  return url.toString();
}

export function staffInvitationTokenFromLink(value: string, origin: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.origin !== origin || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search ||
        url.pathname.replace(/\/$/, "") !== staffInvitationPath) return null;
    const fragment = new URLSearchParams(url.hash.slice(1));
    const token = fragment.get("invite");
    return Array.from(fragment.keys()).length === 1 && token !== null && tokenPattern.test(token) ? token : null;
  } catch { return null; }
}

export function consumeStaffInvitation(location: Pick<Location, "href" | "origin" | "pathname" | "hash" | "search">, history: Pick<History, "replaceState">) {
  if (location.pathname.replace(/\/$/, "") !== staffInvitationPath) return { token: null, invalid: false };
  const supplied = Boolean(location.hash || location.search);
  const token = staffInvitationTokenFromLink(location.href, location.origin);
  // A credential must never become a persistent staff route or preference.
  history.replaceState(null, "", staffInvitationPath);
  return { token, invalid: supplied && token === null };
}

export function staffInvitationResumePath(token: string | null): string {
  return token && tokenPattern.test(token) ? `${staffInvitationPath}#${new URLSearchParams({ invite: token })}` : staffInvitationPath;
}
