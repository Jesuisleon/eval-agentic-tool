import { mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { claudeRun, type ClaudeEvent } from "./claude-run";
import type {
  SkillEvalFile,
  E2eOutcome,
  E2eResult,
  E2eScenarioResult,
  TrajectoryStep,
  OutcomeResult,
  WorkflowCheckResult,
  ExpectedTool,
  RunnerConfig,
} from "./types";

// ── Fixture management ──────────────────────────────────────────────────────

function createFixture(fixture: Record<string, string>): string {
  const dir = resolve(tmpdir(), `eval-${randomUUID().slice(0, 8)}`);
  mkdirSync(dir, { recursive: true });

  for (const [path, content] of Object.entries(fixture)) {
    const abs = resolve(dir, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }

  return dir;
}

function cleanupFixture(dir: string): void {
  try { rmSync(dir, { recursive: true, force: true }); } catch (err) {
    console.warn(`Warning: failed to cleanup ${dir}: ${err}`);
  }
}

// ── Extract trajectory from Claude events ───────────────────────────────────

export function extractTrajectory(events: ClaudeEvent[]): TrajectoryStep[] {
  const trajectory: TrajectoryStep[] = [];
  for (const event of events) {
    if (event.type === "assistant" && event.message?.content) {
      for (const block of event.message.content) {
        if (block.type === "tool_use" && block.name) {
          trajectory.push({ tool_name: block.name, tool_args: block.input ?? {} });
        }
      }
    }
  }
  return trajectory;
}

// ── Outcome checks ──────────────────────────────────────────────────────────

function checkOutcomes(outcomes: E2eOutcome[], fixtureDir: string): OutcomeResult[] {
  const results: OutcomeResult[] = [];

  for (const o of outcomes) {
    switch (o.type) {
      case "file-contains": {
        const p = resolve(fixtureDir, o.file);
        const content = existsSync(p) ? readFileSync(p, "utf-8") : "";
        results.push({
          type: o.type,
          description: `${o.file} contains "${o.value.slice(0, 50)}"`,
          passed: content.includes(o.value),
        });
        break;
      }
      case "file-not-contains": {
        const p = resolve(fixtureDir, o.file);
        const content = existsSync(p) ? readFileSync(p, "utf-8") : "";
        results.push({
          type: o.type,
          description: `${o.file} not contains "${o.value.slice(0, 50)}"`,
          passed: !content.includes(o.value),
        });
        break;
      }
      case "file-matches": {
        const p = resolve(fixtureDir, o.file);
        const content = existsSync(p) ? readFileSync(p, "utf-8") : "";
        let matched = false;
        try {
          matched = new RegExp(o.pattern).test(content);
        } catch (regexErr) {
          results.push({ type: o.type, description: `${o.file} matches /${o.pattern}/`, passed: false, detail: `Invalid regex: ${regexErr}` });
          break;
        }
        results.push({ type: o.type, description: `${o.file} matches /${o.pattern}/`, passed: matched });
        break;
      }
      case "file-exists":
        results.push({ type: o.type, description: `${o.file} exists`, passed: existsSync(resolve(fixtureDir, o.file)) });
        break;
      case "file-not-exists":
        results.push({ type: o.type, description: `${o.file} not exists`, passed: !existsSync(resolve(fixtureDir, o.file)) });
        break;
      case "bash-succeeds": {
        const proc = Bun.spawnSync(["bash", "-c", o.command], { cwd: fixtureDir });
        results.push({ type: o.type, description: `\`${o.command}\` exits 0`, passed: proc.exitCode === 0, detail: proc.exitCode !== 0 ? `exit ${proc.exitCode}` : undefined });
        break;
      }
      case "bash-fails": {
        const proc = Bun.spawnSync(["bash", "-c", o.command], { cwd: fixtureDir });
        results.push({ type: o.type, description: `\`${o.command}\` fails`, passed: proc.exitCode !== 0 });
        break;
      }
      case "bash-output-contains": {
        const proc = Bun.spawnSync(["bash", "-c", o.command], { cwd: fixtureDir });
        const out = proc.stdout.toString();
        results.push({ type: o.type, description: `\`${o.command}\` output contains "${o.value.slice(0, 50)}"`, passed: out.includes(o.value), detail: out.includes(o.value) ? undefined : out.slice(0, 200) });
        break;
      }
    }
  }

  return results;
}

// ── Workflow checks ─────────────────────────────────────────────────────────

export function argsContain(actual: Record<string, unknown>, expected: Record<string, string>): boolean {
  return Object.entries(expected).every(([key, value]) => String(actual[key] ?? "").includes(value));
}

export function checkWorkflow(
  trajectory: TrajectoryStep[],
  expected: ExpectedTool[],
  forbidden: string[],
  mode: "strict" | "unordered" | "subset" | "superset",
): WorkflowCheckResult {
  // Tool matching
  let toolMatch: { passed: boolean; reason: string };
  if (!expected.length) {
    toolMatch = { passed: true, reason: "No expected tools" };
  } else {
    const remaining = [...expected];
    for (const step of trajectory) {
      const idx = remaining.findIndex((e) => e.name === step.tool_name && (!e.args_contain || argsContain(step.tool_args, e.args_contain)));
      if (idx >= 0) remaining.splice(idx, 1);
    }

    if (mode === "superset" || mode === "unordered") {
      toolMatch = remaining.length === 0
        ? { passed: true, reason: "All required tools present" }
        : { passed: false, reason: `Missing: ${remaining.map((r) => r.name).join(", ")}` };
    } else if (mode === "subset") {
      const allowed = new Set(expected.map((e) => e.name));
      const extras = trajectory.filter((t) => !allowed.has(t.tool_name));
      toolMatch = extras.length === 0
        ? { passed: true, reason: "Only allowed tools" }
        : { passed: false, reason: `Unexpected: ${extras.map((e) => e.tool_name).join(", ")}` };
    } else {
      toolMatch = trajectory.length === expected.length && expected.every((e, i) => trajectory[i]?.tool_name === e.name)
        ? { passed: true, reason: "Exact match" }
        : { passed: false, reason: `Expected [${expected.map((e) => e.name).join(",")}], got [${trajectory.map((t) => t.tool_name).join(",")}]` };
    }
  }

  // Forbidden
  const violations = [...new Set(trajectory.filter((t) => forbidden.includes(t.tool_name)).map((t) => t.tool_name))];

  // Ordering
  const orderViolations: string[] = [];
  for (const exp of expected) {
    if (!exp.after) continue;
    const myIdx = trajectory.findIndex((t) => t.tool_name === exp.name && (!exp.args_contain || argsContain(t.tool_args, exp.args_contain)));
    const afterIdx = trajectory.findIndex((t) => t.tool_name === exp.after);
    if (myIdx >= 0 && afterIdx >= 0 && myIdx < afterIdx) {
      orderViolations.push(`${exp.name} before ${exp.after}`);
    }
  }

  return {
    tool_match: toolMatch,
    forbidden_check: { passed: violations.length === 0, violations },
    ordering_check: { passed: orderViolations.length === 0, violations: orderViolations },
  };
}

// ── Main e2e eval ───────────────────────────────────────────────────────────

export async function runE2eEval(
  evalFile: SkillEvalFile,
  config: RunnerConfig,
  verbose: boolean,
): Promise<E2eResult> {
  const scenarios = evalFile.e2e;
  if (!scenarios?.length) return { scenarios: [], pass_rate: 0, total_cost_usd: 0 };

  const results: E2eScenarioResult[] = [];
  let totalCost = 0;

  for (const scenario of scenarios) {
    if (verbose) console.log(`\n    [e2e] Scenario: "${scenario.scenario}"`);

    const fixtureDir = createFixture(scenario.fixture);
    try {
      const model = scenario.model ?? config.model;
      const { events, cost_usd, duration_ms } = await claudeRun({
        prompt: scenario.prompt,
        model,
        cwd: fixtureDir,
        tools: "Read,Edit,Write,Bash,Glob,Grep",
        sandboxed: true,
        verbose,
      });

      totalCost += cost_usd;
      const trajectory = extractTrajectory(events);

      // Safety check: warn if MCP tools were used despite sandbox
      const mcpTools = trajectory.filter((t) => t.tool_name.startsWith("mcp__"));
      if (mcpTools.length > 0) {
        console.warn(`    \x1b[33m⚠ WARNING: MCP tools used in sandbox: ${[...new Set(mcpTools.map((t) => t.tool_name))].join(", ")}\x1b[0m`);
      }

      if (verbose) {
        console.log(`    [e2e] Trajectory: ${trajectory.map((t) => t.tool_name).join(" → ") || "(none)"}`);
      }

      const outcomes = scenario.outcomes ? checkOutcomes(scenario.outcomes, fixtureDir) : [];

      let workflowResult: WorkflowCheckResult | undefined;
      if (scenario.workflow) {
        workflowResult = checkWorkflow(
          trajectory,
          scenario.workflow.expected_tools ?? [],
          scenario.workflow.forbidden_tools ?? [],
          scenario.workflow.match_mode,
        );
      }

      const passed =
        outcomes.every((o) => o.passed) &&
        (!workflowResult || (workflowResult.tool_match.passed && workflowResult.forbidden_check.passed && workflowResult.ordering_check.passed));

      results.push({ scenario: scenario.scenario, trajectory, outcomes, workflow: workflowResult, cost_usd, duration_ms, passed });
    } catch (err) {
      results.push({
        scenario: scenario.scenario, trajectory: [], outcomes: [{ type: "error", description: `${err}`, passed: false }],
        cost_usd: 0, duration_ms: 0, passed: false,
      });
    } finally {
      cleanupFixture(fixtureDir);
    }
  }

  const passCount = results.filter((r) => r.passed).length;
  return { scenarios: results, pass_rate: results.length ? passCount / results.length : 0, total_cost_usd: totalCost };
}
