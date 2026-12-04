import "server-only";

import { auth } from "@clerk/nextjs/server";
import createClient from "openapi-fetch";
import type { paths } from "./api-schema";

const baseUrl = process.env.ADAURA_API_ORIGIN ?? "http://127.0.0.1:8000";

/** Unauthenticated client for public endpoints such as /health. */
export function getApiClient() {
  return createClient<paths>({ baseUrl, cache: "no-store" });
}

/**
 * Client that forwards the signed-in member's Clerk session token. The API resolves the
 * business and role from that token on every request, so the active organization always wins.
 */
export async function getAuthorizedApiClient() {
  const { getToken } = await auth();
  const token = await getToken();
  return createClient<paths>({
    baseUrl,
    cache: "no-store",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

export type ApiFailure = { status: number; code: string; message: string };

/** The API's error envelope is {code, message, request_id}; anything else is a transport fault. */
export function toFailure(status: number, body: unknown): ApiFailure {
  if (body && typeof body === "object" && "code" in body && typeof body.code === "string") {
    const message = "message" in body && typeof body.message === "string" ? body.message : "";
    return { status, code: body.code, message };
  }
  return { status, code: "unexpected_response", message: "The service returned an unexpected response." };
}
