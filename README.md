# AdAura

AdAura is a campaign workspace for small and medium-sized fashion businesses in Pakistan. It is designed to take a merchant from a product photograph and a campaign idea to a reviewed, scheduled single-image ad on Facebook Feed, Instagram Feed, or both. AI helps prepare the plan, visuals and copy. The business decides what goes live, when it runs and how much it spends.

**Project status:** The interactive design prototype and implementation specifications are available. Production development starts with the web application, API and background worker foundation. [Implementation progress](docs/agent/PROGRESS.md)

## Explore the prototype

Clone the repository to get the prototype and its assets together.

```sh
git clone https://github.com/simphicofficial/AdAura-ai.git
cd AdAura-ai
```

Open [the prototype entry point](Adaura-Design-Prototype/index.html) from your local copy in a desktop browser. It runs without installing dependencies or connecting an ad account.

Start at **Campaign Desk**, open a campaign brief, and follow it through plan approval, model selection, garment fitting, Creative Studio and content review. On the publishing screen, try the simulated failed submission and retry. The demo saves selections in your browser. **Reset demo** in the gallery restores the sample data. For a screen-by-screen walkthrough, open the [prototype review PDF](Adaura-Design-Prototype/Adaura-Premium-Screens.pdf).

<details>
<summary>Preview the Campaign Desk</summary>

![Campaign Desk showing the campaign list and the selected campaign’s details](Adaura-Design-Prototype/screens/04-overview.png)

</details>

## Product capabilities

The first release is specified around the following workflow.

| Area | What a merchant or team can do in the planned release |
| --- | --- |
| Team and brand | Work in a business-specific workspace with Owner, Editor and Viewer roles. Save the brand's audience, language, visual style and budget. Each campaign keeps the brand context it started with. |
| Campaign planning | Build a guided brief or prefill one from past work. Use a regional occasion calendar to plan around events such as Eid, then review the proposed audience, dates, placements and budget. |
| Creative Studio | Choose a product-only composition or show the garment on an uploaded or AI-generated model. Model-led ads require an accepted fitting. Generate 3–5 visual options and at least two copy variants, then edit, compare and restore versions. |
| Review and publishing | Review each item's quality score, explanation and suggested improvement. Preview every selected feed placement and authorize the exact account, creative, schedule and spend before submission through Meta. |
| Reporting and optimization | Inspect spend, reach, clicks and performance changes. Review evidence before replacing a live ad or moving budget. An estimated return-on-ad-spend scenario combines merchant-entered sales assumptions with reported ad spend. |
| Billing and usage | Manage subscription allowances, generation credits, campaign slots and connected account limits. The first release targets Paddle sandbox checkout and billing. |

## Planned architecture

| Layer | Technology and responsibility |
| --- | --- |
| Web application | Next.js and TypeScript for the merchant interface. Server actions delegate business operations to FastAPI. |
| API and identity | FastAPI handles commands, authorization and progress streams. Clerk Organizations manages sign-in and memberships. AdAura keeps its own user, business and role records in Supabase. |
| Data and media | Supabase Postgres stores campaign versions, approvals, credit balances and publishing history. Private Storage holds product and campaign images. pgvector supports retrieval of relevant brand context. |
| AI and background work | LangGraph coordinates generation, review and human approval. Taskiq workers process jobs through Redis. Gemini text and image models provide copy and visual generation. |
| External services | One Meta Marketing API integration serves both feeds and retrieves reporting data. Paddle handles subscription and credit purchases in its sandbox. |

## Documentation

| To understand… | Read |
| --- | --- |
| Product scope, roles and acceptance criteria | [Product requirements](docs/agent/PRD.md) |
| How the source documents and prototype were reconciled | [Source alignment and decisions](docs/agent/ALIGNMENT.md) and [requirements traceability](docs/agent/REQUIREMENTS-TRACEABILITY.md) |
| Build sequence, deployment and verification | [Technical implementation plan](docs/agent/TECHNICAL-PLAN.md) |
| Data ownership, endpoints and state transitions | [Data and API contract](docs/agent/DATA-AND-API.md) |
| Product colors, typography, layouts and component states | [Design theme](design.md) |
| Screen behavior, approvals and failure recovery | [UI contract](docs/agent/UI-CONTRACT.md) and [agent workflow](docs/agent/AGENT-WORKFLOW.md) |
| Current milestone and evidence of completed work | [Progress tracker](docs/agent/PROGRESS.md) |

## Contributing

Start with the [repository guide](AGENTS.md) and the current milestone in the progress tracker. Include a corresponding update to this README with every project change so the overview, setup instructions and development status stay accurate.
