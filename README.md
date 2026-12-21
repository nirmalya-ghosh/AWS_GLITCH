<div align="center">
  <a href="https://aws-glitch-treasury.vercel.app">
    <img src="apps/web/public/apple-touch-icon.png" alt="Club Treasury Website Logo" width="84" height="84" />
  </a>

# AWS GLITCH · Club Treasury

**AWS CodeQuest · Track 6 · Club Treasury**

[Open the demo](https://aws-glitch-treasury.vercel.app/) · [Community workspace](https://aws-glitch-treasury.vercel.app/community/) · [Setup guide](docs/community-workspace.md) · [Run the race](scripts/verify-community.cjs)

</div>

**Two ₹2,000 claims. ₹3,000 left. What happens if two people click Approve?**

One claim can be approved. The other stays pending. The event has ₹1,000 left and one approval in its history. The [community test](scripts/verify-community.cjs) checks all four results, including what happens when the successful request is retried.

Club Treasury lets students submit receipts, see decisions and answer questions. Treasurers decide which expenses to fund and export the approved ledger. The application records decisions. Money changes hands outside the app.

[Judge walkthrough](#two-minute-walkthrough) · [AWS architecture](#aws-architecture) · [Identity](#identity-and-group-access) · [Receipts](#receipt-storage-and-matching) · [Approval](#inside-an-approval) · [CDK](#extended-aws-cdk-stack) · [Verification](#verify-the-implementation)

## Two-minute walkthrough

| Time | What to do | What to look for |
|---|---|---|
| 0–20s | Open the [AWS demo](https://aws-glitch-treasury.vercel.app/) as `treasurer` with the public demo password `CodeQuest#2026`. Choose **Campus TechFest — Judge Demo**. | Use **Fresh Replay** if the shared event has already changed. Offline practice uses browser state and cannot demonstrate AWS persistence. |
| 20–50s | Open **Mandatory safety permit** in the Review Desk. Inspect the receipt and funding order. | With ₹3,000 available, a ₹2,000 approval would leave ₹1,000. The other ₹2,000 request appears separately. |
| 50–90s | Open the same pending claim in two tabs. Approve in one, then try the stale decision in the other. | Refresh both. The same approval must never deduct twice. The automated test below covers two *different* claims in parallel. |
| 90–120s | Open decision history and export approved expenses. | Compare the reviewer, date and amount with the ledger. Pending expenses stay out of the CSV. |

Use fictional files only. The demo accounts share access. For a separate duplicate test, sign in as `member` and submit identical bytes under two filenames. Use `reviewer-a` or `reviewer-b` to inspect the warning, request clarification or reject. Final approval requires the treasurer. Use **Copy demo link** to share the selected view.

## AWS architecture

The [CloudFormation generator](scripts/live-stack.mjs) defines the Sydney API for `club-treasury-live` in `ap-southeast-2`. Vercel serves the Next.js client. Both authenticated paths reach one Node.js 22 Lambda through an HTTP API. The separate [CDK stack](#extended-aws-cdk-stack) has its own workflow and data resources.

```mermaid
flowchart TD
  Demo["Public judge demo"] -->|Password| Pool["Amazon Cognito user pool"]
  Community["Community workspace"] -->|Google federation| Pool
  Pool -->|Demo access token| A["API Gateway · events authorizer"]
  Pool -->|Community ID token| B["API Gateway · community authorizer"]
  A --> L["AWS Lambda · index.handler"]
  B --> L
  L -->|Ledger and access checks| D["Amazon DynamoDB"]
  L -->|Private receipt bytes| S["Amazon S3"]
  L -->|Sender credentials| M["AWS Secrets Manager"]
  L -->|Configured email provider| E["Gmail API or Amazon SES"]
```

| Boundary | Enforcement in the live stack |
|---|---|
| Browser → API Gateway | Two JWT authorizers use the Cognito issuer and their respective client audiences. CORS controls browser origins. Lambda also checks token type. |
| API Gateway → Lambda | Lambda invocation permissions cover the event and community paths. The function has a 15-second timeout. |
| Lambda → AWS data | The execution role scopes table operations to `club-treasury`, object reads and writes to the configured bucket’s `live-demo/*` prefix, and Gmail configuration reads to the sender secret. Group isolation is enforced in application code. |
| Deployment → storage | The live generator references an existing table and bucket. Creating this stack alone does not provision them. Community resources depend on `EnableCommunity`. |

## Identity and group access

[Community UI](apps/web/src/app/community/page.tsx) · [Role and membership rules](services/live/community.cjs) · [Request dispatch](services/live/handler.cjs)

```mermaid
sequenceDiagram
  actor U as Member
  participant C as Cognito and Google
  participant A as API Gateway
  participant L as Lambda
  participant D as DynamoDB
  U->>C: Sign in through the community client
  C-->>U: Return identity through the OAuth flow
  U->>A: Call community API with ID token
  A->>L: Forward validated claims
  L->>D: Read profile and verification state
  opt First login requiring a code
    L-->>U: Send six digits via configured email provider
    U->>A: Submit code
    A->>L: Forward authenticated request
    L->>D: Check challenge and record verification
  end
  U->>A: Request group membership
  A->>L: Forward request
  L->>D: Save request for a manager to decide
```

The configured founder email has a first-login exception. Use a **non-founder** account to test OTP delivery. The challenge binds the user ID, email, nonce and code with HMAC-SHA256. The code lasts 10 minutes, with a 60-second resend interval and a five-attempt limit.

The Google sign-in client and Gmail sender credentials serve different purposes. In Gmail mode, Lambda reads `club-treasury-live/gmail-otp` from Secrets Manager and exchanges the sender’s refresh token for access to Gmail. The template starts with an unconfigured placeholder. SES is an alternative selected by `CommunityOtpProvider`. A successful Google login alone proves neither sender setup nor inbox delivery.

| Role | Scope after sign-in |
|---|---|
| Member | Discover groups, request access or transfer, submit expenses after approval and answer clarification requests on personal claims. |
| Sub-Treasurer | Manage membership, events and decisions in assigned groups after role approval. |
| Main Treasurer | Review role requests, oversee groups and investigate outstanding claims across the club. |

Community requests use `/community/groups/{group}/events/{eventId}`. Lambda resolves membership and maps the event into a reserved `cw-` namespace. Direct demo requests cannot select that namespace. A community revision condition protects ledger writes if permissions change during review. Archiving preserves read-only history for authorised treasurers.

## Receipt storage and matching

```mermaid
flowchart TD
  Upload["Member uploads receipt"] --> Validate["Lambda decodes base64 and checks size"]
  Validate -->|Valid| S3["S3 PutObject · new revision key"]
  Validate -->|Invalid| Stop["Return error without saving claim"]
  S3 -->|Write succeeds| Hash["SHA-256 of decoded bytes"]
  Hash --> Tx["DynamoDB transaction · claim, index, audit and budget version"]
  Tx --> Match["Review · query scope by hash prefix"]
  Match -->|Different claim found| Warn["Require acknowledgement and reason for approval"]
  Match -->|No match| Rules["Apply normal funding rules"]
  Warn --> Rules
```

The [receipt handler](services/live/handler.cjs) accepts up to 1,048,576 decoded bytes. S3 stores each revision at `live-demo/{eventId}/{claimId}/{revision}`. A receipt read goes back through the authorised API, which uses `GetObject` and returns encoded bytes. The CSV excludes receipt links.

An **exact file match** survives renaming. Editing or recompressing a file can change its digest. The lookup excludes the selected claim and uses the community group as its boundary. Public demo events share the `demo` scope. A warning alone changes neither status nor balance.

> **Failure boundary** — S3 writes occur before the DynamoDB transaction. An upload failure stops submission. A later transaction conflict can leave an unreferenced S3 object. Reconcile object keys against ledger references before any cleanup.

## Inside an approval

The [live handler](services/live/handler.cjs) reads the event partition and builds the review response. Amounts are integers in paise. The preview is an estimate, and only a successful approval consumes funds.

| Review field | Calculation | Example |
|---|---|---:|
| Allocated | Original event allocation including adjustments | ₹3,000 |
| Approved | Allocation minus remaining balance | ₹0 |
| Pending | Selected unresolved claim plus all other unresolved claims | ₹4,000 |
| Other pending | Excludes the selected claim | ₹2,000 |
| Available | Stored remaining balance | ₹3,000 |
| Projected | Available minus selected pending amount | ₹1,000 |

**Funding order matters.** [rankWork](services/live/priority.cjs) combines a Naive Bayes text score with deadline urgency. Ties favour smaller amounts, then claim ID. The algorithm walks the sorted list against a simulated balance. Only the first fundable claim is eligible for approval. A lower-ranked claim can receive HTTP 409 even before DynamoDB sees a write.

```mermaid
sequenceDiagram
  participant T as Treasurer
  participant L as Lambda
  participant D as DynamoDB
  T->>L: GET claim review
  L->>D: Query event and matching fingerprints
  D-->>L: Budget version, claims and audit records
  L-->>T: Projected balance and eligibility
  T->>L: POST approve with version and reason
  L->>L: Check authority, priority and duplicate acknowledgement
  L->>D: TransactWrite with conditional updates
  alt All conditions hold
    D-->>L: Commit budget, claim and audit together
    L-->>T: 200 with refreshed ledger
  else Concurrent change
    D-->>L: Cancel transaction
    L-->>T: 409 refresh and review again
  end
```

### What the transaction protects

1. **Budget** — Check that the budget exists, its version still matches for versioned records and `remainingPaise >= amountPaise`. Update the balance and advance the version.
2. **Claim** — Require the previous status to match. A completed approval cannot be applied again, even with a refreshed budget version.
3. **Audit** — Insert a new decision row with actor, time, reason and any acknowledged match IDs.
4. **Community access** — Include the workspace revision guard in the same write. A stale authorisation snapshot cannot commit after a conflicting revision change.

The [parallel approval test](scripts/verify-community.cjs) submits both requests with the same version. It checks HTTP 200 and 409, one approved claim, one pending claim, `100000` paise left and exactly one approval entry. This verifies the combined policy and transaction result. The status codes alone cannot identify which check stopped the second request.

```mermaid
stateDiagram-v2
  [*] --> Pending : Submit
  Pending --> Clarification : Request details
  Clarification --> Pending : Member replies or replaces receipt
  Pending --> Rejected : Reject with reason
  Pending --> Approved : Commit deduction
  Approved --> [*]
  Rejected --> [*]
```

### DynamoDB access patterns

| Partition key | Sort key | Purpose |
|---|---|---|
| `EVENT#<eventKey>` | `BUDGET` | Balance and concurrency version |
| Same event | `CLAIM#<id>` | Member, amount, status and S3 reference |
| Same event | `AUDIT#<uuid>` | Decision history ordered by timestamp in the application |
| `RECEIPTS#<scope>` | `<sha256>#<claimId>#<revision>` | Prefix query for identical files |
| `COMMUNITY#AWS-GLITCH` | `REVISION`, `USER#…`, `GROUP#…`, `MEMBERSHIP#…`, `REQUEST#…` | Access control and outstanding actions |
| `COMMUNITY#AWS-GLITCH#OTP` | Cognito subject | Challenge digest, expiry and counters |

The event view uses a partition query. Portfolio summaries also use filtered scans. The Review Desk separates unresolved demand from money already spent. The closeout endpoint filters for approved claims and returns CSV, count and total from the ledger. The [community guide](docs/community-workspace.md) covers the member and manager screens.

## Extended AWS CDK stack

The repository also contains a separate [TypeScript CDK stack](infra/lib/club-treasury-stack.ts) and [Amazon States Language definition](infra/statemachine/claim-approval.asl.json). This is the architecture to inspect for faculty review, model-assisted analysis and analytics. The live approval route above executes directly in Lambda.

```mermaid
flowchart TD
  API["API Gateway and Cognito"] --> Claims["Claims Lambda"]
  Claims --> SF["AWS Step Functions"]
  SF --> Analyze["Receipt analysis Lambda · Amazon Bedrock"]
  Analyze --> Policy{"Policy and budget checks"}
  Policy -->|Violation| Reject["Reject or release reservation"]
  Policy -->|Pass| Review["Treasurer review"]
  Review -->|More information| Member["Member clarification"]
  Member --> Review
  Review -->|Escalate| Faculty["Faculty review"]
  Review -->|Approved| Final["Finalization Lambda"]
  Faculty -->|Approved| Final
  Final --> Ledger["DynamoDB ledger"]
  Final --> Data["Amazon S3 analytics"]
  Data --> Glue["AWS Glue Data Catalog"]
  Glue --> Athena["Amazon Athena workgroup"]
```

- **Human review** — The state machine defines waiting states and reminder paths. Reviewers can request clarification or escalate. Inspect the state definition for rejection and timeout branches omitted from the diagram.
- **Data protection** — The CDK stack defines a customer-managed KMS key, encrypted DynamoDB and S3 storage, and separate payout save, reveal and record handlers.
- **Reporting** — Glue describes the approved-claims dataset. Athena runs queries in a dedicated workgroup with encrypted S3 results. The stack also defines SNS topics for budget and SLA alerts.

### Scaling options for a larger club

| Observed constraint | Proposed AWS extension | Validation before rollout |
|---|---|---|
| Portfolio scans grow with table size | DynamoDB Streams and a Lambda consumer maintaining group summaries | Replay duplicate events and reconcile totals with the ledger. Keep approvals on the original table. |
| A failed ledger write can leave an S3 upload behind | S3 Inventory and a scheduled reconciliation job | Compare old objects with all retained receipt revisions and review discrepancies before deletion. |
| A conflict can have several causes | CloudWatch custom metrics for stale versions, funding order and insufficient balance | Simulate each cause and verify separate counts without logging receipts, addresses or tokens. |

## Verify the implementation

From the repository root with Node.js 20+ and npm, run the checks separately so each result has a clear scope.

```bash
npm ci
npm test
node scripts/verify-gmail-otp.cjs
node scripts/live-stack.mjs live-stack.json
npm run synth
```

| Check | Evidence |
|---|---|
| [npm test](package.json) | Shared and extended API suites. Run the live scripts separately. |
| [Gmail verification](scripts/verify-gmail-otp.cjs) | Message construction and error cases. Confirm real delivery separately in a non-founder inbox. |
| [Live generator](scripts/live-stack.mjs) | Produces CloudFormation JSON with bundled Lambda source. |
| [CDK synthesis](infra/lib/club-treasury-stack.ts) | Builds the extended infrastructure template without deploying it. |

### Inspect the Sydney stack

These read-only commands show the deployed resource inventory and stack state without dumping parameters or secrets.

```bash
aws cloudformation describe-stacks --stack-name club-treasury-live --region ap-southeast-2 --profile codequest --query 'Stacks[0].StackStatus'
aws cloudformation list-stack-resources --stack-name club-treasury-live --region ap-southeast-2 --profile codequest --query 'StackResourceSummaries[].[LogicalResourceId,ResourceType,ResourceStatus]' --output table
```

For the AWS integration test, use an authorised test profile and private bucket. The [test script](scripts/verify-community.cjs) creates and deletes a test table, writes fictional data and uses an in-memory mailbox. Leave `COMMUNITY_TEST_TABLE` unset for a unique table name. Review its environment defaults before running it. The [live API test](scripts/verify-live.mjs) exercises Cognito and HTTP routes separately.

```bash
# Bash, with BUCKET_NAME already set to the test bucket
AWS_REGION=ap-southeast-2 AWS_PROFILE=codequest BUCKET_NAME="${BUCKET_NAME:?Set a test bucket}" node scripts/verify-community.cjs
```

For local development run `npm run dev`. For deployment, review the generated template against the existing table, bucket, allowed origin and community parameters. Keep OAuth secrets and OTP keys out of Git. Review the CloudFormation change set before applying it. Deploy the web client using [vercel.json](vercel.json).

[Community setup](docs/community-workspace.md) · [Extended architecture](docs/architecture.md) · [Priority evidence](docs/priority-evidence.json) · [Earlier page-by-page UI reference](https://github.com/nirmalya-ghosh/AWS_GLITCH/blob/96f8835318a0795d1feda9e0355794cb85a519a0/README.md#3-page-by-page--function-by-function-website-reference)
