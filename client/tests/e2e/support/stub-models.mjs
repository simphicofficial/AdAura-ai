// In-memory fashion models, fittings and prices (FR-042). Each rule mirrors api/adaura/api/routes/
// {models,fittings}.py; the API's own tests cover the real rules. POST /__stub/creative sets what
// goes wrong: {credits, rateVersion, failNext, lose} and {seed} fills a campaign up to a step.
import { randomUUID } from "node:crypto";
import { inputOf, readyAsset, setImages, storePicture } from "./stub-assets.mjs";

const CONSENT = {
  statement_version: "model-consent.v1",
  text: "I confirm that I have the right to use this photo in advertising, that every person shown in it has agreed to that, and that every person shown is an adult. I understand AdAura will use the photo to generate images of my products on this person.",
};
const PRICES = { "model.generate": 4, "fitting.generate": 4, "creative.item_regenerate": 2, "creative.copy_regenerate": 1, "creative.item_edit": 2 };

let models;
let fittings;
export let wallet;

export function resetModels() {
  models = [];
  fittings = new Map();
  wallet = { credits: 112, held: 0, rateVersion: 1, failNext: null, lose: false };
}

export const quoteOf = (operation) => ({ operation, credits: PRICES[operation], rate_version: wallet.rateVersion, available: wallet.credits - wallet.held, affordable: wallet.credits - wallet.held >= PRICES[operation] });

/** The paid gate: the quoted rate, then the hold. Returns a refusal or null. */
export function holdFor(operation, rateVersion, err, credits = PRICES[operation]) {
  if (rateVersion != null && rateVersion !== wallet.rateVersion) return err(409, "quote_changed", "The price changed. Check it and try again.", { quote: quoteOf(operation) });
  if (wallet.credits - wallet.held < credits) return err(402, "insufficient_credits", "There are not enough credits for this. Add credits to continue.", { required: credits, available: wallet.credits - wallet.held });
  wallet.held += credits;
  return null;
}
export function settleHold(credits, delivered) {
  wallet.held -= credits;
  if (delivered) wallet.credits -= credits;
}
/** True once after {lose: true}: the write is done, but its answer never arrives. */
export function loseAnswer(write) {
  if (!wallet.lose || !write) return false;
  wallet.lose = false;
  return true;
}
export function takeFailure(what) {
  if (wallet.failNext !== what) return false;
  wallet.failNext = null;
  return true;
}

const modelView = (m) => ({
  id: m.id, display_name: m.name, source: m.source, status: m.status, usable: m.status === "ready" && !m.archived, asset_id: m.asset, job_id: m.job,
  revision: m.revision, failure_code: m.failure ? "model_refused" : null, failure_message: m.failure, description: m.description, created_at: m.at, archived_at: m.archived ?? null,
});
const fittingsOf = (campaign) => fittings.get(campaign.id) ?? [];
const chosenOf = (campaign) => models.find((m) => m.id === campaign.model_id) ?? null;
const matches = (campaign, f) => f.model === campaign.model_id && !chosenOf(campaign)?.archived && f.photo === inputOf(campaign.id).primary_asset_id;

/** A change of model or main photo sets aside the fittings that no longer match. */
function supersede(campaign) {
  for (const f of fittingsOf(campaign)) if (["generated", "accepted"].includes(f.status) && !matches(campaign, f)) Object.assign(f, { status: "superseded", revision: f.revision + 1 });
}
export const acceptedFitting = (campaign) => (supersede(campaign), fittingsOf(campaign).find((f) => f.status === "accepted") ?? null);

const fittingView = (campaign, f) => ({
  id: f.id, campaign_id: campaign.id, model_id: f.model, product_asset_id: f.photo, status: f.status, result_asset_id: f.asset, job_id: f.job, revision: f.revision,
  failure_code: f.failure ? "model_refused" : null, failure_message: f.failure, decided_by: f.decided ? "usr_stub" : null, decided_at: f.decided, created_at: f.at,
  matches_campaign: matches(campaign, f),
});

function overview(campaign, role) {
  supersede(campaign);
  const model = chosenOf(campaign);
  const photo = inputOf(campaign.id).primary_asset_id;
  const accepted = acceptedFitting(campaign);
  const missing = [...(model?.status === "ready" && !model.archived ? [] : ["model"]), ...(photo ? [] : ["product_image"]), ...(accepted ? [] : ["fitting"])];
  return {
    campaign_id: campaign.id, campaign_revision: campaign.revision, presentation_mode: campaign.presentation_mode, model: model && modelView(model), primary_asset_id: photo,
    fittings: [...fittingsOf(campaign)].reverse().map((f) => fittingView(campaign, f)), can_edit: role !== "viewer", can_decide: role !== "viewer",
    readiness: { ready: missing.length === 0, missing, accepted_fitting_id: accepted?.id ?? null },
  };
}

function addModel(fields) {
  const model = { id: randomUUID(), revision: 1, at: new Date().toISOString(), status: "ready", failure: null, asset: null, job: null, description: null, ...fields };
  models.unshift(model);
  return model;
}
function addFitting(campaign, fields) {
  const fitting = { id: randomUUID(), revision: 1, at: new Date().toISOString(), model: campaign.model_id, photo: inputOf(campaign.id).primary_asset_id, asset: null, failure: null, decided: null, ...fields };
  fittings.set(campaign.id, [...fittingsOf(campaign), fitting]);
  return fitting;
}

export function routeModels(method, path, query, body, headers, { err, idem, newJob, role, campaign: find }) {
  let match;
  if (path === "/v1/billing/quote" && method === "GET") return { status: 200, body: quoteOf(query.get("operation")) };
  if (path === "/v1/models/consent") return { status: 200, body: CONSENT };
  if (path === "/v1/models" && method === "GET") return { status: 200, body: { models: models.filter((m) => !m.archived).map(modelView), can_edit: role() !== "viewer" } };
  if (path === "/v1/models/generate" && method === "POST") return idem(headers, body, () => {
    if (!body.display_name || body.display_name.length > 80) return err(422, "invalid_name", "Give the model a name of 1 to 80 characters, without links.");
    if (!body.direction || (body.appearance ?? "").length > 120) return err(422, "invalid_description", "Check the description: choose a pose and describe the direction.");
    const refused = holdFor("model.generate", body.rate_version, err);
    if (refused) return refused;
    const model = addModel({ name: body.display_name, source: "generated", status: "generating", description: { appearance: body.appearance ?? null, direction: body.direction, pose: body.pose } });
    model.job = newJob("model.generate", { onFinish(job) {
      const failed = takeFailure("model");
      settleHold(4, !failed);
      Object.assign(model, failed ? { status: "failed", failure: "The image model declined this request. Change the description or the direction." } : { status: "ready", asset: storePicture("model") });
      if (failed) job.status = "failed";
    } }).id;
    return { status: 202, body: { model: modelView(model), job_id: model.job } };
  });
  if (path === "/v1/models/upload" && method === "POST") return idem(headers, body, () => {
    if (body.consent?.confirmed !== true || body.consent.statement_version !== CONSENT.statement_version) return err(422, "consent_required", "Confirm the consent statement before using this photo.");
    if (!body.display_name) return err(422, "invalid_name", "Give the model a name of 1 to 80 characters, without links.");
    if (!readyAsset(body.asset_id, "model_photo") || models.some((m) => m.asset === body.asset_id)) return err(422, "asset_not_usable", "Choose a checked model photo that no other model uses.");
    return { status: 201, body: modelView(addModel({ name: body.display_name, source: "uploaded", asset: body.asset_id })) };
  });
  if ((match = path.match(/^\/v1\/models\/([^/]+)\/archive$/)) && method === "POST") return idem(headers, body, () => {
    const model = models.find((m) => m.id === match[1]);
    if (!model) return err(404, "not_found", "That model is not available.");
    if (model.archived) return err(409, "already_archived", "That model is already archived.");
    if (body.expected_revision !== model.revision) return err(409, "stale_revision", "The model changed since you loaded it. Reload and try again.");
    Object.assign(model, { archived: new Date().toISOString(), revision: model.revision + 1 });
    return { status: 200, body: modelView(model) };
  });
  if (!(match = path.match(/^\/v1\/campaigns\/([^/]+)\/(model|fittings)(?:\/([^/]+)\/decision)?$/))) return null;
  const campaign = find(match[1]);
  if (!campaign) return err(404, "not_found", "That item is not available.");
  if (match[2] === "fittings" && method === "GET") return { status: 200, body: overview(campaign, role()) };
  if (campaign.presentation_mode !== "on_model") return err(409, "not_on_model", "This campaign shows the product without a model.");
  if (match[2] === "model" && method === "PUT") {
    if (body.expected_revision !== campaign.revision) return err(409, "stale_revision", "This changed since you loaded it. Reload and try again.");
    const model = models.find((m) => m.id === body.model_id);
    if (body.model_id && !model) return err(404, "not_found", "That item is not available.");
    if (model && (model.status !== "ready" || model.archived)) return err(409, "model_not_ready", "That model is not ready to use.");
    if (campaign.model_id !== body.model_id) Object.assign(campaign, { model_id: body.model_id, revision: campaign.revision + 1 });
    return { status: 200, body: overview(campaign, role()) };
  }
  if (match[3]) return idem(headers, { ...body, fitting: match[3] }, () => {
    supersede(campaign);
    const fitting = fittingsOf(campaign).find((f) => f.id === match[3]);
    if (!fitting) return err(404, "not_found", "That item is not available.");
    if (fitting.status === "superseded") return err(409, "fitting_stale", "The model or the main product image changed. Generate a new fitting.");
    if (["accepted", "rejected"].includes(fitting.status)) return err(409, "already_decided", "This fitting was already decided.");
    if (fitting.status !== "generated") return err(409, "not_decidable", "This fitting has no result to decide on.");
    if (body.expected_revision !== fitting.revision) return err(409, "stale_revision", "This changed since you loaded it. Reload and try again.");
    if (body.decision === "accepted") for (const f of fittingsOf(campaign)) if (f.status === "accepted") f.status = "superseded";
    Object.assign(fitting, { status: body.decision, decided: new Date().toISOString(), revision: fitting.revision + 1 });
    return { status: 200, body: fittingView(campaign, fitting) };
  });
  return idem(headers, { ...body, campaign: campaign.id }, () => {
    const { missing } = overview(campaign, role()).readiness;
    if (missing.some((what) => what !== "fitting")) return err(409, "fitting_inputs_missing", "Select a model and a main product image first.", { missing });
    if (fittingsOf(campaign).some((f) => f.status === "generating")) return err(409, "fitting_in_progress", "A fitting is already being generated for this campaign.");
    const refused = holdFor("fitting.generate", body.rate_version, err);
    if (refused) return refused;
    const fitting = addFitting(campaign, { status: "generating" });
    fitting.job = newJob("fitting.generate", { onFinish(job) {
      const failed = takeFailure("fitting");
      settleHold(4, !failed);
      Object.assign(fitting, { revision: fitting.revision + 1 }, failed ? { status: "failed", failure: "The image model returned an image that could not be used. Try again." } : { status: "generated", asset: storePicture("editorial") });
      if (failed) job.status = "failed";
    } }).id;
    return { status: 202, body: { fitting: fittingView(campaign, fitting), job_id: fitting.job } };
  });
}

/** Fills a campaign up to a step: "photos", "model" (two to choose from), "fitting" (one to check) or "fitted". */
export function seedCampaign(campaign, step) {
  const steps = ["photos", "model", "fitting", "fitted"];
  const upTo = steps.indexOf(step);
  setImages(campaign.id, [storePicture("flatlay", "product"), storePicture("studio", "product")]);
  if (upTo < 1 || campaign.presentation_mode !== "on_model") return;
  const description = { appearance: "Late twenties, long dark hair", direction: "Calm, soft light", pose: "standing_front" };
  addModel({ name: "Studio model 2", source: "generated", asset: storePicture("studio"), description: { ...description, pose: "standing_three_quarter" } });
  const areeba = addModel({ name: "Areeba", source: "generated", asset: storePicture("model"), description });
  if (upTo < 2) return;
  Object.assign(campaign, { model_id: areeba.id, revision: campaign.revision + 1 });
  addFitting(campaign, { status: "rejected", asset: storePicture("studio"), job: randomUUID(), decided: "2026-10-19T10:00:00Z", at: "2026-10-19T09:00:00Z" });
  addFitting(campaign, { status: upTo > 2 ? "accepted" : "generated", asset: storePicture("editorial"), job: randomUUID(), decided: upTo > 2 ? "2026-10-20T10:00:00Z" : null });
}

export function controlModels(method, path, body, { campaign: find }) {
  if (path !== "/__stub/creative") return null;
  if (method === "GET") return { status: 200, body: { credits: wallet.credits, held: wallet.held, models: models.length, fittings: [...fittings.values()].flat().map((f) => f.status) } };
  const { seed, campaignId, touch, productOnly, clearModel, ...rest } = body;
  Object.assign(wallet, rest);
  if (seed) seedCampaign(find(campaignId), seed);
  if (clearModel) Object.assign(find(campaignId), { model_id: null, revision: find(campaignId).revision + 1 });
  if (productOnly) find(campaignId).presentation_mode = "product_only";
  // A teammate changes the campaign first.
  if (touch) find(campaignId).revision += 1;
  return { status: 200, body: { ok: true } };
}
