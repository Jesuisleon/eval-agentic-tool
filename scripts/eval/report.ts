import { mkdirSync } from "node:fs";
import type { EvalReport, RunnerConfig } from "./types";

const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

function badge(passed: boolean): string {
  return passed ? `${GREEN}PASS${RESET}` : `${RED}FAIL${RESET}`;
}

function pct(n: number): string {
  return `${(n * 100).toFixed(0)}%`;
}

export function printReport(report: EvalReport, verbose: boolean): void {
  console.log(
    `\n${BOLD}━━━ ${report.name} (${report.type}) ━━━${RESET}`,
  );

  // Trigger results
  if (report.trigger) {
    const t = report.trigger;
    console.log(`\n  ${BOLD}Trigger Eval${RESET}`);

    if (t.details && verbose) {
      for (const d of t.details) {
        const ok = d.expected === d.got;
        console.log(`    ${badge(ok)} "${d.query}" ${DIM}(expected=${d.expected}, got=${d.got})${RESET}`);
      }
    }

    console.log(
      `    Positive: ${t.positive.passed}/${t.positive.total} ${DIM}(${pct(t.positive.rate)})${RESET}`,
    );
    console.log(
      `    Negative: ${t.negative.passed}/${t.negative.total} ${DIM}(${pct(t.negative.rate)})${RESET}`,
    );
    console.log(
      `    Precision: ${pct(t.precision)}  Recall: ${pct(t.recall)}  F1: ${pct(t.f1)}`,
    );
  }

  // E2E results
  if (report.e2e) {
    const e = report.e2e;
    console.log(`\n  ${BOLD}E2E Eval${RESET} ${DIM}(cost: $${e.total_cost_usd.toFixed(4)})${RESET}`);

    for (const s of e.scenarios) {
      console.log(`\n    ${badge(s.passed)} ${s.scenario} ${DIM}(${s.duration_ms}ms, $${s.cost_usd.toFixed(4)})${RESET}`);
      console.log(`      ${DIM}Trajectory: ${s.trajectory.map((t) => t.tool_name).join(" → ") || "(none)"}${RESET}`);

      for (const o of s.outcomes) {
        console.log(`      ${badge(o.passed)} [${o.type}] ${o.description}`);
        if (!o.passed && o.detail && verbose) {
          console.log(`        ${DIM}→ ${o.detail}${RESET}`);
        }
      }

      if (s.workflow) {
        const w = s.workflow;
        if (!w.tool_match.passed) console.log(`      ${badge(false)} Tools: ${w.tool_match.reason}`);
        if (!w.forbidden_check.passed) console.log(`      ${badge(false)} Forbidden: ${w.forbidden_check.violations.join(", ")}`);
        if (!w.ordering_check.passed) {
          for (const v of w.ordering_check.violations) console.log(`      ${badge(false)} Order: ${v}`);
        }
        if (w.tool_match.passed && w.forbidden_check.passed && w.ordering_check.passed) {
          console.log(`      ${badge(true)} Workflow checks passed`);
        }
      }
    }

    console.log(`\n    ${DIM}Pass rate: ${pct(e.pass_rate)}${RESET}`);
  }

  // Hook results
  if (report.hook) {
    const h = report.hook;
    console.log(`\n  ${BOLD}Hook Eval${RESET}`);

    for (const c of h.cases) {
      console.log(`    ${badge(c.passed)} ${c.scenario}`);
      if (!c.passed && c.failure_reason) {
        console.log(`      ${DIM}→ ${c.failure_reason}${RESET}`);
      }
    }
    console.log(`    ${DIM}Pass rate: ${pct(h.pass_rate)}${RESET}`);
  }

  console.log(`\n  ${DIM}Duration: ${report.duration_ms}ms${RESET}`);
}

export function printSummary(reports: EvalReport[]): boolean {
  console.log(`\n${BOLD}═══ Summary ═══${RESET}\n`);

  let totalPassed = 0;
  let totalFailed = 0;

  for (const r of reports) {
    const hasTriggerFail =
      r.trigger && (r.trigger.positive.rate < 1 || r.trigger.negative.rate < 1);
    const hasE2eFail = r.e2e && r.e2e.pass_rate < 1;
    const hasHookFail = r.hook && r.hook.pass_rate < 1;
    const failed = hasTriggerFail || hasE2eFail || hasHookFail;

    console.log(`  ${badge(!failed)} ${r.name}`);

    if (failed) totalFailed++;
    else totalPassed++;
  }

  const totalCost = reports.reduce((s, r) => s + (r.e2e?.total_cost_usd ?? 0), 0);
  console.log(
    `\n  ${GREEN}${totalPassed} passed${RESET}, ${totalFailed > 0 ? RED : ""}${totalFailed} failed${RESET}`,
  );
  if (totalCost > 0) {
    console.log(`  ${DIM}Total e2e cost: $${totalCost.toFixed(4)}${RESET}`);
  }

  return totalFailed > 0;
}

export async function writeResultJson(
  report: EvalReport,
  config: RunnerConfig,
): Promise<void> {
  mkdirSync(config.resultsDir, { recursive: true });

  const ts = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .slice(0, 19);
  const filename = `${ts}_${report.name}.json`;
  const path = `${config.resultsDir}/${filename}`;

  await Bun.write(path, JSON.stringify(report, null, 2));
  console.log(`  ${DIM}Results: ${path}${RESET}`);
}
