# Club Treasury | AWS GLITCH

**AWS CodeQuest · Track 6**  
Club Treasury helps student clubs answer two questions: *Can we afford this reimbursement? Who approved it?* Members submit expenses with fictional receipts. Reviewers decide claims against a shared event budget. The ledger records decisions in rupees and paise; payment settlement happens outside the app.

[Open the live app](https://aws-glitch-treasury.vercel.app) · [Inspect the completed race](https://aws-glitch-treasury.vercel.app/?event=test-ac720c28-a76a-434e-8fb2-4ca8a27c16ce) · [View the recorded test results](docs/live-evidence.json)

## Public demo password

Open the [website](https://aws-glitch-treasury.vercel.app), choose **Public judge demo · Practice ledger**, and click **Open workspace**. The public password is **`CodeQuestDemo`** and is prefilled. Approve a fictional ₹2,000 claim, try the second one, then reset. This browser-only rehearsal leaves the shared AWS event untouched. For the authenticated DynamoDB workflow, follow the steps below.

## Try it as a judge

1. Open the live app. Select **Reviewer A · Approver**, enter its team-issued demo password, and choose **Open workspace**. The sign-in selector also offers Reviewer B and Club member. Ask the team lead for the password for your chosen account.
2. Inspect the event's budget, remaining balance, pending claims and approval history. A fresh recording event begins with **₹3,000** and two **₹2,000** claims.
3. Select **Run two approvals concurrently**. The button sends both requests as the signed-in reviewer. The separate API verification script exercises the same race with two distinct reviewer accounts.
4. Refresh the ledger. Expect **one Approved, one Pending, ₹1,000 remaining, and one approval history entry**. If the recording event has already been used, use the completed race link above to inspect the result or seed a fresh event using the instructions below.
5. To try submission, select **Club member · Submitter**, enter a description and rupee amount, and optionally attach a fictional receipt up to 1 MiB. Use a separate event for this if the recording event is reserved for judging.

On the original deployment machine, the team lead can copy the selected account's password from the Windows-user-encrypted credential file. For Reviewer A:

~~~powershell
(Import-Clixml "$env:LOCALAPPDATA\ClubTreasuryDemo\reviewer-a.xml").GetNetworkCredential().Password | Set-Clipboard
~~~

## Follow one claim through the deployed system

~~~mermaid
flowchart LR
    User[Member or reviewer] --> Web[Next.js on Vercel]
    Web -->|Sign in| Auth[Amazon Cognito]
    Auth -->|Access token| Web
    Web -->|Bearer token| API[API Gateway HTTP API]
    API -->|Verified identity| Fn[AWS Lambda]
    Fn -->|Claims, balances and audit entries| DB[(DynamoDB)]
    Fn -->|Private receipt objects| S3[(Amazon S3)]
~~~

1. **Sign in.** Cognito authenticates the chosen demo account. The browser keeps its access token in session storage. API Gateway validates the JWT; Lambda checks the authenticated group for each write.
2. **Open an event.** The frontend uses the event ID in the URL or the configured demo event. Lambda queries that event's DynamoDB partition with strongly consistent reads and returns the budget, claims and approval history.
3. **Submit.** The member enters rupees. The browser converts them to integer paise and Lambda validates the amount and description. If supplied, Lambda uploads the receipt to a private S3 key. A DynamoDB transaction checks the budget record exists and creates a Pending claim. Submission leaves the available balance unchanged.
4. **Review.** A reviewer can read the claim and download its receipt through the authenticated API. The receipt endpoint checks that the caller is its submitting member or an approver.
5. **Approve.** Lambda reads the claim amount from DynamoDB. A single transaction checks that the claim is still Pending and its amount is unchanged, checks the remaining funds, marks it Approved, deducts the amount, and inserts the approver's Cognito subject and timestamp. All three writes commit together.
6. **See the result.** Successful writes return the updated event. Loading or refreshing queries DynamoDB again. An insufficient balance or repeated approval produces a conflict. The losing request leaves the stored balance and claim unchanged.

## Data and API reference

The production stack runs in **Sydney (ap-southeast-2)**. The on-demand table is **club-treasury**. Both keys are strings. All records for one event share the partition key `EVENT#<eventId>`.

| Sort key | What it stores |
|---|---|
| `BUDGET` | Allocated budget and remaining balance in integer paise |
| `CLAIM#<id>` | Description, amount, member identity, status and optional S3 receipt key |
| `AUDIT#<claimId>` | Approved claim, amount, authenticated approver and timestamp; at most one approval entry per claim |

All routes below are relative to `https://2aeov1vwg3.execute-api.ap-southeast-2.amazonaws.com/events/{eventId}`. Include a Cognito access token in the Authorization header as `Bearer <token>`.

| Method | Path after event ID | Caller | Result |
|---|---|---|---|
| GET | (empty) | Signed-in demo user | Current budget, claims and audit |
| POST | `/claims` | Member | Create a Pending claim and return the updated ledger |
| POST | `/claims/{claimId}/approve` | Approver | Commit the approval or return HTTP 409 |
| GET | `/claims/{claimId}/receipt` | Claim owner or approver | Download stored receipt bytes as base64 |

Example claim body: `{"title":"Workshop supplies","amountPaise":200000}` represents ₹2,000. Optional field `receipt` holds base64-encoded fictional file bytes. Receipts use the `live-demo/` prefix of the private `aws-glitch-receipts-7d3ff1b61cce` bucket. The Lambda role scopes access to the table and receipt prefix; the browser receives no AWS credentials.

## What the live test proved

| Check | Recorded result |
|---|---|
| Concurrent requests from two approvers | HTTP 200 and HTTP 409 (insufficient funds) |
| Direct, strongly consistent DynamoDB read | ₹1,000 remaining and exactly one approval audit entry |
| Retry of winning claim | HTTP 409; state unchanged |
| Permissions | Anonymous approval returned 401; member approval returned 403 |
| Receipt and UI | Authorized receipt download returned 200; Chrome sign-in and refresh showed the same result |

[Machine-readable evidence](docs/live-evidence.json) · [Repeatable verification script](scripts/verify-live.mjs)

## Where the code lives

| Area | Entry point |
|---|---|
| Live account selector, forms, role-specific controls and ledger | [LiveLedger.tsx](apps/web/src/components/LiveLedger.tsx) |
| Live request validation, receipt access and transaction conditions | [Lambda handler](services/live/handler.cjs) |
| Cognito, API routes, Lambda and IAM configuration | [CloudFormation template generator](scripts/live-stack.mjs) |
| Production frontend build settings | [vercel.json](vercel.json) |
| Extended development workspace | [Local API](services/api/src/local-server.ts), [shared code](packages/shared/src), [broader CDK architecture](docs/architecture.md) |

## Run the extended workspace locally

With Node.js 22+ and npm installed, run these commands from the repository root:

~~~sh
npm ci
npm run build --workspace=@club-treasury/shared
npm test
npm run dev
~~~

Open http://localhost:3000. The local API listens on port 4000. This workspace uses seeded personas and a local store. It includes a budget command center, claim wizard, review workbench, payout vault, reports and audit-chain views. The broader CDK design includes Step Functions, Bedrock, KMS, Athena and notifications. The public Vercel demo runs the event-ledger flow described above. Use the live verification script for evidence about the deployed integration.

## Rebuild and repeat

- Install Node.js 22+, run `npm ci`, and use the authenticated AWS CLI profile `codequest` in `ap-southeast-2`.
- Inspect the existing table and bucket first. The table requires string PK and SK. The live stack references both existing resources. Generate its template with `node scripts/live-stack.mjs live-stack.json`. Apply using `aws cloudformation deploy --profile codequest --region ap-southeast-2 --template-file live-stack.json --stack-name club-treasury-live --capabilities CAPABILITY_IAM --parameter-overrides Origin=https://aws-glitch-treasury.vercel.app`.
- The stack outputs the API endpoint, Cognito pool and public app client. Demo accounts use administrator-created permanent passwords and the Member or Approver Cognito group. Self-registration is disabled.
- Deploy the repository root to the existing Vercel project using vercel.json. It builds the shared workspace and static Next.js frontend. Public build settings include VITE_API_URL and its Next.js equivalent NEXT_PUBLIC_API_URL. Update the endpoint, app client, recording event and CORS origin when deploying to a different environment.
- To repeat the live integration check, provide CLUB_MEMBER, CLUB_REVIEWER_A and CLUB_REVIEWER_B in the process environment for the three matching demo accounts. Run `node scripts/verify-live.mjs`. It creates isolated event IDs, submits claims through the live API, races the two approvers, retries, checks DynamoDB directly, seeds a fresh recording event and writes docs/live-evidence.json. Open the site with `?event=<recording ID>` for another untouched demo.
