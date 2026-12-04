# Identity e2e fixtures

`tests/e2e/global.setup.ts` creates or reuses these records in the Clerk **development** instance (`trusting-panther-4491`) through the Backend API, then writes their IDs to the git-ignored `playwright/.clerk/fixtures.json`. No passwords exist for them: tests sign in with a server-side sign-in token or with Clerk's fixed code `424242` for `+clerk_test` addresses.

| Fixture | Value | Role |
| --- | --- | --- |
| Owner user | `e2e.owner+clerk_test@example.com` (`user_3N0Mil4urhB1LLU8TVV6RQ3jKp7`) | Owner of A, Viewer of B |
| Other user | `e2e.other+clerk_test@example.com` (`user_3N0MimB1xFkBPnhbPfAaKJidMFb`) | Owner of B |
| Business A | `E2E Business A` (`org_3N0MlWygwoYyHiliNC0qxAh87cE`) | |
| Business B | `E2E Business B` (`org_3N0MlZHmo8giHIX8nWBTQ9kKmkl`) | |

The setup resets these roles on every run, so a failed run cannot leave the owner with the wrong role. The sign-up test creates `e2e.signup.<timestamp>+clerk_test@example.com` and deletes it afterwards. IDs above were observed on 2026-12-04; another instance gets its own.

## Running locally

The tests read `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` from `client/.env.local`. FastAPI must run on `127.0.0.1:8000` with Supabase Cloud and Clerk configured, and must trust the test origins:

```
ADAURA_CLERK_AUTHORIZED_PARTIES=["http://localhost:3000","http://localhost:3107","http://localhost:3109"]
```

Port 3109 serves the app against `support/stub-api.mjs` for the membership-pending state, which the real API cannot produce on demand.
