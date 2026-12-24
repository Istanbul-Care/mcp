/**
 * Getting a new token without asking anyone.
 *
 * The backend issues tokens that live 24 hours, so a person who signs in on
 * Monday would be signed out on Tuesday. For someone editing content every
 * day that is a daily interruption.
 *
 * So when a call comes back 401 (or there is no live token), the client gets
 * a new one on the spot and retries. Nobody sees it happen. Two ways, in
 * this order:
 *
 * 1. The MCP session (WEB #182): the browser sign-in leaves a session token
 *    that /auth/refresh trades for a new access token — for every account,
 *    with no code to read. It lasts 30 days after its last use and can be
 *    ended in the panel.
 * 2. Stored credentials, for an account the backend has marked
 *    `otp_exempt` (service accounts). For everyone else the backend answers
 *    with an OTP challenge, there is no human in the loop to read the code,
 *    and the original 401 is surfaced unchanged — a silent failure would be
 *    worse than an honest one.
 */

import { getProject, type ProjectId } from "../config/projects.js";
import {
  MCP_SIGN_IN,
  getRefresh,
  resolveCredentials,
  setRefresh,
  setSession,
  type AuthedUser,
} from "./session.js";

interface Authenticated {
  status: "authenticated";
  access_token: string;
  expires_in: number;
  user: AuthedUser;
}
interface Challenged {
  status: "otp_required";
}

/** One refresh at a time per brand: a burst of 401s must not mint a burst of logins. */
const inFlight = new Map<ProjectId, Promise<string | null>>();

export function canRefresh(project: ProjectId): boolean {
  if (getRefresh()) return true;
  try {
    resolveCredentials(project);
    return true;
  } catch {
    return false;
  }
}

export async function refreshToken(project: ProjectId): Promise<string | null> {
  const existing = inFlight.get(project);
  if (existing) return existing;

  const attempt = (async (): Promise<string | null> => {
    // The MCP session first (WEB #182): any account, no code to read.
    const viaSession = await refreshWithSession(project);
    if (viaSession) return viaSession;

    let credentials;
    try {
      credentials = resolveCredentials(project);
    } catch {
      return null; // No stored credentials — nothing to refresh with.
    }

    const { apiBaseUrl } = getProject(project);
    try {
      const response = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...credentials, ...MCP_SIGN_IN }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) return null;
      const reply = (await response.json()) as Authenticated | Challenged;
      // An OTP challenge means a person has to read an e-mail. Not our call.
      if (reply.status !== "authenticated") return null;
      // expires_in is MINUTES here — the backend hands back
      // ACCESS_TOKEN_EXPIRE_MINUTES unchanged — and setSession wants minutes
      // too. Dividing by 60 once cost every session 23 of its 24 hours.
      setSession(project, reply.access_token, reply.expires_in, reply.user);
      return reply.access_token;
    } catch {
      return null;
    }
  })();

  inFlight.set(project, attempt);
  try {
    return await attempt;
  } finally {
    inFlight.delete(project);
  }
}

interface Refreshed {
  access_token: string;
  expires_in: number;
  user: AuthedUser;
  session_expires_at?: string | null;
}

/**
 * Trade the stored MCP session for a new access token (WEB #182) and set it
 * on every brand the sign-in covered. A 401 means the session ended (unused
 * for 30 days, or ended in the panel): it is dropped and the caller sees the
 * honest "sign in again". Network trouble keeps it for the next try.
 */
async function refreshWithSession(project: ProjectId): Promise<string | null> {
  const record = getRefresh();
  if (!record) return null;
  const { apiBaseUrl } = getProject(record.anchor);
  try {
    const response = await fetch(`${apiBaseUrl.replace(/\/+$/, "")}/auth/refresh`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: record.token }),
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 401 || response.status === 403) {
      setRefresh(null);
      return null;
    }
    if (!response.ok) return null;
    const reply = (await response.json()) as Refreshed;
    const brands = record.brands.includes(project) ? record.brands : [...record.brands, project];
    for (const brand of brands) setSession(brand, reply.access_token, reply.expires_in, reply.user);
    const expiresAt = Date.parse(reply.session_expires_at ?? "");
    setRefresh({
      ...record,
      user: reply.user,
      expiresAt: Number.isFinite(expiresAt) ? expiresAt : record.expiresAt,
    });
    return reply.access_token;
  } catch {
    return null;
  }
}
