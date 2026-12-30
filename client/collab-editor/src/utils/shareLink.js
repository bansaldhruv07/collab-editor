// The token goes after the "#", not in the path or query: browsers never send the fragment to a server, and never put it
// in a Referer header, so it stays out of server logs and out of requests to other sites. Only the join page reads it.
export function joinUrl(origin, token) {
  return `${origin}/join#${token}`;
}

/** The token from a join URL's fragment ("#abc" -> "abc"), or "" when it is not there or not shaped like one. */
export function tokenFromHash(hash) {
  const value = (hash || "").replace(/^#/, "");
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : "";
}

/** "expires in 3 days", "expires in 5 hours", "expires soon", "expired" */
export function describeExpiry(expiresAt, now) {
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return "expired";
  const hours = ms / 3_600_000;
  if (hours < 1) return "expires soon";
  if (hours < 48)
    return `expires in ${Math.round(hours)} ${Math.round(hours) === 1 ? "hour" : "hours"}`;
  return `expires in ${Math.round(hours / 24)} days`;
}

// Where a signed-out person's invite waits while they sign in (see pages/JoinPage.jsx).
export const PENDING_JOIN_KEY = "converge.pendingJoin";

export function hasPendingJoin() {
  try {
    return Boolean(sessionStorage.getItem(PENDING_JOIN_KEY));
  } catch {
    return false;
  }
}
