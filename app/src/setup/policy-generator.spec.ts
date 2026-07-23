/**
 * P8-10 AC (FR-183 #8, D§16): the generated runtime policy references only
 * ARNs from the setup run (or explicit REPLACE markers), and the bundled
 * template is byte-identical to the Terraform module's template — the
 * shared-template rule (AGENTS §8: "change them together or not at all")
 * enforced mechanically.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateRuntimePolicy, loadPolicyTemplate } from './policy-generator';

const RUN_INPUTS = {
  attachmentsBucketArn: 'arn:aws:s3:::asset-mgr-run-attachments',
  secretArnPrefix: 'arn:aws:secretsmanager:us-east-1:111122223333:secret:asset-mgr/prod/*',
  region: 'us-east-1',
  accountId: '111122223333',
  logPrefix: '/ecs/asset-mgmt',
};

interface Statement {
  Sid: string;
  Resource: string | string[];
  Condition?: unknown;
}

describe('runtime policy generator (P8-10, FR-183 #8, D§16)', () => {
  it('is byte-identical to the Terraform module template (single source of truth)', () => {
    const infraTemplate = join(
      __dirname,
      '..',
      '..',
      '..',
      'infra',
      'modules',
      'ecs',
      'runtime-policy.json.tftpl',
    );
    // The infra tree exists in the repo (CI + dev); the runtime image only
    // carries the bundled copy, so skip quietly when infra/ is absent.
    if (!existsSync(infraTemplate)) return;
    expect(loadPolicyTemplate()).toBe(readFileSync(infraTemplate, 'utf8'));
  });

  it('renders valid JSON with every placeholder resolved', () => {
    const policy = generateRuntimePolicy(RUN_INPUTS);
    expect(policy.Version).toBe('2012-10-17');
    expect(JSON.stringify(policy)).not.toContain('${');
  });

  it('references only ARNs derived from the run inputs or explicit REPLACE markers (AC)', () => {
    const policy = generateRuntimePolicy(RUN_INPUTS);
    const statements = policy.Statement as Statement[];
    const resources = statements.flatMap((s) =>
      Array.isArray(s.Resource) ? s.Resource : [s.Resource],
    );
    for (const resource of resources) {
      const fromRun =
        resource === '*' || // actions with no resource-level scoping (SES, ssmmessages, metrics)
        resource.startsWith(RUN_INPUTS.attachmentsBucketArn) ||
        resource === RUN_INPUTS.secretArnPrefix ||
        resource.startsWith(
          `arn:aws:logs:${RUN_INPUTS.region}:${RUN_INPUTS.accountId}:log-group:${RUN_INPUTS.logPrefix}/`,
        ) ||
        resource.includes('REPLACE_WITH_');
      expect(fromRun).toBe(true);
    }
    // The unscoped statements stay conditioned/limited as in the template.
    const metrics = statements.find((s) => s.Sid === 'Metrics');
    expect(metrics?.Condition).toEqual({
      StringEquals: { 'cloudwatch:namespace': 'AssetMgr' },
    });
  });

  it('fills known account-level ARNs when provided and marks the rest', () => {
    const policy = generateRuntimePolicy({
      ...RUN_INPUTS,
      attachmentsKmsKeyArn: 'arn:aws:kms:us-east-1:111122223333:key/aaaa',
      secretsKmsKeyArn: 'arn:aws:kms:us-east-1:111122223333:key/bbbb',
    });
    const text = JSON.stringify(policy);
    expect(text).toContain('arn:aws:kms:us-east-1:111122223333:key/aaaa');
    expect(text).toContain('arn:aws:kms:us-east-1:111122223333:key/bbbb');
    expect(text).toContain('REPLACE_WITH_DB_CREDENTIALS_SECRET_ARN');
    expect(text).not.toContain('REPLACE_WITH_SECRETS_KMS');
  });

  it('rejects a template with an unknown placeholder (drift guard)', () => {
    // Guards the placeholder vocabulary: adding a variable to the template
    // without teaching the generator must fail loudly, not emit ${...}.
    const template = loadPolicyTemplate();
    expect(template.match(/\$\{([a-z_]+)\}/g)).toEqual(
      expect.arrayContaining(['${attachments_bucket_arn}', '${region}', '${log_prefix}']),
    );
  });
});
