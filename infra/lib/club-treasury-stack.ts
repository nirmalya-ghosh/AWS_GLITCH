import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as athena from 'aws-cdk-lib/aws-athena';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as glue from 'aws-cdk-lib/aws-glue';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import type { Construct } from 'constructs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const API_ROOT = join(__dirname, '../../services/api/src');

export class ClubTreasuryStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const sesSenderEmail =
      this.node.tryGetContext('sesSenderEmail') ??
      process.env.SES_SENDER_EMAIL ??
      'treasury@campusclub.edu';
    const frontendOrigin =
      this.node.tryGetContext('frontendOrigin') ??
      process.env.FRONTEND_ORIGIN ??
      'http://localhost:3000';
    const bedrockModelId =
      this.node.tryGetContext('bedrockModelId') ??
      'anthropic.claude-3-5-sonnet-20241022-v2:0';

    // 1. Dedicated KMS CMK for Payout Vault envelope encryption & S3/DDB SSE
    const treasuryKmsKey = new kms.Key(this, 'TreasuryKmsKey', {
      alias: 'alias/club-treasury-cmk',
      description: 'CMK for Club Treasury receipts, analytics, and PAYOUT_VAULT envelope encryption',
      enableKeyRotation: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // 2. Cognito User Pool + RBAC Groups
    const userPool = new cognito.UserPool(this, 'ClubTreasuryUserPool', {
      userPoolName: 'club-treasury-users',
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: {
        minLength: 10,
        requireDigits: true,
        requireLowercase: true,
        requireUppercase: true,
        requireSymbols: true,
      },
      customAttributes: {
        clubId: new cognito.StringAttribute({ mutable: true }),
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const userPoolClient = userPool.addClient('WebAppClient', {
      userPoolClientName: 'club-treasury-web',
      generateSecret: false,
      authFlows: {
        userSrp: true,
        userPassword: true,
      },
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: [frontendOrigin, `${frontendOrigin}/auth/callback`],
        logoutUrls: [frontendOrigin],
      },
    });

    const domainPrefix = `club-treasury-${this.account}-${this.region}`.slice(0, 60);
    userPool.addDomain('HostedUiDomain', {
      cognitoDomain: { domainPrefix },
    });

    new cognito.CfnUserPoolGroup(this, 'GroupMember', {
      userPoolId: userPool.userPoolId,
      groupName: 'Member',
      description: 'Core club members submitting claims and tracking reimbursements',
      precedence: 3,
    });
    new cognito.CfnUserPoolGroup(this, 'GroupTreasurer', {
      userPoolId: userPool.userPoolId,
      groupName: 'Treasurer',
      description: 'Club treasurers managing budgets, Tier-1 reviews, payout reveal & recording',
      precedence: 2,
    });
    new cognito.CfnUserPoolGroup(this, 'GroupFacultyApprover', {
      userPoolId: userPool.userPoolId,
      groupName: 'FacultyApprover',
      description: 'Faculty approvers signing off Tier-2 claims, overrides, and official reports',
      precedence: 1,
    });

    // 3. DynamoDB Single-Table Design
    const table = new dynamodb.Table(this, 'ClubTreasuryTable', {
      tableName: 'ClubTreasuryTable',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      encryption: dynamodb.TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: treasuryKmsKey,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    table.addGlobalSecondaryIndex({
      indexName: 'GSI1',
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    table.addGlobalSecondaryIndex({
      indexName: 'GSI2',
      partitionKey: { name: 'GSI2PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI2SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    table.addGlobalSecondaryIndex({
      indexName: 'GSI3',
      partitionKey: { name: 'GSI3PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI3SK', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // 4. Private S3 Buckets (Block Public Access ON, SSE-KMS)
    const receiptsBucket = new s3.Bucket(this, 'ReceiptsBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: treasuryKmsKey,
      enforceSSL: true,
      versioned: true,
      cors: [
        {
          allowedHeaders: ['*'],
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET],
          allowedOrigins: [frontendOrigin],
          maxAge: 300,
        },
      ],
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const analyticsBucket = new s3.Bucket(this, 'AnalyticsReportsBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: treasuryKmsKey,
      enforceSSL: true,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // 5. AWS Glue Data Catalog + Amazon Athena WorkGroup
    const glueDb = new glue.CfnDatabase(this, 'AnalyticsGlueDatabase', {
      catalogId: this.account,
      databaseInput: {
        name: 'club_treasury_analytics',
        description: 'Club Treasury approved reimbursement claims & spend analytics catalog',
      },
    });

    const glueTable = new glue.CfnTable(this, 'ApprovedClaimsGlueTable', {
      catalogId: this.account,
      databaseName: 'club_treasury_analytics',
      tableInput: {
        name: 'approved_claims',
        description: 'Partitioned JSON records of approved and reimbursed club claims (no PII)',
        tableType: 'EXTERNAL_TABLE',
        parameters: {
          classification: 'json',
          'projection.enabled': 'true',
          'projection.year.type': 'integer',
          'projection.year.range': '2024,2035',
          'projection.event_id.type': 'injected',
          'storage.location.template': `s3://${analyticsBucket.bucketName}/approved_claims/year=\${year}/event_id=\${event_id}/`,
        },
        partitionKeys: [
          { name: 'year', type: 'string' },
          { name: 'event_id', type: 'string' },
        ],
        storageDescriptor: {
          location: `s3://${analyticsBucket.bucketName}/approved_claims/`,
          inputFormat: 'org.apache.hadoop.mapred.TextInputFormat',
          outputFormat: 'org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat',
          serdeInfo: {
            serializationLibrary: 'org.openx.data.jsonserde.JsonSerDe',
            parameters: { 'ignore.malformed.json': 'true' },
          },
          columns: [
            { name: 'claim_id', type: 'string' },
            { name: 'club_id', type: 'string' },
            { name: 'event_name', type: 'string' },
            { name: 'category', type: 'string' },
            { name: 'vendor_name', type: 'string' },
            { name: 'amount_inr', type: 'double' },
            { name: 'tier', type: 'string' },
            { name: 'status', type: 'string' },
            { name: 'submitter_name', type: 'string' },
            { name: 'submitted_at', type: 'string' },
            { name: 'approved_at', type: 'string' },
            { name: 'turnaround_hours', type: 'double' },
            { name: 'receipt_sha256', type: 'string' },
          ],
        },
      },
    });
    glueTable.addDependency(glueDb);

    const athenaWorkgroup = new athena.CfnWorkGroup(this, 'ClubTreasuryAthenaWorkGroup', {
      name: 'club_treasury_wg',
      state: 'ENABLED',
      workGroupConfiguration: {
        enforceWorkGroupConfiguration: true,
        resultConfiguration: {
          outputLocation: `s3://${analyticsBucket.bucketName}/athena-results/`,
          encryptionConfiguration: {
            encryptionOption: 'SSE_KMS',
            kmsKey: treasuryKmsKey.keyArn,
          },
        },
      },
    });

    // 6. SNS Alert Topics
    const budgetAlertTopic = new sns.Topic(this, 'BudgetBurnAlertsTopic', {
      topicName: 'club-treasury-budget-burn-alerts',
      masterKey: treasuryKmsKey,
    });
    const slaAnomalyTopic = new sns.Topic(this, 'SlaAndAnomalyAlertsTopic', {
      topicName: 'club-treasury-sla-anomaly-alerts',
      masterKey: treasuryKmsKey,
    });

    // Helper for bundling TypeScript Lambdas with shared Powertools PII redaction config
    const commonEnv: Record<string, string> = {
      APP_MODE: 'aws',
      CLUB_ID: 'club-acm-01',
      TABLE_NAME: table.tableName,
      RECEIPTS_BUCKET: receiptsBucket.bucketName,
      ANALYTICS_BUCKET: analyticsBucket.bucketName,
      KMS_KEY_ID: treasuryKmsKey.keyId,
      BUDGET_ALERT_TOPIC_ARN: budgetAlertTopic.topicArn,
      SLA_ANOMALY_TOPIC_ARN: slaAnomalyTopic.topicArn,
      SES_SENDER_EMAIL: sesSenderEmail,
      ATHENA_DATABASE: 'club_treasury_analytics',
      ATHENA_WORKGROUP: athenaWorkgroup.name,
      BEDROCK_MODEL_ID: bedrockModelId,
      POWERTOOLS_SERVICE_NAME: 'club-treasury',
      POWERTOOLS_LOGGER_LOG_LEVEL: 'INFO',
    };

    const makeLambda = (
      fnId: string,
      entryRelPath: string,
      timeoutSec = 30,
      memorySize = 512,
      extraEnv: Record<string, string> = {}
    ) =>
      new nodejs.NodejsFunction(this, fnId, {
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: join(API_ROOT, entryRelPath),
        handler: 'handler',
        timeout: cdk.Duration.seconds(timeoutSec),
        memorySize,
        logRetention: logs.RetentionDays.ONE_MONTH,
        environment: { ...commonEnv, ...extraEnv },
        bundling: {
          minify: true,
          sourceMap: true,
          target: 'node20',
          externalModules: ['@aws-sdk/*'],
        },
      });

    // 7. Step Functions Task Lambdas
    const sfnAnalyzeReceiptFn = makeLambda('SfnAnalyzeReceiptFn', 'handlers/sfn/analyze-receipt.ts', 60, 1024);
    const sfnPolicyCheckFn = makeLambda('SfnPolicyCheckFn', 'handlers/sfn/policy-check.ts', 30);
    const sfnAssignReviewFn = makeLambda('SfnAssignReviewFn', 'handlers/sfn/assign-review.ts', 30);
    const sfnSlaReminderFn = makeLambda('SfnSlaReminderFn', 'handlers/sfn/sla-reminder.ts', 30);
    const sfnFinalizeClaimFn = makeLambda('SfnFinalizeClaimFn', 'handlers/sfn/finalize-claim.ts', 60);

    // Least-privilege permissions for SFN Lambdas
    receiptsBucket.grantRead(sfnAnalyzeReceiptFn);
    sfnAnalyzeReceiptFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [
          `arn:aws:bedrock:${this.region}::foundation-model/${bedrockModelId}`,
          `arn:aws:bedrock:${this.region}::foundation-model/amazon.nova-pro-v1:0`,
        ],
      })
    );
    table.grantReadWriteData(sfnAnalyzeReceiptFn);

    table.grantReadData(sfnPolicyCheckFn);
    slaAnomalyTopic.grantPublish(sfnPolicyCheckFn);

    table.grantReadWriteData(sfnAssignReviewFn);
    sfnAssignReviewFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['ses:SendEmail', 'ses:SendRawEmail'], resources: ['*'] })
    );

    table.grantReadWriteData(sfnSlaReminderFn);
    slaAnomalyTopic.grantPublish(sfnSlaReminderFn);
    sfnSlaReminderFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['ses:SendEmail'], resources: ['*'] })
    );

    table.grantReadWriteData(sfnFinalizeClaimFn);
    analyticsBucket.grantWrite(sfnFinalizeClaimFn);
    budgetAlertTopic.grantPublish(sfnFinalizeClaimFn);
    slaAnomalyTopic.grantPublish(sfnFinalizeClaimFn);
    sfnFinalizeClaimFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['ses:SendEmail'], resources: ['*'] })
    );

    // 8. Step Functions State Machine from ASL
    const rawAsl = readFileSync(join(__dirname, '../statemachine/claim-approval.asl.json'), 'utf8');
    const resolvedAsl = rawAsl
      .replace(/\$\{AnalyzeReceiptLambdaArn\}/g, sfnAnalyzeReceiptFn.functionArn)
      .replace(/\$\{PolicyCheckLambdaArn\}/g, sfnPolicyCheckFn.functionArn)
      .replace(/\$\{AssignReviewTaskLambdaArn\}/g, sfnAssignReviewFn.functionArn)
      .replace(/\$\{SendSlaReminderLambdaArn\}/g, sfnSlaReminderFn.functionArn)
      .replace(/\$\{FinalizeClaimLambdaArn\}/g, sfnFinalizeClaimFn.functionArn);

    const stateMachine = new sfn.StateMachine(this, 'ClaimApprovalStateMachine', {
      stateMachineName: 'club-treasury-claim-approval',
      stateMachineType: sfn.StateMachineType.STANDARD,
      definitionBody: sfn.DefinitionBody.fromString(resolvedAsl),
      tracingEnabled: true,
    });

    sfnAnalyzeReceiptFn.grantInvoke(stateMachine);
    sfnPolicyCheckFn.grantInvoke(stateMachine);
    sfnAssignReviewFn.grantInvoke(stateMachine);
    sfnSlaReminderFn.grantInvoke(stateMachine);
    sfnFinalizeClaimFn.grantInvoke(stateMachine);

    // 9. API Gateway HTTP API Lambdas (Strict Least-Privilege Separation)
    const apiEnv = { STATE_MACHINE_ARN: stateMachine.stateMachineArn };

    const eventsFn = makeLambda('EventsApiFn', 'handlers/api/events.ts', 30, 512, apiEnv);
    const presignFn = makeLambda('PresignApiFn', 'handlers/api/presign.ts', 30, 512, apiEnv);
    const claimsFn = makeLambda('ClaimsApiFn', 'handlers/api/claims.ts', 30, 512, apiEnv);
    const decisionFn = makeLambda('DecisionApiFn', 'handlers/api/decision.ts', 30, 512, apiEnv);
    const payoutVaultSaveFn = makeLambda('PayoutVaultSaveFn', 'handlers/api/payout-save.ts', 30, 512, apiEnv);
    const payoutVaultRevealFn = makeLambda('PayoutVaultRevealFn', 'handlers/api/payout-reveal.ts', 30, 512, apiEnv);
    const payoutRecordFn = makeLambda('PayoutRecordFn', 'handlers/api/payout-record.ts', 30, 512, apiEnv);
    const reportFn = makeLambda('ReportApiFn', 'handlers/api/reports.ts', 60, 1024, apiEnv);
    const athenaFn = makeLambda('AthenaApiFn', 'handlers/api/athena.ts', 60, 512, apiEnv);
    const auditFn = makeLambda('AuditApiFn', 'handlers/api/audit.ts', 30, 512, apiEnv);

    // Events API: DynamoDB + SNS (budget edit notifications)
    table.grantReadWriteData(eventsFn);
    budgetAlertTopic.grantPublish(eventsFn);

    // Presign API: S3 Put/Get presigning + DynamoDB duplicate SHA-256 check
    table.grantReadData(presignFn);
    receiptsBucket.grantReadWrite(presignFn);

    // Claims API: DynamoDB transactions + Step Functions StartExecution + S3 Get presigned URL
    // Notice: NO KMS Decrypt permission on PAYOUT_VAULT!
    table.grantReadWriteData(claimsFn);
    receiptsBucket.grantRead(claimsFn);
    stateMachine.grantStartExecution(claimsFn);

    // Decision API: Step Functions SendTaskSuccess + DynamoDB claim/audit updates
    table.grantReadWriteData(decisionFn);
    stateMachine.grantTaskResponse(decisionFn);

    // Payout Vault Save (Member): KMS GenerateDataKey ONLY + DynamoDB
    table.grantReadWriteData(payoutVaultSaveFn);
    treasuryKmsKey.grant(payoutVaultSaveFn, 'kms:GenerateDataKey');

    // Payout Vault Reveal (Treasurer ONLY): KMS Decrypt + DynamoDB (writes AUDIT#)
    table.grantReadWriteData(payoutVaultRevealFn);
    treasuryKmsKey.grantDecrypt(payoutVaultRevealFn);

    // Payout Record (Treasurer ONLY): DynamoDB + SES notification
    table.grantReadWriteData(payoutRecordFn);
    payoutRecordFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['ses:SendEmail'], resources: ['*'] })
    );

    // Reports API: DynamoDB + Analytics S3 + Bedrock executive summary + SES
    table.grantReadWriteData(reportFn);
    analyticsBucket.grantReadWrite(reportFn);
    reportFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [
          `arn:aws:bedrock:${this.region}::foundation-model/${bedrockModelId}`,
          `arn:aws:bedrock:${this.region}::foundation-model/amazon.nova-pro-v1:0`,
        ],
      })
    );
    reportFn.addToRolePolicy(
      new iam.PolicyStatement({ actions: ['ses:SendEmail'], resources: ['*'] })
    );

    // Athena API: Athena queries + Glue read + Analytics S3 read/write
    analyticsBucket.grantReadWrite(athenaFn);
    athenaFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: [
          'athena:StartQueryExecution',
          'athena:GetQueryExecution',
          'athena:GetQueryResults',
          'glue:GetDatabase',
          'glue:GetTable',
          'glue:GetPartitions',
        ],
        resources: ['*'],
      })
    );

    // Audit API: Read-only DynamoDB audit trail query
    table.grantReadData(auditFn);

    // 10. HTTP API Gateway with Cognito JWT Authorizer + Strict CORS + Throttling
    const httpApi = new apigwv2.HttpApi(this, 'ClubTreasuryHttpApi', {
      apiName: 'club-treasury-http-api',
      corsPreflight: {
        allowOrigins: [frontendOrigin],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PATCH,
          apigwv2.CorsHttpMethod.PUT,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowHeaders: ['Authorization', 'Content-Type'],
        maxAge: cdk.Duration.hours(1),
      },
    });

    const cfnStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage;
    if (cfnStage) {
      cfnStage.defaultRouteSettings = {
        throttlingBurstLimit: 50,
        throttlingRateLimit: 25,
      };
    }

    const jwtAuthorizer = new HttpUserPoolAuthorizer('CognitoJwtAuthorizer', userPool, {
      userPoolClients: [userPoolClient],
    });

    const addRoute = (
      routeId: string,
      path: string,
      methods: apigwv2.HttpMethod[],
      fn: nodejs.NodejsFunction
    ) => {
      httpApi.addRoutes({
        path,
        methods,
        integration: new HttpLambdaIntegration(routeId, fn),
        authorizer: jwtAuthorizer,
      });
    };

    addRoute('GetEventsRoute', '/events', [apigwv2.HttpMethod.GET], eventsFn);
    addRoute('CreateEventRoute', '/events', [apigwv2.HttpMethod.POST], eventsFn);
    addRoute('UpdateEventBudgetRoute', '/events/{eventId}/budget', [apigwv2.HttpMethod.PATCH], eventsFn);

    addRoute('PresignReceiptRoute', '/receipts/presign', [apigwv2.HttpMethod.POST], presignFn);
    addRoute('AnalyzeReceiptPreviewRoute', '/receipts/analyze-preview', [apigwv2.HttpMethod.POST], sfnAnalyzeReceiptFn);

    addRoute('ListClaimsRoute', '/claims', [apigwv2.HttpMethod.GET], claimsFn);
    addRoute('CreateClaimRoute', '/claims', [apigwv2.HttpMethod.POST], claimsFn);
    addRoute('GetClaimRoute', '/claims/{claimId}', [apigwv2.HttpMethod.GET], claimsFn);
    addRoute('GetReceiptUrlRoute', '/claims/{claimId}/receipt-url', [apigwv2.HttpMethod.GET], claimsFn);

    addRoute('ClaimDecisionRoute', '/claims/{claimId}/decision', [apigwv2.HttpMethod.POST], decisionFn);
    addRoute('ClaimClarifyRoute', '/claims/{claimId}/clarify', [apigwv2.HttpMethod.POST], decisionFn);

    addRoute('GetPayoutProfileRoute', '/payout-details/me', [apigwv2.HttpMethod.GET], payoutVaultSaveFn);
    addRoute('SavePayoutProfileRoute', '/payout-details/me', [apigwv2.HttpMethod.PUT], payoutVaultSaveFn);
    addRoute('RevealPayoutRoute', '/payout-details/reveal', [apigwv2.HttpMethod.POST], payoutVaultRevealFn);
    addRoute('RecordPayoutRoute', '/claims/{claimId}/payout-record', [apigwv2.HttpMethod.POST], payoutRecordFn);

    addRoute('ListReportsRoute', '/reports', [apigwv2.HttpMethod.GET], reportFn);
    addRoute('GenerateReportRoute', '/reports/generate', [apigwv2.HttpMethod.POST], reportFn);
    addRoute('RunAthenaRoute', '/analytics/athena', [apigwv2.HttpMethod.POST], athenaFn);
    addRoute('GetAuditTrailRoute', '/audit', [apigwv2.HttpMethod.GET], auditFn);

    // 11. Stack Outputs
    new cdk.CfnOutput(this, 'ApiEndpoint', { value: httpApi.apiEndpoint });
    new cdk.CfnOutput(this, 'UserPoolId', { value: userPool.userPoolId });
    new cdk.CfnOutput(this, 'UserPoolClientId', { value: userPoolClient.userPoolClientId });
    new cdk.CfnOutput(this, 'CognitoDomain', {
      value: `https://${domainPrefix}.auth.${this.region}.amazoncognito.com`,
    });
    new cdk.CfnOutput(this, 'TableName', { value: table.tableName });
    new cdk.CfnOutput(this, 'ReceiptsBucketName', { value: receiptsBucket.bucketName });
    new cdk.CfnOutput(this, 'AnalyticsBucketName', { value: analyticsBucket.bucketName });
    new cdk.CfnOutput(this, 'KmsKeyId', { value: treasuryKmsKey.keyId });
    new cdk.CfnOutput(this, 'StateMachineArn', { value: stateMachine.stateMachineArn });
    new cdk.CfnOutput(this, 'BudgetAlertTopicArn', { value: budgetAlertTopic.topicArn });
    new cdk.CfnOutput(this, 'SlaAnomalyTopicArn', { value: slaAnomalyTopic.topicArn });
  }
}
