/**
 * Least-privilege runtime IAM policy generator (P8-10, FR-183 #8, D§16).
 *
 * Renders `runtime-policy.template.json` — a byte-identical copy of the
 * Terraform module's `infra/modules/ecs/runtime-policy.json.tftpl`, the
 * single source of truth (D§16: "the template is the single source of
 * truth so IaC-applied and page-generated policies cannot drift") — with
 * the ARNs actually created/configured in this setup run. Values the
 * application cannot know (account-level KMS key ARNs on a fully manual
 * install) render as explicit `REPLACE_WITH_*` markers with instructions
 * on the completion page; nothing foreign to the run is ever emitted.
 * Parity with the Terraform copy is enforced by policy-generator.spec.ts.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface PolicyInputs {
  attachmentsBucketArn: string;
  attachmentsKmsKeyArn?: string;
  secretArnPrefix: string;
  dbCredentialsSecretArn?: string;
  secretsKmsKeyArn?: string;
  region: string;
  accountId?: string;
  logPrefix: string;
}

const TEMPLATE_FILE = 'runtime-policy.template.json';

export function loadPolicyTemplate(): string {
  // __dirname works in both src (ts-node/jest) and dist (nest build copies
  // the JSON asset next to the compiled file).
  return readFileSync(join(__dirname, TEMPLATE_FILE), 'utf8');
}

export function generateRuntimePolicy(inputs: PolicyInputs): Record<string, unknown> {
  const values: Record<string, string> = {
    attachments_bucket_arn: inputs.attachmentsBucketArn,
    attachments_kms_key_arn: inputs.attachmentsKmsKeyArn ?? 'REPLACE_WITH_ATTACHMENTS_KMS_KEY_ARN',
    secret_arn_prefix: inputs.secretArnPrefix,
    db_credentials_secret_arn:
      inputs.dbCredentialsSecretArn ?? 'REPLACE_WITH_DB_CREDENTIALS_SECRET_ARN',
    secrets_kms_key_arn: inputs.secretsKmsKeyArn ?? 'REPLACE_WITH_SECRETS_KMS_KEY_ARN',
    region: inputs.region,
    account_id: inputs.accountId ?? 'REPLACE_WITH_ACCOUNT_ID',
    log_prefix: inputs.logPrefix,
  };
  const rendered = loadPolicyTemplate().replace(/\$\{([a-z_]+)\}/g, (match, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`runtime policy template has an unknown placeholder: ${match}`);
    }
    return value;
  });
  return JSON.parse(rendered) as Record<string, unknown>;
}
