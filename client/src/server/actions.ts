import "server-only";

import { randomUUID } from "node:crypto";
import { auth } from "@clerk/nextjs/server";
import { clerkConfigured } from "@/features/identity/clerk-config";

/** What a form's server action reports back to the form. */
export type ActionState = {
  status: "idle" | "saved" | "error";
  code?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  /** What the member typed, so a refused form shows it again after React resets the fields. */
  values?: Record<string, string>;
  /**
   * A fresh Idempotency-Key after a refusal. The API stores a refusal as that key's answer, so a
   * corrected resubmit with the old key would be refused as a conflict.
   */
  nextKey?: string;
};

export const idle: ActionState = { status: "idle" };

/**
 * Server Functions are reachable by POST from anywhere, so every action checks the session itself before it
 * calls the API. Without one it answers `sessionMissing`, or nothing for a read, and never redirects: the
 * session can be missing only for a moment, and leaving the page would lose what was typed there (D80).
 */
export async function signedIn(): Promise<boolean> {
  if (!clerkConfigured()) return false;
  const { userId, orgId } = await auth();
  return Boolean(userId && orgId);
}

/** Reads the API error envelope. Field error keys are kept as the API sent them. */
export function apiError(body: unknown): { code: string; message: string; fieldErrors: Record<string, string> } {
  const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const fieldErrors: Record<string, string> = {};
  const raw = record.field_errors;
  if (raw && typeof raw === "object") {
    for (const [key, value] of Object.entries(raw)) fieldErrors[key] = String(value);
  }
  return {
    code: typeof record.code === "string" ? record.code : "unexpected_response",
    message: typeof record.message === "string" ? record.message : "",
    fieldErrors,
  };
}

/** The error state for a refused request, with a fallback message for an empty envelope. */
export function refused(body: unknown, fallback: string): ActionState {
  const { code, message, fieldErrors } = apiError(body);
  return { status: "error", code, message: message || fallback, fieldErrors, nextKey: randomUUID() };
}

/** Nothing was sent, so the next try keeps its Idempotency-Key. */
export const sessionMissing = {
  status: "error",
  code: "session_missing",
  message: "Your sign-in was being renewed, so this did not go through. Try again in a moment.",
} as const satisfies ActionState;

export const unavailable: ActionState = {
  status: "error",
  code: "api_unavailable",
  message: "AdAura could not be reached. Try again.",
};

/**
 * The key for the next try. A definite refusal is stored as its key's answer, so a corrected form needs
 * a new key. When the outcome is not known, the same key is kept so that a repeat cannot act twice.
 */
export function nextKeyAfter(key: string, status: number, code?: string): string {
  const unknown = status >= 500 || status === 429 || code === "idempotency_in_progress";
  return unknown ? key : randomUUID();
}

/** Generated once per rendered form, so a double click or resubmit reuses the same key. */
export function newIdempotencyKey(): string {
  return randomUUID();
}

/** The key the form carried, or a fresh one if a crafted request left it out. */
export function idempotencyKeyFrom(form: FormData, field = "idempotency_key"): string {
  const value = String(form.get(field) ?? "");
  return /^[0-9a-f-]{36}$/i.test(value) ? value : randomUUID();
}
