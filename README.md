# AWS GLITCH · Club Treasury

[Live website](https://aws-glitch-treasury.vercel.app) · [Verified approval-policy test](docs/priority-evidence.json) · [Extended workspace architecture](docs/architecture.md)

Student clubs submit reimbursement claims against event budgets. A lightweight text classifier ranks competing work. The treasurer makes the final funding decision and can see how a budget cut affects the whole club.

## Community workspace & 2-minute judge walkthrough

The separate authenticated community workspace (`/community/`) adds Google sign-in via Cognito, first-time SES email OTP verification, group membership & transfers, assigned Sub-Treasurers, a club-wide Main Treasurer oversight dashboard, the **Treasurer Review Desk** (with SHA-256 exact-match duplicate warnings and integer-paise budget previews), and **Event Closeout CSV** exports. See the full [role matrix, architecture, fingerprint coverage, setup, and 2-minute judge walkthrough](docs/community-workspace.md).

- **Requires authenticated `/community/` access**: Real Google sign-in, SES OTP onboarding, group join/transfer approvals, private S3 receipt inspection, duplicate exact-match acknowledgement, atomic approvals, club-wide Main Treasurer oversight, and event closeout CSV downloads.
- **Public fallback (no Google/SES required)**: The original **Public judge demo** at `/` (`https://aws-glitch-treasury.vercel.app`) runs in-browser with password `CodeQuestDemo` as a clearly labelled simulation/practice demo, alongside the existing Cognito practice accounts.

### Quick 2-minute judge walkthrough (`/community/`)

1. Sign in via Google at `/community/`, complete the SES OTP, and approve a fictional member's join request for **Technical Events** so they can submit a claim.
2. Upload the same fictional receipt twice with different filenames. Open the **Review Desk** to verify the **Exact file match** warning, approve with a recorded acknowledgement reason, and confirm an unrelated **Cultural Events** reviewer cannot access the claim, receipt, or warning (`403`).
3. In a separate ₹3,000 event, inspect the Review Desk budget preview (`₹3,000.00 available. Approving this ₹2,000.00 claim would leave ₹1,000.00.`), race two ₹2,000 approvals concurrently, and confirm 1 Approved, 1 Pending, ₹1,000 remaining, and 1 approval audit entry. Retry the approved request to verify idempotent `409` rejection and unchanged balance.
4. Download **Export approved expenses CSV**, confirm only the single approved expense appears (with formula injection neutralized and no private receipt keys or bank details), and refresh the ledger to confirm persistence.

## Judge walkthrough

1. Choose **Public judge demo** with password **CodeQuestDemo** for a browser-only practice example. For the live workflow, use the separate Cognito accounts below.
2. Sign in as **Treasurer**. Create an event and set its budget. In **Manage assigned accounts**, enter the member and approver usernames for this event. Cognito group membership and the event assignment must both match. Accounts without an assignment cannot open the event or its receipts.
3. As **Club member**, choose the assigned event and submit an expense with a purpose, optional deadline and optional fictional receipt (up to 1 MiB). Members can read their own claims, reasons and decision history.
4. As an assigned reviewer, **Request clarification** or **Reject**, with a reason. Members may answer a clarification to return the claim to Pending. The history retains both the question and the answer.
5. As treasurer, inspect **Event funding order** and approve the highest-ranked affordable work with a reason. A reviewer cannot finalize funding. For example, mandatory safety permits rank ahead of optional souvenirs even if the souvenir request was submitted first.
6. In **Adjust event budget**, enter a revised total and reason. The ledger preserves committed spending, recalculates available funds and displays the updated **Club funding priorities**. This list considers the combined remaining funds of all events and proposes which pending work to fund or defer. The treasurer adjusts actual event allocations before approving. The list itself moves no money.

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
