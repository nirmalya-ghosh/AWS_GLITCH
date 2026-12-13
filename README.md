# AWS GLITCH · Club Treasury

[Production website](https://aws-glitch-treasury.vercel.app) · [Verified test event](https://aws-glitch-treasury.vercel.app/?event=test-ac720c28-a76a-434e-8fb2-4ca8a27c16ce) · [Live API test evidence](docs/live-evidence.json)

## Judge demo

1. Open the production website and sign in as `reviewer-a` with the team-provided demo password. The default recording event starts with ₹3,000 and two pending claims of ₹2,000 each.
2. Select **Run two approvals concurrently**, then refresh. Expect ₹1,000 remaining, one approved claim, one pending claim and one approval history entry. The protected API test separately exercised this with two distinct approver accounts.
3. Use the verified test event link to inspect the completed race without consuming the fresh recording event. Sign in as `member` to submit a fictional expense with an optional receipt. Keep the recording event untouched until judging.

Team members on the original Windows deployment machine can copy the password for a demo identity using PowerShell. Credentials are encrypted for that Windows user outside the repository.

~~~powershell
(Import-Clixml "$env:LOCALAPPDATA\ClubTreasuryDemo\reviewer-a.xml").GetNetworkCredential().Password | Set-Clipboard
~~~

## Live architecture and verification

The production Next.js frontend on Vercel calls the Sydney HTTP API at https://2aeov1vwg3.execute-api.ap-southeast-2.amazonaws.com. API Gateway checks Cognito JWTs. Lambda enforces Member and Approver groups. Event partitions in `club-treasury` contain the budget, claims, and approval records. Amounts are integer paise. Each approval transaction checks the stored amount and pending status, conditionally deducts the remaining budget and records the approver's authenticated subject. Reads use strongly consistent queries. Optional fictional receipt bytes go into the private `live-demo/` prefix of `aws-glitch-receipts-7d3ff1b61cce`.

The broader local workspace and CDK design are preserved below. The deployed event ledger uses the smaller CloudFormation stack in this section.

## Rebuild and repeat

- Install Node.js 22+, run `npm ci`, and use the authenticated AWS CLI profile `codequest` in `ap-southeast-2`.
- Inspect the existing table and bucket first. The table requires string PK and SK. The live stack references both existing resources. Generate its template with `node scripts/live-stack.mjs live-stack.json`. Apply using `aws cloudformation deploy --profile codequest --region ap-southeast-2 --template-file live-stack.json --stack-name club-treasury-live --capabilities CAPABILITY_IAM --parameter-overrides Origin=https://aws-glitch-treasury.vercel.app`.
- The stack outputs the API endpoint, Cognito pool and public app client. Demo accounts use administrator-created permanent passwords and the Member or Approver Cognito group. Self-registration is disabled.
- Deploy the repository root to the existing Vercel project using vercel.json. It builds the shared workspace and static Next.js frontend. Public build settings include VITE_API_URL and its Next.js equivalent NEXT_PUBLIC_API_URL. Update the endpoint, app client, recording event and CORS origin when deploying to a different environment.
- To repeat the live integration check, provide CLUB_MEMBER, CLUB_REVIEWER_A and CLUB_REVIEWER_B in the process environment for the three matching demo accounts. Run `node scripts/verify-live.mjs`. It creates isolated event IDs, submits claims through the live API, races the two approvers, retries, checks DynamoDB directly, seeds a fresh recording event and writes docs/live-evidence.json. Open the site with `?event=<recording ID>` for another untouched demo.

## Broader project workspace

# Club Treasury — Serverless Campus Club Financial Tracking & Reimbursement Platform

**Club Treasury** is a production-grade, hackathon-ready serverless financial ledger, AI receipt auditor, and human-in-the-loop reimbursement platform built for college clubs.

> **Core Compliance Invariant — Record Money, Never Move It:**
> Club Treasury integrates **zero** payment-movement SDKs (no Stripe, Razorpay, or bank transfer APIs). Payouts occur offline; Treasurers record external masked settlement references (e.g., `UTR••••8824`) and timestamps to close the ledger.

---

## Monorepo Structure

```
├── docs/
│   └── architecture.md              # Mermaid architecture & SFN diagrams + DynamoDB Single-Table access patterns
├── packages/
│   └── shared/                      # Zod schemas, SHA-256 hash-chain audit engine, KMS envelope vault & policy rules
├── services/
│   └── api/                         # Dual-mode (local | aws) Lambdas, SFN callbacks, Bedrock Converse & Athena runner
├── infra/
│   ├── bin/app.ts                   # AWS CDK entry point
│   ├── lib/club-treasury-stack.ts   # Cognito, HTTP API, DynamoDB, S3, KMS, Glue/Athena, Step Functions, SES, SNS
│   └── statemachine/claim-approval.asl.json
├── apps/
│   └── web/                         # Next.js 15 App Router + TypeScript + Tailwind dark-mode Financial Command Center
└── scripts/
    └── dev-local.mjs                # Single-command dual-service runner for APP_MODE=local
```

---

## Three Non-Negotiable Security & Compliance Guardrails

1. **Record Money, Never Move It**
   - Strictly a financial ledger & approval workflow. Offline payouts are closed via `POST /claims/:claimId/payout-record` with masked UTR/reference ID and settlement date.
2. **Hide Bank Details (Strict PII Isolation)**
   - Plaintext account numbers, IFSC codes, and UPI IDs are **never** stored on claims, returned in `GET /claims` or `GET /overview`, or emitted to logs (Powertools-style `redactSensitiveFields` strips sensitive keys).
   - Payout details live in an isolated `PAYOUT_VAULT#<userId>` partition encrypted via **AWS KMS Envelope Encryption** (`GenerateDataKey` + AES-256-GCM with AAD).
   - Standard claim Lambdas have **no** `kms:Decrypt` access on the payout vault. Only `POST /payout-details/reveal` (restricted strictly to `Treasurer`) decrypts for a **30-second ephemeral window** and writes a `PAYOUT_DETAILS_REVEALED` entry to the audit chain.
3. **Immutable Approval History (Tamper-Evident Hash Chain)**
   - Every mutation (event creation, budget edit, claim submission, AI audit, duplicate receipt block, clarification, approval, rejection, SLA reminder, bank-detail reveal, payout recording, spend report generation) appends an `AUDIT#` item chained via deterministic canonical SHA-256 (`prevHash -> entryHash`).
   - Built-in chain verification (`verifyAuditChain`) detects any historical modification immediately.

---

## Quick Start — Local Dual-Mode (`APP_MODE=local`)

Run the complete end-to-end platform locally with zero cloud waiting time (seeded with 3 personas, 3 campus events, 6 claims across every lifecycle stage, KMS-encrypted vaults, sample SVG/PNG receipts, and an intact audit hash chain):

### 1. Install dependencies & build shared package
```bash
npm install
npm run build --workspace=@club-treasury/shared
```

### 2. Run automated tests
```bash
npm test
```

### 3. Start both Local API (port `4000`) & Next.js Frontend (port `3000`)
```bash
npm run dev
```
Open **[http://localhost:3000](http://localhost:3000)** in your browser.

Use the top-right **Persona Switcher** to switch instantly between:
- **Aarav Mehta (`Member`)** — Submit claims, upload receipts, reply to clarifications, manage encrypted payout vault.
- **Priya Nair (`Treasurer`)** — Manage event budgets, review Tier-1/Tier-2 claims in Split-Screen Workbench, trigger 30s audited payout reveals, record offline reimbursements, generate spend reports.
- **Dr. R. Krishnan (`FacultyApprover`)** — Sign off Tier-2 (>₹2,000) & over-budget claims, query Athena SQL studio, inspect tamper-evident audit trails, download official Spend Reports.

---

## Cloud Deployment — AWS Mode (`APP_MODE=aws`)

### 1. Prerequisites
- AWS CLI configured with target account & region (`ap-south-1` default)
- AWS CDK v2 bootstrapped (`npx cdk bootstrap`)
- Amazon Bedrock model access enabled for `anthropic.claude-3-5-sonnet-20241022-v2:0` (or `amazon.nova-pro-v1:0`)
- Verified Amazon SES sender identity (`SES_SENDER_EMAIL`)

### 2. Synthesize & Deploy Infrastructure
```bash
npm run synth
cd infra
npx cdk deploy --context sesSenderEmail=treasury@yourcollege.edu --context frontendOrigin=https://your-app-domain.com
```

### 3. Configure Cognito Users & Frontend Environment
1. Create users in the provisioned Cognito User Pool and assign them to groups `Member`, `Treasurer`, and `FacultyApprover`.
2. Copy CDK stack outputs into `.env` (refer to `.env.example`):
   - `APP_MODE=aws`
   - `NEXT_PUBLIC_APP_MODE=aws`
   - `NEXT_PUBLIC_API_URL=<ApiEndpoint>`
   - `NEXT_PUBLIC_COGNITO_DOMAIN=<CognitoDomain>`
   - `NEXT_PUBLIC_COGNITO_CLIENT_ID=<UserPoolClientId>`
3. Build and run the frontend:
   ```bash
   npm run build --workspace=@club-treasury/web
   npm run start --workspace=@club-treasury/web
   ```

---

## 3-Minute Hackathon Judge Demo Script

### Minute 0:00 – 0:45 | Live Budget Command Center & Guardrails (`Member` / Overview)
1. Point out the top compliance pill: **`LEDGER ONLY • ZERO PAYMENT MOVEMENT`** and **`Audit Hash Chain: Verified Intact ✓`**.
2. Show **HackCampus 2026** in the Live Event Budget Command Center: segmented progress bar displaying **Approved (Emerald)** vs. **Pending/Committed (Amber)** vs. **Remaining Budget**, plus the automatic **80.7% Burn Warning** badge (SNS threshold crossed).
3. Open the **SES & SNS Outbox** bell icon to show real-time budget burn & AI anomaly alerts already emitted.

### Minute 0:45 – 1:35 | Smart Bill Upload, Duplicate Block & Bedrock AI (`Member`)
1. Go to **Submit Claim** as **Aarav Mehta (`Member`)**.
2. Click **`+ Sample Receipt (Amount Mismatch)`** (or drag any PNG/PDF). Highlight that the browser computes **SHA-256**, checks for duplicates, uploads via **S3 Presigned PUT**, and invokes **Bedrock Converse** to autofill Vendor, Invoice #, Line Items, GST, and flag an **`AMOUNT_MISMATCH`** anomaly badge.
3. Submit the claim and jump to **Tracker** to show the 5-stage visual stepper (`Submitted → AI Audited → Treasurer Review → Faculty Sign-Off → Reimbursed [Recorded]`) and reply to `clm-1005`'s **Clarification Request**.
4. *(Optional wow moment)*: Re-upload the exact same receipt file to demonstrate the **`409 DUPLICATE_RECEIPT`** hard block + `DUPLICATE_RECEIPT_BLOCKED` audit entry.

### Minute 1:35 – 2:25 | Split-Screen Workbench, Tier-2 Escalation & 30s Vault Reveal (`Treasurer` & `FacultyApprover`)
1. Switch persona to **Priya Nair (`Treasurer`)** → opens **Split-Screen Workbench**.
2. Inspect `clm-1004` with zoomable 60s Presigned GET receipt on the left and Bedrock mismatch highlight + live budget impact on the right; approve or reject via Step Functions `SendTaskSuccess`.
3. Switch to **Bank Vault** → click **`Reveal 30s`** on `clm-1002` (Aarav's approved ₹1,850 claim). Show the unmasked account (`50100492814821`) with live 30-second auto-mask countdown, then click **`Record Payout`** and enter UTR `UTR6349018824` (auto-masked to `UTR••••8824`).
4. Switch persona to **Dr. R. Krishnan (`FacultyApprover`)** → approve Tier-2 `clm-1003` (₹8,400 ESP32-S3 IoT Kits) in **Workbench**.

### Minute 2:25 – 3:00 | Official Spend Report, Athena SQL & Tamper-Evident Audit Chain
1. Open **Reports & Athena** → click **`Generate Official Report`** for **HackCampus 2026**. Show that pending/rejected claims are strictly excluded, Bedrock wrote an Executive Narrative Summary, and export CSV/Print-PDF works in one click.
2. Click **`Execute Athena SQL`** (`Spend by Category` / `Approval Turnaround`) to show Glue-partitioned queries over `approved_claims`.
3. Open **Audit Chain** → click **`Re-Verify Chain`** to prove every reveal, approval, budget edit, and payout record is cryptographically linked (`prevHash → entryHash`).
