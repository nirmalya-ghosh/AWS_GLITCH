import { readFileSync, writeFileSync } from "node:fs";
function buildHandler() {
  const source = readFileSync("services/live/handler.cjs", "utf8");
  const model = readFileSync("services/live/priority.cjs", "utf8");
  const dependency = /require\(["']\.\/priority\.cjs["']\)/;
  if (!dependency.test(source))
    throw Error("Missing priority classifier import");
  return source.replace(
    dependency,
    () =>
      "(function(){const module={exports:{}};" +
      model +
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
const pool = resource("Pool", "AWS::Cognito::UserPool", {
  AdminCreateUserConfig: { AllowAdminCreateUserOnly: true },
});
const client = resource("Client", "AWS::Cognito::UserPoolClient", {
  UserPoolId: pool,
  GenerateSecret: false,
  ExplicitAuthFlows: ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
  PreventUserExistenceErrors: "ENABLED",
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
  Code: { ZipFile: buildHandler() },
  Environment: {
    Variables: {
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
    Parameters: { Origin: { Type: "String" } },
    Resources: R,
    Outputs: outputs,
  }),
);
