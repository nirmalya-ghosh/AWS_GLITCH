<div align="center">

<a href="https://aws-glitch-treasury.vercel.app/">
  <img src="apps/web/public/apple-touch-icon.png" width="88" height="88" alt="Club Treasury logo" />
</a>

# AWS GLITCH
### Cloud-native Club Treasury · AWS CodeQuest 2026 · Track 6

**A serverless reimbursement and financial-governance platform for student clubs.**

[![Live AWS Demo](https://img.shields.io/website?url=https%3A%2F%2Faws-glitch-treasury.vercel.app%2F&label=live%20demo&up_message=online&down_message=unavailable&style=for-the-badge&logo=vercel)](https://aws-glitch-treasury.vercel.app/)
[![Community Workspace](https://img.shields.io/badge/Community-Workspace-2563EB?style=for-the-badge&logo=googlechrome&logoColor=white)](https://aws-glitch-treasury.vercel.app/community/)
[![AWS Region](https://img.shields.io/badge/AWS%20Region-ap--southeast--2%20%7C%20Sydney-232F3E?style=for-the-badge&logo=amazonaws&logoColor=white)](https://aws.amazon.com/about-aws/global-infrastructure/regions_az/)
[![Node.js](https://img.shields.io/badge/Node.js-22.x-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-CDK-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[**Launch live demo**](https://aws-glitch-treasury.vercel.app/) · [Community workspace](https://aws-glitch-treasury.vercel.app/community/) · [Architecture guide](docs/architecture.md) · [Community setup](docs/community-workspace.md) · [Verification scripts](scripts/)

</div>

---

<div align="center">

## The problem we solve

### ₹3,000 remaining · Two claims of ₹2,000 · Two reviewers click Approve

</div>

A conventional approval screen can create a financial race condition: two reviewers read the same available balance and independently attempt to approve claims that exceed the event's funds. Club Treasury treats approval as a **concurrency-controlled ledger operation**, not a simple status toggle.

- One approval commits.
- The competing approval is rejected as stale or no longer fundable.
- The second claim remains pending.
- The event retains ₹1,000.
- The decision and actor are recorded in the audit history.

> **Core invariant:** an approval must never cause the event's remaining balance to become negative, and a committed claim must never be deducted twice.

Club Treasury supports member expense submission, private receipt storage, role-scoped review, clarification, budget visibility, approval history, group governance and approved-expense CSV closeout. It records reimbursement decisions; **it does not initiate bank transfers or move money**.

---

## Navigation

| Section | What you will find |
|---|---|
| [Product at a glance](#product-at-a-glance) | Capabilities and user roles |
| [AWS service portfolio](#aws-service-portfolio) | AWS services, icons and responsibility |
| [Production architecture](#1-production-architecture--website-to-aws) | How the deployed website connects to AWS |
| [Request lifecycle](#2-request-lifecycle--from-browser-to-ledger) | API Gateway, JWT authorisation and Lambda |
| [Identity architecture](#3-identity--authentication-and-access-control) | Cognito, Google federation and role boundaries |
| [Receipt pipeline](#4-receipt-ingestion--integrity-and-private-storage) | S3, SHA-256 and DynamoDB |
| [Atomic approval](#5-atomic-approval--concurrency-control) | Transactional budget protection |
| [Claim lifecycle](#6-claim-state-machine) | Submission through final decision |
| [Club governance](#7-multi-group-governance-and-membership) | Main Treasurer, Sub-Treasurer and Member |
| [Data architecture](#8-dynamodb-single-table-access-patterns) | Partition-key model and access patterns |
| [Security architecture](#9-security--trust-boundaries) | Identity, IAM, private storage and secrets |
| [Resilience](#10-failure-modes-and-recovery) | Failure handling and consistency boundaries |
| [Extended CDK design](#11-extended-aws-cdk-architecture) | Workflow, AI and analytics architecture defined in CDK |
| [Judge walkthrough](#12-two-minute-judge-walkthrough) | Repeatable demonstration |
| [Verification](#13-build-test-and-verify) | Commands and operational checks |

---

## Product at a glance

<div align="center">

| Member workspace | Sub-Treasurer workspace | Main Treasurer workspace |
|:---:|:---:|:---:|
| Submit claims and receipts | Review assigned groups | Club-wide oversight |
| Track personal decisions | Manage group membership | Role and group governance |
| Reply to clarification | Review group claims | Cross-group visibility |
| View approved-group activity | Monitor event budgets | Approval and audit oversight |

</div>

### Core capabilities

- **Expense lifecycle:** submit, review, request clarification, reply, approve or reject.
- **Budget guardrails:** calculate available and projected funds before a decision.
- **Transactional approval:** atomically update budget, claim and audit records.
- **Receipt integrity:** private S3 object storage and SHA-256 exact-file matching.
- **Role-aware access:** distinct member, reviewer/approver and treasurer capabilities.
- **Community governance:** group creation, role requests, membership requests, group-scoped management and archival history.
- **Operational visibility:** review queues, decision history, budget summaries and CSV closeout.
- **Judge-ready demonstration:** live AWS-backed demo plus a separate browser-based offline practice mode.

---

## AWS service portfolio

The following service artwork uses the AWS Architecture Icons package, which is built from the official AWS icon set. AWS publishes the source package and usage guidance through the [AWS Architecture Icons portal](https://aws.amazon.com/architecture/icons/). The CDN package is pinned to version `4.1.1` rather than a floating `latest` alias.

### Live production path

<div align="center">

<table>
  <tr>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/amazon-cognito.svg" width="58" alt="Amazon Cognito"/><br/><b>Amazon Cognito</b><br/><sub>Identity and JWTs</sub></td>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/amazon-api-gateway.svg" width="58" alt="Amazon API Gateway"/><br/><b>API Gateway</b><br/><sub>HTTP API and JWT auth</sub></td>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/aws-lambda.svg" width="58" alt="AWS Lambda"/><br/><b>AWS Lambda</b><br/><sub>Node.js request logic</sub></td>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/amazon-dynamo-db.svg" width="58" alt="Amazon DynamoDB"/><br/><b>DynamoDB</b><br/><sub>Ledger and transactions</sub></td>
  </tr>
  <tr>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/amazon-simple-storage-service.svg" width="58" alt="Amazon S3"/><br/><b>Amazon S3</b><br/><sub>Private receipt objects</sub></td>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/aws-secrets-manager.svg" width="58" alt="AWS Secrets Manager"/><br/><b>Secrets Manager</b><br/><sub>Gmail sender secret</sub></td>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/amazon-cloud-watch.svg" width="58" alt="Amazon CloudWatch"/><br/><b>CloudWatch</b><br/><sub>Lambda log destination</sub></td>
    <td align="center"><img src="https://cdn.jsdelivr.net/npm/@aws-icons/svg@4.1.1/icons/architecture-service/amazon-simple-email-service.svg" width="58" alt="Amazon SES"/><br/><b>Amazon SES</b><br/><sub>Optional OTP provider</sub></td>
  </tr>
</table>

</div>

| Service | Responsibility in the live architecture | Evidence / implementation |
|---|---|---|
| Amazon Cognito | User Pool, user-pool clients, Google federation for the community workspace, JWT identity | [Live stack generator](scripts/live-stack.mjs) |
| Amazon API Gateway | HTTP API routes, JWT authorizers, browser CORS and Lambda proxy integration | [Live stack generator](scripts/live-stack.mjs) |
| AWS Lambda | Node.js 22 request handler, authorisation checks, claim workflows, receipt handling and community logic | [Live handler](services/live/handler.cjs) |
| Amazon DynamoDB | Event ledger, budget records, claims, audit rows, receipt fingerprint index, community profiles and membership records | [Live handler](services/live/handler.cjs) · [Community module](services/live/community.cjs) |
| Amazon S3 | Private receipt object storage and retrieval through authorised backend routes | [Live handler](services/live/handler.cjs) |
| AWS Secrets Manager | Stores the dedicated Gmail OTP OAuth sender configuration when Gmail mode is configured | [Live stack generator](scripts/live-stack.mjs) |
| Amazon CloudWatch | Lambda execution logs are delivered to the AWS logging plane; use log groups for diagnosis | AWS Lambda runtime logging |
| Amazon SES | Optional email delivery path when the community OTP provider is configured for SES | [Live stack generator](scripts/live-stack.mjs) |

### Website and delivery platform

| Platform | Responsibility |
|---|---|
| Vercel | Hosts the deployed Next.js website and community workspace |
| GitHub | Source repository and version history |
| AWS CloudFormation | Defines the live AWS HTTP API, Cognito, Lambda and related resources through the live stack generator |
| AWS CDK | Defines the separate extended infrastructure architecture in `infra/` |

**Important architecture boundary:** the live website is hosted on Vercel, not AWS Amplify. The production request path is AWS-backed after the browser calls the AWS HTTP API. The offline practice demo is browser-local and is not evidence of AWS persistence.

### Extended CDK architecture

The repository also contains a separate CDK stack that defines additional AWS building blocks for a more elaborate approval, security and analytics design. These are documented separately below and must not be confused with services exercised by the live Lambda approval route.

<div align="center">

[![AWS Step Functions](https://img.shields.io/badge/AWS-Step%20Functions-FF4F8B?style=flat-square&logo=amazonaws&logoColor=white)](https://aws.amazon.com/step-functions/)
[![Amazon Bedrock](https://img.shields.io/badge/Amazon-Bedrock-7B61FF?style=flat-square&logo=amazonaws&logoColor=white)](https://aws.amazon.com/bedrock/)
[![AWS KMS](https://img.shields.io/badge/AWS-KMS-DD344C?style=flat-square&logo=amazonaws&logoColor=white)](https://aws.amazon.com/kms/)
[![AWS Glue](https://img.shields.io/badge/AWS-Glue-8C4FFF?style=flat-square&logo=amazonaws&logoColor=white)](https://aws.amazon.com/glue/)
[![Amazon Athena](https://img.shields.io/badge/Amazon-Athena-8C4FFF?style=flat-square&logo=amazonaws&logoColor=white)](https://aws.amazon.com/athena/)
[![Amazon SNS](https://img.shields.io/badge/Amazon-SNS-FF9900?style=flat-square&logo=amazonaws&logoColor=white)](https://aws.amazon.com/sns/)

</div>

---

# AWS architecture deep dive

## 1. Production architecture — website to AWS

This is the primary architecture judges should understand. The web application is the user-facing control plane; the AWS backend is the transaction and data plane.

```mermaid
flowchart TB
    subgraph USERS["USER EXPERIENCE"]
        direction LR
        M["Member"]
        ST["Sub-Treasurer / Reviewer"]
        MT["Main Treasurer"]
        WEB["Next.js web application"]
        M --> WEB
        ST --> WEB
        MT --> WEB
    end

    subgraph DELIVERY["WEB DELIVERY"]
        V["Vercel hosting"]
        GH["GitHub source repository"]
        GH -. source deployment .-> V
        V --> WEB
    end

    subgraph IDENTITY["IDENTITY AND TOKEN ISSUANCE"]
        C["Amazon Cognito User Pool"]
        G["Google identity federation"]
        G --> C
    end

    subgraph AWS["AWS REGION · ap-southeast-2 · SYDNEY"]
        direction TB
        subgraph EDGE["AUTHENTICATED API EDGE"]
            API["Amazon API Gateway<br/>HTTP API · JWT authorizers"]
        end
        subgraph COMPUTE["SERVERLESS APPLICATION"]
            L["AWS Lambda<br/>Node.js 22 · index.handler"]
        end
        subgraph DATA["PERSISTENCE AND OBJECT STORAGE"]
            D[("Amazon DynamoDB<br/>club-treasury")]
            S[("Amazon S3<br/>private receipt objects")]
            SM["AWS Secrets Manager<br/>Gmail OTP configuration"]
        end
        subgraph OBS["OPERATIONS"]
            CW["Amazon CloudWatch<br/>Lambda execution logs"]
        end
        API -->|"JWT validated request"| L
        L -->|"Query / conditional write / transaction"| D
        L -->|"PutObject / GetObject"| S
        L -->|"GetSecretValue"| SM
        L -. runtime logs .-> CW
    end

    WEB -->|"Sign-in / token request"| C
    C -->|"JWT"| WEB
    WEB -->|"HTTPS + bearer JWT"| API

    classDef user fill:#EAF2FF,stroke:#2563EB,color:#102A56,stroke-width:1.5px
    classDef delivery fill:#F3E8FF,stroke:#9333EA,color:#3B0764,stroke-width:1.5px
    classDef identity fill:#FFF7E6,stroke:#D97706,color:#78350F,stroke-width:1.5px
    classDef api fill:#E0F2FE,stroke:#0284C7,color:#082F49,stroke-width:2px
    classDef compute fill:#FFF0E6,stroke:#F97316,color:#7C2D12,stroke-width:2px
    classDef data fill:#E8F7EE,stroke:#16A34A,color:#14532D,stroke-width:1.5px
    classDef ops fill:#F1F5F9,stroke:#64748B,color:#0F172A,stroke-width:1.5px
    class M,ST,MT,WEB user
    class V,GH delivery
    class C,G identity
    class API api
    class L compute
    class D,S,SM data
    class CW ops
```

### Production request path

1. A user opens the website hosted on Vercel.
2. Cognito authenticates the applicable user flow and issues a token.
3. The browser sends an HTTPS request with the bearer token to API Gateway.
4. API Gateway validates the JWT against the relevant issuer and audience.
5. The HTTP API invokes the Node.js Lambda integration.
6. Lambda applies application-level identity, role, group and event checks.
7. Lambda reads or writes DynamoDB and uses S3 for private receipt bytes.
8. The response returns through API Gateway to the website.

The live generator defines the Lambda function with a 15-second timeout and a Node.js 22 runtime. The deployed stack references the existing DynamoDB table and receipt bucket; creating the generated template does not, by itself, create those pre-existing data resources.

## 2. Request lifecycle — from browser to ledger

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Next.js Website
    participant Cognito as Amazon Cognito
    participant API as API Gateway HTTP API
    participant Lambda as AWS Lambda
    participant DDB as DynamoDB
    participant S3 as Amazon S3

    User->>UI: Open dashboard and perform action
    UI->>Cognito: Authenticate
    Cognito-->>UI: JWT token
    UI->>API: HTTPS request + Authorization: Bearer JWT
    API->>API: Validate issuer, audience and token signature
    alt JWT invalid
        API-->>UI: 401 Unauthorized
    else JWT valid
        API->>Lambda: Invoke proxy integration
        Lambda->>Lambda: Validate action, identity, role and scope
        alt Request not authorised
            Lambda-->>UI: 403 Forbidden
        else Request authorised
            opt Read or update ledger
                Lambda->>DDB: Get / Query / TransactWrite
                DDB-->>Lambda: Consistent ledger result
            end
            opt Receipt operation
                Lambda->>S3: PutObject or GetObject
                S3-->>Lambda: Object result
            end
            Lambda-->>API: JSON response
            API-->>UI: HTTP response
            UI-->>User: Refresh visible state
        end
    end
```

**Design principle:** authentication at the edge is necessary but not sufficient. Lambda still verifies the application's role and resource scope before returning protected information or committing a write.

## 3. Identity — authentication and access control

```mermaid
flowchart TB
    subgraph AUTH["COGNITO IDENTITY PLANE"]
        U["User"]
        UI["Website sign-in"]
        POOL["Amazon Cognito User Pool"]
        GOOGLE["Google identity provider"]
        DEMO["Judge demo client"]
        COMMUNITY["Community client"]
        U --> UI
        UI --> POOL
        GOOGLE --> POOL
        POOL --> DEMO
        POOL --> COMMUNITY
    end

    subgraph TOKENS["TOKEN-BOUND API ENTRY"]
        EAPI["Events API route"]
        CAPI["Community API route"]
        EA["Events JWT authorizer"]
        CA["Community JWT authorizer"]
        EAPI --> EA
        CAPI --> CA
    end

    subgraph POLICY["APPLICATION AUTHORISATION"]
        L["Lambda handler"]
        ROLE["Role and identity checks"]
        SCOPE["Event / group membership checks"]
        DECISION{"Authorised for this action?"}
        L --> ROLE --> SCOPE --> DECISION
        DECISION -->|"Yes"| DATA["Read or mutate scoped data"]
        DECISION -->|"No"| DENY["403 Forbidden"]
    end

    DEMO -->|"Demo token"| EA
    COMMUNITY -->|"Community ID token"| CA
    EA --> L
    CA --> L

    classDef auth fill:#FFF7E6,stroke:#D97706,color:#78350F
    classDef token fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef policy fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef good fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef bad fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
    class U,UI,POOL,GOOGLE,DEMO,COMMUNITY auth
    class EAPI,CAPI,EA,CA token
    class L,ROLE,SCOPE,DECISION policy
    class DATA good
    class DENY bad
```

| Identity flow | Purpose |
|---|---|
| Judge demo client | Authenticates the public demonstration personas used by the live event workflow |
| Community client | Supports the separate Google-federated community workspace |
| API JWT authorizers | Validate tokens at the API boundary against their configured audience |
| Lambda authorisation | Enforces application-level permissions and resource scope |

### Community roles and boundaries

| Role | Intended authority |
|---|---|
| Main Treasurer | Club-wide oversight, role governance and visibility across groups |
| Sub-Treasurer | Management actions limited to assigned groups |
| Member | Personal claims and approved group membership |

A role choice in the browser is not proof of authority. The community backend uses the authenticated Cognito subject, verified email, saved profile and group membership records. The configured founder account has a first-provisioning exception; ordinary users cannot grant themselves the Main Treasurer role merely by selecting it.

### OTP verification flow

```mermaid
sequenceDiagram
    autonumber
    actor U as Community user
    participant C as Cognito
    participant API as API Gateway
    participant L as Lambda
    participant D as DynamoDB
    participant SM as Secrets Manager
    participant MAIL as Gmail API or SES

    U->>C: Sign in with Google
    C-->>U: Verified identity token
    U->>API: Start email verification
    API->>L: Authenticated community request
    L->>D: Read OTP challenge state
    L->>SM: Read sender configuration when Gmail mode is used
    SM-->>L: Sender OAuth configuration
    L->>MAIL: Send six-digit code
    MAIL-->>L: Delivery API result
    L->>D: Store HMAC digest, expiry and attempt state
    L-->>U: Masked destination and cooldown
    U->>API: Submit verification code
    API->>L: Verify request
    L->>D: Check HMAC, expiry and attempt limit
    D-->>L: Verification state
    L-->>U: Verified or actionable error
```

The OTP implementation uses a six-digit code, a 10-minute validity window, a 60-second resend cooldown and a five-attempt limit. The challenge digest is HMAC-SHA256-bound to the Cognito subject, email, nonce and code. The configured founder email has a first-login exception. Gmail sender OAuth credentials and the Google sign-in client are separate configurations. A successful Google login does not, by itself, prove OTP email delivery.

## 4. Receipt ingestion — integrity and private storage

```mermaid
flowchart TD
    A["Member selects a receipt"] --> B["Browser submits claim and encoded file"]
    B --> C["Lambda validates encoded payload"]
    C --> D{"Valid type / size / encoding?"}
    D -->|"No"| X["Return actionable error<br/>Claim not saved"]
    D -->|"Yes"| E["Generate unique receipt revision key"]
    E --> F["Amazon S3 PutObject<br/>private object"]
    F --> G["Compute SHA-256 over decoded bytes"]
    G --> H["DynamoDB transaction<br/>claim + fingerprint index + audit / version guard"]
    H --> I["Claim appears in member and review views"]
    I --> J["Reviewer requests matching fingerprints"]
    J --> K{"Exact digest already present?"}
    K -->|"Yes"| L["Display duplicate warning<br/>require acknowledgement and reason"]
    K -->|"No"| M["Continue normal review"]
    L --> M

    classDef input fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef compute fill:#FFF0E6,stroke:#F97316,color:#7C2D12
    classDef storage fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef warning fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef error fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
    class A,B input
    class C,E,G compute
    class F,H,I storage
    class J,K,L,M warning
    class X error
```

### Receipt controls

- Maximum decoded receipt size: **1 MiB**.
- Supported inputs: PDF, PNG, JPG and TXT as validated by the submission path.
- Receipt objects are stored under the `live-demo/{eventId}/{claimId}/{revision}` key structure.
- The backend computes SHA-256 from decoded file bytes, so a simple filename change does not evade an exact-content match.
- Receipt reads are mediated by the authorised backend, which retrieves the private S3 object.
- A duplicate warning does not automatically reject a claim or change the budget.

### Receipt failure boundary

The S3 object write occurs before the DynamoDB transaction. If S3 upload fails, the submission stops. If S3 succeeds but the later ledger transaction fails, an unreferenced object can remain. Reconcile object keys against retained ledger references before cleanup; do not automatically delete objects based only on a failed browser request.

## 5. Atomic approval — concurrency control

This is the defining financial-integrity workflow.

```mermaid
sequenceDiagram
    autonumber
    participant R1 as Reviewer A
    participant R2 as Reviewer B
    participant API as API Gateway
    participant L1 as Lambda invocation A
    participant L2 as Lambda invocation B
    participant DB as DynamoDB

    par Both reviewers inspect the same event
        R1->>API: GET review / claim A
        API->>L1: Invoke
        L1->>DB: Read budget version v and claims
        DB-->>L1: Remaining ₹3,000 · version v
        L1-->>R1: Approval preview
    and
        R2->>API: GET review / claim B
        API->>L2: Invoke
        L2->>DB: Read budget version v and claims
        DB-->>L2: Remaining ₹3,000 · version v
        L2-->>R2: Approval preview
    end

    par Competing approval attempts
        R1->>API: Approve ₹2,000 with version v
        API->>L1: Invoke approval
        L1->>DB: TransactWrite: condition + budget + claim + audit
        DB-->>L1: Commit succeeds
        L1-->>R1: 200 Approved · ₹1,000 remaining
    and
        R2->>API: Approve ₹2,000 with version v
        API->>L2: Invoke approval
        L2->>DB: TransactWrite: same stale version / budget guard
        DB-->>L2: Conditional conflict / cancellation
        L2-->>R2: 409 Conflict · refresh and review
    end
```

### Transactional invariants

| Guard | What it prevents |
|---|---|
| Budget condition | Approval when remaining funds are insufficient |
| Budget version | Two requests committing from the same stale snapshot |
| Claim status condition | Re-approving an already-finalised claim |
| Atomic transaction | Budget deduction without the matching claim and audit update |
| Audit insert | A committed decision without its corresponding history entry |
| Community revision guard | A stale group-authorisation snapshot committing after a conflicting access change |

### Worked example

<div align="center">

| Before | Competing requests | After |
|:---:|:---:|:---:|
| Available: **₹3,000** | Claim A: ₹2,000 | Approved: **₹2,000** |
| Claim A: ₹2,000 | Claim B: ₹2,000 | Pending: **₹2,000** |
| Claim B: ₹2,000 | Same starting version | Remaining: **₹1,000** |

</div>

The implementation combines application-level funding priority with DynamoDB conditional transactional writes. A request may be rejected because its budget version is stale, because the available balance is insufficient, because the claim is no longer pending, or because another policy check fails. A `409` is a refresh-and-review signal; it should not be described as proof of only one specific failure cause.

## 6. Claim state machine

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Pending: Member submits expense
    Pending --> Clarification: Reviewer requests information
    Clarification --> Pending: Member replies / updates receipt
    Pending --> Approved: Eligible atomic approval
    Pending --> Rejected: Reviewer rejects with reason
    Approved --> [*]
    Rejected --> [*]
```

| State / transition | Expected behaviour |
|---|---|
| Pending | Claim is visible to the appropriate reviewer queue |
| Clarification requested | Member receives a request for additional information |
| Member reply | Claim returns to the review flow with the response recorded |
| Approved | Budget deduction, claim status and audit decision commit together |
| Rejected | Decision and reason are retained in the ledger history |

The application records the approval decision and approved-expense closeout. It does not perform a bank payout.

## 7. Multi-group governance and membership

```mermaid
flowchart TB
    MT["Main Treasurer<br/>Club-wide authority"]
    subgraph CLUB["CLUB TREASURY WORKSPACE"]
        G1["Group Alpha"]
        G2["Group Beta"]
        G3["Group Gamma"]
        MT --> G1
        MT --> G2
        MT --> G3
        ST1["Sub-Treasurer A<br/>Assigned to Alpha"] --> G1
        ST2["Sub-Treasurer B<br/>Assigned to Beta"] --> G2
        ST3["Sub-Treasurer C<br/>Assigned to Gamma"] --> G3
        M1["Approved members"] --> G1
        M2["Approved members"] --> G2
        M3["Approved members"] --> G3
    end

    classDef main fill:#FFF0E6,stroke:#EA580C,color:#7C2D12,stroke-width:2px
    classDef sub fill:#EDE9FE,stroke:#7C3AED,color:#3B0764
    classDef group fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef member fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class MT main
    class ST1,ST2,ST3 sub
    class G1,G2,G3 group
    class M1,M2,M3 member
```

### Join-request sequence

```mermaid
sequenceDiagram
    autonumber
    actor Member
    participant UI as Community workspace
    participant API as API Gateway
    participant L as Lambda community module
    participant DB as DynamoDB
    actor Sub as Assigned Sub-Treasurer
    actor Main as Main Treasurer

    Member->>UI: Browse available groups
    Member->>API: Request to join Group Alpha
    API->>L: Authenticated request
    L->>DB: Validate identity and group; create pending request
    L->>DB: Record notices for authorised managers
    L-->>UI: Pending request status
    par Manager visibility
        DB-->>Sub: Group-scoped request appears
    and
        DB-->>Main: Club-wide oversight queue appears
    end
    Sub->>API: Approve or reject request
    API->>L: Validate group-management authority
    L->>DB: Transactionally record decision and membership state
    DB-->>Main: Updated club-wide status
    L-->>Member: Approved / rejected status
```

The community data model is separate from the public judge event namespace. Group and event access is resolved using authenticated identity and saved membership/assignment records. An unapproved member must not be able to read protected group claims or receipts by changing a URL or calling the API directly.

## 8. DynamoDB single-table access patterns

The live ledger uses a single DynamoDB table named `club-treasury`. The table is queried by partition key for event and community operations.

```mermaid
flowchart TB
    T[("DynamoDB · club-treasury")]
    T --> E["EVENT#eventKey"]
    E --> B["BUDGET"]
    E --> C1["CLAIM#claimId"]
    E --> A["AUDIT#auditId"]
    T --> R["RECEIPTS#scope"]
    R --> H["sha256#claimId#revision"]
    T --> CW["COMMUNITY#AWS-GLITCH"]
    CW --> REV["REVISION"]
    CW --> U["USER#subject"]
    CW --> G["GROUP#groupId"]
    CW --> MB["MEMBERSHIP#group#subject"]
    CW --> JR["REQUEST#requestId"]
    T --> OTP["COMMUNITY#AWS-GLITCH#OTP"]
    OTP --> O["Cognito subject challenge"]
```

| Record | Partition key (`PK`) | Sort key (`SK`) | Purpose |
|---|---|---|---|
| Event budget | `EVENT#<eventKey>` | `BUDGET` | Allocated funds, remaining funds and version |
| Claim | Same event partition | `CLAIM#<claimId>` | Submitter, amount, status and receipt reference |
| Audit | Same event partition | `AUDIT#<uuid>` | Actor, decision, timestamp and reason |
| Receipt fingerprint | `RECEIPTS#<scope>` | `<sha256>#<claimId>#<revision>` | Exact-file duplicate lookup |
| Community revision | `COMMUNITY#AWS-GLITCH` | `REVISION` | Optimistic concurrency guard for community changes |
| User profile | Same community partition | `USER#<subject>` | Verified identity and role state |
| Group | Same community partition | `GROUP#<groupId>` | Group details and assigned lead |
| Membership | Same community partition | `MEMBERSHIP#<group>#<subject>` | Group-scoped member access |
| Join request | Same community partition | `REQUEST#<requestId>` | Pending and decided membership requests |
| OTP challenge | `COMMUNITY#AWS-GLITCH#OTP` | Cognito subject | Challenge digest, expiry and attempt counters |

### Access-pattern rationale

- Event reads use a partition query to retrieve the budget, claims and audit rows for that event.
- Member views filter claim visibility to the authenticated submitter.
- Reviewer views include the event's reviewable claims and funding ranking.
- Receipt duplicate lookup uses a hash-prefix query within a defined scope.
- Community operations query the community partition and use a revision record to detect concurrent changes.
- Portfolio summaries include filtered scans; this is a known area to revisit if data volume grows.

## 9. Security — trust boundaries and data protection

```mermaid
flowchart TB
    subgraph PUBLIC["UNTRUSTED CLIENT ZONE"]
        B["Browser / mobile browser"]
    end
    subgraph EDGE["AUTHENTICATION BOUNDARY"]
        C["Cognito-issued JWT"]
        A["API Gateway JWT authorizer"]
    end
    subgraph APP["APPLICATION TRUST ZONE"]
        L["Lambda"]
        P["Role + group + event policy checks"]
    end
    subgraph DATA["PRIVATE DATA ZONE"]
        D[("DynamoDB ledger")]
        S[("Private S3 receipts")]
        SM["Secrets Manager"]
    end

    B -->|"Never trust client role claims alone"| C
    C -->|"Bearer token"| A
    A -->|"Validated identity"| L
    L --> P
    P -->|"Authorised query / transaction"| D
    P -->|"Authorised object access"| S
    L -->|"Read sender secret when configured"| SM

    classDef public fill:#F1F5F9,stroke:#64748B,color:#0F172A
    classDef edge fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef app fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef data fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class B public
    class C,A edge
    class L,P app
    class D,S,SM data
```

| Control | Implementation intent |
|---|---|
| Authentication | Cognito-issued tokens validated by API Gateway JWT authorizers |
| Authorisation | Lambda checks identity, role, group assignment and event membership |
| Least privilege | Lambda execution policy scopes DynamoDB, S3 and sender-secret access to application resources |
| Receipt privacy | S3 objects are private; authorised reads pass through backend logic |
| Secret handling | Gmail OAuth sender configuration is held in Secrets Manager, not source control |
| OTP protection | HMAC-SHA256 challenge digest, expiry, resend cooldown and attempt limit |
| Financial integrity | Conditional transactional writes protect budget and claim state |
| Auditability | Decision records include actor, time, action and reason |
| Browser controls | API CORS restricts allowed browser origins and methods |

**Never commit** AWS access keys, OAuth client secrets, refresh tokens, OTP secrets, production environment files or real receipts to GitHub. Use fictional data in public demos and recordings.

## 10. Failure modes and recovery

```mermaid
flowchart TD
    REQ["Incoming user action"] --> AUTH{"JWT and app policy valid?"}
    AUTH -->|"No"| DENY["401 / 403<br/>No protected mutation"]
    AUTH -->|"Yes"| ACTION{"Operation"}
    ACTION -->|"Receipt upload"| S3{"S3 PutObject succeeds?"}
    S3 -->|"No"| UPERR["Return upload error<br/>Do not save claim"]
    S3 -->|"Yes"| TX1{"Ledger transaction succeeds?"}
    TX1 -->|"No"| ORPHAN["Potential unreferenced S3 object<br/>Reconcile before cleanup"]
    TX1 -->|"Yes"| SAVED["Claim saved"]
    ACTION -->|"Approval"| TX2{"DynamoDB conditions hold?"}
    TX2 -->|"No"| CONFLICT["409 / refresh and review"]
    TX2 -->|"Yes"| APPROVED["Budget + claim + audit commit"]
    ACTION -->|"OTP"| EMAIL{"Email provider available?"}
    EMAIL -->|"No"| OTPERR["Actionable delivery error"]
    EMAIL -->|"Yes"| CODE["Store challenge and return cooldown"]
    APPROVED --> DONE["Refresh ledger and dashboard"]
    SAVED --> DONE

    classDef decision fill:#FEF3C7,stroke:#D97706,color:#78350F
    classDef success fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef failure fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
    classDef neutral fill:#E0F2FE,stroke:#0284C7,color:#082F49
    class AUTH,ACTION,S3,TX1,TX2,EMAIL decision
    class SAVED,APPROVED,CODE,DONE success
    class DENY,UPERR,ORPHAN,CONFLICT,OTPERR failure
    class REQ neutral
```

| Failure | Expected application behaviour | Operational follow-up |
|---|---|---|
| Invalid or expired JWT | API authorizer rejects the request | Re-authenticate; inspect authorizer configuration |
| User lacks group/event access | Lambda returns an authorisation error | Verify saved role and membership assignment |
| S3 upload fails | Claim submission stops with an upload error | Check bucket name, region and Lambda IAM permissions |
| DynamoDB transaction conflicts | Approval does not partially commit | Refresh the ledger and re-evaluate the claim |
| Duplicate receipt found | Reviewer receives a warning | Review the matching claim and record any acknowledgement |
| Gmail/SES delivery fails | OTP request returns a delivery error | Check provider configuration and sender permissions |
| S3 write succeeds but ledger write fails | Object may be orphaned | Reconcile object keys against ledger references before cleanup |

## 11. Extended AWS CDK architecture

The repository includes a separate TypeScript CDK stack and a Step Functions state-machine definition. This is an **extended architecture defined in the infrastructure code**, not the same execution path as the currently documented live Lambda approval workflow.

```mermaid
flowchart TB
    subgraph ENTRY["APPLICATION ENTRY"]
        C["Amazon Cognito"]
        API["Amazon API Gateway"]
        C --> API
    end

    subgraph ORCHESTRATION["WORKFLOW ORCHESTRATION"]
        CLAIM["Claims Lambda"]
        SF["AWS Step Functions<br/>Human-in-the-loop state machine"]
        REVIEW["Treasurer review"]
        FACULTY["Faculty escalation"]
        FINAL["Finalisation Lambda"]
        CLAIM --> SF
        SF --> REVIEW
        REVIEW -->|"Clarification"| SF
        REVIEW -->|"Escalation"| FACULTY
        FACULTY --> FINAL
        REVIEW -->|"Approved"| FINAL
    end

    subgraph INTELLIGENCE["AI-ASSISTED ANALYSIS"]
        BEDROCK["Amazon Bedrock"]
        ANALYZE["Receipt analysis Lambda"]
        ANALYZE --> BEDROCK
    end

    subgraph PROTECTION["ENCRYPTION AND LEDGER"]
        KMS["AWS KMS customer-managed key"]
        DDB[("Amazon DynamoDB")]
        S3[("Amazon S3")]
        KMS -. envelope encryption .-> DDB
        KMS -. encryption key .-> S3
    end

    subgraph ANALYTICS["ANALYTICS AND NOTIFICATIONS"]
        GLUE["AWS Glue Data Catalog"]
        ATHENA["Amazon Athena"]
        SNS["Amazon SNS"]
        SES["Amazon SES"]
        S3 --> GLUE --> ATHENA
    end

    API --> CLAIM
    SF --> ANALYZE
    FINAL --> DDB
    FINAL --> S3
    SF --> SNS
    SF --> SES

    classDef entry fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef workflow fill:#FFF0E6,stroke:#F97316,color:#7C2D12
    classDef ai fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef data fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef analytics fill:#FCE7F3,stroke:#DB2777,color:#831843
    class C,API entry
    class CLAIM,SF,REVIEW,FACULTY,FINAL workflow
    class BEDROCK,ANALYZE ai
    class KMS,DDB,S3 data
    class GLUE,ATHENA,SNS,SES analytics
```

### Extended service map

| Service | CDK architecture responsibility | Implementation boundary |
|---|---|---|
| AWS Step Functions | Orchestrates a multi-stage approval workflow and human review | Defined by the state-machine/CDK stack; live approval handler is direct Lambda logic |
| Amazon Bedrock | AI-assisted receipt analysis and summarisation | Defined in the extended architecture; not a dependency of the live approval path |
| AWS KMS | Customer-managed key and envelope-encryption design for protected data | Defined in the CDK stack; verify deployment and key usage separately |
| AWS Glue | Catalogues the approved-claims analytics dataset | Defined in the CDK stack |
| Amazon Athena | Queries the curated analytics data in S3 | Defined in the CDK stack |
| Amazon SNS | Notification topics for budget and service-level alerts | Defined in the CDK stack |
| Amazon SES | Transactional email path in the extended stack and optional community OTP provider | Provider configuration and sender verification are environment-dependent |

The CDK stack is useful for architecture review and future deployment planning. Do not present a CDK-defined component as a live production integration unless its stack has been deployed and its operation has been demonstrated.

## 12. Two-minute judge walkthrough

| Time | Demonstration | Technical evidence |
|---|---|---|
| 0:00–0:20 | Open the [live AWS demo](https://aws-glitch-treasury.vercel.app/) and enter as the treasurer persona | Cognito authentication and live application |
| 0:20–0:40 | Open the **Campus TechFest — Judge Demo** event and inspect the Review Desk | API Gateway, Lambda and DynamoDB-backed event state |
| 0:40–1:00 | Inspect a fictional receipt and its duplicate-check context | Private S3 receipt retrieval and SHA-256 matching |
| 1:00–1:30 | Attempt the two ₹2,000 approvals against ₹3,000 remaining | Conditional DynamoDB transaction and concurrency guard |
| 1:30–1:50 | Refresh the event and show ₹1,000 remaining, one approved claim and one pending claim | Persisted ledger state and decision history |
| 1:50–2:00 | Export approved expenses | Closeout CSV generated from approved ledger records |

### Demo personas

The public demo provides shared demonstration personas such as `member`, `reviewer-a`, `reviewer-b` and `treasurer`. Use the public demo credentials supplied with the event submission; do not place production secrets or private user credentials in this README.

- Use `member` to submit a fictional expense and receipt.
- Use `reviewer-a` or `reviewer-b` to inspect and review claims.
- Use `treasurer` to perform the final funding approval.
- Use **Fresh Replay** if the shared event has already been modified.
- Use the community workspace separately to demonstrate Google sign-in, role onboarding and multi-group governance.

[Open the live demo](https://aws-glitch-treasury.vercel.app/) · [Open the community workspace](https://aws-glitch-treasury.vercel.app/community/)

## 13. Build, test and verify

### Prerequisites

- Node.js 20 or later (the live Lambda runtime is Node.js 22).
- npm.
- AWS CLI v2 for AWS inspection and deployment operations.
- An authorised AWS profile for the Sydney region when running AWS integration checks.
- Vercel access for website deployment operations.

### Install and run

```bash
npm ci
npm run dev
```

For separate development processes:

```bash
npm run dev:web
npm run dev:api
```

### Run project checks

```bash
npm test
node scripts/verify-gmail-otp.cjs
node scripts/live-stack.mjs live-stack.json
npm run synth
```

Run the commands individually and inspect their output. A successful local test or CDK synthesis does not prove that a production AWS resource is deployed or that a real email was delivered.

### Inspect the live AWS stack

The production stack is associated with `club-treasury-live` in `ap-southeast-2`. The following are read-only inspection commands:

```bash
aws sts get-caller-identity --profile codequest

aws cloudformation describe-stacks \
  --stack-name club-treasury-live \
  --region ap-southeast-2 \
  --profile codequest \
  --query 'Stacks[0].StackStatus'

aws cloudformation list-stack-resources \
  --stack-name club-treasury-live \
  --region ap-southeast-2 \
  --profile codequest \
  --query 'StackResourceSummaries[].[LogicalResourceId,ResourceType,ResourceStatus]' \
  --output table
```

### Run the community integration test

The community test provisions and removes a test table, writes fictional data and uses an in-memory mailbox. Review the script and environment defaults before execution. Use a dedicated test profile and test bucket.

```bash
AWS_REGION=ap-southeast-2 \
AWS_PROFILE=codequest \
BUCKET_NAME="${BUCKET_NAME:?Set a test bucket}" \
node scripts/verify-community.cjs
```

### Useful implementation references

| Component | Source |
|---|---|
| Live CloudFormation generator | [`scripts/live-stack.mjs`](scripts/live-stack.mjs) |
| Live Lambda request handler | [`services/live/handler.cjs`](services/live/handler.cjs) |
| Community roles, OTP and group rules | [`services/live/community.cjs`](services/live/community.cjs) |
| Funding priority algorithm | [`services/live/priority.cjs`](services/live/priority.cjs) |
| Extended AWS CDK stack | [`infra/lib/club-treasury-stack.ts`](infra/lib/club-treasury-stack.ts) |
| Extended Step Functions definition | [`infra/statemachine/claim-approval.asl.json`](infra/statemachine/claim-approval.asl.json) |
| Detailed system architecture | [`docs/architecture.md`](docs/architecture.md) |
| Community workspace guide | [`docs/community-workspace.md`](docs/community-workspace.md) |
| Community verification | [`scripts/verify-community.cjs`](scripts/verify-community.cjs) |
| Live API verification | [`scripts/verify-live.mjs`](scripts/verify-live.mjs) |
| Gmail OTP verification | [`scripts/verify-gmail-otp.cjs`](scripts/verify-gmail-otp.cjs) |
| Deployment configuration | [`vercel.json`](vercel.json) |

---

## Architecture principles

| Principle | How Club Treasury applies it |
|---|---|
| Serverless-first | HTTP API and Lambda request processing avoid a continuously running application server for the live AWS backend |
| Least privilege | API identity checks and scoped Lambda permissions separate authentication from application authorisation |
| Transactional integrity | Budget, claim and audit changes are committed together |
| Data minimisation | The public demo uses fictional data; private receipt bytes remain in S3 |
| Explainable decisions | Funding order, review status and decision history are visible to authorised users |
| Explicit failure handling | Conflicts, failed uploads and email delivery errors return actionable responses |
| Clear deployment boundaries | Live AWS integrations are documented separately from the extended CDK architecture |

<div align="center">

### Built for accountable club finance.

**One ledger. Scoped authority. Private receipts. Transaction-safe approvals.**

[![Open Live Demo](https://img.shields.io/badge/OPEN-LIVE%20DEMO-FF9900?style=for-the-badge&logo=amazonaws&logoColor=white)](https://aws-glitch-treasury.vercel.app/)
[![Explore Source](https://img.shields.io/badge/EXPLORE-GITHUB-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/nirmalya-ghosh/AWS_GLITCH)

<sub>Architecture assets: <a href="https://aws.amazon.com/architecture/icons/">AWS Architecture Icons</a>. Service availability, deployment state and provider configuration should be verified in the target AWS account before operational use.</sub>

</div>
