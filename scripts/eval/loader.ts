import { resolve, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { parse as parseYaml } from "yaml";
import { ZodError } from "zod";
import { EvalFileSchema, type EvalFile, type RunnerConfig } from "./types";

export async function discoverEvalFiles(evalsDir: string): Promise<string[]> {
  const glob = new Bun.Glob("**/*.eval.yaml");
  const paths: string[] = [];
  for await (const path of glob.scan({ cwd: evalsDir, onlyFiles: true })) {
    paths.push(resolve(evalsDir, path));
  }
  return paths.sort();
}

export async function loadEvalFile(filePath: string): Promise<EvalFile> {
  const text = await Bun.file(filePath).text();
  const raw = parseYaml(text);
  return EvalFileSchema.parse(raw);
}

export async function readTargetContent(
  targetPath: string,
  projectRoot: string,
): Promise<string> {
  // Support ~ paths and absolute paths
  const expanded = targetPath.startsWith("~")
    ? targetPath.replace(/^~/, homedir())
    : targetPath;
  const abs = isAbsolute(expanded) ? expanded : resolve(projectRoot, expanded);
  const file = Bun.file(abs);
  if (!(await file.exists())) {
    throw new Error(`Target file not found: ${abs}`);
  }
  return file.text();
}

export function formatZodError(err: ZodError, filePath: string): string {
  const issues = err.issues
    .map((i) => `  ${i.path.join(".")}: ${i.message}`)
    .join("\n");
  return `Validation error in ${filePath}:\n${issues}`;
}

export async function loadAll(
  filter: string | undefined,
  config: RunnerConfig,
): Promise<Array<{ file: EvalFile; targetContent: string; filePath: string }>> {
  const paths = await discoverEvalFiles(config.evalsDir);
  const results: Array<{
    file: EvalFile;
    targetContent: string;
    filePath: string;
  }> = [];

  for (const filePath of paths) {
    let file: EvalFile;
    try {
      file = await loadEvalFile(filePath);
    } catch (err) {
      if (err instanceof ZodError) {
        console.error(formatZodError(err, filePath));
      } else {
        console.error(`Failed to load ${filePath}: ${err}`);
      }
      continue;
    }

    if (filter && file.name !== filter) continue;

    let targetContent = "";
    if (file.type !== "hook") {
      try {
        targetContent = await readTargetContent(file.target, config.projectDir);
      } catch (err) {
        console.error(`${file.name}: ${err}`);
        continue;
      }
    }

    results.push({ file, targetContent, filePath });
  }

  return results;
}
