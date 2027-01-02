# Eventor

> **Current design navigation — 2026-11-27:** [Documentation authority register](docs/DOCUMENTATION_AUTHORITY.md) and [ADR status index](docs/decisions/README.md) distinguish the 24 ADRs embedded in the archived Blueprint v1.3 from all 104 current accepted/bounded decisions including ADR 0025–0104, approved TDS/PAC v1.1 and R1–R9. Older design references below are historical; see the authority register for current design and verified implementation boundaries.

> **Approved technical design:** [Technical Blueprint v1.3](docs/blueprint/v1.3/README.md) consolidates Blueprint v1.2, all twelve approved specifications, all 24 accepted ADRs and the detailed repository designs. This is the approved product/engineering baseline, not a claim that the planned features are already implemented. Current delivery status and priorities remain in [Project state](docs/PROJECT_STATE.md) and [Roadmap](docs/ROADMAP.md).

**Event Operations & Guest Logistics Platform (EOGP)**

Eventor is a self-hosted, API-first platform that can be used for venue booking/resource management alone, full event organization and operations, or a configurable combination. Guest records, invitations/RSVP, seating, check-in and event-day operations are optional capabilities—not requirements for every venue booking.

The first reference deployment is planned for **Gazi Husrev-beg's Library (GHB), Sarajevo**. The product is being designed as a reusable organization- and venue-aware platform rather than a one-off GHB application.

> **Project status:** The Fastify API, notification worker and bilingual Vue staff workspace include booking workflows, event/session management, a persistent Guest Registry and organization access administration. Native venue layout editing, explicit reviewed publication, separate capacity confirmation and internal event-plan adoption and the first reviewed manual-allocation and bounded online-admission workflows and live supervisory monitor are verified. Broader allocation, admission, the operations cockpit and both production installers remain under development. See [Project state](docs/PROJECT_STATE.md) for verified work and remaining acceptance.

## Product goals

- Manage venue inquiries, booking drafts, offers/approvals and confirmed bookings independently of optional operational-event management.
- Support venue-provider, event-organizer and hybrid operating profiles with explicit responsibilities and scoped collaboration.
- Maintain a reusable guest registry and event-specific participation records.
- Support both guest self-service RSVP through secure invitation links and staff-recorded responses.
- Model venues as spatial resources: rooms, zones, rows, individual positions, and count-based capacity pools.
- Provide assisted/manual seating allocation and explainable constraint-based optimization.
- Deliver personalized guest information, QR-based check-in, and role-specific live operations views.
- Make forms, catalogues, services, equipment, pricing, workflow rules, and branding administratively configurable and versioned.
- Run on infrastructure controlled by the deploying organization, with only explicitly selected public endpoints exposed.

## Architecture at a glance

- Frontend: Vue 3, TypeScript, Vite; separate staff and guest-facing experiences.
- Backend: Fastify + TypeScript API, organized as a modular monolith.
- Data: PostgreSQL; API-authoritative access, migrations and versioned reference data.
- Spatial UI: SVG-based floor-plan editor and map rendering.
- Realtime: WebSockets backed by a transactional outbox.
- Optimization: isolated C++ service using Google OR-Tools CP-SAT.
- Deployment: self-hosted Linux; Docker is not a mandatory architectural dependency.

See [Local development](docs/development/LOCAL_DEVELOPMENT.md), [Project state](docs/PROJECT_STATE.md), [Architecture](docs/ARCHITECTURE.md), [Roadmap](docs/ROADMAP.md), [MVP Scope](docs/product/MVP_SCOPE_v0.1.md), [Roles and Permissions](docs/product/USER_ROLES_AND_PERMISSIONS_v0.1.md), [API contract review](docs/api/API_CONTRACT_REVIEW_v0.2.md), [Database review](docs/database/DATABASE_REVIEW_v0.2.md), [Migration conventions](docs/database/MIGRATION_CONVENTIONS.md), [Design reconciliation](docs/DESIGN_RECONCILIATION_v0.2.md), [Blueprint v1.2](docs/blueprint/v1.2/Event_Operations_Platform_Technical_Blueprint_v1.2.md), [Implementation Design v0.2](docs/implementation-design/v0.2/), and [Architecture decisions](docs/decisions/).

## Repository layout

```
apps/                 Staff web (initial slice), guest portal, check-in PWA, API and workers
services/             C++ optimization service
packages/             Shared domain, contracts, UI and infrastructure packages
database/             Migrations, seeds and schema reference
docs/                 Product, architecture, decisions and operational docs
infra/                Deployment, reverse proxy, backup and service definitions
tests/                Unit, integration, end-to-end, security and solver tests
```

Directories will be introduced as their corresponding implementation work begins.

## Development status

See [Project state](docs/PROJECT_STATE.md) for the current verified main commit and CI receipts. The Tasks workspace uses canonical responsibilities for checklist work and reviewed production timetables: explicitly save windows, review current sources and unplanned work, publish a baseline and retain superseded revisions. Assigned staff receive only their own published windows; task actuals remain separate. Graph-aware dependency preparation, bounded timing diagnostics and explicit advisory copy/save/review/publication are verified in PR346. Internal run-sheet cues and separate coordination actuals are verified in PR347. Reviewed shift/break planning and separate exact-assignee acknowledgement or unavailability are verified in PR348. Reviewed coordination of existing confirmed-booking reservations is verified in PR349. The bounded independent production-publication approval journey is verified in PR353. New reservations, general cross-event staff availability, mandatory coverage and broader approval targets/policies remain under development. Explicit internal task readiness is verified in PR350: named verification, evidence correction, recorded validity and retained history remain separate from task completion and owning approvals. The first complete organizer-recorded external-coordination journey is verified in PR352; broader readiness/approval design remains open. PR351 verifies bounded browser response waits without changing runtime behavior. Native Linux and Docker Compose are both required release deliverables; neither complete installer is present yet.

## Security and data handling

Never commit real guest personal data, invitation tokens, credentials, private keys, production exports, or sensitive venue/security material. Use synthetic fixtures. The source venue floor-plan workbook and other sensitive source materials remain outside this repository unless explicitly reviewed and approved for publication here.

## Contributing

Read [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md) before making changes. Architectural changes require an ADR under `docs/decisions/`.
