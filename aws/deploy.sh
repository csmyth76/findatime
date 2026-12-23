#!/usr/bin/env bash
# Sets up the app's AI on AWS. Run it in AWS CloudShell (region us-east-2), with agent.zip and secret.txt
# uploaded next to it. Running it again updates the code and settings.
#
# It makes:
#   - an IAM role that may only call Claude Haiku 4.5 on Bedrock and write its own logs
#   - the Lambda function, running as that role, so no model key is stored anywhere
#   - a Function URL for it. The URL is public, but the function refuses any request
#     not signed with the secret in secret.txt, which only the Cloudflare Worker has.
set -euo pipefail

REGION=us-east-2
NAME=find-a-time-agent
ROLE=find-a-time-agent-role
ORIGINS=https://findatime.findatime.workers.dev,https://better-when2meet.findatime.workers.dev
MODEL=us.anthropic.claude-haiku-4-5-20251001-v1:0
FOUNDATION=anthropic.claude-haiku-4-5-20251001-v1:0
export AWS_DEFAULT_REGION=$REGION

[ -f agent.zip ] && [ -f secret.txt ] || { echo "Upload agent.zip and secret.txt first."; exit 1; }
SECRET=$(tr -d '\r\n' < secret.txt)
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)

if ! aws iam get-role --role-name $ROLE >/dev/null 2>&1; then
  echo "Creating role $ROLE"
  aws iam create-role --role-name $ROLE --assume-role-policy-document '{
    "Version": "2012-10-17",
    "Statement": [{ "Effect": "Allow", "Principal": { "Service": "lambda.amazonaws.com" }, "Action": "sts:AssumeRole" }]
  }' >/dev/null
  aws iam attach-role-policy --role-name $ROLE --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
fi
# The US inference profile can route to any US region, so the model is allowed in each.
aws iam put-role-policy --role-name $ROLE --policy-name bedrock-haiku-only --policy-document "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{
    \"Effect\": \"Allow\",
    \"Action\": \"bedrock:InvokeModel\",
    \"Resource\": [
      \"arn:aws:bedrock:$REGION:$ACCOUNT:inference-profile/$MODEL\",
      \"arn:aws:bedrock:us-east-1::foundation-model/$FOUNDATION\",
      \"arn:aws:bedrock:us-east-2::foundation-model/$FOUNDATION\",
      \"arn:aws:bedrock:us-west-2::foundation-model/$FOUNDATION\"
    ]
  }]
}"
ROLE_ARN=$(aws iam get-role --role-name $ROLE --query Role.Arn --output text)

ENV="Variables={SHARED_SECRET=$SECRET,ALLOWED_ORIGINS=$ORIGINS,MODEL_ID=$MODEL}"
if aws lambda get-function --function-name $NAME >/dev/null 2>&1; then
  echo "Updating $NAME"
  aws lambda update-function-code --function-name $NAME --zip-file fileb://agent.zip >/dev/null
  aws lambda wait function-updated --function-name $NAME
  aws lambda update-function-configuration --function-name $NAME --environment "$ENV" >/dev/null
else
  echo "Creating $NAME (a new role can take a few seconds to be usable)"
  for try in 1 2 3 4 5 6; do
    aws lambda create-function --function-name $NAME --runtime nodejs22.x --handler index.handler \
      --role "$ROLE_ARN" --zip-file fileb://agent.zip --timeout 120 --memory-size 256 \
      --environment "$ENV" >/dev/null && break
    sleep 10
  done
fi
aws lambda wait function-updated --function-name $NAME

if ! aws lambda get-function-url-config --function-name $NAME >/dev/null 2>&1; then
  aws lambda create-function-url-config --function-name $NAME --auth-type NONE >/dev/null
  aws lambda add-permission --function-name $NAME --statement-id url-invoke \
    --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE >/dev/null
  aws lambda add-permission --function-name $NAME --statement-id url-invoke-function \
    --action lambda:InvokeFunction --principal '*' --invoked-via-function-url >/dev/null 2>&1 || true
fi
# Logs are kept for 30 days. They hold counts and timings only, never messages or names.
aws logs create-log-group --log-group-name /aws/lambda/$NAME 2>/dev/null || true
aws logs put-retention-policy --log-group-name /aws/lambda/$NAME --retention-in-days 30

rm -f secret.txt
echo
echo "Done. Function URL (send this to Claude; it is not a secret):"
aws lambda get-function-url-config --function-name $NAME --query FunctionUrl --output text
