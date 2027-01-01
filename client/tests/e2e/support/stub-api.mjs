// A stand-in FastAPI for one browser state the real API cannot produce on demand:
// GET /v1/me answers 409 membership_pending until the test sends POST /__stub/ready.
// POST /__stub/pending switches it back.
// Playwright cannot intercept /v1/me because the Next.js server calls it, not the page.
import { createServer } from "node:http";
import { resetAssets, routeAssets, serveStorage } from "./stub-assets.mjs";
import { createTeam } from "./stub-team.mjs";
import { controlP2, events, routeP2 } from "./stub-p2.mjs";

const port = Number(process.argv[2] ?? 8109);
let pending = true;

const me = {
  user: { id: "usr_stub", email: "e2e.owner+clerk_test@example.com", display_name: "E2E Owner" },
  business: { id: "biz_stub", name: "Stub Business" },
  role: "owner",
  capabilities: ["view_workspace", "edit_brand_and_drafts", "manage_team_accounts_billing"],
};
const team = createTeam(me.user);

// A small in-memory brand profile that follows the API's save rules: revision check, skip,
// and finish only when every required field is present. POST /__stub/brand-reset clears it.
const requiredBrand = [
  "brand_name", "fashion_category", "product_description", "target_audience", "primary_market",
  "copy_language", "brand_voice", "visual_treatment", "monthly_budget",
];
const emptyBrand = () => ({ fields: {}, setup_state: "not_started", return_step: null, revision: 0, version: 0 });
let brand = emptyBrand();

// Email choices (D56). POST /__stub/email sets any of these; `failures` refuses the next calls.
const emailToken = "stub-unsubscribe-token-000001";
let email;
const resetEmail = () => (email = { occasions: true, can_receive: true, sending: true, address_blocked: false, failures: 0 });
resetEmail();

async function handleEmail(request, response, path) {
  const { failures, ...choices } = email;
  if (request.method === "GET") return send(response, 200, choices);
  const body = await readJson(request);
  if (failures > 0) {
    email.failures -= 1;
    return send(response, 503, { code: "service_unavailable", message: "This service is not available. Try again.", request_id: "stub" });
  }
  if (path === "/v1/email/unsubscribe") {
    if (body.token !== emailToken) return send(response, 404, { code: "not_found", message: "That link is not valid.", request_id: "stub" });
    email.occasions = false;
    return send(response, 200, { kind: "occasions", business_name: "Noor Threads" });
  }
  email.occasions = body.occasions;
  return send(response, 200, { ...choices, occasions: body.occasions });
}

// A member's own notifications (FR-126). POST /__stub/notifications sets the list; `failures` refuses the next marks.
let inbox = { notifications: [], failures: 0 };
const unreadCount = () => inbox.notifications.filter((each) => !each.read_at).length;

async function markNotification(request, response, id) {
  await readJson(request);
  if (inbox.failures > 0) {
    inbox.failures -= 1;
    return send(response, 503, { code: "service_unavailable", message: "This service is not available. Try again.", request_id: "stub" });
  }
  const found = inbox.notifications.find((each) => each.id === id);
  if (!found) return send(response, 404, { code: "not_found", message: "That notification was not found.", request_id: "stub" });
  found.read_at ??= new Date().toISOString();
  return send(response, 200, found);
}

function brandView() {
  const missing = requiredBrand.filter((name) => !brand.fields[name]);
  return {
    ...brand,
    fields: { ...brand.fields },
    missing_fields: missing,
    is_complete: brand.setup_state === "complete",
    can_edit: me.role !== "viewer",
    updated_at: null,
  };
}

function saveBrand(request, response) {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const body = JSON.parse(raw || "{}");
    if (body.expected_revision !== brand.revision) {
      return send(response, 409, { code: "stale_revision", message: "Changed.", request_id: "stub", current_revision: brand.revision });
    }
    const merged = { ...brand.fields };
    for (const [key, value] of Object.entries(body.fields ?? {})) {
      if (value === null || value === "") delete merged[key];
      else merged[key] = value;
    }
    const missing = requiredBrand.filter((name) => !merged[name]);
    if (body.action === "finish" && missing.length > 0) {
      const field_errors = Object.fromEntries(missing.map((name) => [name, "This field is required."]));
      return send(response, 422, { code: "incomplete", message: "Complete the required brand details first.", request_id: "stub", field_errors });
    }
    brand = {
      fields: merged,
      setup_state: body.action === "finish" ? "complete" : body.action === "skip" ? "deferred" : brand.setup_state === "not_started" ? "deferred" : brand.setup_state,
      return_step: body.action === "skip" ? (body.return_step ?? 1) : null,
      revision: brand.revision + 1,
      version: brand.version + 1,
    };
    return send(response, 200, brandView());
  });
}

// Billing (D52): a Starter subscription, switched to read-only by POST /__stub/billing. A plan
// change (FR-139) follows the API: an upgrade at once, a downgrade waiting for the renewal.
const billingPlans = {
  plans: [
    { code: "sandbox_starter", name: "SANDBOX TEST - Starter", kind: "subscription", price_minor: 1900, currency: "USD", monthly_credits: 100, top_up_credits: 0, campaign_slots: 3, connected_accounts: 1, tier_rank: 1 },
    { code: "sandbox_growth", name: "SANDBOX TEST - Growth", kind: "subscription", price_minor: 4900, currency: "USD", monthly_credits: 400, top_up_credits: 0, campaign_slots: 10, connected_accounts: 3, tier_rank: 2 },
    { code: "sandbox_top_up_50", name: "SANDBOX TEST - 50 credits", kind: "top_up", price_minor: 1000, currency: "USD", monthly_credits: 0, top_up_credits: 50, campaign_slots: null, connected_accounts: null, tier_rank: null },
  ],
};
let billingState = "active";
let paidPlan = "sandbox_starter";
let nextPlan = "sandbox_starter";
// The rates a hold takes (operation_rates in force); the screen prices actions from these.
const billingRates = {
  rates: [
    ["creative.copy_regenerate", 1], ["creative.item_edit", 2], ["creative.item_regenerate", 2],
    ["creative.visual", 2], ["fitting.generate", 4], ["model.generate", 4], ["plan.generate", 1],
    ["replacement.generate", 3],
  ].map(([operation, credits]) => ({ operation, credits, rate_version: 1 })),
};

function billingUsage() {
  const readOnly = billingState === "readonly";
  const canceling = billingState === "canceling";
  const paid = billingPlans.plans.find((p) => p.code === paidPlan);
  const next = billingPlans.plans.find((p) => p.code === nextPlan);
  const upgraded = paidPlan === "sandbox_growth";
  const none = billingState === "none";
  return {
    plan: { code: none ? null : paid.code, name: none ? null : paid.name, source: none ? "none" : "subscription", write_mode: readOnly ? "read_only" : "full" },
    campaign_slots: paid.campaign_slots, campaign_slots_used: upgraded ? 4 : 1, connected_accounts: paid.connected_accounts, connected_accounts_used: 1,
    monthly_credits: upgraded ? 212 : 62, monthly_credits_granted: upgraded ? 250 : 100, top_up_credits: 50,
    subscription: none ? null : {
      status: readOnly ? "past_due" : "active", current_period_end: "2027-01-15T10:00:00Z", next_billed_at: readOnly || canceling ? null : "2027-01-15T10:00:00Z",
      scheduled_change: canceling ? "cancel" : null, scheduled_change_at: canceling ? "2027-01-15T10:00:00Z" : null, renewal_failed_at: readOnly ? "2026-12-14T10:00:00Z" : null,
      waiting_plan: paidPlan === nextPlan ? null : { code: next.code, name: next.name, starts_at: "2027-01-15T10:00:00Z" },
    },
    upgrade: { kind: "none", plan_code: null, reached: [] },
  };
}

/** The change to `code`, half-way through the month. */
function planChange(code) {
  const plan = billingPlans.plans.find((p) => p.code === code);
  const kind = code === paidPlan ? "keep" : code === "sandbox_growth" ? "upgrade" : "downgrade";
  return {
    kind, plan_code: code, plan_name: plan.name, starts_at: kind === "downgrade" ? "2027-01-15T10:00:00Z" : null,
    due_now_minor: kind === "upgrade" ? 1500 : 0, currency: "USD", price_minor: plan.price_minor, monthly_credits: plan.monthly_credits,
    credits_added: kind === "upgrade" ? 150 : 0, renews_at: "2027-01-15T10:00:00Z", over_limits: kind === "downgrade" ? ["campaign_slots"] : [],
  };
}

async function changePlan(request, response) {
  const { plan_code: code, kind } = await readJson(request);
  if (billingState === "declined") {
    return send(response, 402, { code: "payment_declined", message: "Your card was declined. Your plan has not changed. Update your payment method and try again.", request_id: "stub" });
  }
  nextPlan = code;
  if (kind !== "downgrade") paidPlan = code;
  return send(response, 200, { kind, plan_code: code, starts_at: planChange(code).starts_at });
}

function send(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

const completeBrand = {
  brand_name: "Noor Threads", fashion_category: "Ready-to-wear", product_description: "Lawn suits",
  target_audience: "Women 22-45", primary_market: "Lahore", copy_language: "en", brand_voice: "Elegant & warm",
  visual_treatment: "Lifestyle", monthly_budget: "150000",
};

// Role switch for the P2 screens: a Viewer reads everything and changes nothing.
function setRole(role) {
  me.role = role;
  me.capabilities = role === "viewer" ? ["view_workspace"] : role === "editor" ? ["view_workspace", "edit_brand_and_drafts"] : ["view_workspace", "edit_brand_and_drafts", "manage_team_accounts_billing"];
}

function readJson(request) {
  return new Promise((resolve) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      try {
        resolve(JSON.parse(raw || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

// POST /__stub/busy {paths}: the next read of each path ending so is refused once, like an API without a free connection.
let busy = [];

// POST /__stub/refused-session {paths, code, business}: the next read (of that business only, when given) of each path is answered 401, like an API that checks a
// session token after its 60 seconds. `reads` says whose token each read of those paths carried, and never the token itself.
let refusedSession = { paths: [], code: "session_expired", watched: [], reads: [] };

function setRefusedSession({ paths, code = "session_expired", business }) {
  if (paths) refusedSession = { paths: [...paths], code, business, watched: paths, reads: [] };
  return { left: refusedSession.paths, reads: refusedSession.reads };
}

/** True when this read must be refused. */
function refusesSession(request, path) {
  if (request.method !== "GET" || !refusedSession.watched.includes(path)) return false;
  const token = (request.headers.authorization ?? "").replace("Bearer ", "");
  const { sid, o, iat } = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString() || "{}");
  const meant = !refusedSession.business || refusedSession.business === o?.id;
  const next = meant ? refusedSession.paths.indexOf(path) : -1;
  if (next >= 0) refusedSession.paths.splice(next, 1);
  refusedSession.reads.push({ path, session: sid, business: o?.id, issued: iat, refused: next >= 0 });
  return next >= 0;
}

// POST /__stub/strict {on}: refuse a read without a session token, as the API does. Off by default: the tests read this stub themselves.
let strict = false;

async function handleP2(request, response, url) {
  const method = request.method ?? "GET";
  const body = method === "GET" || method === "DELETE" ? {} : await readJson(request);
  if (url.pathname === "/__stub/p2-reset") resetAssets();
  const control = controlP2(method, url.pathname, body, url.searchParams);
  if (control) {
    if (url.pathname === "/__stub/p2-reset") {
      setRole(body.role ?? "owner");
      if (body.brandComplete === true) brand = { fields: { ...completeBrand }, setup_state: "complete", return_step: null, revision: 1, version: 1 };
      if (body.brandComplete === false) brand = emptyBrand();
    }
    return send(response, control.status, control.body);
  }
  if (pending && url.pathname.startsWith("/v1/campaigns")) {
    return send(response, 409, { code: "membership_pending", message: "Your access to this business is still being set up.", request_id: "stub" });
  }
  const ctx = { brandComplete: () => brand.setup_state === "complete" };
  const result =
    routeAssets(method, url.pathname, body, me.role, `http://${request.headers.host}`, url.searchParams) ??
    routeP2(method, url.pathname, url.searchParams, body, request.headers, ctx);
  if (!result) return send(response, 404, { code: "not_found", message: "Not found.", request_id: "stub" });
  if (result.status === 204) {
    response.writeHead(204);
    return response.end();
  }
  if (result.drop) return response.destroy();
  if (result.delayMs) await new Promise((done) => setTimeout(done, result.delayMs));
  return send(response, result.status, result.body);
}

// POST /__stub/asleep {ms}: every answer waits that long, like the live API after a quiet time. GET tells what has asked since.
let awakeAt = 0;
let askedAsleep = [];

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://stub");
  const path = url.pathname;
  if (path === "/__stub/asleep") {
    if (request.method !== "POST") return send(response, 200, { asked: askedAsleep });
    return readJson(request).then(({ ms }) => {
      awakeAt = Date.now() + ms;
      askedAsleep = [];
      send(response, 200, { ms });
    });
  }
  const left = path.startsWith("/__stub/") ? 0 : awakeAt - Date.now();
  if (left <= 0) return answer(request, response, url, path);
  askedAsleep.push(path);
  setTimeout(() => answer(request, response, url, path), left);
});

function answer(request, response, url, path) {
  if (path === "/__stub/strict") return readJson(request).then((body) => send(response, 200, { on: (strict = Boolean(body.on)) }));
  if (strict && path.startsWith("/v1/") && !request.headers.authorization) return send(response, 401, { code: "session_required", message: "Sign in to continue.", request_id: "stub" });
  if (serveStorage(request, response, path)) return;
  if (path === "/__stub/busy") return readJson(request).then((body) => send(response, 200, { left: (busy = body.paths ?? busy) }));
  const refused = request.method === "GET" ? busy.findIndex((each) => path.endsWith(each)) : -1;
  if (refused >= 0) {
    busy.splice(refused, 1);
    response.setHeader("Retry-After", "1");
    return send(response, 503, { code: "temporarily_unavailable", message: "AdAura is busy right now. Try again in a moment.", request_id: "stub" });
  }
  if (path === "/__stub/refused-session") return readJson(request).then((body) => send(response, 200, setRefusedSession(body)));
  if (refusesSession(request, path)) return send(response, 401, { code: refusedSession.code, message: "Sign in again.", request_id: "stub" });
  if (path === "/health") return send(response, 200, { status: "ok", service: "adaura-api" });
  if (request.method === "POST" && path === "/__stub/pending") {
    pending = true;
    return send(response, 200, { pending });
  }
  if (request.method === "POST" && path === "/__stub/ready") {
    pending = false;
    return send(response, 200, { pending });
  }
  if (request.method === "POST" && path === "/__stub/billing") {
    billingState = url.searchParams.get("state") ?? "active";
    paidPlan = nextPlan = "sandbox_starter";
    return send(response, 200, { billingState });
  }
  if (path === "/v1/billing/plans") return send(response, 200, billingPlans);
  if (path === "/v1/billing/plan-change") {
    return request.method === "POST" ? changePlan(request, response) : send(response, 200, planChange(url.searchParams.get("plan_code")));
  }
  if (path === "/v1/billing/usage") return send(response, 200, billingUsage());
  if (path === "/v1/billing/rates") return send(response, 200, billingRates);
  if (path === "/v1/workspace") {
    return send(response, 200, { business_id: me.business_id, business_name: "Noor Threads", user_id: me.user_id, role: me.role,
      capabilities: me.capabilities, usage: billingUsage(), unread_notifications: unreadCount(), last_event_id: 0 });
  }
  if (path === "/v1/billing/portal" && request.method === "POST") {
    return me.role === "owner"
      ? send(response, 200, { url: "https://sandbox-customer-portal.paddle.com/stub" })
      : send(response, 403, { code: "forbidden", message: "Only the Owner can do this.", request_id: "stub" });
  }
  if (path === "/v1/me") {
    return pending
      ? send(response, 409, {
          code: "membership_pending",
          message: "Your access to this business is still being set up.",
          request_id: "stub",
        })
      : send(response, 200, me);
  }
  if (request.method === "POST" && path === "/__stub/brand-reset") {
    brand = emptyBrand();
    setRole("owner");
    return send(response, 200, { ok: true });
  }
  if (path === "/v1/brand" && request.method === "PUT" && me.role === "viewer") {
    return send(response, 403, { code: "forbidden", message: "Only an Owner or Editor can change the brand profile.", request_id: "stub" });
  }
  if (path === "/v1/brand") {
    return request.method === "PUT" ? saveBrand(request, response) : send(response, 200, brandView());
  }
  if (request.method === "POST" && path === "/__stub/notifications") {
    return readJson(request).then((change) => send(response, 200, (inbox = { notifications: [], failures: 0, ...change })));
  }
  if (path === "/v1/notifications") return send(response, 200, { notifications: inbox.notifications });
  if (request.method === "PATCH" && path.startsWith("/v1/notifications/")) return markNotification(request, response, path.split("/").pop());
  if (request.method === "POST" && path === "/__stub/email") {
    return readJson(request).then((change) => send(response, 200, Object.assign(resetEmail(), change)));
  }
  if (path === "/v1/email-preferences" || path === "/v1/email/unsubscribe") return handleEmail(request, response, path);
  if (request.method === "POST" && path === "/__stub/team-reset") {
    team.reset(true);
    return send(response, 200, { ok: true });
  }
  if (request.method === "POST" && path === "/__stub/team-fail") {
    team.fail(url.searchParams.get("list"));
    return send(response, 200, { ok: true });
  }
  if (request.method === "POST" && path === "/__stub/team-touch") {
    team.touch(url.searchParams.get("id"));
    return send(response, 200, { ok: true });
  }
  if (/^\/v1\/(members|invitations)(\/|$)/.test(path)) {
    return readJson(request).then((body) => {
      const result = team.route(request.method, path, url.searchParams, body, me.role);
      send(response, result.status, result.body);
    });
  }
  if (path === "/v1/events") {
    if (!events.connect(request, response)) send(response, 503, { code: "service_unavailable", message: "This service is not configured yet.", request_id: "stub" });
    return;
  }
  return handleP2(request, response, url);
}
// Node closes idle connections after 5 seconds, which cuts off a test that reuses one at that moment.
server.keepAliveTimeout = 600_000;
server.listen(port, "127.0.0.1");
