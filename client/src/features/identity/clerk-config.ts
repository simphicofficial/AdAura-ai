/**
 * Clerk runs only when both keys are present. Without them (CI, a fresh checkout) the app
 * still serves /status, and the sign-in screens explain that sign-in is not configured,
 * matching the API's 503 identity_unavailable. The publishable key is inlined at build time.
 */
export function clerkConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);
}
