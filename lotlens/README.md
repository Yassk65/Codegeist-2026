# LotLens — Find the missing proof (Atlassian Forge App · Codegeist 2026)

**Catégorie :** Apps for Specialized Industries (Manufacturing / Food & Beverage Quality Control)  
**Bonus ciblés :** Best Teamwork Graph Integration · Best Agents (Rovo) · Rovo MCP (`rovo:mcp`)

## 1. Le problème résolu
Lorsqu'un fournisseur signale un lot d'intrants défectueux (ex. bouchons `B17` sur l'usine de jus de mangue **FasoMangue à Bobo-Dioulasso**), les registres d'atelier sont souvent incomplets. Sans outil dédié, les équipes Qualité rappellent l'ensemble de la journée de production (12 000 bouteilles) par précaution, générant des coûts évitables majeurs et des ruptures de livraison.

**LotLens** résout ce problème directement dans Jira, Confluence, Teamwork Graph et Rovo — **sans aucun appel Forge LLM payant** :
1. **Propagation tri-états déterministe sur DAG** (`CONFIRMED` | `UNCERTAIN` | `CLEARED`) gérant nativement les **palettes mixtes** (règle de précaution : `CONFIRMED > UNCERTAIN > CLEARED`).
2. **Classement mathématique par Valeur de l'Information (VOI) pondérée par l'urgence** : simule les issues contrefactuelles (`B16` vs `B17`) pour indiquer exactement **quelle preuve manquante chercher en premier**.
3. **Découverte du détenteur via Atlassian Teamwork Graph** (`api.asUser().requestTeamworkGraph(...)` avec requêtes GraphQL curées `atlassianUserContent` et `atlassianTeamsBySpace` + fallback gracieux documenté sur l'historique Confluence v2 et Jira v3).
4. **Orchestration réelle dans Jira & Confluence** : lecture/création de vraies pages Confluence REST API v2 (`/wiki/api/v2/pages`) et création en 1 clic de vrais tickets/sous-tâches Jira assignés et liés.
5. **Agent Rovo (`rovo:agent`) + Serveur MCP (`rovo:mcp`)** exposant 4 actions déterministes (`analyze-lot-graph`, `find-proof-owner`, `simulate-resolution`, `create-verification-task`) sous contrôle humain strict.

---

## 2. Scénario Démo 1-Clic : FasoMangue Bobo-Dioulasso (12 000 bouteilles · Lot `B17`)

| Lot production | Registre Confluence | `Lot bouchons` | Volume | Palettes alimentées | Statut initial |
| --- | --- | --- | --- | --- | --- |
| `RUN-L1-AM` | Complet | `B17` | 3 000 btl | `PAL-01` (3 000, Dakar 36h) | `CONFIRMED` |
| `RUN-L1-PM` | **Incomplet** | `[MANQUANT]` | 3 000 btl | `PAL-02` (2 500, **Ouagadougou < 4h**) + `PAL-05` (500, Mixte) | `UNCERTAIN` (**#1 VOI = 6 600**) |
| `RUN-L2-AM` | Complet | `B16` | 3 000 btl | `PAL-03` (2 500, Bobo) + `PAL-05` (500, Mixte) | `CLEARED` |
| `RUN-L2-PM` | **Incomplet** | `[MANQUANT]` | 3 000 btl | `PAL-04` (2 000, Bobo 72h) + `PAL-05` (1 000, Mixte) | `UNCERTAIN` (**#2 VOI = 3 800**) |

- **Total :** 12 000 bouteilles (3 000 confirmées · 6 500 incertaines · 2 500 écartées).
- **Palette mixte `PAL-05` (2 000 btl, Export Abidjan < 8h)** : combine 3 lots (`RUN-L1-PM`, `RUN-L2-AM`, `RUN-L2-PM`). Si un seul parent est `B17`, `PAL-05` bascule immédiatement en `CONFIRMED` ; elle ne devient `CLEARED` que lorsque tous ses parents sont prouvés conformes.

---

## 3. Architecture des fichiers

```text
lotlens/
├── manifest.yml                      # jira:issuePanel, jira:globalPage, rovo:agent, rovo:mcp, action, scopes
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts                      # Resolvers UI Kit + exports handlers Rovo/MCP
│   ├── types/graph.ts                # Modèles TypeScript stricts
│   ├── engine/
│   │   ├── propagator.ts             # Tri topologique Kahn + propagation tri-états sur DAG
│   │   ├── voiRanker.ts              # Simulation contrefactuelle + VOI pondéré par urgence
│   │   └── analyzer.ts               # Orchestrateur pur -> InvestigationResult
│   ├── services/
│   │   ├── confluenceService.ts      # Confluence REST API v2 + parseur XHTML robuste
│   │   ├── jiraService.ts            # Jira REST API v3 (création/liaison tickets + utilisateurs)
│   │   ├── teamworkGraphService.ts   # GraphQL Teamwork Graph + fallback Confluence/Jira documenté
│   │   ├── storageService.ts         # Persistance @forge/kvs (topologies + index multi-incidents)
│   │   └── demoSeeder.ts             # Seeder 1-clic FasoMangue Bobo-Dioulasso
│   ├── rovo/actions.ts               # 4 handlers Rovo / MCP partageant le pipeline live
│   └── frontend/
│       ├── issuePanel.tsx            # UI Kit Jira / JSM Issue Panel
│       ├── globalPage.tsx            # Dashboard global multi-incidents + Setup Démo + Guide
│       └── components/
│           ├── ScopeSummary.tsx
│           ├── EvidenceRankList.tsx
│           ├── LineageTable.tsx
│           └── WhatIfSimulator.tsx
└── tests/engine.test.ts              # Tests unitaires Vitest
```

---

## 4. Validation locale & Déploiement

```bash
cd lotlens
npm install
npx tsc --noEmit
npm test
forge lint
```

### Déploiement sur votre site Atlassian Cloud (Jira + Confluence)
```bash
forge deploy -e development
forge install --site <votre-site>.atlassian.net --product jira -e development
forge install --site <votre-site>.atlassian.net --product confluence -e development
```

> **Note sur Teamwork Graph :** L'application déclare les scopes granulaires `read:graph:page:confluence`, `read:graph:user:atlassian` et `read:graph:issue:jira` et appelle réellement `api.asUser().requestTeamworkGraph(...)`. Si les pages Confluence viennent d'être créées par le seeder 1-clic (indexation asynchrone en cours) ou si Teamwork Graph Preview n'est pas activé sur le site de test, LotLens bascule automatiquement et de manière transparente sur l'historique de versions Confluence v2 puis sur le contexte Jira v3.
