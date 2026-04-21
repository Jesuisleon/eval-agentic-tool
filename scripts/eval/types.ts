import { z } from "zod";

// ── Zod Schemas (YAML input validation) ─────────────────────────────────────

export const TriggerQuerySchema = z.object({
  query: z.string(),
  note: z.string().optional(),
});

export const TriggerSectionSchema = z.object({
  positive: z.array(TriggerQuerySchema),
  negative: z.array(TriggerQuerySchema),
});

export const HookToolResultSchema = z.object({
  exit_code: z.number(),
  stdout: z.string(),
  stderr: z.string(),
});

export const HookExpectSchema = z.object({
  has_context: z.boolean(),
  context_contains: z.string().optional(),
});

export const HookCaseSchema = z.object({
  scenario: z.string(),
  input: z.object({ tool_result: HookToolResultSchema }),
  expect: HookExpectSchema,
});

// ── E2E eval schemas ────────────────────────────────────────────────────────

export const E2eOutcomeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("file-contains"), file: z.string(), value: z.string() }),
  z.object({ type: z.literal("file-not-contains"), file: z.string(), value: z.string() }),
  z.object({ type: z.literal("file-matches"), file: z.string(), pattern: z.string() }),
  z.object({ type: z.literal("file-exists"), file: z.string() }),
  z.object({ type: z.literal("file-not-exists"), file: z.string() }),
  z.object({ type: z.literal("bash-succeeds"), command: z.string() }),
  z.object({ type: z.literal("bash-fails"), command: z.string() }),
  z.object({ type: z.literal("bash-output-contains"), command: z.string(), value: z.string() }),
]);

export const ExpectedToolSchema = z.object({
  name: z.string(),
  args_contain: z.record(z.string()).optional(),
  after: z.string().optional(),
});

export const E2eWorkflowSchema = z.object({
  match_mode: z.enum(["strict", "unordered", "subset", "superset"]).default("superset"),
  expected_tools: z.array(ExpectedToolSchema).optional(),
  forbidden_tools: z.array(z.string()).optional(),
});

export const E2eScenarioSchema = z.object({
  scenario: z.string(),
  fixture: z.record(z.string()),
  prompt: z.string(),
  model: z.string().optional(),
  outcomes: z.array(E2eOutcomeSchema).optional(),
  workflow: E2eWorkflowSchema.optional(),
}).refine(
  (s) => (s.outcomes?.length ?? 0) > 0 || s.workflow !== undefined,
  { message: "A scenario must have at least outcomes or a workflow check" },
);

// ── Eval file schemas ───────────────────────────────────────────────────────

const SkillCommandFields = {
  name: z.string(),
  target: z.string(),
  trigger: TriggerSectionSchema.optional(),
  e2e: z.array(E2eScenarioSchema).optional(),
};

const SkillEvalSchema = z.object({ ...SkillCommandFields, type: z.literal("skill") });
const CommandEvalSchema = z.object({ ...SkillCommandFields, type: z.literal("command") });

const HookEvalSchema = z.object({
  name: z.string(),
  type: z.literal("hook"),
  target: z.string(),
  cases: z.array(HookCaseSchema),
});

export const EvalFileSchema = z.discriminatedUnion("type", [
  SkillEvalSchema,
  CommandEvalSchema,
  HookEvalSchema,
]);

// ── Inferred types from Zod ─────────────────────────────────────────────────

export type EvalFile = z.infer<typeof EvalFileSchema>;
export type SkillEvalFile = z.infer<typeof SkillEvalSchema> | z.infer<typeof CommandEvalSchema>;
export type HookEvalFile = z.infer<typeof HookEvalSchema>;
export type HookCase = z.infer<typeof HookCaseSchema>;
export type ExpectedTool = z.infer<typeof ExpectedToolSchema>;
export type E2eScenario = z.infer<typeof E2eScenarioSchema>;
export type E2eOutcome = z.infer<typeof E2eOutcomeSchema>;
export type E2eWorkflow = z.infer<typeof E2eWorkflowSchema>;

// ── Result types (runner output) ────────────────────────────────────────────

export type TriggerResult = {
  positive: { total: number; passed: number; rate: number };
  negative: { total: number; passed: number; rate: number };
  precision: number;
  recall: number;
  f1: number;
  details?: Array<{ query: string; expected: boolean; got: boolean }>;
};

export type TrajectoryStep = {
  tool_name: string;
  tool_args: Record<string, unknown>;
};

export type OutcomeResult = {
  type: E2eOutcome["type"] | "error";
  description: string;
  passed: boolean;
  detail?: string;
};

export type WorkflowCheckResult = {
  tool_match: { passed: boolean; reason: string };
  forbidden_check: { passed: boolean; violations: string[] };
  ordering_check: { passed: boolean; violations: string[] };
};

export type E2eScenarioResult = {
  scenario: string;
  trajectory: TrajectoryStep[];
  outcomes: OutcomeResult[];
  workflow?: WorkflowCheckResult;
  cost_usd: number;
  duration_ms: number;
  passed: boolean;
};

export type E2eResult = {
  scenarios: E2eScenarioResult[];
  pass_rate: number;
  total_cost_usd: number;
};

export type HookCaseResult = {
  scenario: string;
  passed: boolean;
  has_context: boolean;
  context: string | null;
  failure_reason?: string;
};

export type HookResult = {
  cases: HookCaseResult[];
  pass_rate: number;
};

export type EvalReport = {
  name: string;
  type: "skill" | "command" | "hook";
  timestamp: string;
  config: { model: string };
  trigger?: TriggerResult;
  e2e?: E2eResult;
  hook?: HookResult;
  duration_ms: number;
};

// ── CLI + Config ────────────────────────────────────────────────────────────

export type CliArgs = {
  name?: string;
  axis?: "trigger" | "e2e";
  verbose: boolean;
  cwd?: string;
};

export type RunnerConfig = {
  model: string;
  projectDir: string;
  evalsDir: string;
  resultsDir: string;
};
