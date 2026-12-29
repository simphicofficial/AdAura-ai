// In-memory ads for one campaign: sets of pictures and texts, the studio actions, reviews, the
// selection and G2 (FR-041 to FR-077). Each rule mirrors api/adaura/api/routes/{generations,studio,
// reviews}.py; the API's own tests cover the real rules. Work ends on the second read after it began,
// unless a test holds it with POST /__stub/job {hold: true}.
import { createHash, randomUUID } from "node:crypto";
import { inputOf, storePicture } from "./stub-assets.mjs";
import { acceptedFitting, holdFor, quoteOf, seedCampaign, settleHold, takeFailure, wallet } from "./stub-models.mjs";

const TREATMENTS = ["lifestyle", "studio", "promotional"];
const SAMPLES = ["editorial", "studio", "flatlay", "model"];
const CTAS = { sales: ["SHOP_NOW", "ORDER_NOW", "GET_OFFER"], traffic: ["LEARN_MORE", "SHOP_NOW"], awareness: ["LEARN_MORE"], engagement: ["LEARN_MORE", "SIGN_UP"] };
const CTA_TEXT = { SHOP_NOW: "Shop Now", LEARN_MORE: "Learn More", ORDER_NOW: "Order Now", GET_OFFER: "Get Offer", SIGN_UP: "Sign Up" };
const TEXTS = {
  roman_urdu: [
    ["Har lamha, kuch khaas.", "Narm chiffon, bareek karhai aur emerald ka haseen rang. Nayi collection ab dastiyab hai.", "Chiffon suit, ready to ship"],
    ["Rang jo yaad rahe.", "Shaadi ki shaam ke liye emerald chiffon, halki aur khoobsurat.", "Nayi winter collection"],
    ["Saadgi mein shaan.", "Haath ki karhai, narm kapra, aur aap ka andaaz.", "Haath ki karhai"],
  ],
  urdu: [
    ["ہر لمحہ، کچھ خاص", "نرم شفون، باریک کڑھائی اور زمرد کا حسین رنگ۔ نئی کلیکشن اب دستیاب ہے۔", "شفون سوٹ"],
    ["رنگ جو یاد رہے", "شادی کی شام کے لیے ہلکا اور خوبصورت شفون۔", "نئی کلیکشن"],
    ["سادگی میں شان", "ہاتھ کی کڑھائی، نرم کپڑا اور آپ کا انداز۔", "ہاتھ کی کڑھائی"],
  ],
};
const REWRITES = { roman_urdu: ["Nayi shaam, naya andaaz.", "Emerald chiffon jo har nazar ko rok le.", "Dekhiye nayi collection"], urdu: ["نئی شام، نیا انداز", "زمرد شفون جو ہر نظر کو روک لے۔", "نئی کلیکشن دیکھیں"] };
const REFUSED = {
  generation_in_progress: [409, "Content is already being generated for this campaign."], set_stale: [409, "The campaign changed after this was generated. Generate a new set."],
  item_not_ready: [409, "This item has nothing to change yet."], item_in_progress: [409, "This is still being worked on. Try again when it is done."],
  stale_version: [409, "This changed since you loaded it. Reload and try again."], invalid_overlay: [422, "Use plain words without links for the text on the picture."],
  invalid_instruction: [422, "Write the change in 3 to 300 characters, without links."], invalid_edit: [422, "The text does not fit Facebook Feed. Check the findings."],
  nothing_to_change: [409, "That is what the item already shows."], crop_not_possible: [409, "This picture is too small to crop to that shape."],
  already_current: [409, "The item already shows that version."], already_decided: [409, "This recommendation was already accepted or rejected."],
  stale_revision: [409, "This changed since you loaded it. Reload and try again."], plan_not_approved: [409, "Approve the campaign plan before generating content."],
  inputs_missing: [409, "Add product images and choose the main one first."], fitting_required: [409, "Accept a fitting of the product on the model first."],
  nothing_missing: [409, "Everything in this set was delivered."], not_found: [404, "That item is not available."], already_reviewed: [409, "This version already has its review."],
  invalid_request: [422, "Check the values sent with this request."],
};
const LINK = /https?:|www\.|\.com\b/i;

let desks;
let language;
export function resetContent() {
  desks = new Map();
  language = "roman_urdu";
}

const deskOf = (campaign) => {
  if (!desks.has(campaign.id)) desks.set(campaign.id, { sets: [], choice: { id: null, visual: null, copy: null, revision: 0 }, decisions: [] });
  return desks.get(campaign.id);
};

const setQuote = (visuals, copy = true) => {
  const credits = visuals * 2;
  const available = wallet.credits - wallet.held;
  return {
    target_visuals: visuals, credits, available, affordable: available >= credits, max_affordable_target: [5, 4, 3].find((n) => n * 2 <= available) ?? 0, quote_token: `q${wallet.rateVersion}-${visuals}`,
    lines: [{ operation: "creative.visual", units: visuals, unit_credits: 2, credits, rate_version: wallet.rateVersion }, ...(copy ? [{ operation: "creative.copy_set", units: 1, unit_credits: 0, credits: 0, rate_version: wallet.rateVersion }] : [])],
  };
};

const shown = (item) => item?.versions.at(item.shown) ?? null;
const inputsOf = (campaign, deps) => JSON.stringify([deps.plan(campaign)?.id, inputOf(campaign.id).primary_asset_id, campaign.presentation_mode === "on_model" ? acceptedFitting(campaign)?.id : null]);

function fingerprint(campaign, desk, deps) {
  const [visual, copy] = [shown(desk.choice.visual), shown(desk.choice.copy)];
  const parts = [visual, copy, visual?.review?.status === "reviewed" && visual.review, copy?.review?.status === "reviewed" && copy.review, deps.plan(campaign)];
  return parts.every(Boolean) ? createHash("sha256").update([...parts.map((part) => part.id), desk.choice.link].join()).digest("hex") : null;
}

/** What the database's triggers do: stale sets leave the selection, a changed selection withdraws G2, the stage follows. */
export function syncContent(campaign, deps) {
  const desk = deskOf(campaign);
  if (["brief", "planning", "plan_review"].includes(campaign.stage) || (!desk.sets.length && campaign.stage === "creative_input")) return desk;
  const inputs = inputsOf(campaign, deps);
  for (const set of desk.sets) {
    if (set.inputs === inputs || set.status === "running" || set.status === "stale") continue;
    set.status = "stale";
    for (const side of ["visual", "copy"]) if (set.items.includes(desk.choice[side])) Object.assign(desk.choice, { [side]: null, revision: desk.choice.revision + 1 });
  }
  const print = fingerprint(campaign, desk, deps);
  for (const each of desk.decisions) if (each.standing && each.fingerprint !== print) Object.assign(each, { standing: false, superseded_at: deps.now() });
  const reviewable = desk.sets.some((set) => ["complete", "partial"].includes(set.status) && ["visual", "copy"].every((kind) => set.items.some((item) => item.kind === kind && item.status === "ready")));
  campaign.stage = desk.sets.some((set) => set.status === "running") ? "generating" : desk.decisions.some((each) => each.standing) ? "content_approved" : reviewable ? "content_review" : "creative_input";
  return desk;
}

function addVersion(desk, item, fields) {
  const version = { id: randomUUID(), number: item.versions.length + 1, at: new Date().toISOString(), by: "usr_stub", overlays: [], crop: null, aspect: "4:5", asset: null, copy: null, source: null, review: { id: randomUUID(), status: "pending", reads: 0, decision: null }, ...fields };
  // A drawn picture keeps the clean one it was drawn from.
  const clean = (version.overlays.length || version.crop) && item.versions.findLast((each) => each.source === version.source && !each.overlays.length && !each.crop);
  version.parent = clean ? clean.id : null;
  item.versions.push(version);
  Object.assign(item, { shown: item.versions.length - 1, status: "ready", failure: null, revision: item.revision + 1 });
  if (desk.choice.visual === item || desk.choice.copy === item) desk.choice.revision += 1;
  return version;
}
const picture = (sample, overlays = [], crop = null) => ({ asset: storePicture(sample, "generated", { overlays, square: crop?.aspect === "1:1", focus: crop?.y ?? 0.5 }), source: sample, overlays, crop, aspect: crop?.aspect ?? "4:5" });
const words = (row, campaign, tone) => ({ headline: row[0], primary_text: row[1], description: row[2], hashtags: ["#NewCollection"], cta: CTAS[campaign.objective][0], language, tone });

function deliver(campaign, desk, set) {
  const failing = takeFailure("picture");
  const all = takeFailure("set");
  const waiting = set.items.filter((item) => item.status === "pending");
  for (const item of waiting) {
    if (all || (failing && item === waiting.filter((each) => each.kind === "visual").at(-1))) Object.assign(item, { status: "failed", failure: "The result was too close to another image." });
    else if (item.kind === "visual") addVersion(desk, item, { origin: "generated", ...picture(SAMPLES[(item.slot - 1) % SAMPLES.length]) });
    else addVersion(desk, item, { origin: "generated", copy: words(TEXTS[language][item.slot - 1], campaign, set.tones[(item.slot - 1) % set.tones.length] ?? "elegant") });
    if (item.kind === "visual") settleHold(2, item.status === "ready");
  }
  const ready = set.items.filter((item) => item.status === "ready").length;
  Object.assign(set, { status: ready === 0 ? "failed" : ready < set.items.length ? "partial" : "complete", failure: ready === 0 ? "The image model declined this request." : null, revision: set.revision + 1 });
}

function startSet(campaign, desk, body, deps) {
  const set = {
    id: randomUUID(), status: "running", inputs: inputsOf(campaign, deps), target: body.target_visuals ?? 4, tones: body.tones ?? [], scene: body.scene ?? null, revision: 1, at: deps.now(), failure: null,
    items: [
      ...Array.from({ length: body.target_visuals ?? 4 }, (_, i) => ({ id: randomUUID(), kind: "visual", slot: i + 1, treatment: TREATMENTS[i % 3], status: "pending", versions: [], shown: -1, revision: 1, op: null, failure: null })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: randomUUID(), kind: "copy", slot: i + 1, treatment: null, status: "pending", versions: [], shown: -1, revision: 1, op: null, failure: null })),
    ],
  };
  set.job = deps.newJob("creative.generate_set", { onFinish: () => deliver(campaign, desk, set) });
  desk.sets.unshift(set);
  return set;
}

/** Work that was read once ends on the next read, so that a screen shows it in progress first. */
function tick(desk, deps) {
  if (deps.held()) return;
  for (const set of desk.sets) {
    for (const job of [set.job, ...set.items.map((item) => item.op?.job)]) {
      if (!job || job.finished_at) continue;
      if (job.seen) deps.finish(job);
      job.seen = true;
    }
    for (const item of set.items) {
      const review = shown(item)?.review;
      if (review?.status !== "pending" || review.reads++ < 1) continue;
      finishReview(item, review);
    }
  }
}

function finishReview(item, review) {
  const visual = item.kind === "visual";
  if (takeFailure("review")) return Object.assign(review, { status: "review_failed", failure: "The reviewer did not answer. Try again later." });
  Object.assign(review, {
    status: "reviewed", score: visual ? 9 - ((item.slot - 1) % 3) : 8,
    explanation: visual ? "The garment is sharp and the setting suits your warm, elegant voice." : "The message is clear and follows your brand voice.",
    recommendation: visual ? { kind: "instruct", text: "Lift the shadows on the dupatta so the embroidery shows at small sizes.", operation: "creative.item_edit" } : { kind: "rewrite", text: "Name the fabric in the headline.", operation: "creative.copy_regenerate" },
    brand: { language: "match", tone: "match", ...(visual ? { visual_style: "match" } : {}) },
    channel: { suitability: { suitable: true, note: "Reads well on a phone." }, compatibility: { status: "compatible", findings: [], overlay_coverage: 0 } },
    flags: visual ? [] : [{ rule: "misleading_claims", element: "description", concern: "The ad says it is ready to ship. Make sure that is true for every order.", source: "reviewer" }],
  });
}

const versionView = (v) => ({
  id: v.id, number: v.number, origin: v.origin, parent_version_id: v.parent, asset_id: v.asset, width: v.asset ? 1080 : null, height: v.asset ? (v.aspect === "1:1" ? 1080 : 1350) : null, aspect: v.asset ? v.aspect : null,
  copy_text: v.copy, overlays: v.overlays, crop: v.crop && { aspect: v.crop.aspect, focus_x: v.crop.x, focus_y: v.crop.y }, derivative: Boolean(v.overlays.length || v.crop), overlay_coverage_high: v.overlays.length > 2,
  model: null, prompt_version: null, format_check: { profile: "facebook_feed.v1", outcome: "passed", findings: [] }, created_by: v.by, created_at: v.at,
});
const willDrop = (v) => [...(v?.overlays.length ? ["overlay"] : []), ...(v?.crop ? ["crop"] : [])];
const opView = (op) => op && { id: op.id, action: op.action, status: op.status, failure_code: op.failure ? "not_changed" : null, failure_message: op.failure, job_id: op.job.id, created_at: op.at, finished_at: op.job.finished_at };
const itemView = (desk) => (item) => {
  const v = shown(item);
  return {
    id: item.id, kind: item.kind, slot: item.slot, treatment: item.treatment, status: item.status, failure_code: item.failure ? "not_distinct" : null, failure_message: item.failure, revision: item.revision,
    version: v && versionView(v), will_drop: v?.asset ? willDrop(v) : [], operation: opView(item.op), review: v && { id: v.review.id, status: v.review.status, score: v.review.score ?? null }, selected: desk.choice.visual === item || desk.choice.copy === item,
  };
};
const summary = (campaign, set) => ({
  id: set.id, campaign_id: campaign.id, status: set.status, target_visuals: set.target, visuals_ready: set.items.filter((i) => i.kind === "visual" && i.status === "ready").length, copy_ready: set.items.filter((i) => i.kind === "copy" && i.status === "ready").length,
  tones: set.tones, language, scene: set.scene, current: set.status !== "stale", failure_code: set.failure ? "model_refused" : null, failure_message: set.failure, job_id: set.job.id, revision: set.revision, created_at: set.at, updated_at: set.at,
});
function detail(campaign, desk, set, role) {
  const missing = set.items.filter((item) => item.status === "failed");
  const pictures = missing.filter((item) => item.kind === "visual");
  return {
    ...summary(campaign, set), items: set.items.map(itemView(desk)), missing_visual_slots: pictures.map((item) => item.slot), missing_copy: missing.length > pictures.length,
    retry_quote: missing.length && ["partial", "failed"].includes(set.status) ? setQuote(pictures.length) : null, can_edit: role !== "viewer" && set.status !== "stale",
  };
}

const reviewView = (campaign, v, deps) => ({
  id: v.review.id, version_id: v.id, number: 1, status: v.review.status, reused: false, score: v.review.score ?? null, explanation: v.review.explanation ?? null,
  recommendation: v.review.recommendation ? { ...v.review.recommendation, decision: v.review.decision } : null, criteria: null, brand_findings: v.review.brand ?? null, channel_findings: v.review.channel ?? null, policy_flags: v.review.flags ?? [],
  policy_checklist: "meta_policy.v1", policy_label: "AdAura advice, not Meta's review decision", plan_version_id: deps.plan(campaign).id, brand_version: 1, failure_code: v.review.failure ? "model_unavailable" : null, failure_message: v.review.failure ?? null, retry_at: null, created_at: v.at, finished_at: null,
});

/** The selected picture, or the main product photo before one is selected (FR-092). */
export const shownPicture = (campaign) => shown(deskOf(campaign).choice.visual)?.asset ?? inputOf(campaign.id).primary_asset_id ?? null;

function selectionView(campaign, desk, deps) {
  const blockers = campaign.stage === "generating" ? ["generation_in_progress"] : [];
  const side = (name) => {
    const item = desk.choice[name];
    const v = shown(item);
    if (!v) blockers.push(`no_${name}`);
    else {
      if (item.op?.status === "running") blockers.push(`${name}_in_progress`);
      if (v.review.status !== "reviewed") blockers.push(`${name}_${v.review.status === "review_failed" ? "review_failed" : "review_pending"}`);
    }
    return { item_id: item?.id ?? null, version_id: v?.id ?? null, review_id: v?.review.id ?? null, review_status: v?.review.status ?? null, score: v?.review.score ?? null };
  };
  const [visual, copy_text] = [side("visual"), side("copy")];
  return {
    campaign_id: campaign.id, id: desk.choice.id, revision: desk.choice.revision, visual, copy_text, destination_url: desk.choice.link ?? null, stage: campaign.stage, fingerprint: fingerprint(campaign, desk, deps), blockers, approved: campaign.stage === "content_approved",
    ready_for_approval: blockers.length === 0 && campaign.stage === "content_review", prioritized_review_id: visual.review_id, decisions: [...desk.decisions].reverse(),
  };
}

function checkCopy(copy, campaign) {
  const findings = [];
  for (const [field, max] of [["primary_text", 125], ["headline", 40], ["description", 30]]) {
    if (!copy[field].trim()) findings.push({ field, code: "empty" });
    else if ([...copy[field]].length > max) findings.push({ field, code: "too_long" });
    if (LINK.test(copy[field])) findings.push({ field, code: "link" });
  }
  if (copy.hashtags.length > 5) findings.push({ field: "hashtags", code: "too_many" });
  if (copy.hashtags.some((tag) => !/^#[\p{L}\p{M}\p{N}_]{1,29}$/u.test(tag))) findings.push({ field: "hashtags", code: "invalid" });
  if (!CTAS[campaign.objective].includes(copy.cta)) findings.push({ field: "cta", code: "not_allowed" });
  const arabic = /[\u0600-\u06ff]/.test(copy.primary_text + copy.headline + copy.description);
  if (arabic !== (copy.language === "urdu")) findings.push({ field: "language", code: "wrong_script" });
  return findings;
}

export function routeContent(method, path, query, body, headers, deps) {
  const route = path.match(/^\/v1\/campaigns\/([^/]+)\/(generations|reviews|selection|decisions)(?:\/(.*))?$/);
  const campaign = route && deps.campaign(route[1]);
  if (!campaign || (route[2] === "decisions" && body?.gate !== "g2")) return null;
  const { err, idem } = deps;
  const refuse = (code, extra = {}) => err(REFUSED[code][0], code, REFUSED[code][1], extra);
  const desk = syncContent(campaign, deps);
  const rest = route[3] ?? "";
  const quoted = (credits, token) => {
    if (token && token !== `q${wallet.rateVersion}-${credits / 2}`) return err(409, "quote_changed", "The price changed. Check it and try again.");
    return holdFor("creative.visual", null, err, credits);
  };

  if (route[2] === "generations") {
    if (rest === "quote") return { status: 200, body: setQuote(Number(query.get("target_visuals") ?? 4)) };
    if (!rest && method === "GET") return { status: 200, body: { campaign_id: campaign.id, sets: desk.sets.map((set) => summary(campaign, set)) } };
    if (!rest) return idem(headers, { ...body, campaign: campaign.id }, () => {
      if (body.expected_revision !== campaign.revision) return refuse("stale_revision");
      if (["brief", "planning", "plan_review"].includes(campaign.stage)) return refuse("plan_not_approved");
      if (!inputOf(campaign.id).primary_asset_id) return refuse("inputs_missing");
      if (campaign.presentation_mode === "on_model" && !acceptedFitting(campaign)) return refuse("fitting_required");
      if (desk.sets.some((set) => set.status === "running")) return refuse("generation_in_progress");
      if ((body.scene ?? "").length > 200 || LINK.test(body.scene ?? "")) return refuse("invalid_request", { fields: ["scene"] });
      const refused = quoted((body.target_visuals ?? 4) * 2, body.quote_token);
      if (refused) return refused;
      const set = startSet(campaign, desk, body, deps);
      syncContent(campaign, deps);
      return { status: 202, body: { set: detail(campaign, desk, set, deps.role()), job_id: set.job.id } };
    });
    const [setId, step, itemId, action] = rest.split("/");
    const set = desk.sets.find((each) => each.id === setId);
    if (!set) return refuse("not_found");
    if (!step) {
      tick(desk, deps);
      syncContent(campaign, deps);
      return { status: 200, body: detail(campaign, desk, set, deps.role()) };
    }
    if (step === "retry-missing") return idem(headers, { ...body, set: setId }, () => {
      if (set.status === "stale") return refuse("set_stale");
      const missing = set.items.filter((item) => item.status === "failed");
      if (!missing.length) return refuse("nothing_missing");
      const refused = quoted(missing.filter((item) => item.kind === "visual").length * 2, body.quote_token);
      if (refused) return refused;
      for (const item of missing) Object.assign(item, { status: "pending", failure: null });
      Object.assign(set, { status: "running", failure: null, job: deps.newJob("creative.generate_set", { onFinish: () => deliver(campaign, desk, set) }) });
      syncContent(campaign, deps);
      return { status: 202, body: { set: detail(campaign, desk, set, deps.role()), job_id: set.job.id } };
    });
    const item = set.items.find((each) => each.id === itemId);
    if (!item) return refuse("not_found");
    if (action === "history") return { status: 200, body: { item_id: item.id, versions: [...item.versions].reverse().map((v) => ({ item_id: item.id, set_id: set.id, kind: item.kind, slot: item.slot, set_status: set.status, current: set.status !== "stale", shown: v === shown(item), action: v.action ?? null, operation_id: null, version: versionView(v) })) } };
    return idem(headers, { ...body, item: itemId, action }, () => act(campaign, desk, set, item, action, body));
  }

  function act(campaign, desk, set, item, action, args, review = null) {
    const now = shown(item);
    if (set.status === "running") return refuse("generation_in_progress");
    if (set.status === "stale") return refuse("set_stale");
    if (item.status !== "ready") return refuse("item_not_ready");
    if (args.expected_version !== undefined && args.expected_version !== now.number) return refuse("stale_version");
    if (item.op?.status === "running") return refuse("item_in_progress");
    if (args.guidance && (item.kind !== "copy" || args.guidance.length > 600 || LINK.test(args.guidance))) return refuse("invalid_request", { fields: ["guidance"] });
    if (args.guidance) item.guidance = args.guidance;
    let rate = null;
    let make;
    const clean = () => picture(SAMPLES[(SAMPLES.indexOf(now.source) + 1) % SAMPLES.length]);
    if (action === "regenerate" && item.kind === "copy") [rate, make] = ["creative.copy_regenerate", () => ({ copy: words(REWRITES[language], campaign, args.tone ?? now.copy.tone) })];
    else if (action === "regenerate") [rate, make] = ["creative.item_regenerate", clean];
    else if (action === "instruct") {
      if (args.instruction.trim().length < 3 || args.instruction.length > 300 || LINK.test(args.instruction)) return refuse("invalid_instruction");
      [rate, make] = ["creative.item_edit", clean];
    } else if (action === "crop") {
      const crop = args.aspect === "4:5" ? null : { aspect: args.aspect, x: args.focus_x ?? 0.5, y: args.focus_y ?? 0.5 };
      if (JSON.stringify(crop) === JSON.stringify(now.crop)) return refuse("nothing_to_change");
      make = () => picture(now.source, now.overlays, crop);
    } else if (action === "overlays") {
      if (args.kind === "discount" && !args.text && !(args.percent >= 1 && args.percent <= 90)) return refuse("invalid_overlay", { fields: ["percent"] });
      if (args.kind === "none" && !now.overlays.length) return refuse("nothing_to_change");
      if (args.kind === "message" && !(args.text?.trim() && ["top_left", "centre", "bottom_left"].includes(args.spot))) return refuse("invalid_overlay", { fields: ["spot"] });
      if ((args.text ?? "").length > (args.kind === "message" ? 55 : 40) || LINK.test(args.text ?? "")) return refuse("invalid_overlay", { fields: ["text"] });
      const text = args.text?.trim() || { discount: `${args.percent}% OFF`, limited_offer: "LIMITED OFFER", cta: CTA_TEXT[CTAS[campaign.objective][0]] }[args.kind];
      // A message and the badges replace each other, as in overlays.py `merge`.
      const kept = now.overlays.filter((each) => args.kind !== "message" && each.kind !== "message" && each.kind !== args.kind);
      make = () => picture(now.source, args.kind === "none" ? [] : [...kept, { kind: args.kind, text, spot: args.spot ?? null }], now.crop);
    } else if (action === "edit") {
      const copy = { ...now.copy, ...Object.fromEntries(["primary_text", "headline", "description", "hashtags", "cta"].filter((f) => args[f] != null).map((f) => [f, args[f]])) };
      if (JSON.stringify(copy) === JSON.stringify(now.copy)) return refuse("nothing_to_change");
      const findings = checkCopy(copy, campaign);
      if (findings.length) return refuse("invalid_edit", { findings });
      make = () => ({ copy });
    } else if (action === "restore") {
      const target = item.versions.find((v) => v.id === args.version_id);
      if (!target) return refuse("not_found");
      if (target === now) return refuse("already_current");
      make = () => ({ asset: target.asset, copy: target.copy, overlays: target.overlays, crop: target.crop, aspect: target.aspect, source: target.source });
    } else return refuse("not_found");
    if (rate) {
      const refused = holdFor(rate, args.rate_version, err);
      if (refused) return refused;
    }
    const credits = rate ? quoteOf(rate).credits : 0;
    const op = { id: randomUUID(), action: review ? "recommendation" : action === "overlays" ? "overlay" : action, status: "running", failure: null, at: deps.now() };
    const origin = { regenerate: "regenerated", instruct: "instructed", crop: "cropped", overlays: "overlay", edit: "edited", restore: "restored" }[action];
    op.job = deps.newJob("creative.item", { onFinish(job) {
      const failed = rate && takeFailure("edit");
      if (rate) settleHold(credits, !failed);
      if (failed) {
        Object.assign(op, { status: "failed", failure: "The edit made no visible change. Try a different instruction." });
        job.status = "failed";
        if (review) review.decision = null;
      } else {
        addVersion(desk, item, { origin: review ? "recommendation" : origin, action: op.action, ...make() });
        op.status = "done";
      }
    } });
    item.op = op;
    return { status: 202, body: { operation_id: op.id, job_id: op.job.id, action: op.action, work: action, credits, dropped: rate && item.kind === "visual" ? willDrop(now) : [] } };
  }

  const items = desk.sets.flatMap((set) => set.items.map((item) => ({ set, item })));
  if (route[2] === "reviews") {
    if (method === "GET") {
      tick(desk, deps);
      syncContent(campaign, deps);
      const listed = items.filter(({ set, item }) => set.status !== "stale" && shown(item));
      return { status: 200, body: { campaign_id: campaign.id, unreviewed: 0, reviews: listed.map(({ set, item }, i) => ({ review: reviewView(campaign, shown(item), deps), item_id: item.id, set_id: set.id, kind: item.kind, slot: item.slot, version_number: shown(item).number, prioritized: i === 0 })) } };
    }
    if (!rest) return idem(headers, body, () => {
      const version = items.map(({ item }) => shown(item)).find((v) => v?.id === body.version_id);
      if (!version) return refuse("not_found");
      if (version.review.status !== "review_failed") return refuse("already_reviewed");
      version.review = { id: randomUUID(), status: "pending", reads: 0, decision: null };
      return { status: 202, body: { review_id: version.review.id, job_id: randomUUID() } };
    });
    return idem(headers, { ...body, review: rest }, () => {
      const found = items.find(({ item }) => shown(item)?.review.id === rest.split("/")[0]);
      if (!found) return refuse("not_found");
      const { review } = shown(found.item);
      if (review.decision) return refuse("already_decided");
      if (body.decision === "rejected") {
        review.decision = "rejected";
        return { status: 200, body: { review_id: review.id, decision: "rejected", action: null } };
      }
      const answer = act(campaign, desk, found.set, found.item, { instruct: "instruct", regenerate: "regenerate", rewrite: "regenerate" }[review.recommendation.kind], { instruction: review.recommendation.text, rate_version: body.rate_version }, review);
      if (answer.status !== 202) return answer;
      review.decision = "accepted";
      return { status: 202, body: { review_id: review.id, decision: "accepted", action: answer.body } };
    });
  }

  if (route[2] === "selection" && method === "GET") {
    tick(desk, deps);
    syncContent(campaign, deps);
    return { status: 200, body: selectionView(campaign, desk, deps) };
  }
  if (route[2] === "selection") return idem(headers, { ...body, campaign: campaign.id }, () => {
    if (campaign.stage === "generating") return err(409, "generation_in_progress", "Content is being generated. Try again when it is done.");
    if (body.expected_revision !== desk.choice.revision) return err(409, "stale_revision", "The selection changed since you loaded it. Reload and try again.");
    if (body.destination_url && !URL.canParse(body.destination_url)) return err(422, "invalid_link", "Check the website link and try again.", { field_errors: { destination_url: "Enter the full address of a page on your website, such as https://yourstore.com/product." } });
    const next = { visual: desk.choice.visual, copy: desk.choice.copy, link: body.destination_url ?? desk.choice.link };
    for (const [side, id] of [["visual", body.visual_version_id], ["copy", body.copy_version_id]]) {
      if (!id) continue;
      const found = items.find(({ item }) => item.kind === side && shown(item)?.id === id);
      if (!found || found.set.status === "stale") return err(409, "selection_invalid", "This selection cannot be used as it stands. See the reasons.", { reasons: ["not_shown"] });
      next[side] = found.item;
    }
    const before = campaign.stage;
    if (["visual", "copy", "link"].some((part) => next[part] !== desk.choice[part])) Object.assign(desk.choice, next, { id: desk.choice.id ?? randomUUID(), revision: desk.choice.revision + 1 });
    syncContent(campaign, deps);
    return { status: 200, body: { ...selectionView(campaign, desk, deps), approval_withdrawn: before === "content_approved" && campaign.stage !== before } };
  });

  return idem(headers, body, () => {
    const state = selectionView(campaign, desk, deps);
    if (state.approved && body.decision === "approved") return err(409, "already_approved", "This content is already approved.");
    if (campaign.stage !== "content_review") return err(409, "not_in_review", "This campaign is not waiting for a content decision.");
    if (state.blockers.length) return err(409, "selection_invalid", "This selection cannot be used as it stands. See the reasons.", { reasons: state.blockers });
    if (body.target_version !== state.revision || body.fingerprint !== state.fingerprint) return err(409, "stale_approval", "The content changed since you loaded it. Review it again.");
    const approval = { id: randomUUID(), gate: "g2", target_id: state.id, target_version: state.revision, fingerprint: state.fingerprint, decision: body.decision, feedback: body.feedback ?? null, decided_by: "usr_stub", role_at_decision: deps.role(), decided_at: deps.now(), superseded_at: null, standing: body.decision === "approved" };
    desk.decisions.push(approval);
    syncContent(campaign, deps);
    return { status: 202, body: { approval, job_id: null, stage: campaign.stage } };
  });
}

/** POST /__stub/content {seed: "ads" | "selected" | "approved", campaignId, language, decorate}. GET ?campaignId= reads the state. */
export function controlContent(method, path, body, query, deps) {
  if (path !== "/__stub/content") return null;
  if (method === "GET") {
    const campaign = deps.campaign(query.get("campaignId"));
    const desk = syncContent(campaign, deps);
    return { status: 200, body: { stage: campaign.stage, sets: desk.sets.map((set) => summary(campaign, set)), selection: selectionView(campaign, desk, deps), versions: desk.sets.flatMap((set) => set.items.map((item) => item.versions.length)), pictureText: desk.choice.visual ? shown(desk.choice.visual).overlays : null, guidance: desk.sets.flatMap((set) => set.items).find((item) => item.guidance)?.guidance ?? null } };
  }
  const campaign = deps.campaign(body.campaignId);
  if (body.language) language = body.language;
  if (body.seed) {
    seedCampaign(campaign, "fitted");
    const desk = deskOf(campaign);
    const set = startSet(campaign, desk, { target_visuals: 3, tones: ["elegant", "warm"] }, deps);
    wallet.held += 6;
    deps.finish(set.job);
    Object.assign(wallet, { held: 0, credits: 112 });
    for (const item of set.items) finishReview(item, shown(item).review);
    if (body.seed !== "ads") Object.assign(desk.choice, { id: randomUUID(), revision: 1, visual: set.items[0], copy: set.items.find((item) => item.kind === "copy") });
    syncContent(campaign, deps);
    if (body.seed === "approved") {
      desk.decisions.push({ id: randomUUID(), gate: "g2", target_id: desk.choice.id, target_version: 1, fingerprint: fingerprint(campaign, desk, deps), decision: "approved", feedback: null, decided_by: "usr_stub", role_at_decision: "owner", decided_at: "2026-10-20T10:00:00Z", superseded_at: null, standing: true });
      syncContent(campaign, deps);
    }
  }
  // A teammate replaces the first picture.
  if (body.touch) {
    const desk = deskOf(campaign);
    const item = desk.sets[0].items[0];
    addVersion(desk, item, { origin: "regenerated", ...picture("model") });
    finishReview(item, shown(item).review);
    syncContent(campaign, deps);
  }
  if (body.touchText) {
    const desk = deskOf(campaign);
    const item = desk.sets[0].items.find((each) => each.kind === "copy");
    addVersion(desk, item, { origin: "edited", copy: { ...shown(item).copy, headline: REWRITES[language][0] } });
    finishReview(item, shown(item).review);
    syncContent(campaign, deps);
  }
  return { status: 200, body: { ok: true } };
}
