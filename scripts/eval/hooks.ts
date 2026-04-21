import { resolve } from "node:path";
import { existsSync } from "node:fs";
import type { HookEvalFile, HookCaseResult, HookResult, RunnerConfig } from "./types";

async function runHookCase(
  hookCase: HookEvalFile["cases"][number],
  targetPath: string,
  projectDir: string,
  verbose: boolean,
): Promise<HookCaseResult> {
  const absTarget = resolve(projectDir, targetPath);
  if (!existsSync(absTarget)) {
    return {
      scenario: hookCase.scenario,
      passed: false,
      has_context: false,
      context: null,
      failure_reason: `Hook script not found: ${absTarget}`,
    };
  }

  const mockJson = JSON.stringify(hookCase.input);

  try {
    const proc = Bun.spawn(["bash", absTarget], {
      stdin: new Response(mockJson),
      stdout: "pipe",
      stderr: "pipe",
    });

    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; proc.kill(); }, 10_000);

    const stdout = await new Response(proc.stdout).text();
    const stderr = await new Response(proc.stderr).text();
    await proc.exited;
    clearTimeout(timeout);

    if (timedOut) {
      return {
        scenario: hookCase.scenario,
        passed: false,
        has_context: false,
        context: null,
        failure_reason: "Hook timed out after 10s",
      };
    }

    if (verbose) {
      console.log(`  [hook] "${hookCase.scenario}" stdout: ${stdout.trim()}`);
      if (stderr) console.log(`  [hook] stderr: ${stderr.trim()}`);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      return {
        scenario: hookCase.scenario,
        passed: false,
        has_context: false,
        context: null,
        failure_reason: `Hook stdout is not valid JSON: "${stdout.trim()}"`,
      };
    }

    const hasContext = "additionalContext" in parsed && typeof parsed.additionalContext === "string";
    const contextText = hasContext ? (parsed.additionalContext as string) : null;

    const passedHasContext = hasContext === hookCase.expect.has_context;
    const passedContains =
      !hookCase.expect.context_contains ||
      (contextText?.includes(hookCase.expect.context_contains) ?? false);

    const passed = passedHasContext && passedContains;

    return {
      scenario: hookCase.scenario,
      passed,
      has_context: hasContext,
      context: contextText,
      failure_reason: passed
        ? undefined
        : !passedHasContext
          ? `Expected has_context=${hookCase.expect.has_context}, got ${hasContext}`
          : `Context does not contain "${hookCase.expect.context_contains}"`,
    };
  } catch (err) {
    return {
      scenario: hookCase.scenario,
      passed: false,
      has_context: false,
      context: null,
      failure_reason: `Hook execution failed: ${err}`,
    };
  }
}

export async function runHookEval(
  evalFile: HookEvalFile,
  config: RunnerConfig,
  verbose: boolean,
): Promise<HookResult> {
  const results: HookCaseResult[] = [];

  for (const hookCase of evalFile.cases) {
    results.push(await runHookCase(hookCase, evalFile.target, config.projectDir, verbose));
  }

  const passed = results.filter((r) => r.passed).length;
  return {
    cases: results,
    pass_rate: results.length ? passed / results.length : 0,
  };
}
