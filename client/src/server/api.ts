import "server-only";

import { auth } from "@clerk/nextjs/server";
import { cache } from "react";
import createClient from "openapi-fetch";
import type { paths } from "./api-schema";
import { renewedToken } from "./renewed-token";

const baseUrl = process.env.ADAURA_API_ORIGIN ?? "http://127.0.0.1:8000";

/** How long a busy API may ask a read to wait before its one repeat. */
const LONGEST_WAIT_S = 2;

/**
 * One busy moment must not cost a whole page: a read that the API answers with 503 and `Retry-After`
 * is asked once more. Commands are never repeated here; they carry their own keys.
 */
async function askAgainWhenBusy(request: Request): Promise<Response> {
  const response = await fetch(request);
  const wait = Number(response.headers.get("Retry-After") ?? NaN);
  if (request.method !== "GET" || response.status !== 503 || !(wait <= LONGEST_WAIT_S)) return response;
  await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  // Next.js answers a repeated read in the same render from memory, unless it is a plain address with its own signal.
  return fetch(request.url, { headers: request.headers, cache: "no-store", signal: new AbortController().signal });
}

/**
 * A session token lives 60 seconds and can run out while a read waits for the API to wake. Such a read is asked
 * once more with a fresh token. Any other refusal stands, and a command is never repeated.
 */
async function askAgainWhenExpired(request: Request, renew: () => Promise<string | null>): Promise<Response> {
  const response = await askAgainWhenBusy(request);
  if (request.method !== "GET" || response.status !== 401) return response;
  const refusal = toFailure(401, await response.clone().json().catch(() => null));
  const token = refusal.code === "session_expired" ? await renew() : null;
  if (!token) return response;
  const headers = new Headers(request.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(request.url, { headers, cache: "no-store", signal: request.signal });
}

/** Unauthenticated client for public endpoints such as /health. */
export function getApiClient() {
  return createClient<paths>({ baseUrl, cache: "no-store" });
}

/**
 * Client that forwards the signed-in member's Clerk session token. The API resolves the
 * business and role from that token on every request, so the active organization always wins.
 * One client per server request: every component and loader in that render shares it.
 */
export const getAuthorizedApiClient = cache(async () => {
  const session = await auth();
  const token = await session.getToken();
  // Reads that are refused together share one fresh token.
  let renewal: Promise<string | null> | undefined;
  const renew = () => (renewal ??= renewedToken(session));
  return createClient<paths>({
    baseUrl,
    cache: "no-store",
    fetch: (request) => askAgainWhenExpired(request, renew),
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
});

/** The member, role and business for this request, read once however many components ask. */
export const getMe = cache(async () => (await getAuthorizedApiClient()).GET("/v1/me"));

export type ApiFailure = { status: number; code: string; message: string };

/** The API's error envelope is {code, message, request_id}; anything else is a transport fault. */
export function toFailure(status: number, body: unknown): ApiFailure {
  if (body && typeof body === "object" && "code" in body && typeof body.code === "string") {
    const message = "message" in body && typeof body.message === "string" ? body.message : "";
    return { status, code: body.code, message };
  }
  return { status, code: "unexpected_response", message: "The service returned an unexpected response." };
}
