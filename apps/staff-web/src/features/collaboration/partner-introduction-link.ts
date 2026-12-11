export const partnerIntroductionPath = "/staff/partner-introduction";
const tokenPattern = /^evpi1_[A-Za-z0-9_-]{43}$/;

export function partnerIntroductionLink(token: string, origin: string): string {
  if (!tokenPattern.test(token)) throw new Error("Invalid private partner credential");
  const url = new URL(partnerIntroductionPath, origin);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Invalid staff origin");
  url.hash = new URLSearchParams({ partner: token }).toString();
  return url.toString();
}

export function partnerTokenFromLink(value: string, origin: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.origin !== origin || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search ||
        url.pathname.replace(/\/$/, "") !== partnerIntroductionPath) return null;
    const fragment = new URLSearchParams(url.hash.slice(1));
    const token = fragment.get("partner");
    return Array.from(fragment.keys()).length === 1 && token !== null && tokenPattern.test(token) ? token : null;
  } catch { return null; }
}

export function consumePartnerIntroduction(location: Pick<Location, "href" | "origin" | "pathname" | "hash" | "search">, history: Pick<History, "replaceState">) {
  if (location.pathname.replace(/\/$/, "") !== partnerIntroductionPath) return { token: null, invalid: false };
  const supplied = Boolean(location.hash || location.search);
  const token = partnerTokenFromLink(location.href, location.origin);
  // A credential must never become a persistent staff route or preference.
  history.replaceState(null, "", partnerIntroductionPath);
  return { token, invalid: supplied && token === null };
}

export function partnerIntroductionResumePath(token: string | null): string {
  return token && tokenPattern.test(token) ? `${partnerIntroductionPath}#${new URLSearchParams({ partner: token })}` : partnerIntroductionPath;
}
