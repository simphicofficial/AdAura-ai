// In-memory stand-ins for image uploads and a campaign's product images (FR-040): upload links,
// a private store the browser sends the file to, the background check and the saved list. Each
// rule mirrors api/adaura/api/routes/assets.py; the API's own tests cover the real rules.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES = 5;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,PUT,OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const refuse = (status, code, message) => ({ status, body: { code, message, request_id: "stub" } });

let assets = new Map();
let inputs = new Map();
let failNextUpload = false;

export function resetAssets() {
  assets = new Map();
  inputs = new Map();
  failNextUpload = false;
}

const view = ({ id, kind, status, rejection_message, job_id }) => ({
  id, kind, status, rejection_reason: rejection_message ? "corrupt" : null, rejection_message, content_type: null,
  byte_size: null, width: null, height: null, job_id, created_at: "2026-10-20T09:00:00Z", checked_at: null, removed_at: null,
});

const sampleFile = (sample) => readFileSync(new URL(`../../../public/sample/${sample}.webp`, import.meta.url));
const xml = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** The sample cropped to Facebook Feed's shape, with any text drawn where the API draws it (overlays.py `box`). */
function drawn(sample, { overlays, square, focus }) {
  const height = square ? 1080 : 1350;
  const at = { discount: [713, 43, 324, 120], limited_offer: [43, 43, 626, 95], cta: [270, height - 43 - 108, 540, 108] };
  const place = { top_left: 43, centre: (height - 94) / 2, bottom_left: height - 43 - 94 };
  const boxes = overlays.map(({ kind, text, spot }) => {
    const [x, y, w, h] = at[kind] ?? [43, place[spot], 994, 94];
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="18" fill="#18181b"/><text x="${x + w / 2}" y="${y + h / 2 + 15}" text-anchor="middle" font-family="Arial" font-size="44" font-weight="700" fill="#fff">${xml(text)}</text>`;
  });
  const cut = focus < 0.34 ? "YMin" : focus > 0.66 ? "YMax" : "YMid";
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 ${height}" width="1080" height="${height}"><image href="data:image/webp;base64,${sampleFile(sample).toString("base64")}" width="1080" height="${height}" preserveAspectRatio="xMid${cut} slice"/>${boxes.join("")}</svg>`);
}

/** A ready picture that no browser uploaded: one of the sample photos the app ships, as it is or `edited`. */
export function storePicture(sample, kind = "generated", edited = null) {
  const change = edited && (edited.overlays.length > 0 || edited.square);
  const id = randomUUID();
  assets.set(id, { id, kind, status: "ready", rejection_message: null, job_id: randomUUID(), file: change ? drawn(sample, edited) : sampleFile(sample), type: change ? "image/svg+xml" : "image/webp", reads: 0 });
  return id;
}

export const readyAsset = (id, kind) => assets.get(id)?.status === "ready" && assets.get(id).kind === kind;
export const setImages = (campaignId, ids) => inputs.set(campaignId, { revision: 1, asset_ids: ids, primary_asset_id: ids[0] });

export const inputOf = (campaignId) => inputs.get(campaignId) ?? { revision: 0, asset_ids: [], primary_asset_id: null };

function inputView(campaignId, role) {
  const saved = inputOf(campaignId);
  return {
    campaign_id: campaignId, revision: saved.revision, primary_asset_id: saved.primary_asset_id, max_images: MAX_IMAGES,
    images: saved.asset_ids.map((asset_id, position) => ({ asset_id, position, is_primary: asset_id === saved.primary_asset_id })),
    updated_at: null, can_edit: role !== "viewer",
  };
}

/** Handles one image request. Returns `{status, body}` or null when the route is not one. */
export function routeAssets(method, path, body, role, origin, query) {
  let match;
  const asset = (match = path.match(/^\/v1\/assets\/([0-9a-f-]{36})(\/complete|\/view)?$/)) ? assets.get(match[1]) : undefined;
  if (match && !asset) return refuse(404, "not_found", "That item is not available.");
  if (method !== "GET" && role === "viewer" && (match || path.startsWith("/v1/assets") || path.endsWith("/creative-input")))
    return refuse(403, "forbidden", "Your role does not allow this.");

  if (path === "/v1/assets/upload-intents" && method === "POST") {
    if (!["image/jpeg", "image/png"].includes(body.content_type)) return refuse(422, "unsupported_type", "Upload a JPG or PNG image.");
    if (body.byte_size > MAX_BYTES) return refuse(422, "too_large", "The image must be 10 MB or smaller.");
    const created = { id: randomUUID(), kind: body.kind ?? "product", status: "pending", rejection_message: null, job_id: null, file: null, type: body.content_type, reads: 0 };
    assets.set(created.id, created);
    return { status: 201, body: {
      asset: view(created), expires_at: "2026-10-20T09:10:00Z", max_bytes: MAX_BYTES,
      upload: { url: `${origin}/__stub/storage/${created.id}`, method: "PUT", headers: { "Content-Type": created.type } },
    } };
  }
  if (match?.[2] === "/complete" && method === "POST") {
    if (asset.job_id) return refuse(409, "upload_used", "This upload was already completed.");
    asset.job_id = randomUUID();
    return { status: 202, body: { asset: view(asset), job_id: asset.job_id } };
  }
  if (match?.[2] === "/view" && method === "GET") {
    if (asset.status !== "ready") return refuse(409, "asset_not_ready", "The image is still being checked or was rejected.");
    return { status: 200, body: { url: `${origin}/__stub/storage/${asset.id}`, expires_in: 300 } };
  }
  if (path === "/v1/assets" && method === "GET") {
    // The check ends on the second read, so a screen shows "checking" first.
    for (const each of assets.values()) {
      if (each.status !== "pending" || !each.job_id || ++each.reads < 2) continue;
      const damaged = !each.file || each.file.includes("damaged");
      each.status = damaged ? "rejected" : "ready";
      if (damaged) each.rejection_message = "The image file is damaged and could not be read.";
    }
    return { status: 200, body: { assets: [...assets.values()].filter((each) => each.kind === (query.get("kind") ?? each.kind)).reverse().map(view), can_upload: role !== "viewer" } };
  }
  if ((match = path.match(/^\/v1\/campaigns\/([^/]+)\/creative-input$/))) {
    const campaignId = match[1];
    if (method === "PUT") {
      const { asset_ids: ids = [], primary_asset_id: primary, expected_revision: expected } = body;
      const saved = inputOf(campaignId);
      if (expected !== saved.revision) return refuse(409, "stale_revision", "The images changed since you loaded them. Reload and try again.");
      if (!ids.length || ids.length > MAX_IMAGES || new Set(ids).size !== ids.length) return refuse(422, "invalid_images", "Choose 1 to 5 different checked product images.");
      if (ids.some((id) => assets.get(id)?.status !== "ready")) return refuse(422, "asset_not_ready", "The image is still being checked or was rejected.");
      if (!ids.includes(primary)) return refuse(422, "invalid_primary", "The main image must be one of the chosen images.");
      inputs.set(campaignId, { revision: saved.revision + 1, asset_ids: ids, primary_asset_id: primary });
    }
    return { status: 200, body: inputView(campaignId, role) };
  }
  return null;
}

/** The private store and the test controls. Returns true when it answered the request. */
export function serveStorage(request, response, path) {
  if (path === "/__stub/fail-next-upload") {
    failNextUpload = true;
    response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    return true;
  }
  const asset = assets.get(path.match(/^\/__stub\/storage\/([0-9a-f-]{36})$/)?.[1]);
  if (!asset) return false;
  if (request.method === "OPTIONS") {
    response.writeHead(200, CORS).end();
  } else if (request.method === "GET") {
    response.writeHead(200, { ...CORS, "Content-Type": asset.type }).end(asset.file);
  } else {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const failed = failNextUpload || asset.file;
      failNextUpload = false;
      if (!failed) asset.file = Buffer.concat(chunks);
      response.writeHead(failed ? 503 : 200, CORS).end();
    });
  }
  return true;
}
