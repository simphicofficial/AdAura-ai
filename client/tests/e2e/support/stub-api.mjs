// A stand-in FastAPI for one browser state the real API cannot produce on demand:
// GET /v1/me answers 409 membership_pending until the test sends POST /__stub/ready.
// POST /__stub/pending switches it back.
// Playwright cannot intercept /v1/me because the Next.js server calls it, not the page.
import { createServer } from "node:http";

const port = Number(process.argv[2] ?? 8109);
let pending = true;

const me = {
  user: { id: "usr_stub", email: "e2e.owner+clerk_test@example.com", display_name: "E2E Owner" },
  business: { id: "biz_stub", name: "Stub Business" },
  role: "owner",
  capabilities: ["view_workspace", "manage_team_accounts_billing"],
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

function send(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://stub").pathname;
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
  if (path === "/v1/members") return send(response, 200, members);
  return send(response, 404, { code: "not_found", message: "Not found.", request_id: "stub" });
}).listen(port, "127.0.0.1");
