import { resolve } from "node:path";
import type { RunnerConfig } from "./types";

export function loadConfig(cwd?: string): RunnerConfig {
  const projectDir = resolve(cwd ?? process.cwd());
  const evalsDir = process.env.EVAL_EVALS_DIR
    ? resolve(process.env.EVAL_EVALS_DIR.replace(/^~/, process.env.HOME ?? ""))
    : resolve(projectDir, "_evals");
  return {
    model: process.env.EVAL_MODEL ?? "opus",
    projectDir,
    evalsDir,
    resultsDir: resolve(evalsDir, "results"),
  };
}
