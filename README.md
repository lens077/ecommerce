**English** | [简体中文](README.zh-CN.md)

# Ecommerce — Go Microservices E-commerce

[![License: CC BY-NC-SA 4.0](https://img.shields.io/badge/License-CC%20BY--NC--SA%204.0-blue.svg)](LICENSE) ![Go](https://img.shields.io/badge/Go-1.27-00ADD8?logo=go&logoColor=white) ![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black) ![TypeScript](https://img.shields.io/badge/TypeScript-7.0-3178C6?logo=typescript&logoColor=white) ![Kubernetes](https://img.shields.io/badge/Kubernetes-Cilium%20Gateway%20API-326CE5?logo=kubernetes&logoColor=white) ![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)

A first-party B2C commerce engineering and learning project built with Go and React. The owner cancelled third-party merchant onboarding on 2026-12-30. The first retirement change removes the merchant Web/desktop clients and their admin entry; the existing 10-service backend and gateway contract still include the legacy merchant service pending a separately coordinated retirement. The current priority is a database-backed catalog, not a production checkout or licensed game-item sales. See [product scope](PRODUCT.md), [migration entry](docs/design/platform/self-operated-b2c.md), and [task center](plan/TODO.md).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/architecture/ecommerce-stack-diagram-dark.png">
  <img src="docs/architecture/ecommerce-stack-diagram.png" alt="ecommerce system architecture: clients, control-tower edge, 10 Go ConnectRPC services, data plane, platform and externals">
</picture>

Historical stack snapshot, drawn before merchant-client retirement; use the topology matrix and current workspace for the candidate state. Generated with [stack-diagram](https://github.com/caru-ini/stack-diagram): [interactive HTML (offline, light/dark)](docs/architecture/ecommerce-stack-diagram.html) · [light PNG](docs/architecture/ecommerce-stack-diagram.png) · [dark PNG](docs/architecture/ecommerce-stack-diagram-dark.png) · [topology facts](.service-matrix.yaml).

This project uses (in whole or in part) my other repositories:

1. Gateway and config control plane: https://github.com/lens077/control-tower (sibling repo; gateway/config traffic already switched over)
2. Cloud-native infrastructure deployment: https://github.com/lens077/cloud-native-deploy
3. Microservice scaffolding CLI: https://github.com/lens077/go-connect-template-cli
4. Microservice project template: https://github.com/lens077/go-connect-template

## Tech stack

| Area | Choice |
|---|---|
| Backend | Go, ConnectRPC Go, Protobuf/Buf, Protovalidate, Fx, pgx, sqlc, goose, OpenTelemetry |
| Frontend | React, TypeScript, ConnectRPC/Protobuf-ES, pnpm workspace, vite-plus (`vp`), Tauri |
| Gateway / config | [control-tower](https://github.com/lens077/control-tower): Casdoor stateful session (BFF), Connect pass-through (H2C), Config Center; per [`docs/TECH.md`](docs/TECH.md) the target is OpenFGA relationship-based authorization replacing the legacy Casbin and removing the legacy JWT compatibility track; no retries, BBR/circuit breaking, or HTTP/3 by default |
| Data | In-cluster CloudNativePG PostgreSQL (`Cluster/pg-main` in `postgresql`, operator in `cnpg-system`; UUIDv7 primary keys; the former node3 Pigsty is retired), Dragonfly (separate instances for session / cache / rate limiting; business-side lossy cache + BFF session), Silo (MinIO-based, finalized); search reads the stable Elasticsearch alias through `SearchCatalog`, with the curated projection moved from `products.search_catalog` via Debezium → Kafka → Elasticsearch Sink; Meilisearch runtime resources were fully retired on 2026-09-04 |
| Events | Backbone finalized as external, non-K8s Apache Kafka; the target domain-event chain is PostgreSQL Outbox → Debezium Outbox Event Router → Kafka → idempotent Inbox + DLQ, currently with zero business producers/consumers; NATS JetStream, the hand-written relay, and the search indexer have been retired |
| Registry / config | Service discovery uses Kubernetes Service + CoreDNS; the pre (semi-production) environment uses Docker Compose service names, and the dev inner loop (mirrord/Okteto) is under evaluation; Consul is a legacy migration-period component and current business services have `CONSUL_ENABLED=false`; Config Center is the sole Bootstrap source for all 10 services |
| Edge / security | Cilium CNI/KPR/LB/Gateway API, cert-manager, ESO + OpenBao; default-deny NetworkPolicy and east-west identity for business services are still incomplete |
| Artifacts / delivery | Docker Buildx, GitHub Actions, Renovate; artifact split ([`docs/TECH.md`](docs/TECH.md) §7.1): TCR is the primary image registry (pulled directly by the cluster), Harbor stores Helm artifacts (OCI), GHCR is an optional mirror (images + Helm, pushed by CI depending on network); Kubernetes manifests, Helm; ArgoCD is installed but business Application/ApplicationSet ownership is incomplete |
| Observability | OpenTelemetry, Vector, VictoriaMetrics/Logs/Traces, Grafana, vmalert, Alertmanager; external alert notification is not yet closed-loop; current component placement is queried through [`context/team/local-env.md`](context/team/local-env.md), not this README |
| Engineering tooling | vite-plus, oxlint/oxfmt, Vitest/Playwright, Buf breaking, structcheck, verify-context/canary, commitlint |

Architecture highlights (the source of truth for technical architecture / technology choices / infrastructure is [`docs/TECH.md`](docs/TECH.md); business design lives in [`docs/design/`](docs/design/README.md); engineering constraints are in [`STACK.md`](STACK.md)):

- **API contract first**: Google Protobuf defines the frontend/backend contract, `@bufbuild/buf` generates code, and every field carries `buf.validate` constraints
- **Backend layering** modeled on go-kratos: biz (domain structs) → data (DB/cache/search/event/object) → service (proto conversion) → server (fx wiring and registration/discovery)
- **Entry capabilities centralized**: Casdoor stateful session validation, authorization (target OpenFGA; legacy Casbin / legacy JWT pending removal), routing, timeouts, and trusted identity headers are handled by the control-tower gateway; services remain responsible for data ownership and domain permissions
- **Config source separated from business config**: each service first reads a tiny selector, then fetches the full `Bootstrap` from Config Center; there is no Consul KV fallback
- **Delivery status**: GitHub Actions builds on semver tags, pushes to both TCR and GHCR, then writes the Helm tag back; a read-only query currently shows only the `ecommerce-kyverno` ArgoCD Application, so business deployment ownership remains an explicit TODO and is not inferred from Ready workloads
- **Observability**: Vector collects container logs and applications emit the three pillars through the OTel SDK; current component placement is queried through [`context/team/local-env.md`](context/team/local-env.md), not maintained as a README snapshot
- **Capacity boundary**: scale must be accepted with fixed datasets, k6 scripts, resource quotas, latency/error-rate results, and failure-recovery evidence; no million/ten-million-scale commitment has been established yet

## Repository layout

| Directory | Contents |
|---|---|
| `backend/` | 10 microservices (user / product / cart / order / payment / inventory / search / address / merchant / behavior); `api/` holds proto contracts, `structcheck/` is the structural CI gate |
| `frontend/` | pnpm monorepo: 4 apps (consumer / consumer-next / admin / desktop), see [`frontend/README.md`](frontend/README.md) |
| `context/` | [Rules, workflow, lessons and decisions](context/INDEX.md) · [Engineering documentation](docs/README.md) |
| `helm/`, `argocd-*.yml` | Helm/GitOps descriptions pending repair; the actual deployment state is defined by each service's `deploy/` |
| `docs/` | Technical source of truth (`docs/TECH.md`), architecture and domain design (`docs/design/`, one directory per microservice), observability methodology and dashboard scripts (`docs/observability/`), agent configuration (`docs/agents/`). TODO details live in [Task center](plan/TODO.md); obsolete process archives are not maintained here |
| `scripts/` | Acceptance anchors and gate scripts (verify-quick / verify-context + canary / lint-baseline / harness-scars / gen-third-party-notices) |
| `.scratch/` | Temporary research only; legacy issues are read-only. |

> The gateway and config center are both hosted by the sibling repo control-tower: this repo's old `gateway/` directory was deleted on 2026-08-24
> (history preserved at tag `backup/pre-control-tower-20260823`), and the former `backend/services/config/` directory has been removed.
> The `.freeze/` frozen acceptance-set mechanism was removed entirely on 2026-08-24 (an always-green fake gate, see evolution-log).

## Documentation map

| Document | Purpose |
|---|---|
| [Architecture learning guide (Chinese)](docs/learning/README.md) | Git-backed original MVP and early implementations, evolution of all ten services and the platform, current limits, separate MVP/production readiness judgments, and staged repair exercises |
| [`AGENTS.md`](AGENTS.md) | AI collaboration entry point: hard rules + acceptance anchor commands (**read before changing code**) |
| [`docs/TECH.md`](docs/TECH.md) | **Source of truth for technical architecture, technology choices, and infrastructure** (finalized 2026-08-28): selection overview, traffic topology, collaboration model, microservice principles, auth and observability systems, implementation roadmap, and engineering red lines; where other documents conflict, this one wins |
| [`docs/design/`](docs/design/README.md) | Source of truth for business and domain design: one directory per microservice (platform/product/order/…), including split and chapter-removal records |
| [`production-scale-goal.md`](docs/design/platform/production-scale-goal.md) | Million/ten-million-scale production goals, current stack boundaries, evidence gates, phased roadmap, and definition of done |
| [`STACK.md`](STACK.md) | Engineering constraints and current boundaries: version pinning, layering rules, proto/sqlc rules; `docs/TECH.md` wins on technology-choice conflicts |
| [`.service-matrix.yaml`](.service-matrix.yaml) | Service topology fact table: registration names, gateway prefixes, dependencies, Config Center keys (enforced by CI) |
| [Task center](plan/TODO.md) | Only engineering status source. [Contract](plan/README.md). |
| [`docs/GLOSSARY.md`](docs/GLOSSARY.md) | **Domain glossary**: 189 B2B2C e-commerce and platform terms (SPU/SKU/product snapshot/order splitting/fulfillment/OrderGroup/Saga Manager/PaymentIntent/StockLedger…). Look here first when you meet an unfamiliar business term while reading design docs or writing proto |
| [`docs/TECH-RADAR.md`](docs/TECH-RADAR.md) | CNCF Landscape evaluation; any new infrastructure must be triggered by quantified requirements, capacity, or failure evidence |
| [`PRODUCT.md`](PRODUCT.md) / [`DESIGN.md`](DESIGN.md) | Product definition and the "Lantern Market" visual design system (color/typography/spacing tokens), the source of truth for the frontend design workflow (impeccable) — same name as the old, since-split architecture DESIGN.md, but a different document |
| [`docs/DEVOPS.md`](docs/DEVOPS.md) / [`docs/observability/OBSERVABILITY.md`](docs/observability/OBSERVABILITY.md) | **Target-state** design for DevOps and observability |
| Gateway and config-plane design | Moved with the code to the sibling repo control-tower (`../control-tower/docs/design/`); no copy is kept in this repo |
| [`docs/SCAFFOLD.md`](docs/SCAFFOLD.md) | Spec for generating a new project that reuses this repo's engineering system in a different domain |
| [`context/harness-framework/graph-engineering.md`](context/harness-framework/graph-engineering.md) | Multi-loop AI workflow methodology (frozen nodes + anchor commands) |

## Prerequisites

1. Go: the version is defined by the `go` directive in `backend/go.mod` (not duplicated here to avoid drift; the gateway lives in the sibling repo control-tower)
2. Frontend: Node.js >= 22, pnpm 11
3. Database: PostgreSQL 18 on in-cluster CloudNativePG (`pg-main-rw.postgresql.svc:5432`; topology in [`docs/TECH.md`](docs/TECH.md) §7.1); Dragonfly serves lossy business cache and the control-tower BFF session. Domain locks, idempotency keys, and inventory truth must be anchored in PostgreSQL
4. Registry / discovery: Kubernetes Service + CoreDNS is the target and current business services set `CONSUL_ENABLED=false`; Docker Compose uses service names in the pre path, while remaining Consul migration/admin paths are tracked in TODO and verified from source

Config Center (the config service of the sibling repo [control-tower](https://github.com/lens077/control-tower)) is a
**required startup dependency** for all 10 business services. Consul only handles service registration/discovery and no longer stores Bootstrap.

For the full environment you also need Docker, Kubernetes, Cilium Gateway API, cert-manager, ESO/Vault, plus external OpenTelemetry Collector, VictoriaMetrics, VictoriaLogs, VictoriaTraces, Vector, Grafana, vmalert, and Alertmanager. ArgoCD is installed; a point-in-time read-only query observed only the `ecommerce-kyverno` Application as Synced/Healthy, so service ownership must be checked before treating GitOps as a deployment prerequisite.

## Running

### Backend

```bash
docker compose -f backend/infrastructure/postgres/compose.yaml up -d
docker compose -f backend/infrastructure/redis/compose.yaml up -d
# Consul is a legacy migration/admin component; current business services set CONSUL_ENABLED=false.
```

Infrastructure addresses used by business services are configured in Config Center, not in repo YAML. The search service reads `search.catalog` and only touches the stable alias. The CDC connector, Elasticsearch mapping, full rebuild, and disaster-recovery procedures are maintained in the sibling repo `postgres-kafka-es-streaming-pipeline`; do not resurrect the retired relay or indexer worker in this repo.

Start the backend microservices (`backend/compose.yaml` brings all of them up at once):

```bash
cd backend/services/<service>
make dev        # reads the gitignored configs/source.dev.yaml, then pulls Bootstrap from Config Center
```

For live reload of one service, run `make air` from its directory (local
`configs/dev.yml`), or `make -C backend air SVC=product` from the repository
root. Config Center dev mode is an explicit opt-in with
`AIR_MODE=source AIR_LISTEN_ADDR=<actual-listen-address>`.
See [Go tooling](docs/GO-TOOLCHAIN.md#调试现代化重构实时重载) for preflight and scope.


Every service is pointed at the SDK selector through `CONFIG_SOURCE_FILE`, and the selector's `type` must be
`config_center`. A missing selector, an invalid token, or a missing remote key fails startup immediately with no
fallback to Consul KV. Local unit tests may explicitly use `CONFIG_SOURCE=file`.
>
> The config SDK ships with the control-tower module. Upgrade with `go get github.com/lens077/control-tower@v0.x.y`;
> **`go mod tidy` only adds/removes dependencies and never upgrades a pinned version on its own.**

### Config Center (required infrastructure)

Config Center is now hosted by `services/config` in the sibling repo [control-tower](https://github.com/lens077/control-tower); the old standalone config-center repo is retired. The cluster namespace and Deployment keep the `config-center` name, but the images are already `control-tower-config` / `control-tower-config-web`.

```bash
cd ../control-tower
scripts/dev-local.sh config   # generates a 0600 temporary config from the cluster Secret, deleted on exit
make verify                   # build + buf lint + go vet + test -race
```

The config service must bootstrap from a local file or a Kubernetes Secret; it cannot store its own sole startup config inside itself. The historical Consul KV has been deleted; `backend/tools/config-seed` is kept only as a migration/audit tool.

### Gateway

The gateway code is also in `../control-tower`. The local gateway uses the file resolver and port forwarding to avoid Consul returning Pod IPs that a Mac cannot route to:

```bash
cd ../control-tower
scripts/dev-local.sh gateway
```

Web login establishes an httpOnly cookie session via `/auth/login → Casdoor → /auth/callback`; Tauri uses a session header; legacy clients may still use a bearer JWT during the migration period. Backend verification should go through the gateway first; direct connections are only for explicit internal debugging and cannot be used to prove the production security boundary.

### Frontend

`frontend/` is a pnpm workspace monorepo with 5 apps + 12 shared packages.
Structure, package-splitting principles, the app directory responsibilities, and toolchain details are in [`frontend/README.md`](frontend/README.md).

| app        | Port | Notes                                     | Start                |
| ---------- | ---- | ----------------------------------------- | -------------------- |
| `consumer` | 3000 | Products / cart / address partially usable; the order / payment / inventory loop is not complete | `vp run -F consumer dev` |
| `admin` | 3003 | Admin routes and login shell; very little business API wiring | `vp run -F admin dev` |
| `consumer-next` | 3004 | Next.js consumer app; runtime verification is separate from the Vite consumer app | `vp run -F @ecommerce/consumer-next dev` |
| `desktop` | — | Tauri 2 shell for consumer | `vp run -F @ecommerce/desktop dev:consumer` |

Shared packages: `api` (Connect transport and interceptors), `configs`, `constants`, `copilot`,
`i18n`, `icons`, `lantern`, `perf` (Web Vitals performance monitoring), `tauri` (desktop glue),
`tracker` (behavior tracking), `ui`, `utils`. The full package table is in [`frontend/README.md`](frontend/README.md).

```bash
cd frontend
vp install   # prepare runs vp config to install git hooks (core.hooksPath points to frontend/.vite-hooks/_)
vp run -F consumer dev                 # consumer, port 3000
vp run -F admin dev                    # admin, port 3003
vp run -F @ecommerce/consumer-next dev # consumer-next, port 3004
vp run -r build                        # build admin, consumer, and consumer-next; desktop is separate
vp run -w ready                        # vp fmt && vp lint && vp run -r test && vp run -r build; run it before opening a PR
```

Toolchain note: vite-plus (`vp`) is a single package that provides the dev server, build, test (vitest), lint (oxlint),
formatting (oxfmt), task runner, and git hooks, so there is no husky / biome / eslint / prettier;
commit messages are validated by commitlint in the frontend workspace, configured in `frontend/commitlint.config.mjs`.

## Screenshots

- CI:
  ![img_3.png](images/img_3.png)
- CD:
  ![img_2.png](images/img_2.png)
- Register/discover:
  ![img.png](images/img.png)
- Trace:
  ![img_1.png](images/img_1.png)
- Log:
  ![img_4.png](images/img_4.png)
- Metrics:
  ![img_5.png](images/img_5.png)

## Development workflow

- **Commit convention**: Conventional Commits + optional gitmoji, enforced by commitlint + vite-plus hooks;
  before committing, update the source of truth that matches the change type (progress → [Task center](plan/TODO.md)). See `context/team/git-commit.md`
- **Pre-commit acceptance anchors** (details in [`AGENTS.md`](AGENTS.md)): run `scripts/verify-quick.sh` first by default; if the service matrix changed, also run `cd backend && go test -count=1 ./structcheck/...`; if context, the design index, or STACK changed, also run `scripts/verify-context.sh`
- **Cross-repo changes**: gateway/config code is committed separately in `../control-tower`; route templates and this repo's structcheck contract must be upgraded in the same version

## Contributing

Issues and pull requests are welcome.

- **Read [`AGENTS.md`](AGENTS.md) before you start**: hard rules + acceptance anchors are the foundation of collaboration in this repo.
- **Change flow**: behavior, UI, configuration, tests and policy changes require a PR and successful applicable CI. Authorized ordinary documentation and verified non-test Go comment edits may use the independent documentation route: candidate branch → applicable CI → independent exact-SHA approval → fast-forward main. See [delivery rules](context/team/git-commit.md); the default validation entry point is `scripts/verify-quick.sh`.
- **Check the source of truth before changing, don't rely on memory**: tech stack and layering constraints in [`STACK.md`](STACK.md), service topology in
  [`.service-matrix.yaml`](.service-matrix.yaml), architecture design in [`docs/design/`](docs/design/README.md);
  update the matching source of truth for your change type (progress → [Task center](plan/TODO.md), topology → matrix, design → `docs/design/`).
- **Commit messages**: follow Conventional Commits; gitmoji is optional but, when present, must match the type,
  enforced by commitlint (details in `context/team/git-commit.md`).
- **Docs and gate changes**: after modifying `context/`, `docs/design/README.md`, `STACK.md`, or the gate scripts, run `scripts/verify-context.sh`; if you changed the gate itself, also run the canary.

## License

This project is licensed under **[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)**
(Attribution-NonCommercial-ShareAlike); see [`LICENSE`](LICENSE):

- Personal learning, technical exchange, and non-profit research are permitted; derivative works must be released under the same or a stricter license, with attribution.
- **Any commercial use** (direct sale, SaaS integration, platforms with paid content or advertising, etc.) requires prior written permission.
- For commercial licensing or closed-source exceptions, contact the copyright holder: <https://github.com/lens077>
