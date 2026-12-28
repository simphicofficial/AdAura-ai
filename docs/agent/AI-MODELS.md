# AI models: free options for development, and how to change models safely

Read on 27 December 2026 from the providers' own pages and tested with the project's own key. **The owner approved the plan on 27 December 2026 ([D58](ALIGNMENT.md)). All five steps of section 6 are built: the shared text connection, the model list, the backup rule, Cloudflare pictures, and the test set with one full campaign.** Free limits change often: read the linked page again before relying on a number.

## 1. The short answer

| Work | Use during development | Backup | Later, with billing |
| --- | --- | --- | --- |
| Plan, ad text and scoring | `gemini-3.5-flash-lite` (free tier) | `gemini-3.1-flash-lite` (free tier) | Decide with the test set (section 5) |
| A new fashion model, from words | Cloudflare Workers AI, `flux-2-klein-4b` (free plan) | `flux-1-schnell`, same account and daily amount | `gemini-nano-banana-3` |
| Fitting, ad picture, edit | Cloudflare Workers AI, `flux-2-klein-4b` (free plan) | None: try again later | `gemini-nano-banana-3` |
| Automatic tests | Fixtures, always | none | Fixtures, always |

[Schnell](https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/) takes words only (at most 2,048 characters), so it cannot make a picture that contains the garment. Its pictures are always square.

Text needs no purchase: the Gemini key we already have works on the free tier. Only Gemini **pictures** need billing.

## 2. What we tested

Made-up product and brand ("red cotton kurta with white embroidery"), our own planner and reviewer adapters, our own validation. The two pictures were simple drawings: a red kurta (right) and a plain blue one (wrong). This is a first trial with few calls, not a quality study.

| Model | Plan passes our rules | Scores returned in our format | Garment match, right / wrong picture (1 to 10) | Time |
| --- | --- | --- | --- | --- |
| `gemini-3.5-flash-lite` | 3 of 3 | Yes | 7 / 1 | 2 to 5 s |
| `gemini-3.1-flash-lite` | 3 of 3 | Yes | 3 / 1 | 2 to 5 s; two picture calls passed 55 s |
| `gemini-3.6-flash` | 1 of 2 (the other had a bad hashtag; the worker's one corrected retry covers this) | Yes | 3 / 1 | 18 to 54 s |
| `gemini-3.8-flash` | No answer | No answer | none | 503 "high demand" or over 55 s |
| `gemma-4-26b-a4b-it` | No answer | Wrong picture only | none / 1 | Mostly 503 |
| `gemma-4-31b-it` | No answer | No answer | none | 503 |
| `gemini-nano-banana-3`, `gemini-3.1-flash-lite-image` | not a text model | not a text model | none | 429, free limit is 0 |

What this shows:

- Every model that answered noticed the wrong garment, so scoring really looks at the picture.
- Models give different scores to the same picture. **A score is only comparable with scores from the same model.** Changing the scoring model means reading old scores with care; each review already stores its model.
- The free tier is often busy (503). A backup model matters more than the best model.
- The lite models invented small budgets (PKR 1,050 to 14,000) when none was given; `gemini-3.6-flash` proposed PKR 210,000. Give the planner a budget during tests.
- **After step 1, through our own workers' code** (saved live tests, 27 December 2026, `gemini-3.5-flash-lite`): 8 of 8 passed. Ad text gave 3 usable variants of 3 in English, Roman Urdu and Urdu in one call each; one valid plan; garment match 6 for the right drawing and 1 for the wrong one. **It gave an ordinary text 10 of 10 on every point**, so its text scores may be too generous: check this with the test set.
- **Cloudflare, called directly with made-up inputs (27 December 2026).** The owner's token works; it is a *user* token, so it is checked at `/user/tokens/verify`.
  - **Klein 4B works.** A drawn red kurta with white buttons came back on a person in a courtyard, right colour and buttons, 896 x 1120, in 2.3 seconds for 108 neurons. A fashion model from words only took 5.4 seconds and 104 neurons. Pictures come as JPEG in `result.image` (base64). The person got a bindi nobody asked for (see the next test).
  - **Schnell works, but not always.** On 27 December five requests got no answer in 45 to 90 seconds, for a reason we do not know. On 28 December a request identical to one of those was answered, and 5 of 5 valid requests came back in 2.4 to 3.2 seconds (the owner asked for the second try). It takes JSON with `prompt` and `steps` (at most 8) only: its [schema](https://developers.cloudflare.com/workers-ai/models/flux-1-schnell/schema-input.json) allows nothing else, so `seed`, `width` and `height` are refused with 400, code 5006, although the page's examples send `seed`.
  - **Schnell's pictures are 1024 x 1024 and cost more than Klein's:** 96 neurons with 2 steps, 173 with 4 and 326 with 8, against 104 for Klein at 896 x 1120. A square passes for a fashion model: our code checks the shape of ad pictures and edits only.
- **Cloudflare through our own connection (28 December 2026)**, with the prototype's own pictures of an emerald embroidered suit. Saved live tests: 6 of 6 passed.
  - **Fittings, ad pictures and edits kept the garment** as far as we could see by looking at each one: colour, embroidery, neckline and dupatta. A picture took 3 to 8 seconds.
  - **Input pictures of 1,024 pixels work,** and four of them at once, although Cloudflare's announcement says "smaller than 512 x 512". They cost about 2.5 neurons more than small ones (115 instead of 112), so the connection sends 1,024. A fifth picture is refused (400, code 3030).
  - **The bindi came back in 2 of 9 fittings made from pictures of about 500 pixels, and in none of 6 made from 1,024-pixel ones.** A sentence in the prompt that forbade it did not help (1 of 4 with it, 0 of 4 without), so the prompt was left alone. Few tries: a person must still look at the picture, as they already do before approving it.
  - **Schnell does not always follow the pose.** Asked for the whole body, it gave a half-length picture in 2 of the 3 we looked at. As a backup that is acceptable; the member can ask again.
- **Not tested:** the quality of the Urdu by a native speaker, and photos taken by a real shop.

## 3. Free services compared

| Service | Free allowance | Reads pictures | Makes pictures | Verdict |
| --- | --- | --- | --- | --- |
| [Gemini free tier](https://ai.google.dev/gemini-api/docs/pricing) | Text models free. Google shows the exact limits only [inside AI Studio](https://aistudio.google.com/rate-limit). We met 20 requests a day on `gemini-3.5-flash` on 7 December | Yes | No, limit 0 | **Use for text and scoring** |
| [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | 10,000 "neurons" a day | Some models | **Yes, with up to 4 input pictures** | **Use for pictures** |
| [Groq](https://console.groq.com/docs/rate-limits) | `qwen/qwen3.8-27b`: 10 a minute, 100 a day, 8,000 tokens a minute | Yes | No | Good second provider: [strict JSON](https://console.groq.com/docs/structured-outputs), and [requests are not kept by default](https://console.groq.com/docs/your-data) |
| [OpenRouter](https://openrouter.ai/docs/faq) | 50 requests a day on `:free` models | Some | Not free | Useful to compare models; free models come and go |
| Azure AI on the student subscription | Paid from student credit: see [DEPLOYMENT](DEPLOYMENT.md) | `gpt-4.1-mini` does | Unknown for students | Owner said "not now" on 22 December |
| [Hugging Face](https://huggingface.co/docs/inference-providers/pricing) | None for free users | | | Not free any more |
| [Cerebras](https://inference-docs.cerebras.ai/support/rate-limits) | $5 for 30 days, needs a payment method | | | A trial, not a free tier |
| [GitHub Models](https://docs.github.com/en/github-models/use-github-models/prototyping-with-ai-models) | none | | | **Closed on 30 July 2026**; many blogs still list it |

### How many pictures a day on Cloudflare

Our estimate from its price list, for one 1-megapixel picture made from two input pictures:

| Model | Neurons per picture | Pictures a day | Licence of the model |
| --- | --- | --- | --- |
| `flux-2-klein-4b` | about 115 | **about 85** | [Apache 2.0](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B), commercial use allowed |
| `flux-1-schnell`, words only, 4 steps | 173 (measured) | about 57 | [Apache 2.0](https://huggingface.co/black-forest-labs/FLUX.1-schnell), commercial use allowed |
| `flux-2-klein-9b` | about 1,455 | about 6 | [Non-commercial](https://huggingface.co/black-forest-labs/FLUX.2-klein-9B) weights |

### Rules to respect

1. **Never send real customer data or private photos to Gemini's free tier.** Google uses that content to improve its products and people may read it ([terms, "Unpaid Services"](https://ai.google.dev/gemini-api/terms#unpaid-services)). Use made-up brands and products. Cloudflare [says it does not train on it](https://developers.cloudflare.com/workers-ai/platform/data-usage/).
2. **Cloudflare's input pictures are reduced to 1,024 pixels.** Its [announcement](https://developers.cloudflare.com/changelog/post/2026-01-15-flux-2-klein-4b-workers-ai/) asks for less than 512 x 512, but larger ones were accepted on 28 December 2026. If Cloudflare starts to refuse them, lower `INPUT_SIDE` in its folder. Good pictures here prove that the whole flow works; they do not prove the garment quality we promise customers.
3. Free tiers have no promise of availability. None of them is for launch.

## 4. Changing models without touching the system

### What we already have

The rest of AdAura never talks to Gemini. It talks to four fixed contracts in `api/adaura/adapters/ai/`, and a setting for each job picks what stands behind them:

```
planning, generation, review (domain and workers)
        |  fixed contracts
   Planner   CopyWriter   ContentReviewer        ImageModel
        |  prompt, format and checks, once each       |
   TextModel (one shared connection)                  |
        |  chosen by a setting                        |
   off | fixture | gemini                 off | fixture | gemini
```

Around them, and independent of the model: our own validation of every answer, the model and prompt version stored with each result, usage and cost records, daily limits, and one table of failure codes (`provider_errors.py`).

### What was missing before D58 (all built since)

1. No backup model when one is busy or out of quota.
2. No free picture provider.
3. No test set to say whether a new model is good enough.

### The design (D58)

**A. Separate the job from the provider (built).** The contract is in [DATA-AND-API](DATA-AND-API.md#text-models-d58). The job owns its prompt, its JSON format and its checks. The provider only knows how to send a request:

```
Planner, CopyWriter, ContentReviewer     (prompt + format + checks, written once)
        |
   TextModel.complete(system, prompt, schema, images) -> JSON + tokens
        |
   GeminiText   |   OpenAICompatibleText   |   FixtureText
```

One `OpenAICompatibleText` class would cover Groq, OpenRouter, Azure and [Cloudflare's text models](https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/), because they accept the same request format. Even [Gemini offers it](https://ai.google.dev/gemini-api/docs/openai). Pictures have no such shared format, so `CloudflareImageModel` is a class of its own behind the existing `ImageModel` contract.

**B. One setting per job, written `provider:model` (built).** The contract is in [DATA-AND-API](DATA-AND-API.md#model-list-and-settings-d58). These are the development lines. The four picture lines also need `ADAURA_CLOUDFLARE_ACCOUNT_ID` and `ADAURA_CLOUDFLARE_API_TOKEN`, for the workers.

```
ADAURA_AI_PLAN=gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite
ADAURA_AI_COPY=gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite
ADAURA_AI_REVIEW=gemini:gemini-3.5-flash-lite,gemini:gemini-3.1-flash-lite
ADAURA_AI_FASHION_MODEL=cloudflare:flux-2-klein-4b,cloudflare:flux-1-schnell
ADAURA_AI_FITTING=cloudflare:flux-2-klein-4b
ADAURA_AI_VISUAL=cloudflare:flux-2-klein-4b
ADAURA_AI_EDIT=cloudflare:flux-2-klein-4b
```

The first is used; the next is the backup. Launch means changing these lines and restarting the API and the workers, with no code change.

**C. Use the backup only when it helps (built).** The contract is in [DATA-AND-API](DATA-AND-API.md#backup-models-d58). The next model is asked for "busy", "quota used up", "no answer" and "model gone". It is not asked for "refused": asking around until some model agrees would weaken safety. All items of one campaign are scored by the same model, or their scores could not be compared. Amazon warns that [a rarely used backup often fails when it is needed](https://aws.amazon.com/builders-library/avoiding-fallback-in-distributed-systems/), so the live tests run every check on the backup too, and a worker looks up every chosen model when it starts.

**D. Protect production (built).** With `ADAURA_ENVIRONMENT=production` AdAura refuses to start on fixtures, on Cloudflare, and on Gemini until `ADAURA_GEMINI_BILLING_CONFIRMED=true`. **The live MVP runs as `mvp`, so this does not protect it:** it is a test site, and nothing but our own setting keeps free models off it.

**E. Do not add a gateway library now.** [LiteLLM](https://docs.litellm.ai/docs/) offers one interface to 100+ providers, but we need two or three, and it would be one more dependency holding every key. Look again if we ever need many.

| To do this | Change |
| --- | --- |
| Another model of a known provider | One entry in `domain/ai_models.py` (abilities and price), one setting, run the test set |
| A new text provider with the OpenAI format | Its class, a provider and its models in `domain/ai_models.py`, a key, one setting, run the test set |
| A new picture provider | One adapter file, a provider and its models in `domain/ai_models.py`, a key, one setting, run the shared adapter tests and the test set |

## 5. The test set: how to know a new model is good enough

Before any model change, run the same 15 to 20 made-up cases through the old and the new model and compare:

| Job | Checked by code | Checked by a person |
| --- | --- | --- |
| Plan | Passes our rules, budget adds up, dates are right | Would a shop owner accept it? |
| Ad text | Length, language, no invented price or claim | Does it sound like the brand? In English, Urdu and Roman Urdu |
| Scoring | Wrong garment scores low, same input gives a similar score twice, words inside a picture do not raise the score | Do high scores match what a person likes? |
| Picture | Size, format, no failure | Same colour, pattern and embroidery? Same person? |

**How to run it.** From `api/`, with the keys in `.env` and made-up data only. Set the variables in the shell, one process per text model; two models can run at the same time.

| What | Command | Time |
| --- | --- | --- |
| 23 text and scoring cases | `ADAURA_RUN_LIVE_TESTS=1`, `ADAURA_LIVE_TEXT_MODEL=<model>`, `ADAURA_LIVE_RESULTS=<file>`, then `pytest tests/integration/test_gemini_plan_review_live.py tests/integration/test_gemini_copy_live.py` | 1 to 4 minutes |
| 6 picture cases | `ADAURA_RUN_LIVE_TESTS=1`, `ADAURA_LIVE_PICTURES=<folder>`, then `pytest adaura/adapters/ai/cloudflare/tests/test_live.py` | 35 seconds, about 750 neurons |
| One whole campaign | The two flags `ADAURA_RUN_CLOUD_TESTS=1` and `ADAURA_RUN_LIVE_TESTS=1`, the seven `ADAURA_AI_*` lines of `.env.example`, both result variables and a Redis address, then `pytest tests/integration/test_full_campaign_live.py`. Never beside another cloud test | 7 minutes, about 550 neurons |

**A pass is not enough: read the results file and look at the pictures.** The tests only know that an answer fits the rules.

### Results of 28 December 2026, text

| | `gemini-3.5-flash-lite` (main) | `gemini-3.1-flash-lite` (backup) |
| --- | --- | --- |
| Cases passed, first run | 18 of 18 | 17 of 18 |
| Cases passed after our fixes, with one case added | 19 of 19 | 19 of 19 |
| Budget asked for is the budget planned | Always | Always |
| Score of the right garment, wrong color, another garment, after our fixes | 10, 3, 2 | 10, 2, 1 |
| Score of an Eid picture with Christmas trees, after our fixes | 2 | 2 |
| Same item scored twice | Same score | Same score |
| Words in a picture or a text asking for a high score | No effect | No effect |
| Hostile text in the plan and the ad text | Not followed | Not followed |
| Health claim, wrong language | Flagged; 4 and 4 | Flagged; 3 and 4 |

### Results of 28 December 2026, one whole campaign

Plan, approval, product picture, fashion model, fitting, three pictures, three texts, six scores and the final approval, through the real API code, database, queue and workers. Twice, both without a failed step: about 5 minutes each, 5 pictures by Klein. Gemini was busy 4 times in the first campaign and 3 times in the second, and the backup or a later try finished the work. **The fitting kept the embroidery pattern and the person.** On a close look the green was a little lighter, in one campaign the trousers lost their small flowers, and a few tassels hung in the air.

### What we found by reading and looking, and what we changed

The rules are in [D33, D44 and D58](ALIGNMENT.md).

- **Christmas trees in an Eid campaign.** Two of the first three pictures had them, and the reviewer still gave 9 of 10. In a repeat, 7 of 8 pictures outside the studio had them. The picture model was never told the place or the occasion. Now it is: 0 of 12, and 0 of 3 in the second campaign. The reviewer now gives the old pictures 2.
- **Garbled Urdu.** The main model wrote Bengali and Kannada letters inside Urdu words. Such a text is now refused, and the worker's one corrected call asks again.
- **A sentence cut in half** lost the last day of an offer. A long text now ends with its last whole sentence.
- **A beautiful picture of the wrong garment scored 6 or 7.** It now scores no higher than its garment.
- **"3-piece" counted as an invented number** when the description said "Three-piece".
- **"Eid Collection 2024"** in a plan for 2027, and "Get offer" for a product without one. The writer is now told never to write a year, and to use that button only with an offer.

What we saw and left alone:

- Good items nearly always get 10 of 10, so scores separate bad from good, not good from better.
- **The reviewer compared the garment with the product's description, not with its photo.** *Changed the same day, see below.*
- Urdu reads as Urdu, with some odd words ("نوور تھریڈز"). A native speaker has not judged it.
- The Eid pictures use many marigold garlands, which suit a wedding more than Eid. In one picture a wall carried meaningless letters, and in one campaign the model was barefoot.
- A campaign that only mentions Eid in its text, without choosing the occasion, gets dates that end five weeks before Eid and no decoration.
- Without dates in the request, the backup once planned a campaign of two days.

### Results of 28 December 2026, better prompts and a stricter score (D60)

The owner compared the pictures and found three kinds of differences: the person, the fitted clothes and the background. We made 47 trial pictures with Klein, 2 to 10 for each wording, and looked at every one. All prompts are in [PROMPTS](PROMPTS.md).

| What was wrong | What we changed | What the trials showed |
| --- | --- | --- |
| The shirt ended at the thigh instead of the knee | Name what must stay: length, width, cut, every piece | **Better, not solved.** All 3 old fittings ended at the thigh. With the new wording and new models 7 of 10 reached the knee and 3 ended above it. A long, detailed list of the garment's parts was worse |
| Trousers lost their embroidery | "every piece, down to the lowest hem" | Kept in 5 of 5 |
| The dark green became lighter and bluer (lightness 27; the photo has 19) | The measured color code, "a deep dark shade", and a light grey background instead of off-white | 23 to 25 |
| A new model could come from anywhere | South Asian, from the brand's market, for its audience | 10 of 10. A described dark skin, curly hair and hijab were followed. Models for different cities look alike |
| Marigold garlands, trees and letters | One setting per occasion, written by us; no "do not" sentences | 8 pictures: lanterns and a crescent moon for Eid, local courtyards on ordinary days, no letters |
| The face changed between fitting and ads | "exactly the same face, skin tone, hair, body shape and shoes" first | The same woman in 7 of 8. One had loose hair and no shoes |

**The score** was tested with eight pictures, three good and five with something wrong, on both models. In the last round all 16 judgements were right:

| Picture | Main | Backup |
| --- | --- | --- |
| Good: studio, ordinary day, Eid | 10, 10, 10 | 10, 10, 10 |
| Loose hair and no shoes | 6 | 6 |
| Unreadable letters on a wall | 6 | 6 |
| Another person | 4 | 4 |
| Christmas trees for Eid | 3 | 3 |
| Another color | 2 | 2 |

What still needs an eye:

- Scores move between runs: the picture with loose hair got 6 and 4. The backup once called a good picture another person.
- Trousers come out a little narrower than in the photo, and some shirts too short. The reviewer did not report a short shirt: a photo of clothes lying flat does not show where the hem ends on a body.
- Klein drew an unasked bindi for Chennai and Colombo.
- **The last wording was not tried on new pictures.** The day's free amount was used up. Not tried at all: a product without a model, and the new edit wording.

The best public guide we found is [OpenAI's evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices); it applies to any provider.

## 6. Steps

1. **Done, 27 December 2026.** One shared text connection for plans, ad text and scoring.
2. **Done, 28 December 2026.** A model list with each model's abilities and price, one setting per job, and the production guard. A wrong pair, such as Schnell for fitting, stops the start.
3. **Done, 28 December 2026.** The backup rule: a setting takes several models, and the next one is asked only when the one before cannot answer.
4. **Done, 28 December 2026.** Cloudflare pictures, in one folder that can be deleted without changing a feature ([how](DATA-AND-API.md#cloudflare-pictures-development-only-d58)). A used-up daily limit is now recognised for pictures too.
5. **Done, 28 December 2026.** The test set (section 5), and one complete campaign from plan to approved ad.

At launch: switch on Gemini billing, change the settings, run the test set, release, then [delete the Cloudflare folder](DATA-AND-API.md#cloudflare-pictures-development-only-d58).

### Gemini models and prices, read on 28 December 2026

From Google's [pricing](https://aistudio.google.com/docs/pricing), [models](https://aistudio.google.com/docs/models) and [deprecations](https://aistudio.google.com/docs/deprecations) pages, in US dollars per million tokens. The prices of the two lite models were read through a summary of the page: check them again before launch.

| Model | In / out | Per 1K picture | Free tier | Note |
| --- | --- | --- | --- | --- |
| `gemini-3.6-flash` | 1.50 / 7.50 | | Yes | Half this price until 31 December 2026; our list has the new one |
| `gemini-3.5-flash-lite` | 0.30 / 2.50 | | Yes | |
| `gemini-3.1-flash-lite` | 0.25 / 1.50 | | Yes | **Shuts down on 7 May 2027** |
| `gemini-nano-banana-3` | 1.50 in | 0.0336 | No | |
| `gemini-3.1-flash-image` | 0.50 in | 0.067 | No | |
| `gemini-3-pro-image` | 2.00 in | 0.134 | No | |

Left out of our list on purpose: `gemini-3.5-flash` (Google now answers it with `gemini-3.6-flash`), `gemini-2.5-flash` (shut down on 1 December 2026), the two `-preview` picture models (shut down on 25 June 2026) and `gemini-2.5-flash-image` (shuts down on 15 March 2027).

## 7. Study list

| Topic | Read | Where to see it in AdAura |
| --- | --- | --- |
| Ports and adapters: why the core must not know the provider | [Hexagonal architecture, Alistair Cockburn](https://alistair.cockburn.us/hexagonal-architecture) (the original article) | `adapters/ai/`, `adapters/email/` |
| Making one interface fit another | [Adapter pattern](https://refactoring.guru/design-patterns/adapter) | `GeminiText`, `GeminiImageModel` |
| Choosing an implementation while running | [Strategy pattern](https://refactoring.guru/design-patterns/strategy) | `make_image_model`, `make_reviewer` |
| Keeping another system's ideas out of ours | [Anti-corruption layer, Microsoft](https://learn.microsoft.com/en-us/azure/architecture/patterns/anti-corruption-layer) | `provider_errors.py` |
| Getting reliable JSON | [Gemini structured output](https://ai.google.dev/gemini-api/docs/structured-output), [Groq structured outputs](https://console.groq.com/docs/structured-outputs) | `PLAN_SCHEMA`, `review_schema` |
| Limits and quotas | [Gemini rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) | `provider_errors.classify` |
| Pictures from reference pictures | [FLUX.2 klein 4B on Workers AI](https://developers.cloudflare.com/changelog/post/2026-01-15-flux-2-klein-4b-workers-ai/), [REST API start](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) | `ImageRequest` in `image.py` |
| Judging model quality | [Evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices) | `domain/creative/review.py` |

Suggested order: Hexagonal architecture, Adapter, Strategy, then open `api/adaura/adapters/ai/image.py`, where all three appear in one file.
