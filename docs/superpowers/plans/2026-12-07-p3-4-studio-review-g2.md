# P3.4 plan (revision 8): studio edits, review, selection and G2

**Status:** revision 8, 8 December 2026: the owner said "start coding" and added two working rules (documentation; organized, reusable, efficient code), written into the plan below. Revision 7: Revision 7 adds "Critical points checked before implementation": the plan's assumptions verified against the schema and code, with three gaps fixed. Revision 6: The owner approved revision 5 with three conditions; revision 6 writes them and the owner's other answers into the plan (section "Owner's answers"). Revision 5 added "Concerns and critical points". Revision 1 is the P3.4 section of the approved P3 plan (`docs/superpowers/plans/2026-12-06-p3-creative.md`). Revision 2 fitted it to what P3.3 built. Revision 3 was a strict pass for deadlocks, cost leaks and wrong refusals. Revision 4 checks every requirement against its exact wording in the FRS (`docs/AdAura_FRS_v2_3_Final(withRevision).docx`) and the acceptance rows in `docs/agent/REQUIREMENTS-TRACEABILITY.md`.
**Milestone:** P3 · last slice.
**Requirements:** FR-048, FR-049, FR-062 to FR-065, FR-069 to FR-077, FR-094. Decisions D38 (edits, review, G2) and new D42 to D44.
**Delivery:** backend only. Two pushes to `main`, each after the full local gate and its cloud run: first studio edits and history, then reviews, selection and G2 (concern 4). On approval this plan is saved as `docs/superpowers/plans/2026-12-07-p3-4-studio-review-g2.md` and linked from README and PROGRESS.

## Context

P3.3 ends with a campaign at stage `content_review` holding 3 to 5 visuals and at least 2 text variants. Nothing can yet be edited (except an overlay), reviewed, selected or approved. P3.4 adds those four things, so a campaign can reach `content_approved`: one visual and one text, each reviewed, chosen by a person and approved by a person (G2). P4 starts from there.

## Owner's answers (8 December 2026): approved with three conditions

| # | Condition or answer | What the plan does |
| --- | --- | --- |
| A | **Billing on** for the Gemini project before live testing. | Owner action. The build and every routine test use fixtures and do not wait for it. Once it is on, three live calls run (`-m live`, cheapest models, testing only): one review, one text rewrite and one picture edit. If billing is not on at a handoff, the three stay in "Open follow-ups" as not verified. |
| B | **Retry at the quota reset time**, not every 15 minutes, after a daily limit. | A failed review stores `retry_at`, and the scheduler queues a new one only when that time has passed. Our own daily cap (`ai_budget_reached`) → the next 00:00 UTC, from the existing `spend_guard.next_reset`. The provider's daily quota (a 429 whose quota name is per day) → the next 08:05 UTC, which is just after Gemini's midnight Pacific reset in both summer and winter. A short rate limit or an outage → 15 minutes, then 1 hour. After the first daily-quota answer the worker process makes no further review calls until that time; waiting reviews are marked with the same `retry_at` without a call. All of it stays inside the limit of 5 reviews per version. |
| C | **`AGENT-WORKFLOW.md` updated in the same push as G2**, and P4 states its G3 choice up front. | Push 2 updates `AGENT-WORKFLOW.md` and `ALIGNMENT.md` (D42) together with the G2 code. "State the G3 gate design at the top of the P4 plan" is added to the P4 line of the backend roadmap and to "Open follow-ups". |
| 1 | Review stays strictly required. No Owner override. | As planned. |
| 3 | Overlay text is checked by our code only. | As planned. |
| 4 | Two pushes, baseline cloud run first. | As planned; the worker is not touched before the baseline run is green. |
| 2 | One live picture-edit call once billing is on. | Added (row A). |
| 6 | The fingerprint tests must really fail when SQL and Python drift apart. | A negative control: the Python fingerprint is recomputed with each of its six inputs changed in turn, and with the two version IDs swapped, and every result must differ from the SQL value. During the build the SQL recipe is broken once on purpose to watch the comparison test fail; that run is noted in the evidence log. |
| 8 | Warn before a paid new picture drops the overlay and crop. | Backend part: each item and each quoted paid action carries `will_drop` (`overlay`, `crop`), and the action's answer carries `dropped`. `UI-CONTRACT.md` gets the rule "confirm before a paid action when `will_drop` is not empty". The screen itself is a frontend follow-up. |
| 10 | Text drawn into a picture: a P4 follow-up, not a blocker. | Added to "Open follow-ups" under P4. |
| 7, 9 | Accepted. | No change. |

## Working rules from the owner (8 December 2026)

The owner said "start coding" with two standing rules. Both apply to this slice and every later one, and are saved to memory as the first action after plan mode ends.

### Rule 1: document everything a future change or decision needs

| What | Where it is written |
| --- | --- |
| Every decision and its reason, including ones made during the build (D42 to D44, the owner's answers, each trade-off of concerns 6 to 10) | `docs/agent/ALIGNMENT.md` |
| The lock order, the two invariants, every state and its allowed moves, every refusal code with its HTTP status, the fingerprint recipe, the retry times | `docs/agent/DATA-AND-API.md` |
| G2 as a database gate, what withdraws it, what P4 must read (`approved_content`) and must decide (G3 design) | `docs/agent/AGENT-WORKFLOW.md`, backend roadmap |
| Accepted risks and their limits | `docs/agent/THREAT-MODEL.md` |
| What was proven, at which evidence level, with the command; what is still open and what unblocks it | `docs/agent/PROGRESS.md` (evidence log and "Open follow-ups") |
| What the slice does for a user, how to start it (batch worker), new settings | `README.md`, `.env.example` |
| Why a module, a function or a database rule exists and what must stay true (not what the code does line by line) | Module docstrings, migration header comments, one comment above each trigger |
| Screen rules the backend now relies on (`will_drop`, `approval_withdrawn`, refusal texts) | `docs/agent/UI-CONTRACT.md` |
| This plan | `docs/superpowers/plans/2026-12-07-p3-4-studio-review-g2.md` |

### Rule 2: organized, reusable code with no repetition, efficient from the start

| Commitment | How |
| --- | --- |
| The seven item actions are one pipeline, not seven copies | One table of action specs in `domain/creative/studio.py` (item kind, price operation, version origin, model call or drawing). One API method starts any action; one worker runner finishes any action, with two strategies: generate and render. Each route is a typed body plus one shared handler. |
| One copy of the model-call code | `workers/creative_calls.py` is used by set generation and by the studio; the 855-line generation worker gets shorter. |
| One helper for each thing done in several places | Lock the campaign; queue a review (used by set close, a finished action, selection and the sweep); compute a review's `retry_at`; map a refusal code to its HTTP answer. |
| One SQL function per rule | `withdraw_content_approval` is called by all three triggers; `selection_fingerprint` is the only recipe in SQL. |
| Tests do not repeat either | Shared builders for sets, items and reviews; one parametrized test over the action table; endpoint-matrix rows built from the route list. |
| Efficient from the start | No query inside a loop: a set's reviews and operations are each read in one query. An index for every new lookup (selection by item, reviews by version, running operation by item, failed reviews by `retry_at`). No model call where code can decide (crop, overlay, restore). History is paged. |
| A check before each push | A reuse and simplification pass over the changed code, then the full gate. No new file over about 500 lines. |

## Critical points checked before implementation (revision 7)

Before any code, every assumption the plan stands on was checked against the real schema and code (read-only). Result: **three gaps in the plan, six points that constrain how the code must be written, and seven checks that can only be done during the build.** Sources are given so each can be viewed.

### A. Gaps found in the plan (fixed in revision 7)

| # | What was found | Where | Why it is critical | Fix |
| --- | --- | --- | --- | --- |
| A1 | **G2 could keep standing after an input change.** "Retry missing" puts a delivered set back to `running` while its ready items stay selected. `invalidate_content` leaves a running set to its worker, so until the worker closes it as stale the approval would name content made from old inputs. | `adapters/content_state.py:133-158` | An approval over content that no longer matches the campaign is the exact thing G2 must prevent. | `invalidate_content` also clears every selection side whose set no longer matches the campaign (running sets included) and withdraws G2 in the member's own transaction. `approved_content` also requires stage `content_approved`. A cloud test changes an input during "retry missing". |
| A2 | **A selected visual could stay unreviewed forever.** Reviews were queued only for sets with a visual and a text, but a visual from a visuals-only set can be selected together with a text from another set. | plan flow A against `domain/creative/generation.py:240` | G2 would be blocked with no way forward except a manual "review again". | Selecting a version that has no review queues one in the same transaction, and the scheduler sweep also covers selected versions. |
| A3 | **A daily quota cannot be told from a short rate limit today.** The adapters classify a failure by HTTP code only; every 429 is the same `model_rate_limited`. | `adapters/ai/copy.py:288-295` | Your condition B (retry at the quota reset) depends on telling them apart. | The reviewer adapter reads the provider's error detail for a per-day quota. When a 429 cannot be classified, the delay climbs by itself: 15 minutes, 1 hour, then the next reset time. So it never retries all day even if the detail is missing. |

### B. Points that constrain how the code must be written

| # | Fact verified | Where | What it forces |
| --- | --- | --- | --- |
| B1 | Inserting a version **locks the item row** inside the database trigger. | `creative_generation.sql:326-327` | Every studio transaction must lock the campaign **before** it inserts a version, or the lock order (campaign → set → item) is broken and a deadlock is possible. One shared helper does it; a cloud race test proves it. |
| B2 | Inside a trigger that runs with the owner's rights, `current_user` is the owner, not the API or worker role. Existing guards tell the two apart with `current_user <> 'adaura_worker'`. | `creative_generation.sql:145, 282` | The new selection guard must not use that test for the two changes made by triggers ("follow the item" and "clear the side"). It allows exactly those two and nothing else. Tested as the API role and as the worker role. |
| B3 | A material campaign edit writes the new stage first, then withdraws **all** approvals itself, then marks sets stale. | `adapters/campaigns.py:218-245` | `withdraw_content_approval` may move the stage only when it is exactly `content_approved`, and `PLANNED_STAGES` must include `content_approved` (`domain/campaigns/campaigns.py:63`). Otherwise a campaign could stay at `content_approved` with no approval. A second invariant is checked by the tests: **stage `content_approved` always has a standing G2.** |
| B4 | Every write to a campaign row raises its `revision`, and the campaign edit form saves with that revision. | `campaigns_core.sql:117`, `adapters/campaigns.py:223` | Withdrawing G2 makes an open campaign edit form stale (409 on save). This already happens on every stage move. The answer carries `approval_withdrawn` so the screen can reload. In a worker transaction `updated_by` does not change, so the audit row is the record of who caused it. |
| B5 | The G1 decision always starts a job and returns its `job_id`; G2 starts none. | `adapters/planning.py:335-379` | The decision answer's `job_id` becomes optional. The generated client types change; `generate-api-types.mjs --check` must be rerun. |
| B6 | Reviews run on the `batch` pool, which has 2 database connections and 4 tasks at once, and today only fetches competitor pages. The reviewer is not wired into any worker yet. | `settings.py:124`, `workers/run.py:21-32`, `workers/resources.py` | A batch worker must be running wherever G2 is used (local, cloud tests, deployment), or no review ever finishes. A review must never hold a connection during its model call. README start commands and `resources.py` are updated. |

### C. Checked and safe (no change needed)

- The approval table can hold a G2 target: `target_id` has no foreign key, the gate type already has `g2`, and the guard already limits `g2` to Owner and Editor (`campaign_planning.sql:10, 50, 129`).
- `stage` is free text with a pattern check; no other SQL names a stage except the G1 guard. Job kinds and notification kinds are free text.
- The worker may already insert jobs, outbox rows, notifications and audit rows, and change the shown version of an item in a delivered set. `ai_usage` already allows `review` and `edit`.
- No rule makes a stored file unique by its content, so restore by file copy is allowed. Storage has download and upload, no copy call, so restore downloads and uploads.
- Every version origin the plan uses already exists (`regenerated`, `edited`, `instructed`, `cropped`, `overlay`, `restored`, `recommendation`).
- Nothing deletes versions or their files. The daily purge removes only ended workflow threads and old progress events (`adapters/generations.py:818-826`), so FR-094 holds.
- A new plan can only be made at stage `brief` or `plan_review` (`adapters/planning.py:55`), so it always passes through the material edit that already marks sets stale.
- The rate-limit buckets the plan uses exist: 10 paid generations, 20 decisions and 30 free edits a minute.

### D. To check first during the build, in this order

1. **Baseline:** the whole `test_generation_cloud.py` passes on today's `main` before the worker is touched.
2. **Provider error shape:** what the Gemini SDK returns for a per-day 429, from its documentation and a recorded answer, before writing the classifier (A3).
3. **Gemini's reset time:** confirm midnight Pacific in the current documentation before fixing 08:05 UTC.
4. **Advisors** after each of the two migrations: every owner-rights function has a pinned `search_path` and no public execute.
5. **The old overlay tests** from P3.3 pass through the new `item_render` task right after push 1's migration.
6. **The fingerprint comparison fails** when the SQL recipe is broken on purpose (owner's answer 6).
7. **A batch worker runs** in the cloud test harness before the first review test (B6).

## Concerns and critical points (revision 5)

Each point was checked against the code or the progress tracker. They are ordered by how much they can hurt. "Changed" means revision 5 changed the plan because of it.

### Critical: you should know these before approving

| # | Concern | Why it matters | What the plan does | Your call |
| --- | --- | --- | --- | --- |
| 1 | **Nobody can approve content while the reviewer is down.** G2 needs a finished review of both selected versions. | If Gemini is down, rate-limited, or the daily AI cap is reached, G2 is blocked. The current key allows 20 text requests a day (PROGRESS, open follow-ups) and one set needs 5 to 7 reviews, so on this key live use would stop after about two sets. | It follows the FRS wording (FR-069, FR-077), so there is no "approve without review". **Changed:** a review that failed for a rate limit, an outage or a daily limit is retried by the scheduler by itself at its stored `retry_at` (owner's answer B), within the limit of 5 reviews per version. | Keep it strict (recommended), or tell me you want an Owner override. |
| 2 | **All three new AI uses are proven with fixtures only**: the reviewer, the picture edit and the text rewrite. | Our logic is proven. The model's behaviour is not: whether a score means anything, whether an edit keeps the garment, whether a rewrite follows the guidance. The picture edit cannot be tried at all (image quota is 0). The weights and caps of the score are my working values, not measured. | **Changed:** one live reviewer call and one live rewrite call are added as `live` tests, run only if the daily quota allows. Everything else is recorded as "not verified" in PROGRESS. | Switching on billing for the Gemini project removes this. |
| 3 | **Reviews are free for the customer and paid by AdAura.** A set of 3 to 5 visuals and 2 or more texts adds 5 to 7 model calls on top of the 4 to 7 that made it, and every edit adds one more. | Reviews count against the same daily limit as paid work (200 calls per business per day, `settings.py`). A day of heavy editing can make a paid action refuse. The text model is also missing from the price list, so each review is costed at the dearest rate. | Limits: 30 free actions a minute, 50 versions per item, 5 reviews per version; a review of a version no longer shown is skipped without a call. **Changed:** a crop or an overlay no longer calls the model. It reuses the review of the picture it was drawn from and our code rechecks only the format and the overlay text. | Tell me if you want an overlay's text judged by the model too. |
| 4 | **This is the largest slice so far**: 4 tables, about 10 database functions and triggers, 13 routes, 3 workers, and a split of the 855-line generation worker that was just verified. | One big commit is hard to check and slow to prove. Cloud tests run one at a time and each takes minutes. The whole `test_generation_cloud.py` file has not been run in one go yet (open follow-up), so there is no clean baseline to compare a refactor against. | **Changed:** two pushes instead of one, and the whole generation cloud file is run before the worker is split. | Say if you prefer one push. |
| 5 | **G2 will not use the LangGraph interrupt** that `AGENT-WORKFLOW.md` describes for approvals. G1 does; G2 becomes a database gate (D42). | It is a change to the documented design, and P4 must make the same choice for G3. | I recommend it: the built graph ends when a set is delivered, no model runs at G2, and a waiting thread only adds ways to fail. `ALIGNMENT.md` and `AGENT-WORKFLOW.md` are updated to say so. | Your approval of this plan is the owner decision. |

### Important: accepted trade-offs

| # | Concern | Why it matters | What limits it |
| --- | --- | --- | --- |
| 6 | **Approval is withdrawn by database triggers**, not by Python code. | No route or worker can forget it. But the behaviour is harder to see when debugging, the fingerprint recipe exists in SQL and in Python, and any future code that takes locks in another order can deadlock. | A test compares both fingerprints; one invariant query runs after every step of the cloud tests; a race test; Postgres ends a deadlock itself and the job retry recovers. The lock order is written into `DATA-AND-API.md` for P4. |
| 7 | **A failed paid action costs the customer 0 credits but can cost AdAura 2 model calls.** | Someone can ask again and again for an edit that fails (`not_changed`, `not_distinct`). | The generation rate limit, one running action per item, 50 versions per item and the daily caps. A model call in flight when a worker is killed is still not metered (existing accepted risk). |
| 8 | **Some behaviour may surprise a user.** | A paid new picture drops the overlay and the crop (add them again, free). 1:1 cannot be cropped to 4:5. A version in a stale set cannot be restored. Any change to a selected item withdraws the approval, even a free overlay. | Each has a clear refusal code or an `approval_withdrawn` flag. The frontend must explain them. |
| 9 | **A good score and no policy flag do not mean Meta will accept the ad.** | The policy checklist and the Feed format profile are fixtures, not yet checked against Meta. `approved_content` has no caller until P4, so its shape may still change. | Both are labeled as AdAura's advice, the recipe is versioned (`g2.v1`, `meta_policy.v1`), and the Meta check is an open follow-up for P4. |
| 10 | **A picture can carry text that tries to raise its own score, and this slice adds no automatic check for unwanted text or logos drawn by the edit model.** | The reviewer and the human at G2 are the only controls for what a picture shows. | The score never approves anything (LI-5), and our own caps are computed in code. Recorded in the threat model as an accepted limit. |

### What revision 5 changed in the plan

1. Two pushes instead of one (concern 4).
2. Transient review failures are retried by the scheduler (concern 1).
3. Crop and overlay versions reuse the source review with no model call (concern 3).
4. A baseline cloud run before the worker split, and two optional live calls (concerns 2 and 4).

## Requirement check (revision 4)

**Answer: all 16 requirements of this slice are covered. Four were covered only loosely, and the check fixed them.** Two (FR-077, FR-094) cannot be fully proven until P4 exists; what P3.4 proves and what P4 must add is stated.

| FR | What the FRS says | How the plan meets it | Proof in this slice | Verdict |
| --- | --- | --- | --- | --- |
| FR-048 | Select a preferred visual variant from the generated set. | `PUT selection` with a visual version. | Cloud: select, reload, the same version; G2's fingerprint names it. | Covered |
| FR-049 | Request regeneration of any individual visual variant deemed unsuitable. | `regenerate` on one visual; the others are untouched. | Cloud: other items unchanged, a new distinct version, one charge. | Covered |
| FR-062 | Manually edit any generated copy item before approval. | `edit` on any text item: primary text, headline, description, hashtags and call to action. | Cloud: the edited text becomes the selection and is the version reviewed. | Covered |
| FR-063 | Request regeneration of any copy item. | `regenerate` on one text, optional tone. | Unit and cloud: a new version with its own ID and number. | Covered |
| FR-064 | Select a preferred copy variant from the generated set. | `PUT selection` with a text version. | Cloud: select, revisit, the same version is what G2 approves. | Covered |
| FR-065 | Keep a version history of all copy items **within a campaign**, AI-generated and user-edited, and allow restoring any prior version. | Versions are append-only with origin and author. `restore` brings back any earlier version of an item. **Fixed:** a campaign-wide history read was missing. | Cloud: generate, edit, restore; the restored text is shown and every version remains. | Covered after fix 1 |
| FR-069 | **Automatically** review all generated visual and copy content against the active brief and brand profile **before** presenting it for approval. | Reviews are queued by the worker with no user action, record the plan version and brand version, and are required by G2. | Cloud: every shown version of a reviewable set gets a review; G2 refused without them. | Covered |
| FR-070 | Evaluate brand consistency: language, tone and visual preferences. | `brand_findings` has exactly those three dimensions. | Unit with a scripted reviewer: each dimension reported. A real model's judgement is not verified yet. | Covered at fixture level |
| FR-071 | Evaluate channel suitability **and** ad-format compatibility of each item. | **Fixed:** `channel_findings` now records two named results: `suitability` (the reviewer's judgement for Facebook Feed) and `compatibility` (our format check). | Unit: overlays over a fifth of the picture, text at its limits. | Covered after fix 2 |
| FR-072 | Advisory pre-check against **known Meta advertising policy requirements**, flagging **any elements** likely to cause rejection. | **Fixed:** revision 3 stored one free-text note. Now a versioned checklist `meta_policy.v1` and a list of flags, each naming the rule, the element (headline, primary text, image, overlay…) and the concern. | Unit: a policy-flagged fixture; the label "AdAura advice, not Meta's review decision" is always present. | Covered after fix 3 |
| FR-073 | Display a quality score between 1 and 10 for each reviewed item. | `score`, computed in code, checked by the database. | Unit, Hypothesis, and a database refusal of 0 and 11. | Covered |
| FR-074 | Display a concise explanation alongside the score. | `explanation`, at most 280 characters, stored with the review of one exact version. | Unit and cloud. | Covered |
| FR-075 | Exactly one prioritized improvement recommendation **per reviewed content item**. | Two plain columns per review, so a second cannot exist. An item scoring 10 still gets one. | Unit: several suggestions in, exactly one out. | Covered |
| FR-076 | Accept or reject the recommendation; accepting generates a revised version, rejecting leaves the current one unchanged. | `recommendation_decisions`; accept starts a paid action whose result is reviewed; reject stores a decision only. | Cloud: both paths. | Covered |
| FR-077 | Require explicit user approval of all reviewed content **before the campaign is submitted** to Meta. | G2 is the explicit approval of the selected, reviewed versions. `approved_content` is the only way P4 may read them and refuses without a standing G2. | Cloud: G2 refused when unreviewed, stale or withdrawn. **The submit refusal itself needs P4.** | Covered here; finished in P4 |
| FR-094 | Retain the complete generated-content history for each campaign **throughout the campaign lifecycle**. | Nothing is ever deleted or overwritten; history reads work in every campaign state. **Fixed:** the set list stops at 20 sets, so a paged campaign history is added. | Cloud: history readable for a stale set and after G2. **"After replacement, resubmission and completion" needs P4 and P5.** | Covered after fix 1; later states proven later |

**The four fixes:**

| # | Requirement | Gap | Fix |
| --- | --- | --- | --- |
| 1 | FR-065, FR-094 | History was only per item, and `GET generations` returns the newest 20 sets. A campaign with more would keep its history but could not show it. | New `GET /v1/campaigns/{id}/content-history`, paged by cursor: every set (stale ones too), every item, every version with origin, author, format check, review, the action that made it, and every G2 and recommendation decision. |
| 2 | FR-071 | One finding list mixed "is it suitable" with "does it fit the format". | Two named results per review: `suitability` and `compatibility`. |
| 3 | FR-072 | One text note cannot "flag elements" against "known requirements". | `policy_flags` (up to 5), each with a rule from the fixed checklist `meta_policy.v1`, the element and the concern. The reviewer may only use rules from the list; our code adds flags for listed risky phrases. The checklist is a fixture until it is checked against Meta's current policy in P4, like the format profile. |
| 4 | FR-126 (related) | Automatic reviews have no starter, so nobody was told when they finished. | One notice per set to the member who asked for it, when its last review ends: "N items reviewed, M could not be reviewed". A review a member asks for notifies them as any job does. |

**Related requirements this slice must not break:**

| FR | What it needs here | How |
| --- | --- | --- |
| FR-093 view generated and selected content | Selected content readable for any campaign | `GET selection` and the history reads work in every campaign state. |
| FR-119, FR-120 persistent state, resume after interruption | No progress lost on a restart | Operations, reviews, selection and approvals are rows; kill tests for a paid action and a review. |
| FR-121 pass approved output downstream | No re-entry in P4 | `approved_content` returns the exact approved versions. |
| FR-122 pause at each gate until an explicit approval **or rejection** | The campaign never moves past `content_review` by itself | Four tests: waiting (sweeps and reconcilers never approve), rejection, approval, replay. |
| FR-123 asynchronous | Nothing blocks the member | Every action answers 202 with a job. |
| FR-124 job status with a description | Each job is listed with what it does | Descriptions such as "Regenerate a visual", "Apply a text edit", "Review an ad item". |
| FR-125 automatic retries | Recoverable failures retried by rule | 3 job attempts with backoff for both workers. |
| FR-126 notify on completion or failure | See fix 4 | Item jobs notify their starter already; reviews get one notice per set. |
| LI-3 inspect and regenerate an unsuitable variant | Garment fidelity is the heaviest review criterion; regenerate exists | D44 weights. |
| LI-4 product facts, language, voice; editing and approval available | `unverified_number`, language and tone findings; manual edit; G2 | Revision 3 fix 5. |
| LI-5 a good score cannot authorise publication | Score is advice | No code path reads the score to approve. |

**One boundary to know (FR-065 "restore any prior version").** Restore works for any earlier version of an item in a set that is still current. A version in a stale set cannot be made current, because its set was made from inputs that changed. Its text is not lost: it stays in the history, and typing or pasting it into `edit` on a current text item brings it back as a new checked and reviewed version.

## What revision 3 adds to revision 2

Found by attacking revision 2 for deadlocks, wrong refusals, cost leaks and requirement wording:

| # | Gap in revision 2 | Fix |
| --- | --- | --- |
| 1 | **Deadlock risk.** The API locks campaign, then set, then item. A worker finishing an action locked the set and item, and the new selection trigger then touched the campaign. Two transactions could wait on each other. | One lock order everywhere: **campaign → set → item → selection → approval**. Every worker transaction that can change a shown version locks the campaign row first. |
| 2 | **A good edit refused as "unchanged".** The check used the perceptual hash, which ignores an even change such as "make the background darker". | "Same picture" is now a pixel comparison on a small copy of both pictures. The perceptual hash is used only for "near-copy of another item". |
| 3 | G2 could be approved while a selected item was still being regenerated, then withdrawn seconds later. | A running operation on a selected item is a G2 blocker (`item_in_progress`). |
| 4 | FR-075 can be read two ways: one recommendation per item, or one per response that covers several items. | Both hold: each review has exactly one, and every answer listing several reviews marks exactly one as `prioritized` (the lowest score; a tie goes to the visual). |
| 5 | The "product facts" check of LI-4 was missing. | Our code flags any number, percentage or price in the text that appears nowhere in the product description, key message, plan or overlays (`unverified_number`), and caps the score at 6. |
| 6 | Reviews ran for sets that cannot be reviewed yet (visuals but no text), spending AdAura's money early. | Reviews are queued only for a set with at least one visual and one text. |
| 7 | "Wrong script caps the score at 4" could never trigger: such text is refused before it is stored. | The cap applies to a language mismatch found by the reviewer (for example English text for a Roman Urdu brand) or by our script check. |
| 8 | A member was not told when their action withdrew G2. | Every answer and progress event carries `approval_withdrawn`, and the withdrawal writes an audit row with its reason. |
| 9 | "Review again" could be repeated without limit. | At most 5 reviews per version, then 409 `too_many_reviews`. |
| 10 | Nothing let P4 ask "is this content approved?" in one place (FR-077). | A read helper `approved_content(campaign)` returns the standing G2 with its exact versions or refuses. P4's package builder must use it. |
| 11 | The rule "an approval always names what is shown" was only tested case by case. | One SQL invariant query is asserted after every step of the cloud tests, and a Hypothesis state machine walks random action sequences over the pure rules. |
| 12 | The G2 guard did not recheck G1. | The guard also requires a standing G1 on the latest plan. |
| 13 | Evidence level of the brand-mismatch tests was overstated. | The fixture reviewer is scripted in unit tests. Whether a real model spots a tone or style mismatch stays "not verified" until a live run. |
| 14 | Text regeneration could not change tone. | Optional `tone` (one of the 8 existing tones) on a text regenerate. |

## What you get at the end

- Regenerate one visual or one text, edit a text by hand, edit a visual by instruction, crop, add an overlay, and restore any earlier version. Every action makes a new version; nothing is overwritten or deleted.
- A review of every shown version: a score from 1 to 10, a short reason, exactly one recommendation, brand findings, format findings and a policy note labeled as AdAura's advice.
- Accept a recommendation (a new paid version is made) or reject it (nothing changes).
- A selection of one visual and one text that follows your edits.
- G2: an Owner or Editor approves the exact selected versions. Any later change to them withdraws the approval.
- Full history of every item, readable at any time, in any campaign state.

## What differs from the plan you approved, and why

| # | Approved plan said | This plan | Why |
| --- | --- | --- | --- |
| 1 | The API writes `edited` and `restored` versions and answers 201. | **Every version is written by the worker.** A manual text edit and a restore answer 202. The API still checks the text rules first, so a rule break is an immediate 422 with the findings. | The built database refuses a version written by a member and requires the job that made it. One writer keeps "every stored version was checked by the worker" true. The new version needs a background review anyway. |
| 2 | Restoring a visual points a new version at the same stored file. | The worker **copies the file** into a new stored image and checks its sha256. No AI call, still free. | The database allows one version per stored image, made by the same job. |
| 3 | G2 waits at a `gate_g2` interrupt in the creative graph. | **G2 is a database gate.** The approval row and the stage change are one transaction. No graph thread waits. | The built graph has one thread per generation job and ends when the set is delivered. A campaign-level thread would add reset and resume failures and runs no model call. Approval stays human-only. |
| 4 | A version must be reviewed before it can be selected. | A shown version can be selected at once. **The review is required at G2.** | An edit to a selected item must become the selection (FR-062, FR-065), and it is not reviewed yet. |
| 5 | One route with an `action` field. | One route per action. | Each action has its own typed body, price and rate limit. |
| 6 | Overlays keep their own job. | Overlay, crop, restore and manual edit are one kind of **item operation**, one running per item. The overlay route keeps its URL and answers. | A free overlay finishing during a paid regenerate could otherwise push the paid picture aside. |
| 7 | "Accept a recommendation costs 2 credits." | Instruction edit 2, new visual 2, rewritten text 1. Shown before the click. | A text rewrite costs far less than an image. |
| 8 | Not stated. | A paid visual action gives a clean picture; an overlay or crop on the old version is **not carried over** (add it again, free). Restore brings a version back exactly. | Sending drawn text to the image model risks garbled text. |
| 9 | Not stated. | A new set and "retry missing" answer 409 `item_in_progress` while an item is being worked on. Item actions, selection and G2 answer 409 `generation_in_progress` while a set is generating. | A paid result is never discarded because another job changed the set under it. |

## Decisions for you to confirm

1. **D42 · G2 is a database gate**, and campaign *status* stays `Draft` through P3. P4 owns the move to `Review`.
2. **D43 · Every version is written by the worker**, with one running operation per item.
3. **D44 · Review scoring.** Visual weights: garment fidelity 35%, brand fit 25%, plan fit 20%, format fit 10%, clarity 10%. Text weights: brand fit 30%, plan fit 30%, clarity 25%, format fit 15%. Caps: language mismatch 4, unverified number 6. The recommendation is the suggestion of the lowest sub-score.
4. **Rates (sandbox placeholders):** `creative.item_regenerate` 2 (exists), new `creative.copy_regenerate` 1 and `creative.item_edit` 2.
5. **Limits:** instruction 3 to 300 characters; 50 versions per item; 5 reviews per version; free actions 30 a minute per user (existing bucket); 2 counted model calls per paid action.
6. **Settings added:** `ADAURA_GEMINI_REVIEW_MODEL` and `ADAURA_GEMINI_IMAGE_EDIT_MODEL`, defaulting to the text and image model already set.
7. **Policy checklist `meta_policy.v1`** (a fixture until checked against Meta in P4): misleading or unprovable claims, guaranteed results, personal attributes (addressing a viewer's body, health, religion, finances), before-and-after imagery, adult or revealing content, sensational or shocking content, discrimination, another brand's name or logo, and profanity.

## How it works, step by step

**Lock order.** Every transaction takes locks in this order and never the other way: campaign, set, item, selection, approval.

**A. Reviews after a set is delivered.** When the worker closes a set that has at least one visual and one text, the same transaction queues one review job per shown version (batch pool). A review job reads the 1024 px preview or the text, the approved plan and the brand snapshot, runs our own checks, calls the reviewer once (one corrected retry on bad output), computes the score in our code and stores the review. Sets delivered before this slice are picked up by a scheduler sweep.

**B. A paid item action** (regenerate, instruction edit, accepted recommendation).
1. The API locks campaign, set and item, checks them, checks the AI caps, the provider and the quoted rate, queues the job, holds the credits and writes the operation row, in one transaction. Short credits answer 402 and nothing is queued.
2. The worker rechecks (business writable, set still current, item still shows the version the member saw, hold still held), makes up to 2 counted model calls with no transaction open, and checks each result like any generated picture or text.
3. In one transaction, campaign locked first, it stores the image and the version, shows it, charges the hold, ends the operation and queues the review. On failure it releases the hold and leaves the item as it was.

**C. A free item action** (crop, overlay, restore, manual text edit). Same shape without a hold or a model call. Crop and overlay are always drawn from the picture the model made, with the crop and overlays the item shows now, so drawing twice never stacks.

**D. Selection.** The member picks one visual and one text. When a selected item later shows a new version, a database trigger moves the selection to it, raises its revision and withdraws G2. No code path can forget this.

**E. G2.** The member reads the selection, which carries its revision, fingerprint and blockers. They send `approved` or `rejected` with that revision and fingerprint. In one transaction the API checks again, inserts the approval (the database guard checks a third time) and moves the stage to `content_approved`. A rejection stores the feedback and leaves the stage at `content_review`.

**Progress events** on the existing stream: `item_started`, `item_ready`, `item_failed`, `review_ready`, `review_failed`.

## Data: migration `content_review`

Delivered as two migrations, one per push: `item_operations` (parts 1 to 3 below) and `content_review` (parts 4 to 7). Each is applied to the Supabase test project `AdAura`, renamed to the cloud version, pinned in `tests/unit/test_migrations.py`, advisors checked. Every table has RLS on `business_id`, explicit column grants and `revoke execute … from public`. Functions that run with the owner's rights filter by business themselves and are not callable by the runtime roles unless listed.

**1. Rates.** Insert `creative.copy_regenerate` v1 = 1 and `creative.item_edit` v1 = 2.

**2. `creative_versions`.** New nullable column `crop` (jsonb: `aspect`, `x`, `y`), allowed only on a picture. Insert grant for the worker only.

**3. `item_operations`** (one row per action on an item).
- Columns: `campaign_id`, `set_id`, `item_id`, `job_id` (unique), `action` (`regenerate`, `instruct`, `recommendation`, `crop`, `overlay`, `restore`, `edit`), `base_version_id`, `params` jsonb, `review_id`, `status` (`running`, `done`, `failed`), `attempts` (0 to 2), `failure_code`, `result_version_id`, `requested_by`, timestamps.
- One running operation per item (partial unique index).
- Insert: an Owner or Editor (`AD007` otherwise); the item is ready, `base_version_id` is the version it shows, the set is `complete` or `partial`. Status is forced to `running`.
- Update: the worker only; `running` → `done` or `failed`, once; `result_version_id` must be a version of that item made by that job. No delete.

**4. `content_reviews`.**
- Columns: `version_id`, `number`, `status` (`pending`, `reviewed`, `review_failed`, `skipped`), `job_id`, `reused_from`, `score` (1 to 10), `explanation` (≤ 280), `recommendation_kind` (`instruct`, `regenerate`, `rewrite`), `recommendation_text` (≤ 200), `criteria`, `brand_findings` (language, tone, visual style), `channel_findings` (`suitability`, `compatibility`), `policy_flags` (jsonb, up to 5: rule, element, concern), `policy_checklist`, `plan_version_id`, `brand_version`, `model`, `prompt_version`, `failure_code`, `retry_at` (set only on a failed row).
- Checks: a `reviewed` row has a score, a reason and one recommendation; any other status has no score. The recommendation is two plain columns, so a second one cannot exist.
- At most one `pending` or `reviewed` row per version. Failed and skipped rows stay as history.
- Insert: the worker, or a member asking for a new review (`pending` only). Update: the worker only, `pending` → a final status, once.

**5. `recommendation_decisions`.** `review_id`, `decision` (`accepted`, `rejected`), `operation_id`, `decided_by`, `voided_at`. One standing decision per review. The worker may only set `voided_at`, when the accepted action failed.

**6. `content_selections`.** One row per campaign: `visual_item_id`, `visual_version_id`, `copy_item_id`, `copy_version_id`, `revision`. A guard checks the member's role, that each version is the one its item shows, that the item is ready and of the right kind, and that its set belongs to this campaign and is `complete` or `partial`.

**7. Functions and triggers.**
- `selection_fingerprint(business, campaign)`: sha256 of `g2.v1`, the campaign, both versions, both review IDs and the approved plan version. Null while anything is missing.
- `withdraw_content_approval(business, campaign, reason)`: marks the standing G2 superseded, moves `content_approved` back to `content_review` and writes an audit row. Internal; reasons are `item_changed`, `selection_changed`, `set_stale`, `new_plan`.
- Trigger on `creative_items` when the shown version changes: a selected item's selection follows, revision + 1, G2 withdrawn.
- Trigger on `generation_sets` when a set becomes `stale`: selection sides inside that set are cleared, revision + 1, G2 withdrawn.
- Trigger on `content_selections` after a real change: G2 withdrawn.
- `guard_approval` gains a `g2` branch: a standing G1 on the latest plan, stage `content_review`, the selection's ID and revision, the fingerprint, both versions shown, both reviews `reviewed`, no running operation on either item. `supersede_on_new_plan` also withdraws G2.
- Worker-only functions for the scheduler: `orphaned_item_operations`, `stuck_reviews`, `unreviewed_versions`.

**Two invariants, as queries used by the tests:** (1) no standing G2 exists whose fingerprint differs from `selection_fingerprint` of its campaign; (2) no campaign is at stage `content_approved` without a standing G2.

## Rules (pure code, `adaura/domain/creative/`)

| File | Holds |
| --- | --- |
| `studio.py` (new) | Which action fits which item kind; limits; `check_instruction`; `check_edit` (reuses `check_copy`, never silently repairs a member's words); `crop_box(width, height, aspect, x, y)`; `source_of` (walk back to the model-made picture); operation keys and price per action. |
| `review.py` (new) | The rubric and its strict validation; `unverified_numbers(copy, known_text)`; `score(rubric, checks)`; `recommendation(rubric, kind)`; `prioritized(reviews)`; the `META_POLICY_V1` checklist and `policy_flags` validation (unknown rules dropped, listed risky phrases added); brand and format findings from our own checks; cleaning of everything the reviewer wrote. |
| `selection.py` (new) | `blockers(facts)`; `selection_fingerprint` (same recipe as SQL, compared in a cloud test); `stage_after(approved, reviewable)`; the pure model of "selection follows the item" used by the fakes and the state-machine test. |
| `generation.py` | `STAGE_APPROVED = "content_approved"` added to the request stages. |
| `campaigns/guide.py`, `campaigns/campaigns.py` | The new stage in the guide and in the stages a material edit resets. |

## Adapters

- `adapters/ai/reviewer.py` (new): `ContentReviewer` protocol with Fixture, Unavailable and Gemini classes and `make_reviewer`, following `adapters/ai/copy.py`. Prompt `review.v1`; everything from the business sits in data sections. The fixture gives stable sub-scores from the content, flags listed risky phrases for policy, and accepts a script so tests can force any answer or error.
- `adapters/ai/image.py`: `ImagePurpose.EDIT`, prompt `image.edit.v1`. The instruction goes in an `edit_request` data section; the fixed task says to change only what is asked, keep the garment, add no text or logos.
- `adapters/ai/copy.py`: optional `revise` (the current text) and `guidance`, prompt `copy.revise.v1`. Set prompts stay byte-identical, so `copy.v1` keeps its meaning.
- `adapters/image_processing.py`: `crop_to(data, box)` and `difference(first, second)` (mean pixel difference of two small copies).
- `adapters/studio.py` (new): `PostgresStudioStore` for item actions and history, plus worker helpers. `add_overlay` moves here.
- `adapters/reviews.py` (new): reviews, selection, recommendation decisions, the G2 decision and `approved_content` for P4.
- `adapters/generations.py`: set detail gains each item's review, latest operation and `selected`; `request` and `retry_missing` refuse while an item operation runs; `close_generation` queues reviews and uses `stage_after`.
- `adapters/content_state.py`: `invalidate_content` also handles `content_approved`, re-reads the stage after the triggers ran, and clears every selection side whose set no longer matches the campaign, running sets included (gap A1).
- `adapters/quotes.py`: the three item operations become quotable through the existing `GET /v1/billing/quote`.

## Endpoints

All writes are idempotent (`run_idempotent`), need a writable business and an Owner or Editor. Reads are open to every member and never depend on the campaign being editable. Another business's IDs answer 404. Every write that can withdraw G2 answers with `approval_withdrawn`.

| Route | Body | Answer | Cost |
| --- | --- | --- | --- |
| `POST …/items/{item}/regenerate` | `expected_version`, `rate_version?`, `tone?` (text only) | 202 `operation_id`, `job_id` | visual 2, text 1 |
| `POST …/items/{item}/instruct` | `instruction`, `expected_version`, `rate_version?` | 202 | 2 |
| `POST …/items/{item}/crop` | `aspect`, `focus_x?`, `focus_y?`, `expected_version` | 202 | free |
| `POST …/items/{item}/edit` | text fields, `expected_version` | 202, or 422 with findings | free |
| `POST …/items/{item}/restore` | `version_id`, `expected_version` | 202 | free |
| `POST …/items/{item}/overlays` (exists) | unchanged | 202, now also `operation_id` | free |
| `GET …/items/{item}/history` | | every version: origin, author, check, review, the action that made it, `derivative` for a crop or overlay | |
| `GET /v1/campaigns/{id}/content-history` | `cursor?`, `limit?` | every set, item and version of the campaign, stale ones included, with reviews, actions and decisions; paged | |
| `GET /v1/campaigns/{id}/selection` | | selection, revision, fingerprint, `ready_for_approval`, `blockers`, G2 decisions, the `prioritized` recommendation | |
| `PUT /v1/campaigns/{id}/selection` | `visual_version_id?`, `copy_version_id?`, `expected_revision` | 200 | |
| `GET /v1/campaigns/{id}/reviews` | | latest review of every shown version, one marked `prioritized`, each with the operation and price of accepting | |
| `POST /v1/campaigns/{id}/reviews` | `version_id` | 202 (review again) | free |
| `POST …/reviews/{review}/recommendation` | `decision`, `rate_version?` | accept 202, reject 200 | 2, 2 or 1 |
| `POST /v1/campaigns/{id}/decisions` (exists) | `gate: g2`, `target_version` = selection revision, `fingerprint`, `decision`, `feedback?` | 202; `job_id` is null for G2 | |

`…` is `/v1/campaigns/{id}/generations/{set}`. Paid routes use the generation rate bucket, free ones the free-edit bucket, G2 the decision bucket. Every new route gets a row in `tests/security/test_endpoint_matrix.py`.

## Workers

- `workers/creative_calls.py` (new): the image call, copy call, metering, upload and input loading, moved out of `workers/generation.py` (855 lines) with an explicit metering key. Both runtimes use them; the P3.3 tests must pass unchanged.
- `workers/studio.py` (new): `adaura.creative.item_generate` and `adaura.creative.item_render`, interactive pool, 3 job attempts, 75 s per model call, 180 s per attempt. `adaura.creative.render_overlay` is replaced by `item_render`; no overlay job is queued in any environment that matters, and the cloud tests start from a clean queue prefix.
- `workers/review.py` (new): `adaura.creative.review`, batch pool, 3 job attempts. When the last pending review of a set ends, it writes one notice to the member who asked for the set (the set row is locked first, so two reviews ending together write one).
- Every job has a plain description for the job list: "Regenerate a visual", "Rewrite a text", "Edit a visual", "Apply a text edit", "Crop a visual", "Add an overlay", "Restore a version", "Review an ad item".
- `workers/scheduler.py`: `reconcile_holds` also ends operations and reviews whose job died; `reconcile_jobs` queues missing reviews and failed reviews whose `retry_at` has passed (50 per pass).
- `workers/relay.py` routes, task registration and `workers/resources.py` wiring for the reviewer.
- No new process and no new database pool, so the connection budget is unchanged.

## Edge cases

### Item actions

| Case | Behaviour |
| --- | --- |
| `expected_version` is not the version shown | 409 `stale_version`. |
| The item already has a running operation | 409 `item_in_progress`. Other items can run at the same time. |
| The item is failed or blocked | 409 `item_not_ready`. "Retry missing" fills it. |
| The set is stale, failed or running | 409 `set_stale` / `set_not_delivered` / `generation_in_progress`. |
| The campaign is past Draft and Review | 409 `content_locked`. |
| The item has 50 versions | 409 `too_many_versions`. |
| Instruction or manual edit sent to the wrong kind of item | 422 `not_a_visual` / `not_a_text`. |
| Instruction too short, too long, with a link or hidden characters | 422 `invalid_instruction`. Nothing queued. |
| Manual edit breaks a Feed rule (length, link, more than 5 hashtags, call to action not allowed for the objective, wrong script) | 422 with every finding. Nothing queued. |
| Manual edit equal to the current text | 409 `nothing_to_change`. |
| The worker's own check of a manual edit fails | Operation `failed` with `format_blocked`. Item unchanged. |
| Crop to the ratio and focus already shown | 409 `nothing_to_change`. |
| Crop from 1:1 to 4:5 | 409 `crop_not_possible` (it would need enlarging). 4:5 → 1:1, and back to the full picture, work. |
| Focus point outside the picture | Moved inside; the window never leaves the picture. |
| Overlay on a cropped version, or crop of a version with overlays | Drawn again from the model-made picture with both, so nothing is doubled. |
| Overlay text too long, or Urdu where shaping is missing | Operation `failed` with `overlay_too_long` / `urdu_not_supported`, as today. |
| Restore the version already shown | 409 `already_current`. |
| Restore a version of another item | 404. |
| Restore a picture whose file is gone or whose sha256 no longer matches | Operation `failed` with `version_unavailable`. Item unchanged. |
| Restore a text that no longer passes today's rules | Operation `failed` with `format_blocked`. |
| Restore a version from a stale set | 409 `set_stale`. The text stays in the history and can be brought back with `edit` on a current item. |
| Regenerated picture is a near-copy of any picture in the set, its own earlier versions included | A counted attempt; a second call with different wording; then `failed` with `not_distinct`, 0 charged. |
| Instruction edit returns the same picture (pixel difference below the threshold) | Counted attempt, then `failed` with `not_changed`, 0 charged. A small real change such as a darker background passes. |
| Instruction edit drifts into a near-copy of another item | Counted attempt, then `failed` with `not_distinct`. |
| Model refuses, returns no image, or an unusable one | Counted attempt, then `failed` with the reason, 0 charged, item unchanged. |
| Regenerated text says the same as another variant | One corrected call, then `failed` with `copy_invalid`, 0 charged. |
| A rate limit, timeout or outage | Not counted against the 2 calls; the job retries with backoff. After 3 job attempts the operation fails, 0 charged. |
| The member's role is lowered after the request | The work was authorised when asked and finishes, as in P3.3. Further requests are refused. |

### Money

| Case | Behaviour |
| --- | --- |
| Not enough credits | 402 with `required` and `available`. Nothing queued, nothing held. |
| Rate changed since the price was shown | 409 `quote_changed` with the new price. |
| Business or platform AI cap reached before the request | 429 `ai_budget_reached` or 503 `ai_paused`. Nothing held. |
| Cap reached while the job runs | No further call; operation `failed`, hold released. |
| Provider switched off | 503 `generation_unavailable` before any hold. |
| Rate of 0 | No hold is made and the action runs free (D34). A hold already released generates nothing. |
| Worker killed after the picture is stored, before the charge | The rerun finds the version under the job's key, shows it and charges once. |
| Worker killed inside a model call | After the lease ends the job reruns; the attempt was counted before the call, so at most 2 calls are made. |
| The job dies for good | `reconcile_holds` marks the operation `failed`, releases the hold and frees the item. |
| The same request sent twice | Same idempotency key: the first answer is replayed. A new key: 409 `item_in_progress`. |
| Business becomes read-only after the request | The worker refuses before any model call; hold released. |
| Inputs change while an item action runs | The set becomes stale; the result is not stored and nothing is charged. |
| Free actions used to spend AdAura's money on reviews | 30 a minute per user, 50 versions per item, 5 reviews per version, and the daily AI caps count reviews. |
| Reviews use up the daily cap, so a paid action is refused | Possible by design: the cap protects AdAura first. The refusal names the reset time. Cap values are placeholders until metering. |

### Reviews

| Case | Behaviour |
| --- | --- |
| Bad JSON, a score of 0 or 11, a missing criterion, or text with links | One corrected call, then `review_failed` with `review_invalid`. The database also refuses an out-of-range score. |
| Several suggestions returned | Our code keeps the one from the lowest sub-score; ties follow a fixed order. Always exactly one. |
| Several reviews in one answer | Exactly one is `prioritized`. |
| Language mismatch | Brand finding `language: mismatch`; score capped at 4. |
| Tone or visual style does not match the brand | Named in `brand_findings`. |
| A number, percentage or price not found in the product, plan or overlays | Finding `unverified_number`; score capped at 6. |
| Policy-flagged content | One flag per element with its rule and concern, always labeled "AdAura advice, not Meta's review decision". It never blocks. |
| The reviewer names a policy rule that is not on the checklist, or more than 5 flags | Unknown rules are dropped and the list is cut to 5; the review is still valid. |
| An item with every sub-score at 10 | It still has exactly one recommendation, taken by the fixed order. |
| The last review of a set ends | One notice to the member who asked for the set, with how many were reviewed and how many were not. |
| The set has visuals but no text | No review is queued until a text exists, or until one of its visuals is selected (gap A2). |
| A version is selected and has no review | Its review is queued in the same transaction; the sweep also covers selected versions. |
| The version is no longer shown when its review starts | `skipped`, no model call. |
| A restored version whose source was reviewed | The review is copied with `reused_from`; no model call. The plan and brand cannot differ, because a change to either makes the set stale. |
| Provider switched off in settings | `review_failed` with `generation_unavailable`, no `retry_at`. The member asks again later. |
| Short rate limit, timeout or outage | The job retries with backoff; after 3 attempts `review_failed` with `rate_limited` or `provider_unavailable` and `retry_at` 15 minutes later (1 hour after a second failure). The scheduler queues a new review when `retry_at` has passed, while the version is still shown and has fewer than 5 reviews. |
| The provider's daily quota is used up (a 429 naming a per-day quota) | No job retry. `review_failed` with `quota_exhausted` and `retry_at` the next 08:05 UTC. The worker process stops making review calls until then; reviews that start meanwhile get the same `retry_at` without a call. |
| Our own daily AI cap is reached | `review_failed` with `ai_budget_reached` and `retry_at` the next 00:00 UTC (`spend_guard.next_reset`). No model call. |
| `review_invalid`, `ai_paused`, read-only business | No `retry_at`; never retried automatically. The member asks again. |
| A version made by a crop or an overlay | No model call. The review of the version it was drawn from is copied with `reused_from`; our code recomputes `compatibility` (ratio, overlay area), checks the overlay text for the listed risky phrases and the script, and recomputes the score. If the source has no finished review, a normal review runs. |
| "Review again" while one is pending, done, or after 5 tries | 409 `review_in_progress` / `already_reviewed` / `too_many_reviews`. |
| A review job is lost or dies | The sweep queues a missing review; `stuck_reviews` ends a dead one as `review_failed`. |
| A worker killed after storing a review | The rerun finds it; the index allows one per version. |
| Text inside a picture tells the reviewer to give a high score | The score never approves anything (LI-5) and our own caps still apply. Recorded as an accepted limit. |

### Recommendations

| Case | Behaviour |
| --- | --- |
| The review is not of the version shown | 409 `version_stale`. |
| Decide twice | Same key: replay. Another decision: 409 `already_decided`. |
| Accept without enough credits | 402; no decision is stored. |
| The accepted action fails | 0 charged; the decision is voided so the member can decide again. |
| The lowest sub-score of a visual is garment fidelity | The recommendation is a new picture (`regenerate`), because an instruction cannot repair the garment. |
| The suggestion is passed back to a model | Cleaned, capped at 200 characters and sent in a data section like a member's instruction. |
| Reject | A decision row only. The content is untouched. |

### Selection

| Case | Behaviour |
| --- | --- |
| A version that is not shown, from a stale set, or of the wrong kind | 409 `selection_invalid` with the reason. |
| A version of another campaign or business | 404. |
| `expected_revision` out of date (second tab) | 409 `stale_revision` with the current selection. |
| Only a visual or only a text chosen | Stored. G2 reports `no_copy` or `no_visual`. |
| Visual and text from two different current sets | Allowed. |
| A selected item gets a new version | The selection follows it, revision + 1, G2 withdrawn. |
| An unselected item changes | No effect. |
| The set of a selected item becomes stale | That side is cleared, revision + 1, G2 withdrawn. |
| Selecting the same pair again | 200, nothing changes, G2 stands. |
| A selection change and a finishing item action at the same moment | Both lock the campaign first, so one waits for the other. No deadlock. |

### G2

| Case | Behaviour |
| --- | --- |
| Selection incomplete, a review pending or failed, or a selected item being worked on | 409 `selection_invalid` with `blockers`. |
| Revision or fingerprint differs (content changed after the page loaded) | 409 `stale_approval` with the current values. |
| Stage is not `content_review` | 409 `not_in_review`, or `already_approved` when a G2 stands. |
| G1 no longer stands | 409 `plan_not_approved`. |
| Viewer, read-only business, other business | 403, 403 `read_only`, 404. |
| The same decision replayed with its key | The stored answer; one approval row. |
| Two approvers at the same moment | The campaign lock orders them; the second gets `already_approved`. The unique index is the backstop. |
| A paid action on a selected item finishes just after approval | The approval is withdrawn at once with reason `item_changed`. Both events are in the audit log. |
| Rejected with feedback | Stored; stage stays `content_review`. |
| Nobody decides | The campaign waits at `content_review` for as long as it takes. No sweep, retry or score ever approves. |
| The API crashes before commit | Nothing is stored and the stage did not move. |
| A worker or the AI tries to approve | Impossible: no insert grant, and the guard needs an acting Owner or Editor. |

### What withdraws G2

| Change | Effect |
| --- | --- |
| New shown version of a selected item | Selection follows, G2 withdrawn, stage `content_review`, new review needed. |
| A different version selected | G2 withdrawn. |
| A failed action on a selected item | Nothing changes; G2 stands. |
| Product images, main image, model, fitting or mode | Sets stale, selection cleared, G2 withdrawn, stage `creative_input`. |
| The same change while the selected item's set is running again ("retry missing") | The selection side is cleared and G2 withdrawn at once, in the member's transaction; the worker later closes that set as stale. |
| Material campaign edit | As above, G1 withdrawn too, stage `brief` (already built). |
| New plan version | G1 and G2 withdrawn. |
| A new set or "retry missing" | G2 stands. When the set closes the stage returns to `content_approved`. |
| Brand profile edit | Nothing: the brand is a snapshot (FR-020). |

## Review focus

The five inputs most likely to bite, each with a named test:
1. A paid regenerate and a free overlay on the same item at once: the second is refused and the paid picture is shown.
2. An edit to the selected text between loading G2 and approving it: 409 `stale_approval`, never an approval of unseen text.
3. A worker killed between storing a paid picture and charging it: one version, one charge.
4. A reviewer answer that is valid JSON but wrong (score 11, two recommendations): never stored as `reviewed`.
5. A set delivered before this slice: reviewed by the sweep, then selectable and approvable.

## Tasks

Each task is test-first and ends green on ruff, mypy, import-linter and its own tests.

**Before task 1:** run the whole `test_generation_cloud.py` file once on the current `main`, so the worker split in task 4 has a clean baseline.

**Push 1 (studio edits and history):** the `studio.py` part of task 1, a first migration `item_operations` (rates, the `crop` column, `item_operations`), the picture-edit and text-rewrite parts of task 3, tasks 4 and 5, their routes and history reads from task 8, their cloud tests and docs. **Push 2 (reviews, selection, G2):** everything else, in the migration `content_review`. Each push runs the full gate, updates README and PROGRESS, and leaves `main` working: after push 1 edits work and nothing depends on a review yet.

1. Domain `studio.py`, `review.py`, `selection.py` with unit and Hypothesis tests: score always 1 to 10 and repeatable; crop window always inside the picture; `stage_after`; a state machine over random selects, edits, stale sets and approvals that asserts the invariant.
2. Migration `content_review`, applied to the cloud project, pinned, advisors checked.
3. Reviewer adapter, image-edit and copy-revise prompts, `crop_to` and `difference`, with fixture and response-reading tests.
4. Extract `workers/creative_calls.py`; the P3.3 worker tests pass unchanged.
5. `adapters/studio.py` and `workers/studio.py`; overlay moved onto item operations.
6. `adapters/reviews.py` and `workers/review.py`; reviews queued at set close; scheduler sweeps.
7. Selection, the G2 decision and `approved_content`; `invalidate_content` and `close_generation` use `stage_after`.
8. Routes, endpoint matrix rows, OpenAPI export and client types.
9. Cloud tests, then docs: README, PROGRESS with open follow-ups, DATA-AND-API, THREAT-MODEL, ALIGNMENT (D38 final, D42 to D44), AGENT-WORKFLOW note on G2, `.env.example`.

## Verification

From `api/`: `ruff check`, `mypy adaura`, `lint-imports`, `pytest -m "not integration"` with the 77% and 90% coverage gates, `pytest tests/security`, Semgrep, pip-audit, then the OpenAPI export and `node scripts/generate-api-types.mjs --check` in `client/`.

Cloud (`ADAURA_RUN_CLOUD_TESTS=1`, runtime roles, fixture adapters), each test run alone first, the invariant query asserted after every step:
- Set delivered → reviews appear → select → reload → the same versions → G2 approved → stage `content_approved`.
- Edit the selected text → selection follows, G2 withdrawn with an audit row → new review → approve again.
- Regenerate one visual: other items untouched, new distinct version, one charge. Kill the worker between store and charge: one version, one charge.
- Regenerate and overlay on one item at once: one is refused.
- A selection change racing a finishing item action: both commit, no deadlock.
- Restore: new version, copied file, history complete, review reused.
- Accept a recommendation: new reviewed version; reject: nothing changes; a failed accept can be decided again.
- G2 refused for an unreviewed selection, a stale fingerprint, a Viewer and business B (404).
- The API role cannot write a version or a `reviewed` row; the worker role cannot insert an approval; a score of 11 is refused by the database.
- Input change after G2: sets stale, selection cleared, stage `creative_input`.
- A set delivered without reviews is reviewed by the sweep.
- FR-122 at G2: waiting (scheduler ticks run, the stage does not move), rejection, approval, replay.
- Campaign history: every version of a stale set and a current set is returned across pages; one notice arrives when a set's reviews finish.
- SQL and Python fingerprints agree.
- A crop and an overlay get a review with no model call (the usage count does not rise).
- Review retries: a review failed for an outage is queued again only after its `retry_at`; one failed for a daily limit is not queued by any scheduler pass before the reset time and is queued by the first pass after it (the time is set through the ops role); one failed for a bad answer is never queued. Unit: after a daily-quota answer the worker makes no further review call.
- Fingerprint negative control: each of the six inputs changed in turn, and the two versions swapped, gives a value different from SQL. The SQL recipe is broken once on purpose during the build and the comparison test must fail.
- Live, once billing is on (`-m live`, cheapest models): one review, one text rewrite, one picture edit. Until then they are recorded as not verified.
- The whole of `test_generation_cloud.py` and the full cloud suite (an open follow-up from P3.3).

CI (Foundation, Security, CodeQL) green on `main` after the push.

## Security notes for the threat model

- A member's instruction and the reviewer's suggestion reach a model only in data sections; the fixed task limits what an edit may do.
- Everything the reviewer writes is cleaned and length-capped before it is stored or shown.
- A picture or text can try to steer its own score. The score is advice, never approves, and our caps are computed in code.
- Approval can only be written by the API role for an acting Owner or Editor; the database rechecks the role, the stage, the selection and the fingerprint.
- Withdrawal is done by database triggers, so no worker or route can leave an approval standing over changed content.
- Free actions cost AdAura review calls: rate limit, version cap, review cap and the daily caps bound it.

## Not in this slice

| Item | Where |
| --- | --- |
| Publishing package and its previews (FR-066 to FR-068), and the publish refusal of FR-077 | P4 |
| Campaign status `Draft` → `Review` | P4, with the package |
| Live Gemini review and image-edit evidence | When the key has quota; fixtures prove our logic only |
| Carrying overlays and crop across a paid visual action | Later, if you want it |
| Automatic retry of a review that failed for a bad answer, a paused platform, a switched-off provider or a read-only business | The member asks again; the scheduler retries only missing reviews and failures that carry a `retry_at` |
| An Owner override to approve without a review | Not planned: FR-069 and FR-077 require the review |
| A notification to other members when G2 is withdrawn | Later; the audit log and the answers carry it now |
| Frontend | When you say |

## Open follow-ups this slice will add to PROGRESS

- Owner action: switch on billing for the Gemini project. Then run the three live calls (review, text rewrite, picture edit); not verified until then.
- P4: state the G3 gate design (graph interrupt or database gate) at the top of the P4 plan.
- P4: decide on an automatic check for unwanted text or logos drawn into a picture; the human at G2 is the control until then.
- Frontend: confirm before a paid action when `will_drop` is not empty, and explain the refusals of concern 8.
- Whether a real model reports tone and style mismatches (FR-070): fixture evidence only.
- Review prompt quality, scoring weights and caps: placeholders until model selection runs our fashion test set.
- Rates for the three item operations: sandbox placeholders.
- The policy checklist `meta_policy.v1`: a fixture, to be checked against Meta's current advertising policy in P4.
- FR-077 submit refusal and FR-094 history after replacement, resubmission and completion: proven in P4 and P5.
- Whether a picture can steer the reviewer's score: accepted limit, to be measured in model selection.
- The pixel-difference threshold for "same picture": a working value, to be tuned on real edits.
