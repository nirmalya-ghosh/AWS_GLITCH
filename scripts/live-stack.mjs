import { readFileSync, writeFileSync } from "node:fs";
function buildHandler() {
  const source = readFileSync("services/live/handler.cjs", "utf8");
  const model = readFileSync("services/live/priority.cjs", "utf8");
  const community = readFileSync("services/live/community.cjs", "utf8");
  const dependency = /require\(["']\.\/priority\.cjs["']\)/;
  if (!dependency.test(source))
    throw Error("Missing priority classifier import");
  return source
    .replace(
      dependency,
      () =>
        "(function(){const module={exports:{}};" +
        model +
        ";return module.exports;})()",
    )
    .replace(
      /require\(["\x27]\.\/community\.cjs["\x27]\)/,
      () =>
        "(function(){const module={exports:{}};" +
        community +
        ";return module.exports;})()",
    );
}
const R = {},
  outputs = {};
const ref = (x) => ({ Ref: x }),
  att = (x, k) => ({ "Fn::GetAtt": [x, k] }),
  sub = (x) => ({ "Fn::Sub": x });
const resource = (id, Type, Properties) => {
  R[id] = { Type, Properties };
  return ref(id);
};
const conditionalValue = (value) => ({
  "Fn::If": ["CommunityEnabled", value, ref("AWS::NoValue")],
});
const pool = resource("Pool", "AWS::Cognito::UserPool", {
  AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
});
const client = resource("Client", "AWS::Cognito::UserPoolClient", {
  UserPoolId: pool,
  GenerateSecret: false,
  ExplicitAuthFlows: ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
  PreventUserExistenceErrors: "ENABLED",
  AccessTokenValidity: 1440,
  IdTokenValidity: 1440,
  RefreshTokenValidity: 30,
  TokenValidityUnits: {
    AccessToken: "minutes",
    IdToken: "minutes",
    RefreshToken: "days",
  },
});
for (const GroupName of ["Member", "Approver", "Treasurer"])
  resource(GroupName, "AWS::Cognito::UserPoolGroup", {
    GroupName,
    UserPoolId: pool,
  });
resource("Role", "AWS::IAM::Role", {
  AssumeRolePolicyDocument: {
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Service: "lambda.amazonaws.com" },
        Action: "sts:AssumeRole",
      },
    ],
  },
  Policies: [
    {
      PolicyName: "EventLedger",
      PolicyDocument: {
        Version: "2012-10-17",
        Statement: [
          conditionalValue({
            Effect: "Allow",
            Action: "secretsmanager:GetSecretValue",
            Resource: ref("GmailOtpSecret"),
          }),
          conditionalValue({
            Effect: "Allow",
            Action: "ses:SendEmail",
            Resource: "*",
            Condition: {
              StringEquals: { "ses:FromAddress": ref("CommunitySender") },
            },
          }),
          conditionalValue({
            Effect: "Allow",
            Action: "ses:VerifyEmailIdentity",
            Resource: "*",
          }),
          {
            Effect: "Allow",
            Action: ["s3:GetObject", "s3:PutObject"],
            Resource:
              "arn:aws:s3:::aws-glitch-receipts-7d3ff1b61cce/live-demo/*",
          },
          {
            Effect: "Allow",
            Action: [
              "dynamodb:GetItem",
              "dynamodb:Query",
              "dynamodb:Scan",
              "dynamodb:PutItem",
              "dynamodb:UpdateItem",
              "dynamodb:DeleteItem",
              "dynamodb:ConditionCheckItem",
            ],
            Resource: sub(
              "arn:${AWS::Partition}:dynamodb:${AWS::Region}:${AWS::AccountId}:table/club-treasury",
            ),
          },
        ],
      },
    },
  ],
});
resource("Handler", "AWS::Lambda::Function", {
  Role: att("Role", "Arn"),
  Runtime: "nodejs22.x",
  Handler: "index.handler",
  Timeout: 15,
  MemorySize: 256,
  Code: { ZipFile: buildHandler() },
  Environment: {
    Variables: {
      COMMUNITY_CLIENT_ID: conditionalValue(ref("CommunityClient")),
      COMMUNITY_OTP_SECRET: conditionalValue(ref("CommunityOtpSecret")),
      COMMUNITY_FOUNDER_EMAIL: conditionalValue(ref("CommunityFounderEmail")),
      COMMUNITY_SES_FROM: conditionalValue(ref("CommunitySender")),
      COMMUNITY_OTP_PROVIDER: conditionalValue(ref("CommunityOtpProvider")),
      COMMUNITY_GMAIL_SECRET_ID: conditionalValue(ref("GmailOtpSecret")),
      TABLE_NAME: "club-treasury",
      BUCKET_NAME: "aws-glitch-receipts-7d3ff1b61cce",
    },
  },
});
const api = resource("Api", "AWS::ApiGatewayV2::Api", {
  Name: "Club Treasury Live",
  ProtocolType: "HTTP",
  CorsConfiguration: {
    AllowOrigins: [ref("Origin")],
    AllowMethods: ["GET", "POST"],
    AllowHeaders: ["Authorization", "Content-Type"],
  },
});
const integ = resource("Integration", "AWS::ApiGatewayV2::Integration", {
  ApiId: api,
  IntegrationType: "AWS_PROXY",
  IntegrationUri: att("Handler", "Arn"),
  PayloadFormatVersion: "2.0",
});
const auth = resource("Jwt", "AWS::ApiGatewayV2::Authorizer", {
  ApiId: api,
  AuthorizerType: "JWT",
  IdentitySource: ["$request.header.Authorization"],
  Name: "Cognito",
  JwtConfiguration: {
    Audience: [client],
    Issuer: sub("https://cognito-idp.${AWS::Region}.amazonaws.com/${Pool}"),
  },
});
for (const [id, RouteKey] of Object.entries({
  Create: "POST /events/{eventId}/create",
  Access: "POST /events/{eventId}/access",
  Budget: "POST /events/{eventId}/budget",
  Portfolio: "GET /events/{eventId}/portfolio",
  Reject: "POST /events/{eventId}/claims/{claimId}/reject",
  Clarify: "POST /events/{eventId}/claims/{claimId}/clarify",
  Reply: "POST /events/{eventId}/claims/{claimId}/reply",
  Receipt: "GET /events/{eventId}/claims/{claimId}/receipt",
  Review: "GET /events/{eventId}/claims/{claimId}/review",
  Closeout: "GET /events/{eventId}/closeout",
  Read: "GET /events/{eventId}",
  Submit: "POST /events/{eventId}/claims",
  Approve: "POST /events/{eventId}/claims/{claimId}/approve",
}))
  resource(id, "AWS::ApiGatewayV2::Route", {
    ApiId: api,
    RouteKey,
    Target: { "Fn::Join": ["/", ["integrations", integ]] },
    AuthorizerId: auth,
    AuthorizationType: "JWT",
  });
function communityResource(id, type, properties) {
  resource(id, type, properties);
  R[id].Condition = "CommunityEnabled";
}
communityResource("GmailOtpSecret", "AWS::SecretsManager::Secret", {
  Name: "club-treasury-live/gmail-otp",
  Description:
    "Dedicated Gmail API OAuth credentials (client_id, client_secret, refresh_token, sender) for Club Treasury OTP emails",
  SecretString: '{"configured":false}',
});
R.GmailOtpSecret.DeletionPolicy = "Retain";
R.GmailOtpSecret.UpdateReplacePolicy = "Retain";
communityResource(
  "CommunityProvider",
  "AWS::Cognito::UserPoolIdentityProvider",
  {
    UserPoolId: pool,
    ProviderType: "Google",
    ProviderName: "Google",
    ProviderDetails: {
      client_id: ref("GoogleClientId"),
      client_secret: ref("GoogleClientSecret"),
      authorize_scopes: "openid email profile",
    },
    AttributeMapping: { email: "email", email_verified: "email_verified" },
  },
);
communityResource("CommunityDomain", "AWS::Cognito::UserPoolDomain", {
  UserPoolId: pool,
  Domain: ref("CommunityDomainPrefix"),
});
communityResource("CommunityClient", "AWS::Cognito::UserPoolClient", {
  UserPoolId: pool,
  GenerateSecret: false,
  SupportedIdentityProviders: ["Google"],
  AllowedOAuthFlowsUserPoolClient: true,
  AllowedOAuthFlows: ["code"],
  AllowedOAuthScopes: ["openid", "email", "profile"],
  ReadAttributes: ["email", "email_verified"],
  CallbackURLs: [sub("${Origin}/community/")],
  LogoutURLs: [sub("${Origin}/community/")],
  ExplicitAuthFlows: ["ALLOW_REFRESH_TOKEN_AUTH"],
  PreventUserExistenceErrors: "ENABLED",
  AccessTokenValidity: 1440,
  IdTokenValidity: 1440,
  RefreshTokenValidity: 30,
  TokenValidityUnits: {
    AccessToken: "minutes",
    IdToken: "minutes",
    RefreshToken: "days",
  },
});
R.CommunityClient.DependsOn = ["CommunityProvider", "CommunityDomain"];
communityResource("CommunityJwt", "AWS::ApiGatewayV2::Authorizer", {
  ApiId: api,
  AuthorizerType: "JWT",
  IdentitySource: ["$request.header.Authorization"],
  Name: "CommunityGoogle",
  JwtConfiguration: {
    Audience: [ref("CommunityClient")],
    Issuer: sub("https://cognito-idp.${AWS::Region}.amazonaws.com/${Pool}"),
  },
});
communityResource("CommunityRoute", "AWS::ApiGatewayV2::Route", {
  ApiId: api,
  RouteKey: "GET /community/{proxy+}",
  Target: { "Fn::Join": ["/", ["integrations", integ]] },
  AuthorizerId: ref("CommunityJwt"),
  AuthorizationType: "JWT",
});
communityResource("CommunityPostRoute", "AWS::ApiGatewayV2::Route", {
  ApiId: api,
  RouteKey: "POST /community/{proxy+}",
  Target: { "Fn::Join": ["/", ["integrations", integ]] },
  AuthorizerId: ref("CommunityJwt"),
  AuthorizationType: "JWT",
});
communityResource("CommunityInvoke", "AWS::Lambda::Permission", {
  FunctionName: ref("Handler"),
  Action: "lambda:InvokeFunction",
  Principal: "apigateway.amazonaws.com",
  SourceArn: sub(
    "arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${Api}/*/*/community/*",
  ),
});
outputs.CommunityClient = {
  Condition: "CommunityEnabled",
  Value: ref("CommunityClient"),
};
outputs.CommunityDomain = {
  Condition: "CommunityEnabled",
  Value: sub(
    "https://${CommunityDomainPrefix}.auth.${AWS::Region}.amazoncognito.com",
  ),
};
outputs.GmailOtpSecretArn = {
  Condition: "CommunityEnabled",
  Value: ref("GmailOtpSecret"),
};
resource("Stage", "AWS::ApiGatewayV2::Stage", {
  ApiId: api,
  StageName: "$default",
  AutoDeploy: true,
});
resource("Invoke", "AWS::Lambda::Permission", {
  FunctionName: ref("Handler"),
  Action: "lambda:InvokeFunction",
  Principal: "apigateway.amazonaws.com",
  SourceArn: sub(
    "arn:${AWS::Partition}:execute-api:${AWS::Region}:${AWS::AccountId}:${Api}/*/*/events/*",
  ),
});
for (const [key, Value] of Object.entries({
  Pool: pool,
  Client: client,
  Api: att("Api", "ApiEndpoint"),
}))
  outputs[key] = { Value };
writeFileSync(
  process.argv[2],
  JSON.stringify({
    Parameters: {
      Origin: { Type: "String" },
      EnableCommunity: {
        Type: "String",
        Default: "false",
        AllowedValues: ["true", "false"],
      },
      GoogleClientId: { Type: "String", Default: "" },
      GoogleClientSecret: { Type: "String", Default: "", NoEcho: true },
      CommunityDomainPrefix: {
        Type: "String",
        Default: "glitch-treasury-community",
      },
      CommunitySender: { Type: "String", Default: "" },
      CommunityFounderEmail: { Type: "String", Default: "" },
      CommunityOtpSecret: { Type: "String", Default: "", NoEcho: true },
      CommunityOtpProvider: {
        Type: "String",
        Default: "gmail",
        AllowedValues: ["gmail", "ses"],
      },
    },
    Conditions: {
      CommunityEnabled: { "Fn::Equals": [ref("EnableCommunity"), "true"] },
    },
    Resources: R,
    Outputs: outputs,
  }),
);
