import type { SkillEvalFile, TriggerResult, RunnerConfig } from "./types";
import { claudeRun } from "./claude-run";

export function computePrecisionRecallF1(
  tp: number, fp: number, fn: number,
): { precision: number; recall: number; f1: number } {
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1 };
}

function buildTriggerPrompt(description: string, query: string): string {
  return `Tu es un evaluateur de routing. On te donne la description d'un skill Claude Code et une requete utilisateur. Tu dois repondre UNIQUEMENT par "OUI" ou "NON" : est-ce que cette requete devrait declencher ce skill ?

Description du skill :
---
${description}
---

Requete utilisateur : "${query}"

Reponds OUI ou NON, rien d'autre.`;
}

export function parseTriggerVerdict(raw: string): boolean {
  const normalized = raw.trim().toUpperCase();
  if (normalized.startsWith("OUI")) return true;
  if (normalized.startsWith("NON")) return false;
  throw new Error(`Unexpected trigger verdict: "${raw.trim()}"`);
}

export async function runTriggerEval(
  evalFile: SkillEvalFile,
  targetContent: string,
  config: RunnerConfig,
  verbose: boolean,
): Promise<TriggerResult> {
  const trigger = evalFile.trigger;
  if (!trigger) {
    return {
      positive: { total: 0, passed: 0, rate: 0 },
      negative: { total: 0, passed: 0, rate: 0 },
      precision: 0, recall: 0, f1: 0,
    };
  }

  let tp = 0, fp = 0, fn = 0, tn = 0;
  const details: TriggerResult["details"] = [];

  // Positive queries — expect OUI
  for (const q of trigger.positive) {
    try {
      const prompt = buildTriggerPrompt(targetContent, q.query);
      const { result } = await claudeRun({ prompt, model: config.model, verbose, timeout_ms: 120_000 });
      if (verbose) console.log(`  [trigger+] "${q.query}" → ${result.trim()}`);
      const got = parseTriggerVerdict(result);
      if (got) tp++; else fn++;
      details.push({ query: q.query, expected: true, got });
    } catch (err) {
      fn++;
      details.push({ query: q.query, expected: true, got: false });
      console.warn(`  [trigger+] "${q.query}" → ERROR: ${err}`);
    }
  }

  // Negative queries — expect NON
  for (const q of trigger.negative) {
    try {
      const prompt = buildTriggerPrompt(targetContent, q.query);
      const { result } = await claudeRun({ prompt, model: config.model, verbose, timeout_ms: 120_000 });
      if (verbose) console.log(`  [trigger-] "${q.query}" → ${result.trim()}`);
      const got = parseTriggerVerdict(result);
      if (got) fp++; else tn++;
      details.push({ query: q.query, expected: false, got });
    } catch (err) {
      tn++;
      details.push({ query: q.query, expected: false, got: false });
      console.warn(`  [trigger-] "${q.query}" → ERROR (counted as NON): ${err}`);
    }
  }

  const { precision, recall, f1 } = computePrecisionRecallF1(tp, fp, fn);
  const posTotal = trigger.positive.length;
  const negTotal = trigger.negative.length;

  return {
    positive: { total: posTotal, passed: tp, rate: posTotal ? tp / posTotal : 0 },
    negative: { total: negTotal, passed: tn, rate: negTotal ? tn / negTotal : 0 },
    precision, recall, f1, details,
  };
}
