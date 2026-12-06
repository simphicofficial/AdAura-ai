// A stand-in FastAPI for one browser state the real API cannot produce on demand:
// GET /v1/me answers 409 membership_pending until the test sends POST /__stub/ready.
// POST /__stub/pending switches it back.
// Playwright cannot intercept /v1/me because the Next.js server calls it, not the page.
import { createServer } from "node:http";
import { controlP2, routeP2 } from "./stub-p2.mjs";

const port = Number(process.argv[2] ?? 8109);
let pending = true;

const me = {
  user: { id: "usr_stub", email: "e2e.owner+clerk_test@example.com", display_name: "E2E Owner" },
  business: { id: "biz_stub", name: "Stub Business" },
  role: "owner",
  capabilities: ["view_workspace", "edit_brand_and_drafts", "manage_team_accounts_billing"],
};
const members = {
  members: [
    {
      membership_id: "mem_stub",
      user_id: "usr_stub",
      email: me.user.email,
      display_name: me.user.display_name,
      role: "owner",
      state: "active",
      revision: 1,
    },
  ],
};

// A small in-memory brand profile that follows the API's save rules: revision check, skip,
// and finish only when every required field is present. POST /__stub/brand-reset clears it.
const requiredBrand = [
  "brand_name", "fashion_category", "product_description", "target_audience", "primary_market",
  "copy_language", "brand_voice", "visual_treatment", "monthly_budget",
];
const emptyBrand = () => ({ fields: {}, setup_state: "not_started", return_step: null, revision: 0, version: 0 });
let brand = emptyBrand();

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

async function handleP2(request, response, url) {
  const method = request.method ?? "GET";
  const body = method === "GET" || method === "DELETE" ? {} : await readJson(request);
  const control = controlP2(method, url.pathname, body);
  if (control) {
    if (url.pathname === "/__stub/p2-reset") {
      setRole(body.role ?? "owner");
      if (body.brandComplete === true) brand = { fields: { ...completeBrand }, setup_state: "complete", return_step: null, revision: 1, version: 1 };
      if (body.brandComplete === false) brand = emptyBrand();
    }
    return send(response, control.status, control.body);
  }
  const ctx = { brandComplete: () => brand.setup_state === "complete" };
  const result = routeP2(method, url.pathname, url.searchParams, body, request.headers, ctx);
  if (!result) return send(response, 404, { code: "not_found", message: "Not found.", request_id: "stub" });
  if (result.status === 204) {
    response.writeHead(204);
    return response.end();
  }
  return send(response, result.status, result.body);
}

createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://stub");
  const path = url.pathname;
  if (path === "/health") return send(response, 200, { status: "ok" });
  if (request.method === "POST" && path === "/__stub/pending") {
    pending = true;
    return send(response, 200, { pending });
  }
  if (request.method === "POST" && path === "/__stub/ready") {
    pending = false;
    return send(response, 200, { pending });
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
  if (path === "/v1/members") return send(response, 200, members);
  return handleP2(request, response, url);
}).listen(port, "127.0.0.1");
