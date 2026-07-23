/**
 * First-run setup workflow types (P8-09, FR-183, D§13a).
 *
 * The step vocabulary and ordering are fixed by D§13a:
 *   lets-get-started → environment-check → database → object-storage →
 *   logging → sso → workspace? → email? → ai? → review → complete
 * Deferrable steps (workspace, email, ai) may be skipped (FR-183 #4);
 * `review`/`complete` are wizard surfaces, not persisted steps.
 */

export const REQUIRED_STEPS = [
  'lets-get-started',
  'environment-check',
  'database',
  'object-storage',
  'logging',
  'sso',
] as const;

export const DEFERRABLE_STEPS = ['workspace', 'email', 'ai'] as const;

export const SETUP_STEPS = [...REQUIRED_STEPS, ...DEFERRABLE_STEPS] as const;

export type SetupStep = (typeof SETUP_STEPS)[number];
export type SetupStepStatus = 'pending' | 'in_progress' | 'passed' | 'skipped' | 'failed';
export type SetupMode = 'GUIDED' | 'AUTOMATIC';
export type SetupActor = 'administrator' | 'installer';

export interface SetupStepRecord {
  status: SetupStepStatus;
  /** Human-readable inputs summary — never secret values (D§13a). */
  summary?: string;
  /** Validation / provisioning output shown in the wizard. */
  output?: string;
  actor: SetupActor;
  updatedAt: string;
}

/** Automatic-mode orchestrator position (P8-10, D§13a): pause-at-SSO,
 *  resume-on-validate. Null/absent in guided mode. */
export type AutomaticState = 'waiting_for_sso' | 'resumed' | null;

/** Completion-page payload (P8-10, FR-183 #8): per-step report, generated
 *  runtime policy, revocation instructions. Stored in setup_state at
 *  completion so the page survives reloads. Never contains secrets. */
export interface CompletionReport {
  completedAt: string;
  steps: Array<{
    step: SetupStep;
    status: SetupStepStatus;
    actor: SetupActor;
    summary: string | null;
    output: string | null;
  }>;
  verification: Array<{ check: string; ok: boolean; detail: string }>;
  policy: Record<string, unknown>;
  revocation: string[];
}

export interface SetupState {
  mode: SetupMode | null;
  steps: Partial<Record<SetupStep, SetupStepRecord>>;
  /** User bound by the in-wizard sign-in (FR-183 #2); granted APP_ADMIN
   *  exactly once at completion. */
  boundUserId: string | null;
  completedAt: string | null;
  automaticState?: AutomaticState;
  completionReport?: CompletionReport | null;
}

export const EMPTY_STATE: SetupState = {
  mode: null,
  steps: {},
  boundUserId: null,
  completedAt: null,
};

export function isSetupStep(value: string): value is SetupStep {
  return (SETUP_STEPS as readonly string[]).includes(value);
}

export function isDeferrable(step: SetupStep): boolean {
  return (DEFERRABLE_STEPS as readonly string[]).includes(step);
}

/** Setup is complete when every required step passed. */
export function requiredStepsComplete(state: SetupState): boolean {
  return REQUIRED_STEPS.every((step) => state.steps[step]?.status === 'passed');
}
