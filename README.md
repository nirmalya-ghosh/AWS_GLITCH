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
| [AWS implementation handbook](#aws-implementation-handbook) | Detailed service configuration, code paths, IAM, data flows and deployment boundaries |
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

# AWS implementation handbook

This section explains the implementation mechanics behind every AWS service referenced in this README. It follows the repository source code rather than assuming that every resource in an architecture diagram is already deployed.

## 12.1 Two infrastructure tracks: live stack versus extended CDK

The repository contains two AWS infrastructure paths. They share the Club Treasury domain model, but they are not interchangeable deployments.

| Dimension | Live application stack | Extended CDK stack |
|---|---|---|
| Infrastructure source | \`scripts/live-stack.mjs\` generates a CloudFormation template | \`infra/lib/club-treasury-stack.ts\` |
| Lambda runtime | Node.js 22 | Node.js 20 for CDK NodejsFunction constructs |
| API | API Gateway HTTP API, JWT authorizers and proxy integration | API Gateway HTTP API with Cognito authorizer, CORS and throttling |
| Persistence | Existing \`club-treasury\` DynamoDB table | CDK-defined \`ClubTreasuryTable\` with three GSIs |
| Receipt storage | Existing \`aws-glitch-receipts-7d3ff1b61cce\` bucket | CDK-defined KMS-encrypted, versioned private S3 bucket |
| Approval orchestration | Live Lambda handler executes the approval logic and DynamoDB transactions | Standard Step Functions state machine with human task tokens |
| AI and analytics | Not in the live request path described above | Bedrock, Glue, Athena and analytics S3 resources are defined |
| Encryption design | Uses the existing bucket/table configuration and AWS service encryption defaults/configuration | Dedicated customer-managed KMS key is explicitly defined for CDK resources |
| Notifications | Gmail API or optional SES for community OTP, depending on configuration | SNS topics and SES permissions are defined for workflow notifications |

**Why this distinction matters:** a resource appearing in CDK source proves that the infrastructure is defined as code; it does not prove that the resource is deployed, configured with production credentials, receiving traffic or successfully processing real data. The live stack and CDK stack must be inspected independently.

### Infrastructure relationship

\`\`\`mermaid
flowchart TB
    REPO["AWS_GLITCH repository"]
    REPO --> LIVE["Live infrastructure generator<br/>scripts/live-stack.mjs"]
    REPO --> CDK["Extended infrastructure<br/>infra/lib/club-treasury-stack.ts"]

    LIVE --> TEMPLATE["CloudFormation template JSON"]
    TEMPLATE --> LIVEAWS["Live AWS resources<br/>Cognito · HTTP API · Lambda<br/>IAM · conditional community resources"]
    LIVEAWS --> LIVEAPP["Deployed live application"]

    CDK --> SYNTH["CDK synthesis"]
    SYNTH --> CDKTF["CloudFormation template"]
    CDKTF --> EXT["Extended AWS resource design<br/>KMS · DynamoDB · S3 · Step Functions<br/>Bedrock · Glue · Athena · SNS"]
    EXT -. only after deployment and configuration .-> EXTAPP["Extended workflow application"]

    classDef repo fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef live fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef cdk fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef output fill:#FFF7E6,stroke:#D97706,color:#78350F
    class REPO repo
    class LIVE,TEMPLATE,LIVEAWS,LIVEAPP live
    class CDK,SYNTH,CDKTF,EXT,EXTAPP cdk
\`\`\`

## 12.2 Amazon Cognito — identity, federation and token issuance

<details>
<summary><strong>Service implementation: Amazon Cognito</strong></summary>

**What it does:** Cognito establishes the identity of a person using the application. It authenticates users and issues signed tokens that the API can validate. It is not the application database and it does not, by itself, decide whether a person may approve a particular claim.

**Live implementation — \`scripts/live-stack.mjs\`:**

1. Creates an \`AWS::Cognito::UserPool\` resource.
2. Creates a public web app client with no client secret, appropriate for a browser application.
3. Configures authentication flows and token validity.
4. Creates Cognito groups for the judge/demo application: \`Member\`, \`Approver\` and \`Treasurer\`.
5. When the community feature is enabled, creates a Google identity provider and a separate community app client.
6. Maps Google's verified email attributes into Cognito identity attributes.
7. Creates a Cognito domain for the community OAuth sign-in flow.

**Authentication sequence:**

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor User
    participant Browser
    participant Google
    participant Cognito
    participant API as API Gateway
    participant Lambda

    User->>Browser: Select sign in
    Browser->>Cognito: Begin configured authentication flow
    opt Community Google federation
        Cognito->>Google: OAuth authorization request
        Google-->>Cognito: Authorization response and identity
    end
    Cognito-->>Browser: Cognito-issued tokens
    Browser->>API: HTTPS request with bearer token
    API->>API: Verify token signature, issuer and audience
    API->>Lambda: Forward authenticated request
    Lambda->>Lambda: Check application role and resource membership
    Lambda-->>Browser: Scoped application response
\`\`\`

**Token responsibilities:**

| Token / claim | How it is used |
|---|---|
| ID token | Carries authenticated identity claims for the client application |
| Access token | Represents authorised access in the configured Cognito flow |
| JWT issuer | Identifies the trusted Cognito User Pool |
| JWT audience / client ID | Ensures the token was issued for the expected application client |
| Subject (\`sub\`) | Stable Cognito identity key used to associate a community profile |
| Verified email | Used by the community onboarding and OTP verification logic |

**Important implementation detail:** the community backend resolves the user's saved role from DynamoDB using the Cognito subject. A user cannot become a Main Treasurer simply by editing a browser variable or sending a different role string. The first-founder provisioning rule is handled server-side.

**Relevant source:** [Live Cognito and authorizer resources](scripts/live-stack.mjs) · [Community identity and role logic](services/live/community.cjs)

</details>

## 12.3 Amazon API Gateway — authenticated HTTP entry point

<details>
<summary><strong>Service implementation: API Gateway HTTP API</strong></summary>

**What it does:** API Gateway is the public HTTP entry point between the browser and Lambda. It receives HTTPS requests, applies route-level JWT authorisation and CORS policy, and forwards valid requests through a Lambda proxy integration.

**Live configuration:**

- Resource type: \`AWS::ApiGatewayV2::Api\`.
- Protocol: \`HTTP\`.
- Integration: \`AWS_PROXY\`.
- Payload format: \`2.0\`.
- JWT authorizer: Cognito issuer and expected client audience.
- Identity source: \`$request.header.Authorization\`.
- Default stage: \`$default\`, with automatic deployment.
- CORS: configured browser origin, GET/POST methods and Authorization/Content-Type headers.
- Lambda invocation: explicitly permitted to the API Gateway service principal for the relevant route ARN.

**Representative live routes:**

| Route | Operation |
|---|---|
| \`POST /events/{eventId}/create\` | Create an event |
| \`POST /events/{eventId}/access\` | Establish event access |
| \`POST /events/{eventId}/budget\` | Configure event budget |
| \`GET /events/{eventId}\` | Read event state |
| \`GET /events/{eventId}/portfolio\` | Retrieve event portfolio information |
| \`POST /events/{eventId}/claims\` | Submit an expense claim |
| \`POST /events/{eventId}/claims/{claimId}/approve\` | Approve a claim |
| \`POST /events/{eventId}/claims/{claimId}/reject\` | Reject a claim |
| \`POST /events/{eventId}/claims/{claimId}/clarify\` | Request clarification |
| \`POST /events/{eventId}/claims/{claimId}/reply\` | Submit clarification response |
| \`GET /events/{eventId}/claims/{claimId}/receipt\` | Retrieve a receipt |
| \`GET /events/{eventId}/claims/{claimId}/review\` | Retrieve reviewer context |
| \`GET /events/{eventId}/closeout\` | Export approved expense closeout |

The optional community routes are conditional resources: \`GET /community/{proxy+}\` and \`POST /community/{proxy+}\`, protected by the community Cognito client authorizer.

**Request pipeline:**

\`\`\`mermaid
flowchart LR
    B["Browser"] --> TLS["HTTPS"]
    TLS --> CORS["CORS preflight / origin policy"]
    CORS --> JWT{"JWT authorizer"}
    JWT -->|"Invalid"| E401["401 response"]
    JWT -->|"Valid"| ROUTE["HTTP route match"]
    ROUTE --> INTEG["Lambda proxy integration<br/>payload format 2.0"]
    INTEG --> L["Node.js handler"]
    L --> RESP["JSON response"]
    RESP --> B

    classDef edge fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef auth fill:#FFF7E6,stroke:#D97706,color:#78350F
    classDef compute fill:#FFF0E6,stroke:#F97316,color:#7C2D12
    classDef error fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
    class B,TLS,CORS,ROUTE edge
    class JWT auth
    class INTEG,L,RESP compute
    class E401 error
\`\`\`

**Security boundary:** CORS controls which browser origins can read cross-origin responses. It is not authentication and does not prevent direct API calls from non-browser clients. JWT authorisation and Lambda's own role/resource checks are the security controls.

**CDK implementation:** the extended CDK stack defines a separate HTTP API with Cognito authorisation, explicit allowed headers/methods/origin and stage throttling settings of 25 requests per second with a burst limit of 50. Those CDK settings are not automatically inherited by the live generated stack.

**Relevant source:** [Live API definition and routes](scripts/live-stack.mjs) · [CDK HTTP API](infra/lib/club-treasury-stack.ts)

</details>

## 12.4 AWS Lambda — application compute and business logic

<details>
<summary><strong>Service implementation: AWS Lambda</strong></summary>

**What it does:** Lambda runs the backend code without requiring a continuously running application server. API Gateway invokes the configured handler for each request. The handler validates the request, applies the business rules, calls AWS SDK clients and returns a JSON response.

**Live Lambda configuration:**

| Setting | Configured value |
|---|---|
| Runtime | \`nodejs22.x\` |
| Handler | \`index.handler\` |
| Timeout | 15 seconds |
| Deployment code | Built by \`scripts/live-stack.mjs\` from the live handler and its local modules |
| Table environment variable | \`TABLE_NAME=club-treasury\` |
| Receipt bucket variable | \`BUCKET_NAME=aws-glitch-receipts-7d3ff1b61cce\` |
| Community configuration | Conditional client ID, OTP secret, founder email, provider and Gmail secret ID |

The live build process embeds the priority and community modules into the handler bundle. This is why the Lambda deployment can execute the logic from \`services/live/handler.cjs\`, \`services/live/priority.cjs\` and \`services/live/community.cjs\` as one packaged handler.

**What happens inside Lambda:**

1. Read the API Gateway event and authenticated JWT claims.
2. Resolve the route, HTTP method and event/community operation.
3. Validate user input and request shape.
4. Resolve the user's role and permitted event/group scope.
5. Query DynamoDB for the current state.
6. Interact with S3 when receipt content is involved.
7. Execute a conditional or transactional write for state changes.
8. Return a structured HTTP response.

**AWS SDK clients:** the live handler constructs DynamoDB Document Client and S3 clients. The document client makes it possible to work with normal JavaScript objects while the SDK translates requests into DynamoDB operations.

**Extended CDK implementation:** the CDK stack defines multiple purpose-specific Node.js 20 Lambda functions through a shared \`makeLambda\` factory. It configures memory, timeout, environment variables, source maps, bundling and one-month CloudWatch log retention. API functions and Step Functions task functions receive separate IAM grants.

**Why separate Lambda roles matter:** a claims function should not automatically have the same permissions as a payout-details reveal function. The CDK design separates receipt access, claim processing, audit reading, payout vault operations, report generation and workflow tasks.

**Relevant source:** [Live Lambda handler](services/live/handler.cjs) · [Live bundle generator](scripts/live-stack.mjs) · [CDK Lambda definitions and grants](infra/lib/club-treasury-stack.ts)

</details>

## 12.5 Amazon DynamoDB — financial ledger and transactional consistency

<details>
<summary><strong>Service implementation: Amazon DynamoDB</strong></summary>

**What it does:** DynamoDB is the application's low-latency NoSQL persistence layer. It stores event budgets, claims, role-scoped community records, receipt fingerprints and audit information.

**Live implementation:** the live Lambda connects to the existing table \`club-treasury\`. Its event records use a partition key for the event and sort-key prefixes to identify the budget, claims and audit rows. The community module uses a separate community partition namespace.

**Typical live event records:**

| Record | Partition key | Sort key |
|---|---|---|
| Event budget | \`EVENT#<eventId>\` | \`BUDGET\` |
| Claim | \`EVENT#<eventId>\` | \`CLAIM#<claimId>\` |
| Audit event | \`EVENT#<eventId>\` | \`AUDIT#<auditId>\` |
| Receipt fingerprint | \`RECEIPTS#<scope>\` | \`<sha256>#<claimId>#<revision>\` |

**Community records:**

| Record | Partition key | Sort key |
|---|---|---|
| Community revision | \`COMMUNITY#AWS-GLITCH\` | \`REVISION\` |
| User profile | \`COMMUNITY#AWS-GLITCH\` | \`USER#<cognito-sub>\` |
| Group | \`COMMUNITY#AWS-GLITCH\` | \`GROUP#<groupId>\` |
| Membership | \`COMMUNITY#AWS-GLITCH\` | \`MEMBERSHIP#<groupId>#<sub>\` |
| Join request | \`COMMUNITY#AWS-GLITCH\` | \`REQUEST#<groupId>#<sub>\` |
| Audit history | \`COMMUNITY#AWS-GLITCH\` | \`HISTORY#<uuid>\` |
| OTP challenge | \`COMMUNITY#AWS-GLITCH#OTP\` | Cognito subject |

**How a claim is persisted:**

\`\`\`mermaid
flowchart TD
    CLAIM["Validated claim payload"] --> READ["Read event budget and current claims"]
    READ --> PREP["Prepare claim, receipt reference and audit metadata"]
    PREP --> TX["DynamoDB TransactWriteItems"]
    TX --> CHECK{"All conditions valid?"}
    CHECK -->|"No"| CANCEL["Cancel entire transaction"]
    CHECK -->|"Yes"| COMMIT["Commit all writes atomically"]
    COMMIT --> BUDGET["Update remaining budget / version"]
    COMMIT --> STATE["Update claim status"]
    COMMIT --> AUDIT["Append decision history"]
    CANCEL --> RETRY["Return conflict or validation error"]
    BUDGET --> RESULT["Consistent application state"]
    STATE --> RESULT
    AUDIT --> RESULT

    classDef input fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef tx fill:#FFF7E6,stroke:#D97706,color:#78350F
    classDef success fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef fail fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
    class CLAIM,READ,PREP input
    class TX,CHECK tx
    class COMMIT,BUDGET,STATE,AUDIT,RESULT success
    class CANCEL,RETRY fail
\`\`\`

**Atomic approval implementation:** the live handler uses \`TransactWriteCommand\` from \`@aws-sdk/lib-dynamodb\`. The approval path calculates the next balance and adds a condition against the budget version and valid claim state. The transaction updates the budget and claim and writes the corresponding audit record as a single unit. If any condition fails, DynamoDB cancels the transaction instead of committing only part of it.

The amount is represented in paise as an integer. This avoids floating-point currency arithmetic: ₹2,000 is represented as 200000 paise. A balance check is therefore an integer comparison.

**Community concurrency:** \`community.cjs\` reads a revision snapshot and includes a revision condition in the transaction that saves changes. Concurrent role or membership updates cannot silently overwrite a newer community state; the stale operation receives a conflict and must reload.

**Extended CDK table:** \`ClubTreasuryTable\` is a separate table definition with \`PK\` and \`SK\`, on-demand billing, point-in-time recovery, customer-managed KMS encryption and three GSIs:

- \`GSI1\`: status/reviewer-oriented query patterns.
- \`GSI2\`: member/submitter-oriented query patterns.
- \`GSI3\`: event-oriented rollups and claim access patterns.

Do not assume those three GSIs are present on the live \`club-treasury\` table merely because they are defined in the CDK stack.

**Relevant source:** [Live ledger and transactions](services/live/handler.cjs) · [Community revision guard](services/live/community.cjs) · [CDK table and indexes](infra/lib/club-treasury-stack.ts)

</details>

## 12.6 Amazon S3 — private receipt object storage

<details>
<summary><strong>Service implementation: Amazon S3</strong></summary>

**What it does:** S3 stores receipt file bytes as objects. DynamoDB stores the metadata and object key that associate a receipt with a claim. The database does not need to contain the binary file itself.

**Live implementation:**

1. The browser submits a receipt payload as base64 in the claim request.
2. Lambda validates the encoded payload, decoded byte count and supported file signature.
3. Lambda generates a unique object key using the event, claim and a random revision identifier.
4. Lambda calls S3 \`PutObject\`.
5. Lambda computes SHA-256 over the decoded bytes.
6. The claim and receipt fingerprint are persisted in DynamoDB.
7. When an authorised reviewer opens the receipt, Lambda retrieves the object using \`GetObject\` and returns the content.

Example live key structure:

\`\`\`text
live-demo/
  <event-id>/
    <claim-id>/
      <unique-revision-id>
\`\`\`

**Live security boundary:** the live handler uses the bucket name from its Lambda environment and calls S3 through the AWS SDK. Its execution role is granted object read/write permissions for the configured receipt prefix. The browser does not receive general bucket access.

**Extended CDK bucket configuration:**

| Setting | CDK configuration |
|---|---|
| Public access | Block all public access |
| Encryption | SSE-KMS using the dedicated treasury CMK |
| Transport | SSL enforced |
| Versioning | Enabled |
| CORS | Configured for the frontend origin and PUT/GET methods |
| Removal policy | Retain |

The CDK design also defines a separate private analytics bucket. These explicit CDK bucket settings should not be presented as verified properties of the existing live receipt bucket without inspecting that bucket's actual configuration.

**Receipt integrity diagram:**

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor Member
    participant Lambda
    participant S3
    participant DDB as DynamoDB
    actor Reviewer

    Member->>Lambda: Submit claim and base64 receipt
    Lambda->>Lambda: Validate encoding, size and file signature
    Lambda->>S3: PutObject with unique revision key
    S3-->>Lambda: Object stored
    Lambda->>Lambda: Compute SHA-256 from bytes
    Lambda->>DDB: Store claim and receipt hash index
    DDB-->>Lambda: Transaction committed
    Lambda-->>Member: Claim saved
    Reviewer->>Lambda: Request authorised receipt
    Lambda->>DDB: Resolve claim and object key
    Lambda->>S3: GetObject
    S3-->>Lambda: Receipt bytes
    Lambda-->>Reviewer: Receipt response
\`\`\`

**Failure boundary:** S3 and DynamoDB do not participate in one shared transaction. If the S3 upload succeeds but the DynamoDB write fails, an unreferenced S3 object can remain. A production cleanup job should reconcile object keys against ledger references and apply a safe retention policy before deleting anything.

**Relevant source:** [Live receipt validation and S3 operations](services/live/handler.cjs) · [CDK receipt and analytics buckets](infra/lib/club-treasury-stack.ts)

</details>

## 12.7 AWS IAM — service-to-service permissions

<details>
<summary><strong>Service implementation: IAM roles and policies</strong></summary>

**What it does:** IAM authorises AWS services and Lambda execution roles to call other AWS APIs. Cognito authenticates application users; IAM controls what the backend compute is allowed to do inside the AWS account. These are different security layers.

**Live execution role:** the generated CloudFormation template creates a Lambda execution role trusted by \`lambda.amazonaws.com\`. Its policy includes the permissions required by the live handler, including:

- DynamoDB item, query, scan, put, update, delete and condition-check operations on the configured table.
- S3 object read/write operations for the receipt prefix.
- Conditional Secrets Manager access for the Gmail OTP secret.
- Conditional SES sending and identity-verification permissions for the SES OTP mode.

**API Gateway invocation:** a separate Lambda permission allows \`apigateway.amazonaws.com\` to invoke the handler for the intended API route ARN. This is not the same as granting the browser permission to invoke Lambda.

**Extended CDK permission separation:**

| Lambda role | Intended permissions |
|---|---|
| Events API | DynamoDB read/write and budget SNS publish |
| Presign API | DynamoDB read and S3 receipt access |
| Claims API | DynamoDB read/write, receipt read and Step Functions execution start |
| Decision API | DynamoDB read/write and Step Functions task response |
| Payout vault save | DynamoDB read/write and KMS GenerateDataKey |
| Payout vault reveal | DynamoDB read/write and KMS Decrypt |
| Payout record | DynamoDB read/write and SES notification |
| Report API | DynamoDB, analytics S3, Bedrock invoke and SES |
| Athena API | Athena query APIs, Glue metadata read and analytics S3 |
| Audit API | DynamoDB read-only |

**Payout vault least-privilege example:** the CDK design intentionally gives the member-side save Lambda \`kms:GenerateDataKey\` but reserves \`kms:Decrypt\` for the Treasurer-only reveal Lambda. The ordinary claims handler does not receive KMS decrypt access to the payout vault. This is a design in the extended CDK stack, not a claim that the live application currently deploys that vault.

\`\`\`mermaid
flowchart TB
    APIGW["API Gateway"]
    APIGW --> EVENTS["Events Lambda"]
    APIGW --> CLAIMS["Claims Lambda"]
    APIGW --> SAVE["Payout Save Lambda"]
    APIGW --> REVEAL["Payout Reveal Lambda"]
    APIGW --> AUDIT["Audit Lambda"]

    EVENTS -->|"DynamoDB read/write"| DDB[("DynamoDB")]
    CLAIMS -->|"DynamoDB + S3 read"| DDB
    CLAIMS --> SFN["Step Functions"]
    CLAIMS --> S3["Receipt S3"]
    SAVE -->|"GenerateDataKey only"| KMS["AWS KMS"]
    SAVE --> DDB
    REVEAL -->|"Decrypt only"| KMS
    REVEAL --> DDB
    AUDIT -->|"Read only"| DDB

    classDef api fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef fn fill:#FFF0E6,stroke:#F97316,color:#7C2D12
    classDef data fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class APIGW api
    class EVENTS,CLAIMS,SAVE,REVEAL,AUDIT fn
    class DDB,SFN,S3,KMS data
\`\`\`

**Production hardening note:** review the generated and deployed IAM policies against the exact API calls and resource ARNs. Where supported, prefer table/index-specific ARNs, S3 prefix-scoped resources, secret-specific ARNs, condition keys and narrowly scoped KMS grants. Avoid wildcard permissions unless the service API genuinely requires them.

**Relevant source:** [Live execution role and API invoke permissions](scripts/live-stack.mjs) · [CDK per-function grants](infra/lib/club-treasury-stack.ts)

</details>

## 12.8 AWS Secrets Manager — protecting email-provider credentials

<details>
<summary><strong>Service implementation: AWS Secrets Manager</strong></summary>

**What it does:** Secrets Manager stores sensitive configuration separately from application source code and ordinary environment variables. The Lambda role retrieves the secret at runtime when the selected email provider requires it.

**Live implementation:**

- The conditional CloudFormation resource is named \`club-treasury-live/gmail-otp\`.
- It is intended to hold Gmail API OAuth fields: \`client_id\`, \`client_secret\`, \`refresh_token\` and \`sender\`.
- The Lambda execution role receives \`secretsmanager:GetSecretValue\` for the secret when community features are enabled.
- The handler loads and parses the secret through the AWS SDK.
- The handler caches the parsed configuration for up to five minutes to avoid fetching the same secret on every OTP request.
- The secret resource has a retain deletion policy in the generated template.

**Runtime flow:**

\`\`\`mermaid
sequenceDiagram
    participant L as Lambda
    participant SM as Secrets Manager
    participant OAuth as Google OAuth endpoint
    participant Gmail as Gmail API

    L->>SM: GetSecretValue(secret ARN/name)
    SM-->>L: OAuth client ID, secret, refresh token and sender
    L->>OAuth: Exchange refresh token
    OAuth-->>L: Short-lived access token
    L->>Gmail: Send MIME OTP message
    Gmail-->>L: Message submission response
    L-->>L: Cache configuration for up to 5 minutes
\`\`\`

**Important:** Secrets Manager protects the credential at rest and controls retrieval through IAM. It does not automatically rotate a Gmail refresh token or guarantee that Google's OAuth grant remains valid. The repository includes explicit handling for expired/revoked authorisation and delivery errors.

**Relevant source:** [Secret resource and conditional IAM policy](scripts/live-stack.mjs) · [Secret retrieval and Gmail sender](services/live/handler.cjs)

</details>

## 12.9 Amazon SES — transactional email provider

<details>
<summary><strong>Service implementation: Amazon Simple Email Service</strong></summary>

**What it does:** SES is an email delivery service. In this project it is an optional provider for community OTP messages in the live stack and is also used in the extended CDK design for workflow notifications.

**Live OTP configuration:**

- CloudFormation parameter \`CommunityOtpProvider\` accepts \`gmail\` or \`ses\`.
- The default generated parameter is \`gmail\`.
- When \`ses\` is selected, the Lambda handler calls the SES SDK's \`SendEmail\` operation.
- The handler can request \`VerifyEmailIdentity\` for the sender identity.
- The sender address is provided through the community sender configuration.
- The generated Lambda policy includes SES send/verification permissions only when community resources are enabled.

**Extended CDK:** several workflow Lambdas have SES send permissions for reviewer assignment, SLA reminders, payout-record notifications and report delivery.

**Email path:**

\`\`\`mermaid
flowchart LR
    EVENT["OTP or workflow event"] --> L["Lambda"]
    L --> MODE{"Configured provider"}
    MODE -->|"gmail"| G["Gmail API"]
    MODE -->|"ses"| SES["Amazon SES"]
    G --> INBOX["Recipient inbox"]
    SES --> INBOX
    SES --> VERIFY["Sender identity / domain verification"]
    VERIFY -. required configuration .-> SES

    classDef event fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef compute fill:#FFF0E6,stroke:#F97316,color:#7C2D12
    classDef provider fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef output fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class EVENT event
    class L compute
    class MODE,G,SES,VERIFY provider
    class INBOX output
\`\`\`

**Operational prerequisites:** verify the SES sender/domain, confirm the AWS region, review sandbox restrictions and request production sending access when required. IAM permission alone does not establish deliverability. The actual sender verification and account sending status must be checked in the AWS account.

**Relevant source:** [Live SES configuration and IAM](scripts/live-stack.mjs) · [Live OTP provider selection](services/live/handler.cjs) · [CDK notification permissions](infra/lib/club-treasury-stack.ts)

</details>

## 12.10 Amazon CloudWatch — logs and operational diagnostics

<details>
<summary><strong>Service implementation: Amazon CloudWatch</strong></summary>

**What it does:** Lambda sends runtime logs to CloudWatch Logs when its execution role has the required log permissions. CloudWatch Logs provides the operational record used to diagnose invocation errors, dependency failures and application exceptions.

**Live stack:** the live Lambda uses the Lambda runtime logging integration. The live generated template should be checked for the effective execution-role log permissions and the resulting log group before claiming a particular retention period or custom metric configuration.

**Extended CDK:** the shared Lambda factory configures log retention to one month for its CDK-defined functions.

**Suggested operational views:**

| Signal | What to inspect |
|---|---|
| Lambda invocation count | Whether the API is invoking the expected function |
| Lambda duration | Whether execution approaches the configured timeout |
| Lambda errors | Unhandled exceptions and failed dependencies |
| Throttles | Concurrency or account/function limits |
| API Gateway 4xx | JWT, route, CORS or application request failures |
| API Gateway 5xx | Integration failures and backend errors |
| DynamoDB transaction cancellations | Conditional conflicts and business guard failures |
| S3 errors | Bucket policy, object permissions, key and region |
| OTP provider failures | Secret retrieval, OAuth refresh, SES identity and delivery errors |

**Troubleshooting flow:**

\`\`\`mermaid
flowchart TD
    ALERT["Unexpected application behaviour"] --> API["Inspect API Gateway access / execution signals"]
    API --> L["Inspect Lambda log stream"]
    L --> CLASS{"Failure category"}
    CLASS -->|"Auth / policy"| AUTH["Check issuer, audience, claims and role lookup"]
    CLASS -->|"DynamoDB"| DB["Check table, keys, conditions and transaction cancellation"]
    CLASS -->|"S3"| S3["Check bucket, key, region and IAM"]
    CLASS -->|"Email"| MAIL["Check secret, OAuth grant, SES sender and account status"]
    CLASS -->|"Latency / timeout"| PERF["Check duration, memory, downstream latency and retries"]
    AUTH --> FIX["Apply least-privilege, configuration or code correction"]
    DB --> FIX
    S3 --> FIX
    MAIL --> FIX
    PERF --> FIX

    classDef alert fill:#FEE2E2,stroke:#DC2626,color:#7F1D1D
    classDef inspect fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef decision fill:#FFF7E6,stroke:#D97706,color:#78350F
    classDef fix fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class ALERT alert
    class API,L,AUTH,DB,S3,MAIL,PERF inspect
    class CLASS decision
    class FIX fix
\`\`\`

**Privacy:** do not log raw OTP codes, access tokens, refresh tokens, receipt contents, bank details or other secrets. Log correlation identifiers and safe error metadata instead.

</details>

## 12.11 AWS Step Functions — human-in-the-loop orchestration

<details>
<summary><strong>Service implementation: AWS Step Functions Standard Workflow</strong></summary>

**Deployment boundary:** this workflow is defined by \`infra/lib/club-treasury-stack.ts\` and \`infra/statemachine/claim-approval.asl.json\`. The live \`services/live/handler.cjs\` approval route uses direct Lambda/DynamoDB logic; it does not call this state machine in the live request path documented earlier.

**What the CDK workflow does:**

1. Invokes a receipt-analysis Lambda.
2. Invokes a policy and budget-check Lambda.
3. Routes a hard policy block to claim finalisation as rejected.
4. Assigns a Treasurer review task using the Step Functions callback-token integration.
5. Waits for a human response rather than polling continuously.
6. Supports member clarification and re-entry into the Treasurer review stage.
7. Escalates Tier-2 or override-required claims to Faculty review.
8. Handles review timeouts with an SLA reminder task.
9. Invokes a finalisation Lambda for approved or rejected outcomes.

**Callback pattern:** the state machine passes \`$.Task.Token\` to the review-assignment Lambda. The application stores or associates that token with the pending review task. When the authorised decision endpoint receives a human decision, the decision Lambda uses the Step Functions task-response permission to call the callback API and resume the paused execution.

**Workflow diagram:**

\`\`\`mermaid
stateDiagram-v2
    [*] --> ReceiptAnalysis
    ReceiptAnalysis --> PolicyAndBudgetCheck
    PolicyAndBudgetCheck --> PolicyBlocked: Hard block
    PolicyAndBudgetCheck --> TreasurerReview: Eligible for review
    PolicyBlocked --> Rejected
    TreasurerReview --> TreasurerSLA: 48-hour timeout
    TreasurerSLA --> TreasurerReview
    TreasurerReview --> Clarification: Request information
    Clarification --> TreasurerReview: Member responds
    TreasurerReview --> Rejected: Reject
    TreasurerReview --> FacultyReview: Tier 2 / override
    TreasurerReview --> Approved: Tier 1 approval
    FacultyReview --> FacultySLA: 48-hour timeout
    FacultySLA --> FacultyReview
    FacultyReview --> Clarification: Request information
    FacultyReview --> Rejected: Reject
    FacultyReview --> Approved: Approve
    Approved --> [*]
    Rejected --> [*]
\`\`\`

**Timeouts in the ASL definition:**

| Workflow stage | Timeout |
|---|---:|
| Treasurer review | 172,800 seconds (48 hours) |
| Member clarification | 259,200 seconds (72 hours) |
| Faculty review | 172,800 seconds (48 hours) |

The review timeout transitions to a reminder task and then returns to the corresponding review state. A timeout is not an automatic approval.

**Retries:** the receipt-analysis task retries selected Lambda service/task failures with a two-second initial interval, up to three attempts and exponential backoff.

**Why Standard Workflow:** the workflow may wait for human decisions for hours or days. A Standard state machine is designed for durable, long-running orchestration and callback patterns.

**Relevant source:** [ASL workflow](infra/statemachine/claim-approval.asl.json) · [CDK state machine and task permissions](infra/lib/club-treasury-stack.ts)

</details>

## 12.12 Amazon Bedrock — AI-assisted receipt analysis and summaries

<details>
<summary><strong>Service implementation: Amazon Bedrock</strong></summary>

**Deployment boundary:** Bedrock invocation permissions and a model identifier are configured in the extended CDK stack. Bedrock is not called by the live handler's direct approval flow described in this README.

**What it is intended to do:**

- Analyse receipt content through the receipt-analysis Lambda.
- Extract useful expense information for reviewer context.
- Produce an AI audit result for the policy-check stage.
- Support executive summaries in the reporting workflow.

**Implementation wiring:**

1. The CDK stack configures \`BEDROCK_MODEL_ID\`, defaulting to \`anthropic.claude-3-5-sonnet-20241022-v2:0\`.
2. The receipt-analysis Lambda is granted \`bedrock:InvokeModel\` for the configured model ARN and the listed Amazon Nova Pro model ARN.
3. The receipt-analysis function is also granted read access to the receipt bucket and read/write access to the CDK DynamoDB table.
4. Step Functions invokes the receipt-analysis Lambda.
5. The Lambda's output is stored in the workflow state as \`aiAuditResult\`.
6. The policy-check Lambda receives the AI result and evaluates the claim against deterministic policy and budget rules.

**AI-assisted does not mean AI-authorised:** the model can help interpret receipt information, but it must not independently commit a financial approval. The policy and budget checks and the authorised human decision remain separate controls.

\`\`\`mermaid
flowchart LR
    RECEIPT["Receipt object in S3"] --> ANALYSE["Receipt analysis Lambda"]
    ANALYSE --> BEDROCK["Amazon Bedrock model"]
    BEDROCK --> EXTRACT["Structured extraction / AI audit result"]
    EXTRACT --> POLICY["Deterministic policy and budget Lambda"]
    POLICY --> REVIEW["Human Treasurer review"]
    REVIEW --> FINAL["Finalisation Lambda"]

    classDef data fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef ai fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef policy fill:#FFF7E6,stroke:#D97706,color:#78350F
    class RECEIPT data
    class ANALYSE,BEDROCK,EXTRACT ai
    class POLICY,REVIEW,FINAL policy
\`\`\`

**Operational requirements:** verify model availability in the deployment region, model access, exact model ID, IAM resource ARN, request quotas and cost controls. Treat extracted fields as untrusted until validated. Never send unnecessary personal or financial information to a model.

**Relevant source:** [CDK model configuration and invoke permissions](infra/lib/club-treasury-stack.ts) · [Workflow AI task](infra/statemachine/claim-approval.asl.json)

</details>

## 12.13 AWS KMS — customer-managed encryption and envelope encryption

<details>
<summary><strong>Service implementation: AWS Key Management Service</strong></summary>

**Deployment boundary:** the dedicated CMK and its explicit grants are defined in the extended CDK stack. Do not assume the live receipt bucket or live DynamoDB table is using this particular CDK key.

**CDK key configuration:**

- Alias: \`alias/club-treasury-cmk\`.
- Key rotation: enabled.
- Removal policy: retain.
- Intended use: protect receipt and analytics storage and support payout-vault envelope encryption.

**Envelope encryption concept:**

1. A trusted Lambda asks KMS for a data key using \`GenerateDataKey\`.
2. KMS returns a plaintext data key and an encrypted copy of that key.
3. The application encrypts sensitive data locally using the plaintext data key and a suitable authenticated-encryption scheme.
4. The application stores the ciphertext and encrypted data key, not the plaintext data key.
5. When a permitted Treasurer reveal operation is requested, the reveal Lambda calls KMS \`Decrypt\` on the encrypted data key.
6. The application uses the decrypted data key for the authorised, short-lived reveal operation and records the access event.

\`\`\`mermaid
sequenceDiagram
    autonumber
    participant Member
    participant Save as Payout Save Lambda
    participant KMS as AWS KMS
    participant DB as DynamoDB
    participant Reveal as Treasurer Reveal Lambda

    Member->>Save: Submit payout profile
    Save->>KMS: GenerateDataKey
    KMS-->>Save: Plaintext key + encrypted data key
    Save->>Save: Encrypt payload with authenticated encryption
    Save->>DB: Store ciphertext, encrypted key and masked fields
    Note over DB: Plaintext bank details and plaintext data key are not stored
    Reveal->>DB: Read encrypted payload and encrypted key
    Reveal->>KMS: Decrypt encrypted data key
    KMS-->>Reveal: Plaintext data key
    Reveal->>Reveal: Decrypt for authorised reveal
    Reveal-->>Member: Restricted short-lived display
\`\`\`

**CDK IAM separation:** the payout-save function receives \`kms:GenerateDataKey\`; the Treasurer-only reveal function receives \`kms:Decrypt\`. The normal claims handler is intentionally not granted payout-vault decrypt access.

**S3 and DynamoDB encryption:** the CDK table and buckets are configured with the CMK. S3 versioning and public-access blocking are enabled for the CDK buckets. The key's retain policy helps avoid accidental key deletion when the stack is removed.

**Important:** KMS is a key-management service, not a replacement for application authorisation. The application must still check the caller's role and log sensitive reveal actions. The actual live stack must be inspected separately for its effective encryption configuration.

**Relevant source:** [CDK KMS key](infra/lib/club-treasury-stack.ts) · [Payout vault permission boundaries](infra/lib/club-treasury-stack.ts)

</details>

## 12.14 Amazon SNS — event-driven operational notifications

<details>
<summary><strong>Service implementation: Amazon Simple Notification Service</strong></summary>

**Deployment boundary:** SNS topics and publisher permissions are defined in the extended CDK stack. The live direct approval flow should not be described as publishing to these topics unless that integration is separately deployed and verified.

**CDK topics:**

- \`club-treasury-budget-burn-alerts\`
- \`club-treasury-sla-anomaly-alerts\`

Both topics are configured with the CDK KMS key. The event Lambda, policy-check Lambda, SLA reminder Lambda and finalisation Lambda receive publish permissions for the topics relevant to their responsibility.

**Intended event flow:**

\`\`\`mermaid
flowchart TD
    EVENT["Application / workflow event"]
    EVENT --> BUDGET{"Budget threshold or budget event?"}
    EVENT --> SLA{"SLA delay or anomaly?"}
    BUDGET -->|"Yes"| BT["Budget burn SNS topic"]
    SLA -->|"Yes"| ST["SLA and anomaly SNS topic"]
    BT --> SUB1["Configured subscribers"]
    ST --> SUB2["Configured subscribers"]

    classDef event fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef decision fill:#FFF7E6,stroke:#D97706,color:#78350F
    classDef topic fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef sub fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class EVENT event
    class BUDGET,SLA decision
    class BT,ST topic
    class SUB1,SUB2 sub
\`\`\`

SNS provides publish/subscribe fan-out. A topic can deliver a message to configured subscribers such as email endpoints, queues or downstream services. Creating a topic and granting \`sns:Publish\` does not automatically create a subscriber or guarantee that a notification reaches a human.

**Relevant source:** [CDK SNS topics and publish grants](infra/lib/club-treasury-stack.ts)

</details>

## 12.15 AWS Glue — analytics metadata catalogue

<details>
<summary><strong>Service implementation: AWS Glue Data Catalog</strong></summary>

**Deployment boundary:** the Glue database and table are defined by the extended CDK stack. They are intended for the analytics S3 dataset, not the live transactional DynamoDB request path.

**CDK resources:**

- Database: \`club_treasury_analytics\`.
- Table: \`approved_claims\`.
- Table type: external table.
- Data format: JSON.
- Partition dimensions: \`year\` and \`event_id\`.
- Partition projection: enabled.
- Schema fields include claim ID, club ID, event name, category, vendor, amount, tier, status, submitter, timestamps, turnaround and receipt SHA-256.

**How Glue fits:**

1. The reporting/finalisation workflow writes approved-claim analytics records to S3 in a partitioned layout.
2. Glue stores the schema and table metadata describing those objects.
3. Athena reads the Glue catalogue to understand the dataset's columns and partitions.
4. Queries scan the matching S3 objects rather than querying the live DynamoDB ledger.

\`\`\`mermaid
flowchart LR
    APPROVED["Approved claim data"] --> S3["Analytics S3 bucket"]
    S3 --> PREFIX["year=YYYY / event_id=..."]
    GLUE["AWS Glue Data Catalog"] --> TABLE["approved_claims table"]
    TABLE --> PREFIX
    ATHENA["Amazon Athena"] --> GLUE
    ATHENA --> S3
    ATHENA --> RESULTS["Query results in S3"]

    classDef source fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef catalog fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef query fill:#E0F2FE,stroke:#0284C7,color:#082F49
    class APPROVED,S3,PREFIX source
    class GLUE,TABLE catalog
    class ATHENA,RESULTS query
\`\`\`

**Why partitioning matters:** filtering by year and event can reduce the amount of S3 data scanned. Partition projection lets Athena calculate partition locations from configured rules instead of requiring every partition to be individually registered.

**Relevant source:** [CDK Glue database and table definition](infra/lib/club-treasury-stack.ts)

</details>

## 12.16 Amazon Athena — SQL analytics over S3

<details>
<summary><strong>Service implementation: Amazon Athena</strong></summary>

**Deployment boundary:** the Athena workgroup and query Lambda are defined in the extended CDK stack.

**CDK workgroup configuration:**

- Workgroup: \`club_treasury_wg\`.
- State: enabled.
- Enforce workgroup configuration: enabled.
- Query output: \`s3://<analytics-bucket>/athena-results/\`.
- Query-result encryption: SSE-KMS using the treasury CMK.

**Execution path:**

1. The authorised reporting interface calls the Athena API Lambda.
2. Lambda submits a SQL statement with \`StartQueryExecution\`.
3. Athena resolves the database/table schema through Glue.
4. Athena reads the matching partitioned JSON objects from analytics S3.
5. Lambda checks query execution using \`GetQueryExecution\`.
6. Lambda obtains rows using \`GetQueryResults\`.
7. Query results are stored in the configured S3 result location.

**Example analytical questions:**

\`\`\`sql
-- Approved spend by event
SELECT
    event_id,
    SUM(amount_inr) AS approved_spend,
    COUNT(*) AS approved_claims
FROM club_treasury_analytics.approved_claims
WHERE year = '2026'
  AND status = 'APPROVED'
GROUP BY event_id
ORDER BY approved_spend DESC;

-- Review turnaround by expense tier
SELECT
    tier,
    AVG(turnaround_hours) AS avg_turnaround_hours,
    COUNT(*) AS claim_count
FROM club_treasury_analytics.approved_claims
WHERE year = '2026'
GROUP BY tier
ORDER BY tier;
\`\`\`

These are example queries against the CDK-defined analytics schema; they require the corresponding S3 data to have been written and the Glue/Athena resources to be deployed and configured.

**Cost note:** Athena charges primarily for data scanned. Partition filters, column selection, compressed columnar formats and sensible workgroup limits are important before scaling the dataset.

**Relevant source:** [CDK Athena workgroup](infra/lib/club-treasury-stack.ts) · [Athena API IAM permissions](infra/lib/club-treasury-stack.ts)

</details>

## 12.17 AWS CloudFormation and AWS CDK — infrastructure as code

<details>
<summary><strong>Service implementation: CloudFormation and CDK</strong></summary>

**CloudFormation in the live stack:** \`scripts/live-stack.mjs\` programmatically assembles a CloudFormation template. It defines resources, references, conditions, IAM policies, parameters and outputs, then writes the JSON template to the path supplied on the command line. It does not deploy the template merely by being executed.

**Conditional deployment:** community resources are controlled by the \`EnableCommunity\` parameter and a CloudFormation condition. When disabled, community-only resources and their related outputs are omitted from the stack deployment.

**Sensitive parameters:** Google client secrets and OTP secrets are declared with \`NoEcho\` in the generated template. This masks parameter values in normal CloudFormation display paths; it is not a substitute for a proper secret lifecycle or secure parameter delivery.

**AWS CDK in the extended stack:** CDK provides TypeScript constructs for defining the KMS key, Cognito pool, DynamoDB table, S3 buckets, Glue catalogue, Athena workgroup, SNS topics, Lambda functions, Step Functions state machine and HTTP API. CDK synthesis converts those constructs into CloudFormation templates.

\`\`\`mermaid
flowchart LR
    SRC["Infrastructure source code"]
    SRC --> LIVE["Live template generator"]
    LIVE --> JSON["CloudFormation JSON"]
    SRC --> CDK["AWS CDK constructs"]
    CDK --> SYNTH["cdk synth"]
    SYNTH --> CFN["CloudFormation template"]
    JSON --> DEPLOY["CloudFormation deployment"]
    CFN --> DEPLOY
    DEPLOY --> RES["AWS resources"]

    classDef source fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef synth fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    classDef deploy fill:#FFF7E6,stroke:#D97706,color:#78350F
    classDef result fill:#DCFCE7,stroke:#16A34A,color:#14532D
    class SRC source
    class LIVE,JSON,CDK,SYNTH,CFN synth
    class DEPLOY deploy
    class RES result
\`\`\`

**Deployment safety:** synthesise and inspect templates before deployment. Use change sets for production changes, confirm resource replacement/deletion behaviour, preserve stateful resources and verify outputs after deployment. Never assume a successful local synthesis means the stack is live.

**Relevant source:** [Live template generator](scripts/live-stack.mjs) · [Extended CDK stack](infra/lib/club-treasury-stack.ts)

</details>

## 12.18 End-to-end AWS data flow — one expense claim

The following combines the live implementation and, where explicitly labelled, the extended CDK analytics design. It is a conceptual lifecycle map; the Step Functions/Bedrock/Glue/Athena path is not automatically invoked by the live direct-Lambda approval route.

\`\`\`mermaid
flowchart TD
    MEMBER["Member submits expense"]
    COG["Cognito identity"]
    API["API Gateway JWT authorizer"]
    LAMBDA["Live Lambda handler"]
    S3["Private receipt bucket"]
    DDB["DynamoDB event ledger"]
    REVIEW["Authorised reviewer"]
    TX["DynamoDB conditional transaction"]
    AUDIT["Audit history"]
    CLOSE["CSV closeout"]

    MEMBER --> COG --> API --> LAMBDA
    LAMBDA -->|"Receipt bytes"| S3
    LAMBDA -->|"Claim metadata + hash"| DDB
    DDB --> REVIEW
    REVIEW --> API
    API --> LAMBDA
    LAMBDA --> TX
    TX -->|"Atomic commit"| DDB
    TX --> AUDIT
    DDB --> CLOSE

    DDB -. "Extended CDK analytics export" .-> ANALYTICS["Analytics S3"]
    ANALYTICS --> GLUE["Glue Data Catalog"]
    GLUE --> ATHENA["Athena SQL queries"]

    classDef user fill:#E0F2FE,stroke:#0284C7,color:#082F49
    classDef live fill:#DCFCE7,stroke:#16A34A,color:#14532D
    classDef transaction fill:#FFF7E6,stroke:#D97706,color:#78350F
    classDef extended fill:#F3E8FF,stroke:#9333EA,color:#3B0764
    class MEMBER,COG,API user
    class LAMBDA,S3,DDB,REVIEW,CLOSE live
    class TX,AUDIT transaction
    class ANALYTICS,GLUE,ATHENA extended
\`\`\`

### AWS implementation evidence map

| AWS service | Source file | What to inspect |
|---|---|---|
| Cognito | \`scripts/live-stack.mjs\` | User Pool, app clients, groups, Google provider and domain |
| API Gateway | \`scripts/live-stack.mjs\` | HTTP API, JWT authorizers, routes, CORS and integration |
| Lambda | \`scripts/live-stack.mjs\`, \`services/live/handler.cjs\` | Runtime, handler, environment, role and request operations |
| DynamoDB | \`services/live/handler.cjs\`, \`services/live/community.cjs\` | Queries, conditional writes, transactions and revision guard |
| S3 | \`services/live/handler.cjs\` | PutObject, GetObject, object key and content validation |
| IAM | \`scripts/live-stack.mjs\`, \`infra/lib/club-treasury-stack.ts\` | Trust policies, execution permissions and resource scoping |
| Secrets Manager | \`scripts/live-stack.mjs\`, \`services/live/handler.cjs\` | Secret resource, retrieval, cache and Gmail OAuth |
| SES | \`services/live/handler.cjs\`, \`infra/lib/club-treasury-stack.ts\` | OTP provider and notification permissions |
| CloudWatch | Lambda runtime and CDK \`makeLambda\` | Log delivery, retention and runtime diagnostics |
| Step Functions | \`infra/statemachine/claim-approval.asl.json\` | Task states, callbacks, timeouts, retries and choices |
| Bedrock | \`infra/lib/club-treasury-stack.ts\` | Model ID, InvokeModel permission and analysis Lambda |
| KMS | \`infra/lib/club-treasury-stack.ts\` | CMK, rotation, encryption and separated decrypt grants |
| SNS | \`infra/lib/club-treasury-stack.ts\` | Alert topics and publisher permissions |
| Glue | \`infra/lib/club-treasury-stack.ts\` | Analytics database, schema and partition projection |
| Athena | \`infra/lib/club-treasury-stack.ts\` | Workgroup, SQL API permissions and encrypted output |
| CloudFormation | \`scripts/live-stack.mjs\` | Resource template, conditions, parameters and outputs |
| CDK | \`infra/lib/club-treasury-stack.ts\` | Extended infrastructure constructs and synthesis |

### What is implemented, defined, or dependent on configuration?

| Capability | Repository evidence | What must be verified before calling it production-live |
|---|---|---|
| Live Cognito + API Gateway + Lambda | Live template generator | Stack status, outputs, route authorizers and Lambda invocation |
| Live DynamoDB ledger | Live handler references existing table | Table schema, key design, IAM and actual persisted records |
| Live S3 receipt handling | Live handler uses PutObject/GetObject | Bucket policy, encryption, public access block and object retention |
| Community Google sign-in | Conditional Cognito provider/client | OAuth credentials, callback URL and provider status |
| Gmail OTP | Secret retrieval and Gmail API implementation | Valid refresh token, sender authorisation and delivery |
| SES OTP | SES SDK implementation and conditional IAM | Verified sender/domain, region and production sending access |
| CloudWatch logs | Lambda runtime integration; CDK retention configured | Log group, role permissions, retention and actual log streams |
| Step Functions approvals | CDK state machine and ASL definition | CDK stack deployment, task Lambda deployment and callback integration |
| Bedrock receipt analysis | CDK Lambda permissions and workflow state | Model access, region availability, handler implementation and invocation |
| KMS payout vault | CDK key and function grants | Deployed key, encryption implementation and restricted reveal path |
| SNS alerts | CDK topics and publisher grants | Topic deployment, subscriptions and tested publishing |
| Glue/Athena analytics | CDK catalogue/workgroup and query permissions | Analytics objects written to S3, deployed catalogue and successful query |

**Engineering presentation rule:** use the phrase *implemented in the live application* for a verified live path; *defined in CDK* for infrastructure code; and *requires deployment/configuration verification* for any service whose runtime operation has not been demonstrated. This keeps the architecture technically credible.

---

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
