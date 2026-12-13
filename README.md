<div align="center">
  <a href="https://aws-glitch-treasury.vercel.app">
    <img src="apps/web/public/apple-touch-icon.png" alt="Club Treasury Website Logo" width="84" height="84" />
  </a>

# AWS GLITCH · Club Treasury

**A serverless financial ledger, receipt integrity auditor, and approval workflow platform for campus clubs.**

[Live Website](https://aws-glitch-treasury.vercel.app) · [Community Workspace (`/community/`)](https://aws-glitch-treasury.vercel.app/community/) · [Community Guide](docs/community-workspace.md) · [Extended Architecture](docs/architecture.md) · [Approval Policy Evidence](docs/priority-evidence.json)
</div>

---

## Table of Contents

1. [Problem Statement & Guardrails](#1-problem-statement--guardrails)
2. [Website Experience & End-to-End User Workflow](#2-website-experience--end-to-end-user-workflow)
3. [Page-by-Page & Function-by-Function Website Reference](#3-page-by-page--function-by-function-website-reference)
   - [3.1 Global Navigation, Modals & Shared Controls](#31-global-navigation-modals--shared-controls)
   - [3.2 Public Live AWS Demo & Offline Rehearsal Pages (`/`)](#32-public-live-aws-demo--offline-rehearsal-pages-)
   - [3.3 Authenticated Community Workspace Pages (`/community/`)](#33-authenticated-community-workspace-pages-community)
   - [3.4 Extended Monorepo Enterprise UI (`APP_MODE=local`)](#34-extended-monorepo-enterprise-ui-app_modelocal)
4. [System Architecture & Auth Topology](#4-system-architecture--auth-topology)
5. [Backend Mechanism Functions & Transaction Flows](#5-backend-mechanism-functions--transaction-flows)
   - [5.1 Community Onboarding, Role Guards & Gmail API OTP Flow](#51-community-onboarding-role-guards--gmail-api-otp-flow)
   - [5.2 Live Claim Lifecycle, SHA-256 Receipt Vault, Naive Bayes Ranking & Atomic Approvals](#52-live-claim-lifecycle-sha-256-receipt-vault-naive-bayes-ranking--atomic-approvals)
   - [5.3 Backend Function & API Route Reference](#53-backend-function--api-route-reference)
   - [5.4 DynamoDB Single-Table Key Schema](#54-dynamodb-single-table-key-schema)
6. [Extended AWS Serverless Stack (CDK, Step Functions, Bedrock & Athena)](#6-extended-aws-serverless-stack-cdk-step-functions-bedrock--athena)
7. [2-Minute Judge Walkthroughs](#7-2-minute-judge-walkthroughs)
8. [Deployment, Verification & Local Development](#8-deployment-verification--local-development)

---

## 1. Problem Statement & Guardrails

Campus clubs lose receipts across group chats, leave members waiting weeks without status visibility, and approve reimbursements without a real-time view of committed event budgets. **Club Treasury** enforces three non-negotiable architectural invariants across the UI, Lambda middleware, and DynamoDB transactions:

| Guardrail | Architectural Enforcement |
|---|---|
| **Record Money, Never Move It** | Zero payment-movement SDKs (no Stripe, Razorpay, or bank transfer APIs). Reimbursements happen offline; treasurers only record ledger decisions and settlement references. |
| **Strict PII & Receipt Privacy Isolation** | Live receipts are stored in a private S3 bucket (`aws-glitch-receipts-7d3ff1b61cce`) and served only after group/event membership checks. The extended workspace uses KMS envelope encryption in an isolated `PAYOUT_VAULT#` partition, masking displays (`•••• 4821`) and auditing every reveal. |
| **Tamper-Evident, Concurrency-Safe Audit Trail** | Every mutation increments the event `BUDGET` `version` inside a single DynamoDB `TransactWriteCommand`, appends an immutable `AUDIT#` entry (plus SHA-256 hash chain `prevHash -> entryHash` in the extended stack), and fails stale or racing decisions with HTTP `409`. |

---

## 2. Website Experience & End-to-End User Workflow

The deployed Next.js frontend ([`apps/web`](apps/web)) exposes three distinct workflows tailored for live AWS judging, real multi-group club operations, and offline rehearsal:

1. **Public Live AWS Judge Demo (`/` at `https://aws-glitch-treasury.vercel.app`)**
   - Protected by Cognito JWT authentication with a unified public judge password (**`CodeQuest#2026`**) across four isolated demo accounts: `treasurer`, `member`, `reviewer-a`, and `reviewer-b`.
   - Pre-seeded with two ready events: **`Campus TechFest — Judge Demo`** (`recording-16a9ac8a552c49869c70c3f58c54e012`) and **`Campus TechFest — Fresh Replay`** (`replay-techfest-demo`), each with ₹3,000.00 available, all four judge accounts already assigned, and two ₹2,000.00 pending claims (**`Mandatory safety permit`** with **`safety-permit-receipt.pdf`** and **`Optional souvenir gifts`** with **`souvenir-gifts-receipt.pdf`**).
   - Includes a **Copy demo link** button so judges can open the event directly to the Review Desk (`/?event=...&section=review&claim=...`) with zero setup, role-specific **Next action** banners (`Reply to clarification` / `Submit expense` for Members, `Review next claim` for Reviewers/Treasurers), a locked **How it works** modal (`HowItWorksModal.tsx`), and dedicated URL-synced section pages.
   - **Flow**:
     - `treasurer` uses **Manage assigned accounts** or creates a fresh event budget and adjusts allocations (blocked if reduced below committed spend).
     - `member` sees supported file types (`PDF, PNG, JPG/JPEG, TXT`) and `1 MB` size limit upfront, previews/downloads the attached filename before submit, receives explicit save-status errors if an upload fails (`Your claim was not saved`), or replies to clarifications with a replacement receipt (`corrected-receipt.pdf`).
     - `reviewer-a` / `reviewer-b` / `treasurer` inspect **Event funding order** (ranked by [`priority.cjs`](services/live/priority.cjs)), open the **Treasurer Review Desk** (`GET /events/{eventId}/claims/{claimId}/review`), inspect the private S3 receipt, check **Exact file match** warnings (e.g. **`safety-permit-receipt.pdf`** vs **`safety-permit-copy.pdf`**) and per-claim budget projections, and execute **Approve**, **Request clarification**, or **Reject**.
     - `treasurer` downloads **`event-closeout.csv`** (`GET /events/{eventId}/closeout`) containing strictly approved expenses with spreadsheet formula injection neutralized.

2. **Authenticated Community Workspace (`/community/` at `https://aws-glitch-treasury.vercel.app/community/`)**
   - Uses **Google OAuth 2.0 (PKCE) via Amazon Cognito** + automatic **6-digit email OTP verification** (valid for 10 minutes) delivered by **Gmail API (`users.messages.send` from `nirmalyaghosh2127@gmail.com`)** via AWS Secrets Manager (`club-treasury-live/gmail-otp`), with Amazon SES available only when explicitly configured (`CommunityOtpProvider=ses`, never silent fallback). Non-founder users see masked destination emails, explicit delivery states (`sending`, `sent`, `error`), and a 60-second resend countdown; the configured founder (`nirmalyaghosh2127@gmail.com`) auto-verifies (`autoVerifyFounder`) as `Main Treasurer`.
   - Implements the complete A–E club workflow with one clear **Next action** card on every role's home screen (`Reply to clarification` / `Submit expense` for Members; `Review next claim` / `Handle join requests` for Sub-Treasurers; highest overspend-risk group / oldest unresolved item for Main Treasurer), **Archive group** as the default read-only way to close a group (permanent deletion reserved strictly for empty groups), plus group-scoped **Review Desk**, SHA-256 duplicate warnings, and **Event Closeout CSV**.

3. **Offline Practice Simulation (`/` -> "Or open offline practice simulation")**
   - Runs entirely in the browser (`judge` / `CodeQuestDemo`) using **`Mandatory safety permit`** and **`Optional souvenir gifts`** against a ₹3,000.00 budget as a zero-credential fallback clearly badged as `PUBLIC JUDGE DEMO · LOCAL SIMULATION`.

4. **Design System, Brand Icons & Mobile-First Responsive UX**
   - Styled with self-hosted **Plus Jakarta Sans** (`400`–`800`) and **JetBrains Mono** (`500`–`700`) via `@fontsource`, custom Sovereign Emerald landmark favicons ([`icon.svg`](apps/web/public/icon.svg), [`favicon.ico`](apps/web/public/favicon.ico), [`apple-touch-icon.png`](apps/web/public/apple-touch-icon.png)), and header/guide GitHub links ([`GitHubRepoLink.tsx`](apps/web/src/components/GitHubRepoLink.tsx)).
   - Configured with `viewport-fit=cover`, safe-area padding, `16px` mobile form inputs (preventing iOS auto-zoom), `>= 44px` touch targets, a single-row horizontally swipeable `.page-nav` pill bar on phones (`<= 680px`), adaptive 2-column metric grids (`<= 480px`), responsive `Review Desk` receipt & stats stacking, `92dvh` locked modal framing with horizontally scrollable reference tables, and `overflow-wrap: anywhere` for long email/UUID values.

```mermaid
flowchart TB
    User["Campus User or Judge Browser"]

    subgraph Frontend["Next.js App Router on Vercel (apps/web)"]
        DemoUI["Live Demo Ledger (/)\nLiveLedger.tsx + Locked HowItWorksModal"]
        SimUI["Offline Simulation\nIn-browser Demo State"]
        CommUI["Community Workspace (/community/)\nGoogle PKCE + OTP + Oversight + Review Desk"]
    end

    subgraph Auth["Amazon Cognito User Pools (ap-southeast-2)"]
        DemoPool["Demo App Client\nUsername + CodeQuest#2026\nGroups: Treasurer, Approver, Member"]
        CommPool["Community App Client\nGoogle OAuth Federation\nID Token (aud + email_verified)"]
    end

    subgraph Edge["Amazon API Gateway HTTP API"]
        JwtAuth["Cognito JWT Authorizer\nRoute Throttling + CORS"]
    end

    subgraph Compute["AWS Lambda Node.js 20 (services/live/handler.cjs)"]
        HandleFn["handle(e, context)\nEvent & Claim State Machine"]
        CommFn["communityRequest + createCommunity\nOTP, Groups, Transfers & Club Guard"]
        PriorityFn["rankWork()\nNaive Bayes + Urgency + Tie-Break"]
        OtpMail["OTP Delivery Router\nGmail API (gmail.send) Default\nExplicit-Only SES Option"]
    end

    subgraph Storage["Stateful Persistence (ap-southeast-2)"]
        DDB[("Amazon DynamoDB\nTable: club-treasury\nTransactWriteCommand")]
        S3[("Amazon S3 Private Bucket\naws-glitch-receipts-7d3ff1b61cce\nlive-demo/ Raw Bytes")]
        GoogleMail["Gmail API (nirmalyaghosh2127@gmail.com)\n6-Digit Verification Codes"]
    end

    User --> DemoUI
    User --> SimUI
    User --> CommUI

    DemoUI -->|"Password Auth (Access Token)"| DemoPool
    CommUI -->|"Google OAuth PKCE (ID Token)"| CommPool

    DemoUI -->|"POST/GET /events/*"| JwtAuth
    CommUI -->|"POST/GET /community/*"| JwtAuth

    JwtAuth -->|"Access Token"| HandleFn
    JwtAuth -->|"Community ID Token"| CommFn
    CommFn -->|"Group-Scoped Proxy (cw-group-event)"| HandleFn
    CommFn --> OtpMail
    OtpMail --> GoogleMail
    HandleFn --> PriorityFn
    HandleFn --> DDB
    CommFn --> DDB
    HandleFn --> S3
```

---

## 3. Page-by-Page & Function-by-Function Website Reference

Every route and section in Club Treasury opens on its own focused view (synced via URL query parameters so judges and members can deep-link or use browser back/forward cleanly).

### 3.1 Global Navigation, Modals & Shared Controls

| UI Element | Source | Exact Functions & Behavior |
|---|---|---|
| **Sticky Glassmorphic Masthead** | `LiveLedger.tsx`, `community/page.tsx` | Displays the Sovereign Emerald Club Treasury crest (`icon.svg`), route switcher (**Community workspace** ↔ **Practice and existing demo**), **How it works** button, and **GitHub** repo badge. |
| **Locked Guide Modal (`How it works`)** | `HowItWorksModal.tsx` | Opens a focus-trapped, `inert`-backed full walkthrough modal blocking accidental clicks on underlying forms until closed via `Esc` or **Close guide & return to workspace**. Summarizes all guardrails, sample filenames, and quick credentials. |
| **Actionable Notifications Popup (`Notifications & actions`)** | `ActionNotificationsPopup.tsx` | Pops up automatically when new updates or pending actions arrive (and reopens anytime from the toolbar bell badge) across both `/` Event Workspace and `/community/` Community Workspace—surfacing budget alerts, pending join/transfer requests (`Approve join` / `Reject` + note), Sub-Treasurer applications (`Approve as Sub-Treasurer` / `Decline`), pending claim reviews (`Open Review Desk`), clarification replies (`Reply to clarification`), and account notices (`Acknowledge & dismiss`) inside one focus-trapped popup. |
| **Animated Budget Calculators & Meters** | `BudgetVisuals.tsx` | Provides `AnimatedMoney` eased counters, segmented `BudgetProgressBar` meters (`Spent` / `This claim` / `Pending queue`), and live `LiveAmountImpact` calculators directly on `Submit a claim`, `Adjust event budget`, and both Review Desks. |
| **GitHub Repository Badge** | `GitHubRepoLink.tsx` | Renders the Octocat symbol + link to `https://github.com/nirmalya-ghosh/AWS_GLITCH` in both site headers and inside the `How it works` modal footer. |
| **Receipt Upload & Preview Control** | `ReceiptFileField.tsx` | Shows `PDF, PNG, JPG/JPEG, or TXT` and `1 MB (1 MiB)` limits before upload; validates client-side before sending; displays attached filename + size with inline **Preview** (image/PDF/TXT), **Download**, and **Remove**; surfaces clear **"Your claim was not saved"** errors if validation or S3 upload fails. |

---

### 3.2 Public Live AWS Demo & Offline Rehearsal Pages (`/`)

Implemented in [`apps/web/src/components/LiveLedger.tsx`](apps/web/src/components/LiveLedger.tsx):

| Page / Section (`?section=`) | Available Roles | Functions & Controls on That Page |
|---|---|---|
| **Sign-In & Judge Role Chooser** | Unauthenticated | Role quick-pick pills (`treasurer`, `member`, `reviewer-a`, `reviewer-b`), single public judge password input (`CodeQuest#2026`) with show/hide toggle, pre-targeted event indicator, Cognito `USER_PASSWORD_AUTH` login, and **Or open offline practice simulation (no sign-in)**. |
| **Offline Practice Simulation** | Local Judge (`judge` / `CodeQuestDemo`) | Zero-backend browser rehearsal with a ₹3,000.00 meter, **`Mandatory safety permit`** (₹2,000.00), **`Optional souvenir gifts`** (₹2,000.00), priority enforcement, **Reset demo**, and **Exit demo**. |
| **Toolbar Controls** | All authenticated roles | **Assigned event** switcher (`Campus TechFest — Judge Demo` and `Campus TechFest — Fresh Replay`), **Copy demo link** (`?event=...&section=review&claim=...`), **Refresh ledger**, and **Sign out**. |
| **`overview` (`Budget overview`)** | All authenticated roles | **Next Action** hero card (`Reply to clarification` or `Submit expense` for `Member`; `Review next claim` straight into Review Desk for `Approver`/`Treasurer`), **Copy demo link**, live **Budget / Remaining / Pending claims** cards, and 1-click page navigation cards. |
| **`submit` (`Submit a claim`)** | `Member` | Create a new claim with description, purpose, optional deadline, INR amount (stored in integer paise), and optional `ReceiptFileField` upload to private Sydney S3 with automatic server SHA-256 hashing. |
| **`claims` (`Claims`)** | All authenticated roles | Lists event claims with status pills, reviewer feedback notes, private S3 **Download receipt**, **Open Review Desk** (reviewers/treasurers), inline **Send clarification** + replacement `ReceiptFileField` (`Member` when status is `Clarification requested`), or quick approve/clarify/reject controls. |
| **`priorities` (`Event funding order`)** | `Treasurer`, `Approver` | Displays `rankWork()` output (`priority.cjs`): Naive Bayes operational importance score, deadline urgency points, integer-paise amount, and greedy `Fund` vs `Defer` cutoff against remaining balance. |
| **`review` (`Treasurer Review Desk`)** | `Treasurer`, `Approver` | Auto-opens on `?section=review&claim=...`; displays server-calculated `Allocated`, `Approved`, `Pending`, `Available`, `Other pending` stats; shows live private S3 PDF/image/TXT receipt preview + download; shows **Exact file matches** + required acknowledgement checkbox; displays projected balance next to **Approve funding**; supports **Request clarification** / **Reject**; and renders the claim's immutable `AUDIT#` timeline. |
| **`controls` (`Treasurer controls`)** | `Treasurer` | Expandable forms to **Create an event**, **Manage assigned accounts** (`members` / `approvers` usernames), **Adjust event budget** (blocked with `400` if below spent amount), inspect cross-event **Club funding priorities**, and download formula-safe **`event-closeout.csv`**. |
| **`history` (`Decision history`)** | All authenticated roles | Chronological feed of every `AUDIT#` record for the active event (creation, access edits, budget changes, submissions, clarifications, duplicate-acknowledged approvals, rejections). |

---

### 3.3 Authenticated Community Workspace Pages (`/community/`)

Implemented in [`apps/web/src/app/community/page.tsx`](apps/web/src/app/community/page.tsx):

| Page / View (`?section=`) | Available Roles | Functions & Controls on That Page |
|---|---|---|
| **Google Sign-In (`Continue with Google`)** | Unauthenticated | Initiates Cognito Hosted UI OAuth 2.0 + PKCE (`S256`) login against Google (`openid email profile`). |
| **Email Verification (`Verify your email`)** | Non-founder unverified users | Automatically requests a 6-digit OTP via **Gmail API** (`nirmalyaghosh2127@gmail.com`); displays masked destination email (`pi***t@gmail.com`), explicit status banner (`sending` / `sent` / `error`), live **60s resend countdown**, and single-use 6-digit verification form. *(Founder auto-verifies without OTP.)* |
| **Role Selection (`Choose your role`)** | Verified users without a role | Allows picking `Member` (instant activation) or requesting `Sub-Treasurer` / `Main Treasurer` (saved as `roleRequest` awaiting Main Treasurer approval). |
| **Notices Bar (`Member notices & next actions`)** | Users with unread `NOTICE#` items | Displays alerts for `JOIN_APPROVED`, `JOIN_REJECTED`, `ROLE_UPDATED`, `GROUP_ARCHIVED`, and `GROUP_DELETED` with 1-click **Open group** / **Open My profile** / **Acknowledge & dismiss** actions. |
| **`oversight` (`Club oversight`)** | `Main Treasurer` | Home screen featuring a top **Next action** card (highest overspend-risk group where `pending > available`, or oldest unresolved claim/request); **Action queue** (approve/decline Sub-Treasurer applications + join/transfer requests); **Oldest unresolved claims** with wait age & direct Review Desk links; per-group budget comparison cards (Allocated, Approved, Pending, Available, lead Sub-Treasurer, >= 80% burn alerts); **Role approvals and changes**; and **Club administration history**. |
| **`groups` (`Club groups`)** | All verified users | Home screen for `Member` and `Sub-Treasurer`. Shows role **Next action** card (`Reply to clarification` / `Submit expense` for Members; `Review next claim` / `Handle join requests` for Sub-Treasurers), **Assigned group join & transfer queue** (for Sub-Treasurers), **Create a group** form (for treasurers), **Active group** selector, and browsable club groups with additional join or atomic transfer request forms. |
| **`profile` (`My profile & role`)** | All verified users | Update **Display name**, **Department or club role**, and **Bio / Responsibilities** (`update-profile`), and allow `Member` accounts to submit a reasoned **Sub-Treasurer promotion** application (`request-role`) or inspect approval status. |
| **`group` (`<Group> · Events`)** | Approved Members & Managers | Shows lead Sub-Treasurer/Manager and **Archived group (read-only mode)** banner when archived. Event directory lists remaining/pending balances, category totals, oldest pending dates, and **Open ledger**. Managers also see: **Managers and archive settings** (`Main Treasurer` assigns `leadSub` & `managers`), **Archive group (default way to close)** / **Reopen active group**, **Permanent deletion (empty groups only)** (disabled when events, claims, receipts, memberships, or requests exist), **Membership requests** (pending + handled decisions with decider email & reason), **Group members** access removal, **Group administration history**, and **Create event**. |
| **`ledger` (`<Event> · Claims & priorities`)** | Approved Members & Managers | Shows `Allocated`, `Remaining`, `Spent` cards; Member **Submit a new claim** CTA; Manager **Funding priorities**, **Adjust event allocation** (active groups only), and **Export approved expenses CSV** (works read-only even on archived groups); plus event claims with **Open Review Desk**, **Download receipt**, and Member clarification reply + replacement `ReceiptFileField`. |
| **`submit` (`Submit a claim`)** | Active-group `Member` | Submit a claim (`title`, `amount`, `category`, `purpose`, `deadline`, `ReceiptFileField` with upfront rules, preview, download, and explicit not-saved error clarity). Redirects automatically to `ledger` if group is archived. |
| **`review` (`Review Desk`)** | Group `Manager` (`Main Treasurer` / assigned `Sub-Treasurer`) | Group-scoped Review Desk with server integer-paise breakdown (`Allocated`, `Approved`, `Pending`, `Available`, `Other pending`), estimated post-approval balance, private S3 receipt viewer + download, group-isolated **Exact file matches** links, `UNCHECKED_LEGACY` flags, duplicate acknowledgement checkbox, decision selector (`Request clarification`, `Reject`, `Approve funding` when eligible & unarchived), and claim timeline. |
| **`history` (`Decision history`)** | Approved Members & Managers | Full immutable `AUDIT#` history timeline for the active event. |

---

### 3.4 Extended Monorepo Enterprise UI (`APP_MODE=local`)

When run locally via `npm run dev` (without `NEXT_PUBLIC_LIVE_LEDGER=1`), [`apps/web/src/app/page.tsx`](apps/web/src/app/page.tsx) mounts the extended multi-tab command center backed by Step Functions, KMS Payout Vault simulation, Bedrock extraction, and Athena analytics mocks across: [`BudgetCommandCenter.tsx`](apps/web/src/components/BudgetCommandCenter.tsx), [`ClaimWizard.tsx`](apps/web/src/components/ClaimWizard.tsx), [`MemberTracker.tsx`](apps/web/src/components/MemberTracker.tsx), [`ApprovalWorkbench.tsx`](apps/web/src/components/ApprovalWorkbench.tsx), [`PayoutVaultView.tsx`](apps/web/src/components/PayoutVaultView.tsx), [`ReportsAthenaStudio.tsx`](apps/web/src/components/ReportsAthenaStudio.tsx), and [`AuditLedgerView.tsx`](apps/web/src/components/AuditLedgerView.tsx).

---

## 4. System Architecture & Auth Topology

The live production deployment separates **public judge demo credentials** from **authenticated community federation** inside [`scripts/live-stack.mjs`](scripts/live-stack.mjs):

- **Demo Client (`DemoClient`)**: Issues Cognito `access` tokens carrying `cognito:groups` (`Treasurer`, `Approver`, `Member`). `handle()` rejects any community token or `cw-` prefixed `eventId` on `/events/{eventId}` routes so demo users can never cross into community partitions.
- **Community Client (`CommunityClient`)**: Validates `jwt.aud === COMMUNITY_CLIENT_ID` and `jwt.token_use === "id"` inside `communityRequest()`. Every `/community/groups/{group}/events/...` route resolves `workspace.ledgerAccess(identity, group, isWrite)` against DynamoDB before delegating into `handle(rewrittenEvent, context)` with a synthetic `cw-<group>-<event>` event key and a `context.guard` optimistic club-revision check.

---

## 5. Backend Mechanism Functions & Transaction Flows

### 5.1 Community Onboarding, Role Guards & Gmail API OTP Flow

[`services/live/community.cjs`](services/live/community.cjs) and [`services/live/handler.cjs`](services/live/handler.cjs) manage identity verification, email changes, role approvals, and group transfers without ever trusting client-supplied role flags.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser (/community/)
    participant G as Google OAuth + Cognito
    participant L as Lambda: communityRequest + createCommunity
    participant M as Mailer (sendOtpViaGmailApi / sendOtpViaSes)
    participant D as DynamoDB (COMMUNITY#AWS-GLITCH)

    B->>G: PKCE Google Sign-In
    G-->>B: Cognito ID Token (sub, email, email_verified)
    B->>L: GET /community/status (Bearer ID Token)
    L->>D: Read user profile + club STATE + pending joins

    alt Founder (email == COMMUNITY_FOUNDER_EMAIL & verified)
        L->>D: TransactWrite: Create/Update USER#sub as Main Treasurer (autoVerifyFounder)
        L-->>B: 200 Dashboard (groups, oversight, actions, claims summary)
    else Unverified email or email changed since last verification
        L-->>B: 200 { verified: false, needsCode: true }
        Note over B,L: Frontend automatically dispatches POST /community/send once on Google login
        B->>L: POST /community/send
        L->>L: Rate limit (sendCount <= 5, 60s cooldown) + generate 6-digit OTP + 10m TTL
        alt COMMUNITY_OTP_PROVIDER == "gmail" (Default - No Silent SES Fallback)
            L->>M: loadGmailConfig() from AWS Secrets Manager (club-treasury-live/gmail-otp) -> POST oauth2/token -> buildOtpMimeMessage() -> Gmail users.messages.send
            M-->>B: Plain-text email ("Your Club Treasury verification code") from nirmalyaghosh2127@gmail.com
        else COMMUNITY_OTP_PROVIDER == "ses" (Explicit Alternative)
            L->>M: sendOtpViaSes(): SES SendEmailCommand
        end
        L->>D: Commit OTP HMAC-SHA256 hash + 10m expires ONLY after mailer accepts message
        B->>L: POST /community/verify { code }
        L->>L: timingSafeEqual(HMAC(code), storedHash) & attempt <= 5 & not expired
        L->>D: TransactWrite: Mark USER#sub verified & consume OTP hash (single-use)
    end

    Note over B,D: Group Join, Transfer & Role Decisions
    B->>L: POST /community/decide { group, sub, status, reason }
    L->>D: Verify manager permissions + TransactWrite (remove old MEMBERSHIP# if transfer, add MEMBERSHIP#, bump REVISION)
    Note over L,D: All subsequent ledger mutations carry context.guard (revision=:r) so revoked/transferred users fail with 409!
```

**Key Backend Guarantees in `createCommunity()`**:
- **Protected Role Escalation**: Normal role edits require `Main Treasurer`, cannot target self, and cannot leave the club with zero `Main Treasurer` accounts.
- **Atomic Transfers**: Approving a `transfer` request removes the user's previous `MEMBERSHIP#` key and grants the target group membership in a single `TransactWriteCommand`, bumping the club `revision` so any in-flight tabs from the old group fail `context.guard` with HTTP `409`.
- **Gmail API MIME Hardening (`buildOtpMimeMessage`)**: Strips `\r` and `\n` from sender, recipient, and OTP inputs to prevent SMTP/MIME header injection before base64url-encoding the RFC 2822 payload.

---

### 5.2 Live Claim Lifecycle, SHA-256 Receipt Vault, Naive Bayes Ranking & Atomic Approvals

Every event ledger operation flows through `handle(e, context)` in [`services/live/handler.cjs`](services/live/handler.cjs), pairing server-side receipt fingerprinting with deterministic ranking and strict optimistic concurrency control.

```mermaid
flowchart TD
    Req["HTTP API Request -> handle(e, context)"] --> Route{"Route Branch"}

    %% 1. Submit or Clarification Reply
    Route -->|"POST /claims or /reply"| Validate["note() + cash() + ISO Date Check"]
    Validate --> HasRec{"Has base64 receipt\n<= 1 MiB?"}
    HasRec -->|"Yes"| SaveRec["saveReceipt()\n1. Decode base64 & validate exact round-trip\n2. Detect receiptMediaType() (%PDF / PNG / JPEG)\n3. PutObjectCommand to S3 live-demo/event/claim/rev\n4. SHA-256(bytes) -> Put RECEIPTS#group index\n5. If reply replaces receipt, Delete stale RECEIPTS# key"]
    HasRec -->|"No"| PrepClaim["Build CLAIM# item (status=Pending)"]
    SaveRec --> PrepClaim
    PrepClaim --> CommitTx["TransactWriteCommand\nBump BUDGET version + Write CLAIM# + AUDIT# + context.guard"]

    %% 2. Review Desk Inspection
    Route -->|"GET /claims/{id}/review"| CheckRevRole{"Member or unauthorized\nSub-Treasurer?"}
    CheckRevRole -->|"Yes"| Err403["403 Forbidden"]
    CheckRevRole -->|"No"| CalcPreview["Server Budget Preview (Integer Paise)\nallocatedPaise = budgetPaise\napprovedPaise = budgetPaise - remainingPaise\notherPendingPaise = sum(other unresolved claims)\nprojectedPaise = remainingPaise - claim.amountPaise"]
    CalcPreview --> DupLookup["exactMatches(claim, group)\nQuery PK=RECEIPTS#group, SK begins_with sha256#\nExclude self (claimId != claim.id)"]
    DupLookup --> LegacyFlag{"claim.receiptKey?"}
    LegacyFlag -->|"No receipt"| NoRec["receiptCheckStatus = NO_RECEIPT"]
    LegacyFlag -->|"Has receiptSha256"| Checked["receiptCheckStatus = CHECKED"]
    LegacyFlag -->|"Missing sha256"| Legacy["receiptCheckStatus = UNCHECKED_LEGACY"]

    %% 3. Priority Classifier
    Route -->|"GET /events/{id} or /portfolio"| ViewFn["view(rows, user) + rankWork(claims, remaining)"]
    ViewFn --> NB["Multinomial Naive Bayes (priority.cjs)\nClasses: essential(65), operational(35), optional(5)\n+ Deadline Urgency (<=2d: +30, <=7d: +20, <=30d: +8)\nSort: score DESC -> amountPaise ASC -> id ASC\nGreedy allocation sets fund: true/false"]

    %% 4. Atomic Decision Lock
    Route -->|"POST /approve, /reject, /clarify, /budget"| VerLock{"body.version ==\nBUDGET.version?"}
    VerLock -->|"Mismatch"| Err409["409 Conflict: Refresh Ledger"]
    VerLock -->|"Match"| DecType{"Action Type"}
    DecType -->|"/approve"| ApproveGuards["1. exactMatches() check -> require body.acknowledgeDuplicate\n2. Must match top state.ranking.find(fund == true)\n3. Set remainingPaise = remainingPaise - amountPaise\n4. Condition: #v=:v AND remainingPaise >= :amt AND #s=Pending"]
    DecType -->|"/reject or /clarify"| NonDeduct["Keep remainingPaise untouched\nCondition: #v=:v AND #s=Pending"]
    ApproveGuards --> CommitDecision["Single TransactWriteCommand\nUpdate BUDGET + Update CLAIM# + Put AUDIT# + context.guard"]
    NonDeduct --> CommitDecision
    CommitDecision -->|"TransactionCanceledException"| Err409

    %% 5. Closeout CSV
    Route -->|"GET /closeout"| ManagerOnly{"role == Treasurer?"}
    ManagerOnly -->|"No"| Err403
    ManagerOnly -->|"Yes"| CsvGen["closeout(state)\nFilter status == Approved\nJoin Approved AUDIT# decision timestamp + reviewerEmail\nNeutralize cells matching ^[=+@-] or tab/CR/LF\nExclude receiptKey & bank fields"]
```

---

### 5.3 Backend Function & API Route Reference

#### Live & Community Lambda ([`services/live/handler.cjs`](services/live/handler.cjs), [`community.cjs`](services/live/community.cjs), [`priority.cjs`](services/live/priority.cjs))

| Function / Route | Purpose & Invariant |
|---|---|
| `handle(e, context)` | Entrypoint for `/events/{eventId}/*`; enforces JWT access tokens for demo routes, blocks cross-access to `cw-*` community events, and routes mutations through optimistic `version` checks. |
| `communityRequest(e, jwt, workspace)` | Enforces `COMMUNITY_CLIENT_ID` ID tokens, verifies group membership/manager permissions via `workspace.ledgerAccess()`, aggregates club event rollups, and proxies authorized ledger requests into `handle()` with `context.guard`. |
| `createCommunity(...)` | Implements `status`, `send`, `verify`, `role`, `update-profile`, `request-role`, `assign-role`, `create-group`, `join`, `group`, `decide`, `remove`, `manage-group`, `archive-group`, `delete-group`, and `dismiss-notice` with lead Sub-Treasurer resolution (`leadSub`), masked destination emails + resend cooldowns (`<= 5` sends/hr, 60s cooldown, `<= 5` attempts), default read-only group archival, empty-only permanent deletion, and member notices (`NOTICE#`). |
| `buildOtpMimeMessage()`, `loadGmailConfig()`, `sendOtpViaGmailApi()` & `createOtpSender()` | Builds sanitized plain-text emails (`Subject: Your Club Treasury verification code`, 6-digit OTP, 10m expiry, ignore notice), loads dedicated Gmail OAuth credentials from AWS Secrets Manager (`club-treasury-live/gmail-otp`), sends via Gmail API (`users.messages.send`), and never silently falls back to SES when `COMMUNITY_OTP_PROVIDER=gmail`. |
| `saveReceipt()` & `exactMatches()` | Streams raw receipt bytes to private S3 (`<= 1 MiB`), computes SHA-256 server-side, writes `RECEIPTS#<group>` entries, atomically cleans up stale hashes on clarification resubmission, and detects identical-byte uploads across a group even when filenames differ. |
| `rankWork(claims, remaining)` | Multinomial Naive Bayes text classifier (`essential` / `operational` / `optional`) + deadline urgency bonus (`+30`/`+20`/`+8`) without ever inspecting user identities, timestamps, or receipt contents. |
| `closeout(state)` | Generates RFC 4180 CSV of strictly `Approved` expenses (`Expense`, `Amount (INR)`, `Reviewer`, `Decision UTC`), prepending `'` before `=`, `+`, `-`, `@`, tab, or newline prefixes to defeat spreadsheet formula injection. |

#### API Gateway HTTP Routes ([`scripts/live-stack.mjs`](scripts/live-stack.mjs))

- **Demo Ledger Routes (Cognito `DemoClient` Access Token)**:
  - `GET /events/{eventId}` (`_directory` lists accessible events), `POST /events/{eventId}/create`, `POST /events/{eventId}/access`, `POST /events/{eventId}/budget`, `GET /events/{eventId}/portfolio`, `GET /events/{eventId}/closeout`
  - `POST /events/{eventId}/claims`, `GET /events/{eventId}/claims/{claimId}/review`, `GET /events/{eventId}/claims/{claimId}/receipt`, `POST /events/{eventId}/claims/{claimId}/{approve|reject|clarify|reply}`
- **Community Proxy Routes (Cognito `CommunityClient` ID Token)**:
  - `GET|POST /community/{proxy+}` handling `status`, `send`, `verify`, `role`, `update-profile`, `request-role`, `assign-role`, `create-group`, `join`, `decide`, `remove`, `manage-group`, `archive-group`, `delete-group`, `dismiss-notice`, `groups/{group}`, and `groups/{group}/events/{eventId}/...`

---

### 5.4 DynamoDB Single-Table Key Schema

Table: `club-treasury` (`PK` String, `SK` String — strongly consistent reads + `TransactWriteCommand`)

| Domain | Partition Key (`PK`) | Sort Key (`SK`) | Key Attributes |
|---|---|---|---|
| **Demo Event Budget** | `EVENT#<eventId>` | `BUDGET` | `budgetPaise`, `remainingPaise`, `version`, `members[]`, `approvers[]` |
| **Community Event Budget** | `EVENT#cw-<groupId>-<eventId>` | `BUDGET` | `groupId`, `name`, `budgetPaise`, `remainingPaise`, `version` |
| **Expense Claim** | `EVENT#<key>` | `CLAIM#<claimId>` | `amountPaise`, `status`, `category`, `receiptKey`, `receiptSha256`, `receiptType`, `reason` |
| **Immutable Audit Log** | `EVENT#<key>` | `AUDIT#<uuid>` | `claimId`, `action`, `approver`, `reviewerEmail`, `reason`, `acknowledgedDuplicate`, `matchedClaimIds[]`, `timestamp` |
| **Duplicate Receipt Index** | `RECEIPTS#<groupId>` | `<sha256>#<claimId>#<rev>` | `claimId`, `eventId`, `title`, `submittedAt` (scoped strictly per group) |
| **Community Revision Guard** | `COMMUNITY#AWS-GLITCH` | `REVISION` | `revision` (optimistic guard incremented on membership/transfer/archive changes) |
| **Community OTP Challenges** | `COMMUNITY#AWS-GLITCH#OTP` | `<sub>` | `hash` (HMAC-SHA256), `nonce`, `expires`, `sentAt`, `window`, `sends`, `attempts` |
| **Community Users / Groups** | `COMMUNITY#AWS-GLITCH` | `USER#<sub>`, `GROUP#<id>`, `MEMBERSHIP#<group>#<sub>`, `REQUEST#<group>#<sub>`, `NOTICE#<sub>#<id>`, `HISTORY#<uuid>` | Verified profile, global role, group membership, join/transfer decisions, member action notices, administrative log |

---

## 6. Extended AWS Serverless Stack (CDK, Step Functions, Bedrock & Athena)

In addition to the lean Sydney live-stack deployed for public Track 6 judging, the repository includes the complete enterprise monorepo in [`packages/shared`](packages/shared), [`services/api`](services/api), [`infra`](infra), and [`apps/web/src/components`](apps/web/src/components) supporting dual-mode (`APP_MODE=local | aws`) execution:

```mermaid
flowchart LR
    API["REST/HTTP Handlers\nservices/api/src/handlers/api/"] -->|"Upload Presign + Submit"| S3Rec["S3 Receipts (SSE-KMS)\nSHA-256 Dedupe"]
    API -->|"Start Execution"| SFN["Step Functions\ninfra/statemachine/claim-approval.asl.json"]
    SFN -->|"1. Extract & Audit"| Bedrock["analyze-receipt.ts\nBedrock Converse API"]
    SFN -->|"2. Policy + Headroom"| Policy["policy-check.ts\nDuplicate & Tier Routing"]
    Policy -->|"<= INR 2,000"| TreasWait["assign-review.ts (.waitForTaskToken)\nTreasurer Review"]
    Policy -->|"> INR 2,000 or Over-Budget"| FacWait["assign-review.ts (.waitForTaskToken)\nTreasurer -> Faculty Escalation"]
    TreasWait -.->|"48h Timeout Branch"| SLA["sla-reminder.ts\nSNS + SES Alert"]
    TreasWait -->|"SendTaskSuccess"| Final["finalize-claim.ts\nDDB TransactWrite + Hash Chain + Parquet/JSON S3"]
    FacWait -->|"SendTaskSuccess"| Final
    Final --> Athena["Athena + Glue Catalog\nathena.ts + reports.ts"]
    API -->|"KMS Envelope Vault"| Vault["payout-save.ts / payout-reveal.ts / payout-record.ts\nMasked (•••• 4821) + Audited Reveal"]
```

- **Shared Security & Schemas ([`packages/shared`](packages/shared))**: Zod schemas, tamper-evident `audit-chain.ts` (`prevHash -> entryHash`), `kms-vault.ts` envelope encryption & masking, and `policy.ts`.
- **CDK Infrastructure ([`infra/lib/club-treasury-stack.ts`](infra/lib/club-treasury-stack.ts))**: Provisions Cognito RBAC (`Member`, `Treasurer`, `FacultyApprover`), DynamoDB with `GSI1`/`GSI2`/`GSI3`, KMS keys, private S3 buckets, Step Functions workflow, SNS alerts, Glue Data Catalog, and Athena workgroup.
- **Full-Stack Components ([`apps/web/src/components`](apps/web/src/components))**: `BudgetCommandCenter.tsx`, `ClaimWizard.tsx`, `MemberTracker.tsx`, `ApprovalWorkbench.tsx`, `PayoutVaultView.tsx`, `AuditLedgerView.tsx`, and `ReportsAthenaStudio.tsx`.

---

## 7. 2-Minute Judge Walkthroughs

### Path A: Public Live AWS Demo (`/` — Zero Setup, Real Sydney AWS)

1. Open [https://aws-glitch-treasury.vercel.app](https://aws-glitch-treasury.vercel.app) (pre-targeted to **`Campus TechFest — Judge Demo`**, `recording-16a9ac8a552c49869c70c3f58c54e012`) and sign in using the unified public judge password **`CodeQuest#2026`** across four pre-assigned accounts: `treasurer`, `member`, `reviewer-a`, `reviewer-b` (or click **Or open offline practice simulation** for browser-only rehearsal). Need a clean rerun? Switch the event selector to **`Campus TechFest — Fresh Replay`** (`replay-techfest-demo`).
2. As **`treasurer`** or **`reviewer-a`**: Click **Copy demo link** in the header/overview bar to copy a shareable direct link (`?event=...&section=review&claim=...`) that opens straight into the **Treasurer Review Desk**, or click the role **Next action** card (`Review next claim`).
3. As **`member`**: Inspect the upfront upload guidance (`PDF, PNG, JPG/JPEG, TXT`, max `1 MB`), attach **`safety-permit-receipt.pdf`** (preview/download it before submit), and submit a second claim with identical bytes named **`safety-permit-copy.pdf`** to trigger SHA-256 matching.
4. As **`reviewer-a`** or **`treasurer`**: Open **Review Desk** on **`Mandatory safety permit`** (₹2,000.00 against ₹3,000.00 available -> projected `₹1,000.00`) vs **`Optional souvenir gifts`** (₹2,000.00), check the private S3 PDF receipt and **Exact file match** warnings, then test **Request clarification**, **Reject**, or **Approve funding**.
5. As **`treasurer`**: Click **Export approved expenses CSV** to download `event-closeout.csv` containing only **`Mandatory safety permit`**, then test **Adjust event budget** (confirms cuts below committed spend are rejected with `400`).

### Path B: Authenticated Community Workspace (`/community/`)

1. Sign in at [`/community/`](https://aws-glitch-treasury.vercel.app/community/) with Google. The founder (`nirmalyaghosh2127@gmail.com`) skips OTP automatically; non-founder users see their masked destination email (`pi***t@gmail.com`), explicit Gmail API OTP status (`sending` / `sent` / `error`), and a 60-second resend countdown before entering the 6-digit code sent from `nirmalyaghosh2127@gmail.com`. Approve a fictional member's **Technical Events** group join request.
2. Upload **`safety-permit-receipt.pdf`** and then upload the same file renamed to **`safety-permit-copy.pdf`**. Confirm the **Review Desk** highlights **Exact file match**, requires acknowledgement + reason on approval, and returns HTTP `403` if a **Cultural Events** reviewer attempts to read the claim, receipt, or warning.
3. In a ₹3,000.00 event with **`Mandatory safety permit`** (₹2,000.00) and **`Optional souvenir gifts`** (₹2,000.00), confirm the preview reads `₹3,000.00 available. Approving this ₹2,000.00 claim would leave ₹1,000.00.`, fire both approvals concurrently, and verify **1 Approved**, **1 Pending**, **₹1,000.00 remaining**, and **1 approval audit entry**; retrying returns **`409`**.
4. Download **Export approved expenses CSV** (`Mandatory safety permit` only) and refresh to confirm persistence. Close non-empty groups via **Archive group** (read-only access preserved for treasurers; permanent deletion returns `409` unless empty).

---

## 8. Deployment, Verification & Local Development

### Prerequisites

- Node.js `>= 20` (tested with Node 22+)
- AWS CLI configured with profile `codequest` in `ap-southeast-2` for live AWS commands

### Test Commands

```bash
# Install dependencies
npm ci

# Run shared & extended API unit/integration test suites
npm test

# Verify Gmail API MIME construction, header-injection protection & OAuth error paths
node scripts/verify-gmail-otp.cjs

# Run full isolated AWS DynamoDB + S3 community transaction suite (requires codequest AWS credentials)
BUCKET_NAME=aws-glitch-receipts-7d3ff1b61cce AWS_REGION=ap-southeast-2 AWS_PROFILE=codequest node scripts/verify-community.cjs

# Seed/reset both shareable judge demo events (Campus TechFest — Judge Demo & Fresh Replay)
AWS_PROFILE=codequest AWS_REGION=ap-southeast-2 node scripts/seed-live-demo.mjs

# Run end-to-end live Cognito/API demo verification
CLUB_MEMBER=... CLUB_REVIEWER_A=... CLUB_REVIEWER_B=... CLUB_TREASURER=... node scripts/verify-live.mjs
```

### Local Dual-Mode Workspace (`APP_MODE=local`)

```bash
npm run dev
# Opens local frontend + seeded local API at http://localhost:3000
```

### Deploy Live CloudFormation Stack (`club-treasury-live`) & Dedicated Gmail OTP Sender

1. Generate the template via `node scripts/live-stack.mjs live-stack.json`, upload it to S3 (since inline code exceeds the 51,200-byte direct body limit), and update stack `club-treasury-live` in `ap-southeast-2` with `CAPABILITY_IAM`, `Origin=https://aws-glitch-treasury.vercel.app`, `CommunityOtpProvider=gmail`, and `UsePreviousValue=true` on existing `NoEcho` secrets (`GoogleClientSecret`, `CommunityOtpSecret`).
2. **Authorize the Dedicated Gmail Sender (One-Time Browser Consent)**:
   - Create a **separate** Google OAuth Client in Google Cloud Console (isolated from Cognito's club sign-in client) with **Gmail API** enabled and `http://127.0.0.1:8765/callback` in Authorized redirect URIs, requesting only `https://www.googleapis.com/auth/gmail.send`.
   - Run `%LOCALAPPDATA%\ClubTreasuryDemo\Authorize-GmailOtp.ps1` as `nirmalyaghosh2127@gmail.com`. It captures offline consent locally and saves `{ client_id, client_secret, refresh_token, sender }` directly into AWS Secrets Manager (`club-treasury-live/gmail-otp`), where Lambda reads it via least-privilege `secretsmanager:GetSecretValue`.
   - **Pilot Consent Limitation & Troubleshooting**: While Google OAuth Consent Screen status is **Testing**, only listed test users can authorize sending and Google expires testing refresh tokens every **7 days**. If OTP sending fails with `expired or been revoked (invalid_grant)` or `429 rate limit`, re-run `Authorize-GmailOtp.ps1` (or publish the Google OAuth app) and wait 60s before retrying. Vercel deploys the root monorepo via [`vercel.json`](vercel.json).
