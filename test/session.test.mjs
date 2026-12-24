// Cross-brand token reuse. Runs with persistence off so nothing touches the
// real ~/.ic-content-mcp/sessions.json.
process.env.ICMCP_PERSIST_SESSIONS = "0";

import { test } from "node:test";
import assert from "node:assert/strict";

const { setSession, clearSession, getToken, tokenSource } = await import(
  "../dist/auth/session.js"
);

const USER = { id: 1, email: "seo@istanbul-care.com", full_name: "SEO", role: "admin" };

test("a token from one brand carries calls to another", () => {
  // All tenants are configured with the SAME JWT secret and the token's
  // subject is the e-mail, which each tenant resolves against its own users.
  // Making an editor collect ten one-time codes would be ceremony, not safety.
  clearSession("istanbul-care");
  clearSession("luneste-clinic");
  setSession("istanbul-care", "tok-abc", 60, USER);

  assert.equal(getToken("luneste-clinic"), "tok-abc");
  assert.equal(tokenSource("luneste-clinic"), "istanbul-care");
  clearSession("istanbul-care");
});

test("a brand's own login wins over a borrowed one", () => {
  clearSession("istanbul-care");
  clearSession("luneste-clinic");
  setSession("istanbul-care", "tok-ic", 60, USER);
  setSession("luneste-clinic", "tok-lc", 60, USER);

  assert.equal(getToken("luneste-clinic"), "tok-lc");
  assert.equal(tokenSource("luneste-clinic"), "luneste-clinic");
  clearSession("istanbul-care");
  clearSession("luneste-clinic");
});

test("no login anywhere means no token", () => {
  clearSession("istanbul-care");
  clearSession("luneste-clinic");
  assert.equal(getToken("luneste-clinic"), null);
  assert.equal(tokenSource("luneste-clinic"), null);
});

test("an expired session is not lent out", () => {
  clearSession("istanbul-care");
  clearSession("luneste-clinic");
  setSession("istanbul-care", "tok-stale", -1, USER);
  assert.equal(getToken("luneste-clinic"), null);
});

test("a signed-in session lasts the day, not the hour", async () => {
  // expires_in comes back as MINUTES (1440) and setSession takes minutes.
  // Treating it as seconds once cost every session 23 of its 24 hours, which
  // reads to the user as "it keeps logging me out".
  const { describeSessions } = await import("../dist/auth/session.js");
  clearSession("istanbul-care");
  setSession("istanbul-care", "tok", 1440, USER);
  const row = describeSessions().find((r) => r.project === "istanbul-care");
  assert.ok(
    row.minutesRemaining > 1400,
    `expected ~24h, got ${row.minutesRemaining} minutes`,
  );
  clearSession("istanbul-care");
});

test("a run-out token is renewed from the MCP session, on every brand it covered (WEB #182)", async () => {
  const { setRefresh, getRefresh } = await import("../dist/auth/session.js");
  const { refreshToken, canRefresh } = await import("../dist/auth/refresh.js");
  clearSession("istanbul-care");
  clearSession("luneste-clinic");
  setRefresh({
    token: "mcps_secret",
    sessionId: "sid-1",
    anchor: "istanbul-care",
    brands: ["istanbul-care", "luneste-clinic"],
    expiresAt: Date.now() + 86_400_000,
    user: USER,
  });
  assert.equal(canRefresh("luneste-clinic"), true);
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(
      JSON.stringify({ access_token: "tok-new", expires_in: 1440, user: USER, session_expires_at: "2027-01-23T00:00:00Z" }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  try {
    assert.equal(await refreshToken("luneste-clinic"), "tok-new");
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/auth\/refresh$/);
  assert.deepEqual(calls[0].body, { refresh_token: "mcps_secret" });
  assert.equal(getToken("istanbul-care"), "tok-new");
  assert.equal(tokenSource("luneste-clinic"), "luneste-clinic");
  assert.equal(getRefresh().expiresAt, Date.parse("2027-01-23T00:00:00Z"));
  clearSession("istanbul-care");
  clearSession("luneste-clinic");
  setRefresh(null);
});

test("an ended MCP session is dropped, not retried (WEB #182)", async () => {
  const { setRefresh, getRefresh } = await import("../dist/auth/session.js");
  const { refreshToken } = await import("../dist/auth/refresh.js");
  clearSession("istanbul-care");
  setRefresh({
    token: "mcps_revoked",
    sessionId: "sid-2",
    anchor: "istanbul-care",
    brands: ["istanbul-care"],
    expiresAt: Date.now() + 86_400_000,
    user: USER,
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ detail: "expired" }), { status: 401 });
  try {
    assert.equal(await refreshToken("istanbul-care"), null);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(getRefresh(), null);
});
