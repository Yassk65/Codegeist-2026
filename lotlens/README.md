# LotLens — Find the Missing Proof

> **Atlassian Codegeist 2026** · *Build with context. Ship with confidence.*  
> **Primary Category:** Apps for Specialized Industries (Manufacturing / Food & Beverage / Life Sciences Quality Control)  
> **Bonus Prizes Targeted:** Best Agents (Rovo) · Best App with Atlassian MCP (`rovo:mcp`) · Best Teamwork Graph Integration  
> **Platform Posture:** 100% Native Atlassian Forge (`nodejs26.x`, UI Kit `@forge/react`, *Runs on Atlassian* eligible, zero paid Forge LLM calls)

---

## 1. The Problem: Incomplete Shift Logs Force Costly Blanket Recalls

When a packaging or component supplier reports a defective batch (for example, faulty bottle caps `B17` at a beverage bottling plant), shop-floor shift logs are frequently incomplete during mid-shift changeovers. Without mathematical traceability, Quality teams are forced to issue a **blanket recall** across an entire day's production — destroying safe inventory, missing urgent freight cutoffs, and absorbing massive preventable costs.

**LotLens** turns connected Atlassian context across **Jira, Confluence, Teamwork Graph, Rovo, and MCP** into an actionable, human-in-the-loop quality containment cockpit:

1. **Deterministic Tri-State Propagation on Production DAGs (`CONFIRMED` | `UNCERTAIN` | `CLEARED`):** Models supplier raw lots → Confluence shift logs → finished goods pallets, enforcing the food-safety precautionary lattice (`CONFIRMED > UNCERTAIN > CLEARED`) including **mixed pallets** blending multiple shifts.
2. **Urgency-Weighted Value of Information (VOI) Proof Ranking:** Runs counterfactual simulations (`B16` vs. `B17`) weighted by shipping cutoff urgency (`CRITICAL < 4h` → `2.0x`, `HIGH < 8h` → `1.6x`) to mathematically prove **which single missing record should be verified first**.
3. **Live 4-Query Atlassian Teamwork Graph Integration:** Calls `api.asUser().requestTeamworkGraph(...)` with curated GraphQL queries (`atlassianUserContent`, `atlassianTeamsBySpace`, `atlassianTeamMembers`, `jiraWorkItemHierarchy`) to discover proof owners, owning teams, and linked Jira work items — with transparent Confluence REST v2 / Jira REST v3 fallbacks when newly created pages are still indexing.
4. **Live Confluence v2 Read/Write Loop & Jira Verification Orchestration:** Reads real Confluence pages (`/wiki/api/v2/pages`), parses edits live when an operator replaces `[MISSING]` with `B16` or `B17`, and creates real linked & assigned Jira verification tickets in 1 click.
5. **Custom Investigation Builder & Human Quality Sign-Off:** Works not only with the 1-click demo scenario, but lets teams build **custom manufacturing investigations** (custom facility, product, lot codes, unit recall cost) or **link existing Confluence pages** from their space, adjust recall economics live, and record signed Quality Manager decisions that post a permanent **structured ADF Audit Report comment** onto the Jira incident.
6. **Zero Paid Forge LLMs (`rovo:agent` + `rovo:mcp`):** All graph math and VOI ranking execute deterministically in Forge Node.js and are exposed to both **LotLens Investigator (`rovo:agent`)** and external MCP clients via **Atlassian Remote MCP (`rovo:mcp`)**.

---

## 2. Flagship 1-Click Scenario: SunPeak Beverages — Plant #04 (Lot `B17`)

- **Facility:** SunPeak Beverages — Plant #04 (Austin, TX) · **Product:** Organic Mango & Citrus Juice 1L  
- **Supplier Alert:** ApexCap Packaging Inc. reports seal integrity failures on **Cap Lot `B17`**  
- **Daily Batch Scope:** **12,000 bottles** across 4 bottling shifts (3,000 btl each) and **5 pallets** at **\$1.25 / bottle** (**\$15,000** blanket recall exposure)

| Production Run | Confluence Log | `Cap Lot` | Volume | Downstream Pallets | Initial Status | VOI Rank |
| --- | --- | --- | --- | --- | --- | --- |
| `RUN-L1-AM` | Complete | `B17` | 3,000 btl | `PAL-01` (3,000, Chicago 36h) | `CONFIRMED` | — |
| `RUN-L1-PM` | **Incomplete** | `[MISSING]` | 3,000 btl | `PAL-02` (2,500, **Miami Express < 4h**) + `PAL-05` (500, Mixed) | `UNCERTAIN` | **#1 (`VOI = 6,600`)** |
| `RUN-L2-AM` | Complete | `B16` | 3,000 btl | `PAL-03` (2,500, Dallas) + `PAL-05` (500, Mixed) | `CLEARED` | — |
| `RUN-L2-PM` | **Incomplete** | `[MISSING]` | 3,000 btl | `PAL-04` (2,000, Denver 72h) + `PAL-05` (1,000, Mixed) | `UNCERTAIN` | **#2 (`VOI = 3,800`)** |

- **Mixed Pallet `PAL-05` (2,000 btl · Atlanta Export Port < 8h):** Blends 500 btl from `RUN-L1-PM` + 500 btl from `RUN-L2-AM` + 1,000 btl from `RUN-L2-PM`.
  - If `RUN-L1-PM` reveals **`B17`**, both `PAL-02` and `PAL-05` flip immediately to **`CONFIRMED`** (4,500 btl settled in one check).
  - If `RUN-L1-PM` reveals **`B16`**, `PAL-02` clears immediately (saving **\$3,125** and unblocking the < 4h Miami shipment!), while `PAL-05` remains `UNCERTAIN` until `RUN-L2-PM` is verified — dynamically raising `EV-L2-PM`'s VOI from `3,800` to **`5,400`**!

---

## 3. Architecture & File Map

```text
lotlens/
├── manifest.yml                      # jira:issuePanel, jira:globalPage, rovo:agent, rovo:mcp, action, granular scopes
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts                      # UI Kit resolvers + Rovo/MCP action handler exports
│   ├── types/graph.ts                # Strict TypeScript domain models (DAG, VOI, TWG, Decisions)
│   ├── engine/
│   │   ├── propagator.ts             # Kahn DAG topological sort + tri-state precautionary propagation
│   │   ├── voiRanker.ts              # Counterfactual branching + urgency-weighted VOI + What-If simulator
│   │   └── analyzer.ts               # Pure investigation orchestrator
│   ├── services/
│   │   ├── confluenceService.ts      # Confluence REST v2 pages/spaces/versions + resilient XHTML parser
│   │   ├── jiraService.ts            # Jira REST v3 issues, links, users, and ADF audit comments
│   │   ├── teamworkGraphService.ts   # 4 real TWG GraphQL curated queries + documented fallbacks
│   │   ├── storageService.ts         # Forge KVS persistence (topologies, decisions, multi-incident index)
│   │   └── demoSeeder.ts             # 1-Click SunPeak Demo Seeder + Custom Investigation Builder
│   ├── rovo/actions.ts               # 4 deterministic Rovo / MCP action handlers
│   └── frontend/
│       ├── issuePanel.tsx            # Jira / JSM Issue Panel (native UI Kit)
│       ├── globalPage.tsx            # Global Dashboard + Custom Builder + Rovo/MCP Showcase
│       └── components/
│           ├── ScopeSummary.tsx      # Semantic KPI cards, HorizontalStackBarChart, live TWG context strip
│           ├── EvidenceRankList.tsx  # VOI priority cards (full scores), TWG owner, 1-click Jira task creation
│           ├── LineageGraphView.tsx  # Visual 3-stage DAG flow map (Raw Lots → Runs → Mixed Pallets)
│           ├── LineageTable.tsx      # Interactive DAG / Pallets / Confluence Logs switcher + status filters
│           ├── WhatIfSimulator.tsx   # Read-only counterfactual simulator with dynamic next-VOI preview
│           ├── DecisionSignOff.tsx   # Quality Manager sign-off + Jira ADF audit comment + live cost tuning
│           └── CustomInvestigationBuilder.tsx # Custom industry builder + linking existing Confluence pages
└── tests/engine.test.ts              # 13 Vitest unit tests (propagation, mixed pallets, VOI, parser, edge cases)
```

---

## 4. Rovo Agent & Atlassian MCP (`rovo:mcp`)

- **Rovo Agent Key:** `lotlens-investigator-agent` (**LotLens Investigator**)
- **Atlassian Remote MCP Endpoint:** `https://mcp.atlassian.com/forge/23b21bb2-9917-4000-98cd-1ac13f0c4af3`
- **Exposed Deterministic Tools (4):**
  1. `analyze-lot-graph` (`GET`) — Live Confluence read + DAG propagation + VOI ranking + Teamwork Graph context
  2. `find-proof-owner` (`GET`) — Teamwork Graph ownership resolution + Confluence/Jira fallback diagnostics
  3. `simulate-resolution` (`GET`) — Read-only counterfactual simulation (`B16` vs. `B17`)
  4. `create-verification-task` (`CREATE`) — Real linked Jira verification ticket creation & assignment

---

## 5. Local Validation & Deployment

```bash
cd lotlens
npm install
npm run typecheck    # Strict TypeScript check (tsc --noEmit)
npm test             # 13 unit tests via Vitest
forge lint           # Manifest & Forge platform validation
```

### Deploy to Development or Production (for Devpost Sharing Link)
```bash
# Development testing
forge deploy --non-interactive -e development
forge install --non-interactive --confirm-scopes --site <your-site>.atlassian.net --product jira -e development
forge install --non-interactive --confirm-scopes --site <your-site>.atlassian.net --product confluence -e development

# Production (required to generate the Devpost Sharing / Installation Link in Developer Console -> Distribution)
forge deploy --non-interactive -e production
```

### 5-Minute Judge Verification Walkthrough
1. Open **Apps → LotLens** in Jira (or any Jira issue panel) and click **Initialize Demo Scenario (SunPeak Plant #04 — Lot B17)**.
2. Observe the live KPI breakdown (`3,000` confirmed / `6,500` uncertain / `2,500` cleared), the **Visual DAG Flow**, the **Atlassian Teamwork Graph Context**, and **`EV-L1-PM` ranked #1 (`VOI = 6600`)**.
3. Run the **What-If Simulator** (`B16` vs. `B17`) to watch mixed pallet `PAL-05` flip and `EV-L2-PM`'s VOI recalculate dynamically.
4. Click **Request This Proof (Create Jira Ticket)** to create a real linked & assigned Jira ticket pointing directly to the incomplete Confluence page.
5. Open the real Confluence log for `RUN-L1-PM`, replace `[MISSING]` with `B16` (or `B17`), publish, and click **Re-analyze Live** in LotLens.
6. Record a human sign-off in **Decision Sign-Off** (posting a permanent ADF audit comment to Jira), try **Custom Investigation Builder** to link existing Confluence pages, and query **LotLens Investigator** in Rovo Chat.
