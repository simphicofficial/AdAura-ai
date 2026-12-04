import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { clerkConfigured } from "@/features/identity/clerk-config";

// Clerk only attaches the session here. Each protected layout, page and Server Function
// checks access itself (Clerk's resource-based guidance), so no path list can drift from
// the routes Next.js actually serves. Sign-in, sign-up, /select-business and /status stay public.
const clerk = clerkMiddleware();

// Without Clerk keys the middleware would throw on every route, /status included.
export default function proxy(request: NextRequest, event: NextFetchEvent) {
  return clerkConfigured() ? clerk(request, event) : NextResponse.next();
}

export const config = {
  matcher: [
    // Skip Next.js internals and static files, unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
    "/__clerk/(.*)",
  ],
};
