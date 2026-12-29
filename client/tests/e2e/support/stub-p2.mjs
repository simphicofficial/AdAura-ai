// In-memory stand-ins for the P2 API: competitor references, campaigns, plans and G1,
// jobs, occasions and business settings. Each rule mirrors the FastAPI behavior the screens
// depend on; the API's own tests cover the real rules. Test controls live under /__stub/.
import { createHash, randomUUID } from "node:crypto";
import { controlContent, resetContent, routeContent, shownPicture, syncContent } from "./stub-content.mjs";
import { createEvents } from "./stub-events.mjs";
import { controlModels, loseAnswer, resetModels, routeModels } from "./stub-models.mjs";

const TODAY = "2026-10-20";
const STAGE_ORDER = { brief: 1, planning: 1, plan_review: 2, creative_input: 3, generating: 3, content_review: 4, content_approved: 5 };
const GUIDE = [
  ["brief", "Campaign brief", "Name the campaign and choose its objective, product and how it is shown.",
    ["name", "objective", "product_name", "presentation_mode"]],
  ["planning", "Plan", "AdAura drafts the audience, message, dates, posting cadence and budget split. You can add an occasion, a start date or a budget first.", []],
  ["plan_review", "Approve the plan", "An Owner or Editor reviews the plan, edits it if needed and approves that exact version.", ["approval"]],
  ["creative_input", "Creative inputs", "Add the product image. For an on-model campaign, choose a model and accept a fitting.", ["product_image"]],
  ["content_review", "Approve the content", "Review the generated images and copy, then approve the selection.", ["approval"]],
  ["publish", "Publish", "The Owner confirms the Facebook Feed preview, account, budget and schedule.", ["meta_connection", "approval"]],
];
const NEXT = {
  brief: "Generate a plan.",
  planning: "The plan is being drafted. It appears here when it is ready.",
  plan_review: "Review the plan, edit it if needed, then approve or ask for a new draft.",
  creative_input: "Upload your product images and choose the main one. Then choose a model, generate a fitting and accept it, then generate the visuals and text.",
  generating: "Your ads are being made. They appear here when they are ready.",
  content_review: "Choose a picture and a text, then approve the ad.",
  content_approved: "The ad is approved. Set up publishing next.",
};
const MATERIAL = ["objective", "product_name", "product_description", "presentation_mode"];
const WISHES = ["audience", "starts_on", "days", "budget_minor", "budget_kind", "currency"];
const EDITABLE = ["name", "objective", "product_name", "product_description", "presentation_mode", ...WISHES];

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const now = () => new Date().toISOString();
const err = (status, code, message, extra = {}) => ({ status, body: { code, message, request_id: "stub", ...extra } });

// The API's Idempotency-Key rule (guards.py run_idempotent): a key replays its stored answer,
// including a 4xx refusal; the same key with a different body is a 409 conflict. 5xx and 429
// answers are not stored.
function idem(headers, payload, run) {
  const key = headers["idempotency-key"];
  if (key) state.sentKeys.push(key);
  if (!key) return run();
  const fingerprint = JSON.stringify(payload ?? null);
  const stored = state.keys.get(key);
  if (stored) {
    if (stored.fingerprint !== fingerprint) return err(409, "idempotency_conflict", "This Idempotency-Key was already used for a different request.");
    return { status: stored.status, body: stored.body };
  }
  const answer = run();
  if (answer.status < 500 && answer.status !== 429) state.keys.set(key, { fingerprint, status: answer.status, body: answer.body });
  return answer;
}

const DAYS_DRAFTED = 15;
const spanDays = (from, to) => daysBetween(from, to) + 1;
// Planned spend for the whole campaign (plans.py total_minor): a daily budget runs every day.
const totalOf = (budget, days) => (budget.kind === "daily" ? budget.amount_minor * days : budget.amount_minor);

let state;

function catalog() {
  return [
    { id: randomUUID(), custom: false, key: "eid_ul_fitr", name: "Eid-ul-Fitr", source: "estimate", kind: "lunar",
      date: "2027-03-10", end_date: null, estimated_date: "2027-03-10", method: "islamic-civil",
      regions: ["PK", "IN", "BD"], hashtags: ["#EidCollection", "#EidMubarak"], lead_days: 21, tone: "Festive and generous",
      note: null, adjustable: true },
    { id: randomUUID(), custom: false, key: "pakistan_day", name: "Pakistan Day", source: "fixed", kind: "fixed",
      date: "2027-03-23", end_date: null, estimated_date: null, method: null, regions: ["PK"],
      hashtags: ["#PakistanDay"], lead_days: 14, tone: "Proud and celebratory", note: null, adjustable: false },
    { id: randomUUID(), custom: false, key: "winter_weddings", name: "Winter wedding season", source: "season", kind: "season",
      date: "2026-11-01", end_date: "2027-02-28", estimated_date: null, method: null, regions: ["PK", "IN"],
      hashtags: ["#WeddingSeason"], lead_days: 14, tone: "Elegant and celebratory", note: null, adjustable: false },
    { id: randomUUID(), custom: true, key: null, name: "Autumn edit launch", source: "custom", kind: "custom",
      date: "2026-10-30", end_date: null, estimated_date: null, method: null, regions: [],
      hashtags: ["#AutumnEdit"], lead_days: 14, tone: "Warm and considered", note: null, adjustable: false },
    { id: randomUUID(), custom: true, key: null, name: "Mehndi showcase", source: "custom", kind: "custom",
      date: "2026-11-04", end_date: null, estimated_date: null, method: null, regions: [],
      hashtags: ["#MehndiNight"], lead_days: 14, tone: "Joyful", note: null, adjustable: false },
  ];
}

const SEED = [
  { name: "Autumn edit · Emerald", objective: "traffic", product_name: "Embroidered chiffon · Emerald", stage: "plan_review" },
  { name: "Everyday elegance", objective: "sales", product_name: "Lawn suits", stage: "brief" },
  { name: "Winter textures", objective: "awareness", product_name: "Khaddar shawls", stage: "creative_input" },
];

export const events = createEvents();

export function resetP2(options = {}) {
  events.reset();
  resetModels();
  resetContent();
  state = {
    role: options.role ?? "owner",
    campaigns: [],
    plans: new Map(),
    decisions: new Map(),
    jobs: new Map(),
    keys: new Map(),
    references: [],
    occasions: catalog(),
    overrides: new Map(),
    settings: { region: "PK", timezone: "Asia/Karachi", revision: 1, saved: true },
    failNextPlan: false,
    planStarts: [],
    // What happens to the next campaign create or plan request: a refusal code, or "lost" (done, answer never arrives).
    nextWrite: { create: null, plan: null, update: null, edit: null, decide: null },
    sentKeys: [],
    decideKeys: [],
    createKeys: [],
    failing: null,
    slowMs: 0,
    holdJobs: false,
    jobReads: 0,
  };
  const count = options.campaigns ?? 0;
  SEED.slice(0, count).forEach((seed, index) => {
    const campaign = newCampaign({ ...seed, presentation_mode: "on_model", product_description: null });
    campaign.updated_at = new Date(Date.parse("2026-10-20T09:00:00Z") - index * 3_600_000).toISOString();
    if (seed.stage !== "brief") {
      storeVersion(campaign, draftBrief({}));
      campaign.stage = "plan_review";
      if (seed.stage === "creative_input") approve(campaign, latest(campaign));
    }
  });
  // For the campaign list: campaigns past publishing, and enough older drafts to need a second page.
  const extra = (name, fields, age) => {
    const campaign = newCampaign({ name, objective: "traffic", product_name: "Lawn suits", presentation_mode: "on_model", product_description: null });
    Object.assign(campaign, fields, { updated_at: new Date(Date.parse("2026-10-01T09:00:00Z") - age * 60_000).toISOString() });
  };
  if (options.delivered) {
    extra("Summer lawn", { status: "active", stage: "active" }, 1);
    extra("Eid formals", { status: "paused", stage: "paused" }, 2);
    extra("Spring florals", { status: "completed", stage: "completed" }, 3);
  }
  for (let n = count - SEED.length; n > 0; n -= 1) extra(`Archive draft ${n}`, {}, 100 + n);
}
resetP2();

export function stubRole() {
  return state.role;
}

function newCampaign(fields) {
  const at = now();
  const campaign = {
    id: randomUUID(), ...fields, status: "draft", stage: "brief", revision: 1, updated_at: at, created_at: at,
    brand_version_id: "00000000-0000-4000-8000-0000000000b1", brand_version: 1, created_by: "usr_stub", updated_by: null,
    history: [{ from_status: null, to_status: "draft", changed_by: "usr_stub", changed_at: at }],
    wishes_saved_at: WISHES.some((name) => fields[name] != null) ? at : null,
  };
  state.campaigns.unshift(campaign);
  state.plans.set(campaign.id, []);
  state.decisions.set(campaign.id, []);
  return campaign;
}

function guide(stage, mode) {
  const current = STAGE_ORDER[stage] ?? 0;
  return {
    stages: GUIDE.map(([key, title, explanation, inputs], index) => ({
      key, title, explanation,
      required_inputs: key === "creative_input" && mode === "on_model" ? [...inputs, "model", "fitting"] : inputs,
      state: index < current ? "done" : index === current ? "current" : "upcoming",
    })),
    next_action: NEXT[stage] ?? "Continue with the current stage.",
  };
}

/** The plan's dates and spend once it is past drafting, the brief's own before that (FR-092). */
function planned(c) {
  const plan = ["brief", "planning"].includes(c.stage) ? null : state.plans.get(c.id)?.at(-1)?.brief;
  if (plan) return { starts_on: plan.starts_on, ends_on: plan.ends_on, total_minor: plan.total_minor, currency: plan.budget.currency, source: "plan" };
  const total = c.budget_minor && (c.budget_kind === "lifetime" || c.days) ? totalOf({ amount_minor: c.budget_minor, kind: c.budget_kind }, c.days) : null;
  if (!c.starts_on && !total) return null;
  return { starts_on: c.starts_on ?? null, ends_on: c.starts_on && c.days ? addDays(c.starts_on, c.days - 1) : null, total_minor: total, currency: total ? c.currency : null, source: "brief" };
}

const summary = (c) => ({
  id: c.id, name: c.name, objective: c.objective, product_name: c.product_name, presentation_mode: c.presentation_mode,
  status: c.status, stage: c.stage, revision: c.revision, updated_at: c.updated_at, planned: planned(c), picture_asset_id: shownPicture(c),
});

// As the API: everything before publishing, the name while live, nothing once finished.
const editable = (c) => (c.status === "completed" ? [] : c.status === "active" || c.status === "paused" ? ["name"] : EDITABLE);

const detail = (c) => ({
  ...summary(c), product_description: c.product_description ?? null, brand_version_id: c.brand_version_id,
  ...Object.fromEntries(WISHES.map((name) => [name, c[name] ?? null])), wishes_saved_at: c.wishes_saved_at ?? null,
  brand_version: c.brand_version, created_by: c.created_by, updated_by: c.updated_by, created_at: c.created_at,
  editable_fields: editable(c), can_edit: state.role !== "viewer" && editable(c).length > 0, can_delete: state.role !== "viewer", status_history: c.history, guide: guide(c.stage, c.presentation_mode),
});

function occurrenceDate(o) {
  return state.overrides.get(o.id) ?? o.date;
}

function draftBrief(start) {
  const starts = start.starts_on ?? addDays(TODAY, 3);
  const ends = addDays(starts, 14);
  const amount = start.budget_minor ?? 6_000_000;
  const currency = start.currency ?? "USD";
  const occasion = start.occasion_id ? state.occasions.find((o) => o.id === start.occasion_id) : null;
  const kind = start.budget_kind ?? "lifetime";
  const total = totalOf({ amount_minor: amount, kind }, DAYS_DRAFTED);
  const first = Math.round(total * 0.4);
  const second = Math.round(total * 0.35);
  return {
    objective: "traffic",
    audience: "Women 22–45 · Pakistan",
    key_message: "Introduce the autumn edit with quiet confidence.",
    tone: "Elegant & warm",
    starts_on: starts, ends_on: ends, days: DAYS_DRAFTED,
    budget: { amount_minor: amount, currency, kind },
    total_minor: total,
    phases: [
      { name: "Introduce the collection", starts_on: starts, ends_on: addDays(starts, 3), ads_per_week: 3, allocation_minor: first, focus: "Warm, elegant imagery." },
      { name: "Bring the details closer", starts_on: addDays(starts, 4), ends_on: addDays(starts, 8), ads_per_week: 3, allocation_minor: second, focus: "Fabric and embroidery." },
      { name: "Mark the launch moment", starts_on: addDays(starts, 9), ends_on: ends, ads_per_week: 2, allocation_minor: total - first - second, focus: "A clear invitation." },
    ],
    hashtags: [...(occasion ? occasion.hashtags : []), "#NewCollection"],
    occasion: occasion ? { occasion_id: occasion.id, custom: occasion.custom, occurrence: occurrenceDate(occasion).slice(0, 4), name: occasion.name, date: occurrenceDate(occasion) } : null,
    rationale: "Traffic suits a new collection; three phases build from introduction to the launch.",
    placement: "facebook_feed",
  };
}

// As plans.py and the request model: the same keys and words, so that what a member would read is tested.
function planIssues(body, brief) {
  const technical = {};
  if ((body.hashtags ?? []).length > 10) technical.hashtags = "List should have at most 10 items after validation, not " + body.hashtags.length;
  (body.phases ?? []).forEach((phase, i) => {
    if (!phase.name) technical[`phases.${i}.name`] = "String should have at least 1 character";
    if (!phase.starts_on) technical[`phases.${i}.starts_on`] = "Input should be a valid date or datetime, input is too short";
  });
  if (Object.keys(technical).length) return ["invalid_input", "Check the highlighted fields and try again.", technical];
  const refuse = (issues) => (Object.keys(issues).length ? ["invalid_plan", "The plan breaks one or more rules.", issues] : null);
  if (["starts_on", "ends_on", "budget"].some((f) => body[f] === null)) return refuse({ brief: "The plan is incomplete or malformed (TypeError)." });
  const issues = {};
  for (const f of ["audience", "key_message", "tone"]) if (!brief[f].trim()) issues[f] = "Required.";
  if (brief.starts_on <= TODAY) issues.starts_on = "Start on a future date.";
  if (brief.ends_on < brief.starts_on) issues.ends_on = "End on or after the start date.";
  else if (brief.days > 91) issues.ends_on = "A campaign can run for at most 90 days.";
  let expected = brief.starts_on;
  brief.phases.forEach((phase, i) => {
    if (phase.starts_on !== expected || phase.ends_on < phase.starts_on) issues[`phases.${i}.starts_on`] = "Phases must follow each other without gaps.";
    expected = addDays(phase.ends_on, 1);
  });
  if (expected !== addDays(brief.ends_on, 1)) issues.phases = "Phases must end on the campaign's last day.";
  const sum = brief.phases.reduce((n, p) => n + p.allocation_minor, 0);
  if (sum !== brief.total_minor) issues["phases.allocation"] = `Phase allocations add up to ${sum}, not the planned ${brief.total_minor}.`;
  if (brief.hashtags.some((tag) => !/^#[\p{L}\p{N}_]{1,40}$/u.test(tag))) issues.hashtags = "Hashtags are one word each, up to 40 letters or digits.";
  return refuse(issues);
}

const fingerprintOf = (brief) => createHash("sha256").update(JSON.stringify(brief)).digest("hex");

function storeVersion(campaign, brief, source = "fixture") {
  const versions = state.plans.get(campaign.id);
  const version = {
    id: randomUUID(), version: versions.length + 1, source,
    fingerprint: fingerprintOf(brief),
    model: source === "fixture" ? "fixture-planner" : null, prompt_version: "plan-v1", created_by: "usr_stub",
    created_at: now(), brief, input_refs: { brand_version: campaign.brand_version },
  };
  versions.push(version);
  return version;
}

const latest = (campaign) => state.plans.get(campaign.id).at(-1);

function approve(campaign, version, decision = "approved", feedback = null) {
  const approval = {
    id: randomUUID(), gate: "g1", target_id: version.id, target_version: version.version, fingerprint: version.fingerprint,
    decision, feedback, decided_by: "usr_stub", role_at_decision: state.role, decided_at: now(), superseded_at: null,
    standing: decision === "approved",
  };
  state.decisions.get(campaign.id).push(approval);
  if (decision === "approved") campaign.stage = "creative_input";
  return approval;
}

function newJob(kind, extra) {
  const job = { id: randomUUID(), kind, status: "queued", attempt: 1, created_at: now(), finished_at: null, user_message: null, ...extra };
  state.jobs.set(job.id, job);
  return job;
}

function startDraft(campaign, start) {
  const fromStage = campaign.stage;
  campaign.stage = "planning";
  const job = newJob("plan.draft", { campaignId: campaign.id, start, fail: state.failNextPlan, fromStage });
  state.failNextPlan = false;
  return job;
}

// A job settles the first time it is read, so the screens see one "in progress" render first,
// unless a test holds it with POST /__stub/job {hold: true}.
function settle(job) {
  if (state.holdJobs) return;
  finish(job);
}

function finish(job) {
  if (job.finished_at) return;
  job.finished_at = now();
  if (job.kind === "plan.draft") {
    const campaign = state.campaigns.find((c) => c.id === job.campaignId);
    if (job.fail) {
      job.status = "failed";
      job.user_message = "The planner did not answer in time. No credit was used.";
      // As the worker's _give_up: a redraft asked for at review goes back to the last plan.
      campaign.stage = job.fromStage === "plan_review" && latest(campaign) ? "plan_review" : "brief";
      return;
    }
    storeVersion(campaign, draftBrief(job.start));
    campaign.stage = "plan_review";
    job.status = "succeeded";
  } else if (job.kind === "reference.retrieve") {
    const site = state.references.find((r) => r.id === job.referenceId);
    if (site && site.url.includes("unreachable")) {
      Object.assign(site, { status: "failed", failure_reason: "unreachable", failure_message: "The site could not be reached." });
      job.status = "failed";
    } else if (site) {
      Object.assign(site, { status: "ready", retrieved_at: now(), excerpt: "New season collections and offers." });
      job.status = "succeeded";
    }
  } else {
    job.status = "succeeded";
    job.onFinish?.(job);
  }
  events.emit("job.finished", job, job.status);
}

function occurrence(o) {
  const date = occurrenceDate(o);
  const end = o.end_date;
  const daysRemaining = daysBetween(TODAY, date);
  const status = daysRemaining > 0 ? "upcoming" : daysRemaining === 0 ? "today" : end && daysBetween(TODAY, end) >= 0 ? "ongoing" : "past";
  let timing = null;
  if (status === "upcoming" || status === "today") {
    const ideal = addDays(date, -o.lead_days);
    const compressed = ideal < TODAY;
    const start = compressed ? TODAY : ideal;
    timing = {
      suggested_start: start, ads_per_week: compressed ? 4 : 3, tone: o.tone, compressed,
      phases: [
        { on: start, label: "Now", focus: "Set the direction: approve a brief and choose a creative." },
        { on: addDays(date, -7), label: "7 days before", focus: "Introduce the collection. Three image ads per week." },
        { on: date, label: "On the day", focus: "Make the invitation clear." },
      ],
    };
  }
  return {
    occasion_id: o.id, custom: o.custom, key: o.key, name: o.name, kind: o.kind,
    source: state.overrides.has(o.id) ? "override" : o.source, occurrence: date.slice(0, 4), date, end_date: end,
    estimated_date: o.estimated_date, method: o.method, regions: o.regions, hashtags: o.hashtags, lead_days: o.lead_days,
    tone: o.tone, note: o.note, days_remaining: daysRemaining, status, adjustable: o.adjustable, timing,
  };
}

function references() {
  return { references: state.references, max_references: 3, can_edit: state.role !== "viewer" };
}

const isPublicUrl = (url) => /^https?:\/\/[^/]+\.[a-z]{2,}/i.test(url) && !/localhost|127\.0\.0\.1/.test(url);

// What the photo and ad stand-ins share with this one.
const creativeDeps = {
  err, idem, newJob, now,
  role: () => state.role,
  campaign: (id) => state.campaigns.find((c) => c.id === id),
  plan: (campaign) => latest(campaign),
  held: () => state.holdJobs,
  finish,
};

/** Handles one P2 request. Returns `{status, body}` or null when the route is not P2. */
/** Test control: which campaign read fails ("list", "detail", "plan" or "version"), and how slow they all are. */
function campaignReadTrouble(method, path) {
  const read = method === "GET" && path.match(/^\/v1\/campaigns(\/[^/]+(\/plans(\/\d+)?)?)?$/);
  if (!read) return null;
  const what = read[3] ? "version" : read[2] ? "plan" : read[1] ? "detail" : "list";
  return { fail: state.failing === what, delayMs: state.slowMs };
}

// As api/errors.py and guards.py word them.
const WRITE_REFUSALS = {
  no_capacity: [409, "Your plan has no free slot for this. Free one or change plan."],
  insufficient_credits: [402, "There are not enough credits for this. Add credits to continue."],
  forbidden: [403, "Your role does not allow this."],
  internal_error: [500, "Something went wrong."],
  idempotency_in_progress: [409, "The same request is still being processed."],
};

/** A campaign create, plan or update request that a test asked to go wrong, or null. */
function troubledWrite(method, path, query, body, headers, ctx) {
  const what = {
    "POST /v1/campaigns": "create",
    "POST /v1/campaigns/:id/plans": "plan",
    "PATCH /v1/campaigns/:id": "update",
    "PATCH /v1/campaigns/:id/plans/:version": "edit",
    "POST /v1/campaigns/:id/decisions": "decide",
  }[`${method} ${path.replace(/^(\/v1\/campaigns\/)[^/]+/, "$1:id").replace(/\/plans\/\d+$/, "/plans/:version")}`];
  if (!what) return null;
  if (what === "create") state.createKeys.push(headers["idempotency-key"]);
  if (what === "decide") state.decideKeys.push(headers["idempotency-key"]);
  const how = state.nextWrite[what];
  state.nextWrite[what] = null;
  if (!how) return null;
  if (how === "lost") return { ...answer(method, path, query, body, headers, ctx), drop: true };
  const refusal = () => err(WRITE_REFUSALS[how][0], how, WRITE_REFUSALS[how][1]);
  // Only a definite refusal is stored as the key's answer.
  return ["idempotency_in_progress", "forbidden", "internal_error"].includes(how) ? refusal() : idem(headers, body, refusal);
}

export function routeP2(method, path, query, body, headers, ctx) {
  const troubled = troubledWrite(method, path, query, body, headers, ctx);
  if (troubled) return troubled;
  if (state.failing === "occasions" && method === "GET" && path === "/v1/occasions") return err(500, "internal_error", "Something went wrong.");
  const trouble = campaignReadTrouble(method, path);
  if (trouble) {
    const result = trouble.fail ? err(500, "internal_error", "Something went wrong.") : answer(method, path, query, body, headers, ctx);
    return { ...result, delayMs: trouble.delayMs };
  }
  return answer(method, path, query, body, headers, ctx);
}

function answer(method, path, query, body, headers, ctx) {
  const viewer = state.role === "viewer";
  const write = method !== "GET";
  if (write && viewer && path.startsWith("/v1/") && path !== "/v1/notifications") return err(403, "forbidden", "Your role does not allow this.");
  let match;

  if ((match = path.match(/^\/v1\/jobs\/([^/]+)$/)) && method === "GET") {
    const job = state.jobs.get(match[1]);
    if (!job) return err(404, "not_found", "That job is not available.");
    state.jobReads += 1;
    settle(job);
    const { id, kind, status, attempt, created_at, finished_at, user_message } = job;
    return { status: 200, body: { id, kind, status, attempt, description: kind === "plan.draft" ? "Drafting the campaign plan" : "Reading a competitor website", user_message, created_at, finished_at } };
  }

  // Competitor references (FR-021–023)
  if (path === "/v1/brand/references" && method === "GET") return { status: 200, body: references() };
  if (path === "/v1/brand/references" && method === "PUT") {
    const urls = body.urls ?? [];
    if (urls.length > 3) return err(409, "too_many", "A brand can keep up to three competitor references.");
    const bad = urls.findIndex((url) => !isPublicUrl(url));
    if (bad >= 0) return err(422, "invalid_url", "Enter a public website address.", { field_errors: { [`urls.${bad}`]: "Enter a public website address." } });
    state.references = urls.map((url, position) => {
      const existing = state.references.find((r) => r.url === url);
      if (existing) return { ...existing, position };
      const site = { id: randomUUID(), url, position, status: "pending", failure_reason: null, failure_message: null, retrieved_at: null, job_id: null, excerpt: null };
      site.job_id = newJob("reference.retrieve", { referenceId: site.id }).id;
      return site;
    });
    return { status: 200, body: references() };
  }
  if ((match = path.match(/^\/v1\/brand\/references\/([^/]+)\/retry$/)) && method === "POST") {
    const site = state.references.find((r) => r.id === match[1]);
    if (!site) return err(404, "not_found", "That reference is not available.");
    if (site.status !== "failed") return err(409, "not_retryable", "Only a reference that could not be read can be retried.");
    Object.assign(site, { status: "pending", failure_reason: null, failure_message: null });
    site.job_id = newJob("reference.retrieve", { referenceId: site.id }).id;
    return { status: 200, body: site };
  }

  const creative = routeModels(method, path, query, body, headers, creativeDeps) ?? routeContent(method, path, query, body, headers, creativeDeps);
  if (creative) return loseAnswer(write) ? { ...creative, drop: true } : creative;

  // Campaigns (FR-024, FR-030, FR-032, FR-092–095)
  if (path === "/v1/campaigns/prefill" && method === "GET") {
    const last = [...state.campaigns].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
    return { status: 200, body: {
      name: null, objective: last?.objective ?? null, product_name: last?.product_name ?? null,
      product_description: last?.product_description ?? null, presentation_mode: last?.presentation_mode ?? "on_model",
      sources: last ? { objective: "history", product_name: "history", presentation_mode: "history" } : { presentation_mode: "brand" },
      based_on_campaign_id: last?.id ?? null, brand_complete: ctx.brandComplete(),
    } };
  }
  if (path === "/v1/campaigns" && method === "GET") {
    const rows = state.campaigns.filter((c) => !query.get("status") || c.status === query.get("status"));
    rows.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    const from = Number(query.get("cursor") ?? 0);
    const to = from + Number(query.get("limit") ?? 50);
    return { status: 200, body: { campaigns: rows.slice(from, to).map(summary), next_cursor: to < rows.length ? String(to) : null } };
  }
  if (path === "/v1/campaigns" && method === "POST") return idem(headers, body, () => {
    if (!ctx.brandComplete()) return err(409, "brand_incomplete", "Complete the brand profile before creating a campaign.");
    const missing = ["name", "objective", "product_name", "presentation_mode"].filter((f) => !body[f]);
    if (missing.length) return err(422, "required", "These fields cannot be empty.", { field_errors: Object.fromEntries(missing.map((f) => [f, "String should have at least 1 character"])) });
    const campaign = newCampaign({ name: body.name, objective: body.objective, product_name: body.product_name, product_description: body.product_description ?? null, presentation_mode: body.presentation_mode });
    return { status: 201, body: detail(campaign) };
  });
  if ((match = path.match(/^\/v1\/campaigns\/([^/]+)(\/.*)?$/))) {
    const campaign = state.campaigns.find((c) => c.id === match[1]);
    if (!campaign) return err(404, "not_found", "This campaign was not found.");
    const rest = match[2] ?? "";
    syncContent(campaign, creativeDeps);
    if (rest === "" && method === "GET") return { status: 200, body: detail(campaign) };
    if (rest === "" && method === "PATCH") {
      if (body.expected_revision !== campaign.revision) return err(409, "stale_revision", "The campaign changed since you loaded it. Reload and try again.", { current_revision: campaign.revision });
      const changed = EDITABLE.filter((f) => f in body && (body[f] ?? null) !== (campaign[f] ?? null));
      if (changed.some((f) => !editable(campaign).includes(f))) return err(409, "not_editable", "This campaign's status does not allow changing these fields.");
      const material = changed.some((f) => MATERIAL.includes(f));
      if (material && campaign.stage === "planning") return err(409, "plan_in_progress", "A plan is being drafted. Change these fields when it is ready.");
      for (const f of changed) campaign[f] = body[f];
      if (changed.length) {
        campaign.revision += 1;
        campaign.updated_at = now();
        campaign.updated_by = "usr_stub";
      }
      if (changed.some((f) => WISHES.includes(f))) campaign.wishes_saved_at = now();
      if (material && ["plan_review", "creative_input", "content_review", "content_approved"].includes(campaign.stage)) {
        for (const d of state.decisions.get(campaign.id)) if (d.standing) Object.assign(d, { standing: false, superseded_at: now() });
        campaign.stage = "brief";
      }
      return { status: 200, body: detail(campaign) };
    }
    if ((rest === "" && method === "DELETE") || (rest === "/deletion" && method === "GET")) {
      if (state.role === "viewer") return err(403, "forbidden", "Your role does not allow this.");
      const blocked_by = !["draft", "review", "completed"].includes(campaign.status) ? "campaign_live" : ["planning", "generating"].includes(campaign.stage) ? "work_in_progress" : null;
      const used = campaign.status !== "completed" && state.plans.get(campaign.id).some((version) => version.source === "fixture");
      const counts_until = used ? "2027-01-15T07:00:00Z" : null;
      if (method === "GET") return { status: 200, body: { blocked_by, counts_until, revision: campaign.revision } };
      if (Number(query.get("expected_revision")) !== campaign.revision) return err(409, "stale_revision", "The campaign changed since you loaded it. Reload and try again.");
      if (blocked_by) return err(409, blocked_by, "This campaign cannot be deleted now.");
      state.campaigns = state.campaigns.filter((each) => each !== campaign);
      return { status: 200, body: { counts_until } };
    }
    if (rest === "/plans" && method === "POST") return idem(headers, body, () => {
      state.planStarts.push(body);
      if (campaign.stage === "planning") return err(409, "plan_in_progress", "A plan is already being drafted for this campaign.");
      if (campaign.stage !== "brief") return err(409, "not_plannable", "This campaign's stage does not allow a new plan.");
      const job = startDraft(campaign, body);
      return { status: 202, body: { job_id: job.id, stage: "planning" } };
    });
    if (rest === "/plans" && method === "GET") {
      const versions = state.plans.get(campaign.id).map((v) => ({ id: v.id, version: v.version, source: v.source, fingerprint: v.fingerprint, model: v.model, prompt_version: v.prompt_version, created_by: v.created_by, created_at: v.created_at })).reverse();
      return { status: 200, body: { versions, decisions: [...state.decisions.get(campaign.id)].reverse() } };
    }
    if ((match = rest.match(/^\/plans\/(\d+)$/))) {
      const version = state.plans.get(campaign.id).find((v) => v.version === Number(match[1]));
      if (!version) return err(404, "not_found", "This campaign was not found.");
      if (method === "GET") return { status: 200, body: version };
      if (method === "PATCH") {
        if (campaign.stage !== "plan_review") return err(409, "not_reviewable", "The plan can be changed only while it waits for review.");
        if (version !== latest(campaign)) return err(409, "stale_version", "The plan changed since you loaded it. Reload and review it again.");
        const brief = { ...version.brief };
        for (const f of ["audience", "key_message", "tone", "starts_on", "ends_on", "budget", "phases", "hashtags"]) if (body[f] != null) brief[f] = body[f];
        brief.days = spanDays(brief.starts_on, brief.ends_on);
        brief.total_minor = totalOf(brief.budget, brief.days);
        const issues = planIssues(body, brief);
        if (issues) return err(422, issues[0], issues[1], { field_errors: issues[2] });
        // As the API: an unchanged result is the current version, not a new one.
        if (fingerprintOf(brief) === version.fingerprint) return { status: 200, body: version };
        return { status: 200, body: storeVersion(campaign, brief, "edited") };
      }
    }
    if (rest === "/decisions" && method === "POST") return idem(headers, body, () => {
      if (campaign.stage !== "plan_review") return err(409, "not_reviewable", "The plan can be changed only while it waits for review.");
      const current = latest(campaign);
      if (body.target_version !== current.version || body.fingerprint !== current.fingerprint) return err(409, "stale_version", "The plan changed since you loaded it. Reload and review it again.");
      const approval = approve(campaign, current, body.decision, body.feedback ?? null);
      const job = body.decision === "rejected" ? startDraft(campaign, {}) : newJob("plan.resume", {});
      return { status: 202, body: { approval, job_id: job.id, stage: campaign.stage } };
    });
    return err(404, "not_found", "Not found.");
  }

  // Business settings and occasions (FR-033–038)
  if (path === "/v1/business" && method === "GET") return { status: 200, body: { ...state.settings, local_date: TODAY } };
  if (path === "/v1/business" && method === "PATCH") {
    if (state.role !== "owner") return err(403, "forbidden", "Your role does not allow this.");
    if (body.expected_revision !== state.settings.revision) return err(409, "stale_revision", "The settings changed since you loaded them. Reload and try again.");
    if (body.timezone && !/^[A-Za-z]+\/[A-Za-z_]+$/.test(body.timezone)) return err(422, "invalid_timezone", "Choose a timezone from the list, such as Asia/Karachi.", { field_errors: { timezone: "Choose a timezone from the list, such as Asia/Karachi." } });
    Object.assign(state.settings, { region: body.region ?? state.settings.region, timezone: body.timezone ?? state.settings.timezone, revision: state.settings.revision + 1 });
    return { status: 200, body: { ...state.settings, local_date: TODAY } };
  }
  if (path === "/v1/occasions" && method === "GET") {
    const region = query.get("region") ?? state.settings.region;
    const start = query.get("from") ?? TODAY;
    const end = query.get("to") ?? addDays(TODAY, 365);
    const rows = state.occasions
      .filter((o) => o.custom ? !o.region || o.region === region : o.regions.includes(region))
      .map(occurrence)
      .filter((o) => (o.end_date ?? o.date) >= start && o.date <= end)
      .sort((a, b) => a.date.localeCompare(b.date));
    return { status: 200, body: { region, timezone: state.settings.timezone, today: TODAY, window_start: start, window_end: end, occasions: rows } };
  }
  if (path === "/v1/occasions" && method === "POST") return idem(headers, body, () => {
    if (!body.name?.trim()) return err(422, "required", "These fields cannot be empty.", { field_errors: { name: "This field is required." } });
    if (body.ends_on && body.ends_on < body.starts_on) return err(422, "invalid_window", "Choose an end date on or after the start, at most 400 days later.", { field_errors: { ends_on: "The window is not valid." } });
    const o = { id: randomUUID(), custom: true, key: null, name: body.name, source: "custom", kind: "custom", date: body.starts_on,
      end_date: body.ends_on ?? null, estimated_date: null, method: null, regions: [], region: body.region ?? null,
      hashtags: body.hashtags ?? [], lead_days: body.lead_days ?? 14, tone: "Warm and considered", note: body.note ?? null, adjustable: false };
    state.occasions.push(o);
    return { status: 201, body: occurrence(o) };
  });
  if ((match = path.match(/^\/v1\/occasions\/([^/]+)(\/override)?$/))) {
    const o = state.occasions.find((x) => x.id === match[1]);
    if (!o) return err(404, "not_found", "That occasion is not available.");
    if (!match[2] && method === "DELETE") {
      if (!o.custom) return err(409, "not_adjustable", "Only estimated or listed dates can be adjusted.");
      state.occasions = state.occasions.filter((x) => x !== o);
      return { status: 204, body: null };
    }
    if (match[2] && method === "PUT") {
      if (!o.adjustable) return err(409, "not_adjustable", "Only estimated or listed dates can be adjusted.");
      if (Math.abs(daysBetween(o.estimated_date, body.date)) > 3) return err(422, "override_out_of_range", "A planning date can move at most 3 days from the estimate.", { field_errors: { date: "A planning date can move at most 3 days from the estimate." } });
      state.overrides.set(o.id, body.date);
      return { status: 200, body: { occasion_id: o.id, occurrence: body.occurrence, date: body.date, estimated_date: o.estimated_date } };
    }
    if (match[2] && method === "DELETE") {
      state.overrides.delete(o.id);
      return { status: 204, body: null };
    }
  }
  return null;
}

/** Test controls. Returns `{status, body}` or null. */
export function controlP2(method, path, body, query) {
  if (method === "POST" && path === "/__stub/p2-reset") {
    resetP2(body);
    return { status: 200, body: { ok: true } };
  }
  if (method === "POST" && path === "/__stub/next-write") {
    Object.assign(state.nextWrite, body);
    return { status: 200, body: { ok: true } };
  }
  if (method === "POST" && path === "/__stub/campaign-trouble") {
    state.failing = body.fail ?? null;
    state.slowMs = body.slowMs ?? 0;
    return { status: 200, body: { ok: true } };
  }
  if (method === "POST" && path === "/__stub/long-plan") {
    // The most a plan may hold: six phases, 90 days, every text at its limit.
    const campaign = state.campaigns.find((c) => c.id === body.campaignId);
    const fill = (text, length) => text.repeat(Math.ceil(length / text.length)).slice(0, length).trim();
    const brief = structuredClone(latest(campaign).brief);
    const total = 1_000_000_000_000;
    Object.assign(brief, {
      audience: fill("Women who shop for formal wear in large cities. ", 500), key_message: fill("Embroidered by hand for the season of weddings. ", 300),
      tone: fill("Elegant and warm, never loud. ", 120), ends_on: addDays(brief.starts_on, 89), days: 90, total_minor: total,
      budget: { ...brief.budget, kind: "lifetime", amount_minor: total },
      hashtags: Array.from({ length: 10 }, (_, i) => `#${"Handembroideredweddingseasoncollection".slice(0, 38)}${i}`),
      phases: Array.from({ length: 6 }, (_, i) => ({
        name: fill("Introduce the embroidered wedding collection to new people ", 60), focus: fill("Close views of the embroidery. ", 300), ads_per_week: 14,
        starts_on: addDays(brief.starts_on, i * 15), ends_on: addDays(brief.starts_on, i * 15 + 14), allocation_minor: i ? 166_666_666_600 : 166_666_667_000,
      })),
    });
    storeVersion(campaign, brief, "fixture");
    return { status: 200, body: { version: latest(campaign).version } };
  }
  if (method === "POST" && path === "/__stub/uneven-plan") {
    // Allocations a model may draft: not whole currency units, same total.
    const campaign = state.campaigns.find((c) => c.id === body.campaignId);
    const brief = structuredClone(latest(campaign).brief);
    const [a, b] = [brief.phases[0].allocation_minor + 50, brief.phases[1].allocation_minor - 50];
    brief.phases[0].allocation_minor = a; brief.phases[1].allocation_minor = b;
    storeVersion(campaign, brief, "fixture");
    return { status: 200, body: { version: latest(campaign).version } };
  }
  if (method === "POST" && path === "/__stub/job") {
    // The newest unfinished job: {hold} keeps it unfinished when read, {status} moves it, {finish} ends it.
    if (body.hold !== undefined) state.holdJobs = body.hold;
    const job = [...state.jobs.values()].filter((each) => !each.finished_at).at(-1);
    if (job && body.status) {
      job.status = body.status;
      events.emit(body.status === "retrying" ? "job.retrying" : "job.started", job);
    }
    if (job && body.finish) finish(job);
    return { status: 200, body: { id: job?.id ?? null } };
  }
  if (method === "POST" && path === "/__stub/events") {
    events.control(body);
    return { status: 200, body: { ok: true } };
  }
  if (method === "GET" && path === "/__stub/events") return { status: 200, body: { ...events.view(), jobReads: state.jobReads } };
  if (method === "POST" && path === "/__stub/fail-next-plan") {
    state.failNextPlan = true;
    return { status: 200, body: { ok: true } };
  }
  if (method === "POST" && path === "/__stub/edit-plan-elsewhere") {
    const campaign = state.campaigns.find((c) => c.id === body.campaignId);
    storeVersion(campaign, { ...latest(campaign).brief, tone: "Bold and bright" }, "edited");
    return { status: 200, body: { version: latest(campaign).version } };
  }
  const creative = controlModels(method, path, body, creativeDeps) ?? controlContent(method, path, body, query, creativeDeps);
  if (creative) return creative;
  if (method === "GET" && path === "/__stub/keys") return { status: 200, body: { keys: state.sentKeys } };
  if (method === "GET" && path === "/__stub/campaigns") {
    return { status: 200, body: { count: state.campaigns.length, campaigns: state.campaigns.map(summary), planStarts: state.planStarts, createKeys: state.createKeys, decideKeys: state.decideKeys } };
  }
  return null;
}
