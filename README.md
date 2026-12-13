# AWS GLITCH · Club Treasury

[Live website](https://aws-glitch-treasury.vercel.app) · [Verified approval-policy test](docs/priority-evidence.json) · [Extended workspace architecture](docs/architecture.md)

Student clubs submit reimbursement claims against event budgets. A lightweight text classifier ranks competing work. The treasurer makes the final funding decision and can see how a budget cut affects the whole club.

## Community workspace & 2-minute judge walkthrough

The separate authenticated community workspace (`/community/`) adds Google sign-in via Cognito, first-time SES email OTP verification, group membership & transfers, assigned Sub-Treasurers, a club-wide Main Treasurer oversight dashboard, the **Treasurer Review Desk** (with SHA-256 exact-match duplicate warnings and integer-paise budget previews), and **Event Closeout CSV** exports. See the full [role matrix, architecture, fingerprint coverage, setup, and 2-minute judge walkthrough](docs/community-workspace.md).

- **Requires authenticated `/community/` access**: Real Google sign-in, SES OTP onboarding, group join/transfer approvals, private S3 receipt inspection, duplicate exact-match acknowledgement, atomic approvals, club-wide Main Treasurer oversight, and event closeout CSV downloads.
- **Public live demo & practice fallback (no Google/SES required)**: At `/` (`https://aws-glitch-treasury.vercel.app`), judges can sign in with **Username** + **Password** using the single public judge password **`CodeQuest#2026`** across all four Cognito demo accounts (`treasurer`, `member`, `reviewer-a`, `reviewer-b`), or open the offline in-browser simulation (`judge` / `CodeQuestDemo`). Both the live demo ledger (`/`) and `/community/` now include the **Treasurer Review Desk** (per-claim budget preview, duplicate receipt exact-match warnings, private receipt preview, claim timeline, `409` stale refresh) and **Event Closeout CSV** export.

### Quick 2-minute judge walkthrough (`/community/`)

1. Sign in via Google at `/community/`, complete the SES OTP, and approve a fictional member's join request for **Technical Events** so they can submit a claim.
2. Upload the same fictional receipt twice with different filenames. Open the **Review Desk** to verify the **Exact file match** warning, approve with a recorded acknowledgement reason, and confirm an unrelated **Cultural Events** reviewer cannot access the claim, receipt, or warning (`403`).
3. In a separate ₹3,000 event, inspect the Review Desk budget preview (`₹3,000.00 available. Approving this ₹2,000.00 claim would leave ₹1,000.00.`), race two ₹2,000 approvals concurrently, and confirm 1 Approved, 1 Pending, ₹1,000 remaining, and 1 approval audit entry. Retry the approved request to verify idempotent `409` rejection and unchanged balance.
4. Download **Export approved expenses CSV**, confirm only the single approved expense appears (with formula injection neutralized and no private receipt keys or bank details), and refresh the ledger to confirm persistence.

## Judge walkthrough

1. On https://aws-glitch-treasury.vercel.app, enter a demo **Username** (`treasurer`, `member`, `reviewer-a`, or `reviewer-b`) and the single public judge password **`CodeQuest#2026`** (or click **Or open offline practice simulation** for the browser-only rehearsal).
2. Sign in as **treasurer** (`CodeQuest#2026`). Create an event and set its budget, or open an existing event. In **Manage assigned accounts**, enter `member` and `reviewer-a, reviewer-b` so those Cognito usernames have event access.
3. Sign in as **member** (`CodeQuest#2026`), choose the assigned event, and submit an expense with a purpose, optional deadline, and optional fictional receipt (up to 1 MiB). Upload the same receipt twice to test exact-match SHA-256 detection.
4. Sign in as **reviewer-a** or **treasurer** (`CodeQuest#2026`), click **Open Review Desk** to inspect the private receipt preview, exact file match warnings, and per-claim budget preview, then **Request clarification**, **Reject**, or **Approve funding** (acknowledging any duplicate match when appropriate).
5. As **treasurer**, inspect **Event funding order**, **Club funding priorities**, and click **Export approved expenses CSV** to download `event-closeout.csv` containing strictly approved expenses.
6. In **Adjust event budget**, enter a revised total and reason. The ledger preserves committed spending, recalculates available funds, and blocks cuts below already-approved spending.

The team lead can copy an account password on the original Windows deployment machine:

```powershell
(Import-Clixml "$env:LOCALAPPDATA\ClubTreasuryDemo\treasurer.xml").GetNetworkCredential().Password | Set-Clipboard
```

## How ranking and decisions work

The live Lambda runs a multinomial naïve Bayes classifier trained on small, fictional English descriptions of essential, operational and optional expenses. It scores claim titles and purposes, adds urgency for deadlines, then breaks equal scores by cost and claim ID. Unrecognized vocabulary receives a neutral text score. Its categories and scores are heuristics; the treasurer reviews supporting evidence. The model does not use member identities, receipt contents or submission timestamps. It requires no external model invocation.

Each decision carries the event revision the treasurer or reviewer saw. DynamoDB commits the status, budget revision and audit item in one transaction. A concurrent change makes a stale decision fail with HTTP 409. The treasurer refreshes before acting again. Cuts below already-approved spending are rejected.

## Deployment and source

[![Live architecture](docs/live-architecture.svg)](docs/live-architecture.svg)

| Component | Implementation |
|---|---|
| Next.js on Vercel | [Live ledger, account controls and funding lists](apps/web/src/components/LiveLedger.tsx) |
| Cognito and API Gateway | JWT verification, groups and protected routes in [the live stack](scripts/live-stack.mjs) |
| Sydney Lambda | [Server-side access, decisions, budget management and receipt handling](services/live/handler.cjs) |
| Priority model | [Training examples, scoring and allocation algorithm](services/live/priority.cjs) |
| DynamoDB and private S3 | Event partitions in `club-treasury` with a BUDGET item, CLAIM records and AUDIT history. Amounts use integer paise. Private fictional receipts use the existing bucket's `live-demo/` prefix. |

Use Node 22+, run `npm ci`, then `npm test`. For the broader local development workspace run `npm run dev` and open http://localhost:3000. That workspace has a separate local data store and extended features.

For the live stack, generate a CloudFormation template with `node scripts/live-stack.mjs live-stack.json`, then deploy stack `club-treasury-live` with profile `codequest`, region `ap-southeast-2`, `CAPABILITY_IAM` and parameter `Origin=https://aws-glitch-treasury.vercel.app`. Vercel builds the repository root using [vercel.json](vercel.json).

The [live test](scripts/verify-live.mjs) creates an isolated event using four Cognito accounts. Supply their passwords privately as `CLUB_MEMBER`, `CLUB_REVIEWER_A`, `CLUB_REVIEWER_B` and `CLUB_TREASURER`, then run `node scripts/verify-live.mjs`. It checks access grants and revocation, ranking, insufficient allocations, concurrent finalization, clarification replies and visible rejection reasons. [Results](docs/priority-evidence.json).
