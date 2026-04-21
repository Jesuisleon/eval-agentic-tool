import { resolve, basename, relative } from "node:path";
import { mkdirSync, existsSync } from "node:fs";
import { z } from "zod";
import { stringify as toYaml } from "yaml";
import { claudeRun } from "./claude-run";
import { TriggerSectionSchema, HookCaseSchema, E2eOutcomeSchema } from "./types";
import type { RunnerConfig } from "./types";

const HookGenSchema = z.object({
  cases: z.array(HookCaseSchema),
});

const SkillGenSchema = z.object({
  trigger: TriggerSectionSchema.optional(),
  e2e: z.array(z.object({
    scenario: z.string(),
    fixture: z.record(z.string()),
    prompt: z.string(),
    outcomes: z.array(E2eOutcomeSchema).optional(),
  })).optional(),
});

type DiscoveredItem = {
  name: string;
  type: "skill" | "command" | "hook";
  targetPath: string;
  content: string;
};

async function discoverItems(projectDir: string): Promise<DiscoveredItem[]> {
  const items: DiscoveredItem[] = [];

  const scanDirs: Array<{ dir: string; type: "skill" | "command" | "hook"; glob: string }> = [
    { dir: ".claude/skills", type: "skill", glob: "**/SKILL.md" },
    { dir: ".claude/commands", type: "command", glob: "**/*.md" },
    { dir: ".claude/hooks", type: "hook", glob: "**/*.sh" },
  ];

  for (const { dir, type, glob: pattern } of scanDirs) {
    const absDir = resolve(projectDir, dir);
    if (!existsSync(absDir)) continue;

    const g = new Bun.Glob(pattern);
    for await (const path of g.scan({ cwd: absDir, onlyFiles: true })) {
      const absPath = resolve(absDir, path);
      const content = await Bun.file(absPath).text();
      const targetPath = relative(projectDir, absPath);

      let name: string;
      if (type === "skill") {
        name = basename(resolve(absPath, ".."));
      } else {
        name = basename(path, ".md").replace(/\.sh$/, "");
      }

      items.push({ name, type, targetPath, content });
    }
  }

  return items;
}

function buildGeneratePrompt(item: DiscoveredItem): string {
  if (item.type === "hook") {
    return `Tu es un generateur d'evals pour hooks Claude Code. Analyse ce script hook et genere des test cases au format JSON.

Contenu du hook "${item.name}" :
---
${item.content}
---

Genere un JSON avec cette structure exacte (pas de markdown, juste le JSON brut) :
{
  "cases": [
    {
      "scenario": "description du cas",
      "input": { "tool_result": { "exit_code": 0, "stdout": "...", "stderr": "" } },
      "expect": { "has_context": true, "context_contains": "mot_cle" }
    }
  ]
}

Genere 8-15 cas : des cas ou le hook doit reagir (has_context: true) et des cas ou il ne doit pas (has_context: false). Equilibre environ 50/50. Couvre des scenarios varies et realistes. Sois realiste dans les stdout/stderr.

IMPORTANT: Reponds UNIQUEMENT avec le JSON brut. Pas de texte avant ou apres. Pas de markdown.`;
  }

  return `Tu es un generateur d'evals pour skills/commands Claude Code. Analyse cette description et genere des test cases au format JSON.

Description du ${item.type} "${item.name}" :
---
${item.content}
---

Genere un JSON avec cette structure exacte (pas de markdown, juste le JSON brut) :
{
  "trigger": {
    "positive": [
      { "query": "requete qui doit declencher ce skill", "note": "pourquoi" }
    ],
    "negative": [
      { "query": "requete qui ne doit PAS declencher ce skill", "note": "pourquoi pas" }
    ]
  },
  "e2e": [
    {
      "scenario": "description du scenario",
      "fixture": { "src/example.ts": "contenu du fichier de test" },
      "prompt": "ce qu'on demande a Claude Code",
      "outcomes": [
        { "type": "file-contains", "file": "src/example.ts", "value": "texte attendu" }
      ]
    }
  ]
}

Regles :
- 10-15 queries positives, 10-15 queries negatives. Couvre les cas evidents ET les cas limites (edge cases, skills voisins)
- 3-6 scenarios e2e avec des fixtures minimalistes et realistes. Chaque scenario doit couvrir un aspect different du skill. Si le skill a plusieurs domaines/modes, chaque domaine doit avoir au moins 1 scenario
- Les outcomes doivent etre deterministes et ROBUSTES. Verifier le RESULTAT, pas la FORME
- Chaque scenario doit avoir 4-8 outcomes qui verifient des aspects differents du resultat
- Les fixtures doivent contenir du code avec des problemes que le skill est cense resoudre

REGLES DE ROBUSTESSE (TRES IMPORTANT) :
- JAMAIS file-exists avec un chemin exact pour un NOUVEAU fichier (Claude peut choisir un chemin different). Utiliser bash-succeeds avec find : { "type": "bash-succeeds", "command": "find . -name '*.sh' -path '*backup*' | grep -q ." }
- JAMAIS file-contains avec un import exact (l'ordre et le style varient). Utiliser file-matches avec regex
- TOUJOURS preferer file-matches avec regex pour verifier le CONTENU plutot que la forme exacte
- Pour verifier qu'un fichier a ete cree : utiliser bash-succeeds avec find/ls/test
- Pour verifier du contenu dans un fichier dont le chemin est incertain : utiliser bash-output-contains avec find + cat : { "type": "bash-output-contains", "command": "find . -name 'backup*.sh' -exec cat {} +", "value": "pg_dump" }
- Pour verifier la MODIFICATION d'un fichier existant dans la fixture : file-contains/file-not-contains/file-matches sont OK car le chemin est connu
- Types d'outcomes et leurs champs EXACTS :
  * { "type": "file-contains", "file": "path", "value": "substring" }
  * { "type": "file-not-contains", "file": "path", "value": "substring" }
  * { "type": "file-matches", "file": "path", "pattern": "regex" }  ← le champ s'appelle "pattern", PAS "regex" ou "value"
  * { "type": "file-exists", "file": "path" }
  * { "type": "file-not-exists", "file": "path" }
  * { "type": "bash-succeeds", "command": "shell command" }  ← le champ s'appelle "command", PAS "value"
  * { "type": "bash-fails", "command": "shell command" }
  * { "type": "bash-output-contains", "command": "shell command", "value": "substring" }

IMPORTANT: Reponds UNIQUEMENT avec le JSON brut. Pas de texte avant ou apres. Pas de markdown.`;
}

function parseJsonResponse(raw: string): unknown {
  // Try direct parse first
  try { return JSON.parse(raw.trim()); } catch {}

  // Strip markdown code fences
  const fenced = raw.replace(/^```(?:json)?\n?/m, "").replace(/\n?```$/m, "").trim();
  try { return JSON.parse(fenced); } catch {}

  // Extract first JSON object from the response
  const match = raw.match(/\{[\s\S]*\}/);
  if (match) return JSON.parse(match[0]);

  throw new Error(`Could not parse JSON from response: ${raw.slice(0, 200)}`);
}

function validateAndBuildYaml(item: DiscoveredItem, raw: unknown): string {
  if (item.type === "hook") {
    const parsed = HookGenSchema.parse(raw);
    return toYaml({
      name: item.name,
      type: "hook",
      target: item.targetPath,
      cases: parsed.cases,
    }, { lineWidth: 120 });
  }

  const parsed = SkillGenSchema.parse(raw);
  const obj: Record<string, unknown> = {
    name: item.name,
    type: item.type,
    target: item.targetPath,
  };

  if (parsed.trigger) obj.trigger = parsed.trigger;
  if (parsed.e2e) {
    obj.e2e = parsed.e2e.map((s) => ({
      ...s,
      workflow: {
        match_mode: "superset",
        expected_tools: [{ name: "Read" }],
      },
    }));
  }

  return toYaml(obj, { lineWidth: 120 });
}

export async function runInit(
  config: RunnerConfig,
  projectDir: string,
  verbose: boolean,
): Promise<void> {
  console.log(`\x1b[1meval-runner init\x1b[0m — Scanning ${projectDir}\n`);

  const items = await discoverItems(projectDir);

  if (items.length === 0) {
    console.error("No skills, commands, or hooks found in .claude/");
    console.error("Expected: .claude/skills/*/SKILL.md, .claude/commands/*.md, .claude/hooks/*.sh");
    process.exit(1);
  }

  console.log(`Found ${items.length} item(s):\n`);
  for (const item of items) {
    console.log(`  ${item.type.padEnd(8)} ${item.name} (${item.targetPath})`);
  }
  console.log();

  let created = 0;
  let skipped = 0;

  for (const item of items) {
    const subDir = item.type === "hook" ? "hooks" : item.type === "skill" ? "skills" : "commands";
    const outDir = resolve(config.evalsDir, subDir);
    const outPath = resolve(outDir, `${item.name}.eval.yaml`);

    if (existsSync(outPath)) {
      console.log(`  \x1b[33mSKIP\x1b[0m ${item.name} — ${relative(projectDir, outPath)} exists`);
      skipped++;
      continue;
    }

    console.log(`  \x1b[36mGEN\x1b[0m  ${item.name} — generating test cases...`);

    try {
      const prompt = buildGeneratePrompt(item);
      const { result } = await claudeRun({
        prompt,
        model: config.model,
        verbose,
      });

      const generated = parseJsonResponse(result);
      const yaml = validateAndBuildYaml(item, generated);

      mkdirSync(outDir, { recursive: true });
      await Bun.write(outPath, yaml);

      console.log(`  \x1b[32mDONE\x1b[0m ${item.name} → ${relative(projectDir, outPath)}`);
      created++;
    } catch (err) {
      console.error(`  \x1b[31mFAIL\x1b[0m ${item.name} — ${err}`);
    }
  }

  console.log(`\n\x1b[1mResult:\x1b[0m ${created} created, ${skipped} skipped`);
  if (created > 0) {
    console.log(`\nNext: eval-runner --verbose`);
  }
}
