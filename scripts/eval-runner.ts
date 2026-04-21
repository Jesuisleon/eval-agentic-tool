#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import type { CliArgs, EvalReport } from "./eval/types";
import { loadConfig } from "./eval/config";
import { loadAll } from "./eval/loader";
import { runTriggerEval } from "./eval/trigger";
import { runE2eEval } from "./eval/e2e";
import { runHookEval } from "./eval/hooks";
import { runInit } from "./eval/init";
import { printReport, printSummary, writeResultJson } from "./eval/report";

function printHelp(): void {
  console.log(`\x1b[1meval-runner\x1b[0m — Calibration des skills, commands et hooks Claude Code

\x1b[4mUsage:\x1b[0m
  eval-runner [name] [options]
  eval-runner init [options]

\x1b[4mCommands:\x1b[0m
  init                  Scanne le projet et genere les .eval.yaml

\x1b[4mOptions:\x1b[0m
  --axis <trigger|e2e>  Axe d'evaluation (defaut: tous)
  --verbose             Affiche trajectoires et details
  --cwd <path>          Dossier du projet a evaluer (defaut: .)
  --help                Affiche cette aide

\x1b[4mExemples:\x1b[0m
  eval-runner init                    # Genere les evals pour le projet courant
  eval-runner init --cwd ~/mon-projet # Genere pour un autre projet
  eval-runner                         # Tous les evals du projet courant
  eval-runner ts-fixer --verbose      # Un eval specifique
  eval-runner --axis trigger          # Trigger seulement

\x1b[4mEnvironment:\x1b[0m
  EVAL_MODEL=opus              Modele par defaut (haiku, sonnet, opus)
  CLAUDE_BIN=/path/claude      Chemin vers le binaire claude (defaut: claude)
  EVAL_EVALS_DIR=~/.claude/evals  Dossier des evals (defaut: ./_evals)
`);
}

function parseCliArgs(): CliArgs {
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      axis: { type: "string" },
      verbose: { type: "boolean", default: false },
      cwd: { type: "string" },
      help: { type: "boolean", default: false },
    },
    allowPositionals: true,
  });

  if (values.help) {
    printHelp();
    process.exit(0);
  }

  const axis = values.axis as string | undefined;
  if (axis && axis !== "trigger" && axis !== "e2e") {
    console.error(`Invalid --axis value: "${axis}". Must be "trigger" or "e2e".`);
    process.exit(2);
  }

  return {
    name: positionals[0],
    axis: axis as CliArgs["axis"],
    verbose: values.verbose as boolean,
    cwd: values.cwd as string | undefined,
  };
}

async function main(): Promise<void> {
  const args = parseCliArgs();
  const config = loadConfig(args.cwd);

  // Handle `init` subcommand
  if (args.name === "init") {
    await runInit(config, config.projectDir, args.verbose);
    return;
  }

  const startTime = performance.now();

  console.log(`\x1b[1mEval Runner\x1b[0m — model: ${config.model}`);
  if (args.name) console.log(`Filter: ${args.name}`);
  if (args.axis) console.log(`Axis: ${args.axis}`);

  const items = await loadAll(args.name, config);

  if (items.length === 0) {
    const dir = config.evalsDir;
    console.error(`No eval files found in ${dir}/`);
    console.error(`Create a .eval.yaml file in ${dir}/skills/, ${dir}/commands/, or ${dir}/hooks/`);
    process.exit(1);
  }

  const reports: EvalReport[] = [];

  for (const item of items) {
    const itemStart = performance.now();
    const report: EvalReport = {
      name: item.file.name,
      type: item.file.type,
      timestamp: new Date().toISOString(),
      config: { model: config.model },
      duration_ms: 0,
    };

    const { file } = item;
    if (file.type === "hook") {
      report.hook = await runHookEval(file, config, args.verbose);
    } else {
      const runBoth = !args.axis;

      if (runBoth || args.axis === "trigger") {
        if (file.trigger) {
          report.trigger = await runTriggerEval(
            file,
            item.targetContent,
            config,
            args.verbose,
          );
        }
      }

      if (runBoth || args.axis === "e2e") {
        if (file.e2e) {
          report.e2e = await runE2eEval(file, config, args.verbose);
        }
      }
    }

    report.duration_ms = Math.round(performance.now() - itemStart);

    printReport(report, args.verbose);
    await writeResultJson(report, config);
    reports.push(report);
  }

  const anyFailed = printSummary(reports);
  const totalDuration = Math.round(performance.now() - startTime);
  console.log(`\x1b[2mTotal: ${totalDuration}ms\x1b[0m\n`);

  process.exit(anyFailed ? 1 : 0);
}

await main();
