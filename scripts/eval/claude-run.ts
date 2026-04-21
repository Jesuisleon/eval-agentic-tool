let _cachedClaudeBin: string | null = null;

async function findClaudeBin(): Promise<string> {
  if (_cachedClaudeBin) return _cachedClaudeBin;

  const candidates = [
    "claude",
    `${process.env.HOME}/.local/bin/claude`,
    `${process.env.HOME}/.claude/bin/claude`,
  ];

  for (const bin of candidates) {
    try {
      const proc = Bun.spawn([bin, "auth", "status"], { stdout: "pipe", stderr: "pipe" });
      const stdout = await new Response(proc.stdout).text();
      await proc.exited;
      if (proc.exitCode === 0 && stdout.includes('"loggedIn": true')) {
        _cachedClaudeBin = bin;
        return bin;
      }
    } catch { /* not found or not executable */ }
  }

  _cachedClaudeBin = "claude";
  return "claude";
}

/**
 * Runs Claude Code via `claude -p` and returns the result.
 * Used by both trigger eval (simple text prompt) and e2e eval (with tools).
 */
export async function claudeRun(opts: {
  prompt: string;
  model: string;
  cwd?: string;
  tools?: string;
  sandboxed?: boolean;
  verbose?: boolean;
  timeout_ms?: number;
}): Promise<{
  result: string;
  events: ClaudeEvent[];
  cost_usd: number;
  duration_ms: number;
}> {
  const claudeBin = process.env.CLAUDE_BIN ?? await findClaudeBin();
  const args = [
    claudeBin,
    "-p", opts.prompt,
    "--output-format", "stream-json",
    "--model", opts.model,
    "--no-session-persistence",
  ];

  if (opts.tools) args.push("--tools", opts.tools);

  // Sandbox mode: disable MCP servers, hooks, CLAUDE.md, plugins
  // Prevents evals from accessing real infrastructure (SSH, databases, etc.)
  if (opts.sandboxed) {
    args.push("--strict-mcp-config", "{}");
    args.push("--disallowed-tools", "mcp__*");
    if (opts.cwd) args.push("--add-dir", opts.cwd);
  }

  // Always bypass permissions for automated eval
  args.push("--permission-mode", "bypassPermissions");

  if (opts.verbose) console.log(`    [claude] ${args.join(" ").slice(0, 120)}...`);

  const timeoutMs = opts.timeout_ms ?? 300_000; // 5 min default
  const proc = Bun.spawn(args, {
    stdout: "pipe",
    stderr: "pipe",
    cwd: opts.cwd,
  });

  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; proc.kill(); }, timeoutMs);

  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  await proc.exited;
  clearTimeout(timer);

  if (timedOut) {
    throw new Error(`claude timed out after ${timeoutMs / 1000}s`);
  }

  if (proc.exitCode !== 0 && !stdout.trim()) {
    throw new Error(`claude exited ${proc.exitCode}: ${stderr.trim() || "(no output)"}`);
  }

  // Parse stream-json output
  let events: ClaudeEvent[];
  try {
    events = JSON.parse(stdout);
    if (!Array.isArray(events)) events = [events];
  } catch {
    events = stdout
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean) as ClaudeEvent[];
  }

  let result = "";
  let costUsd = 0;
  let durationMs = 0;

  for (const event of events) {
    if (event.type === "result") {
      result = event.result ?? "";
      costUsd = event.total_cost_usd ?? 0;
      durationMs = event.duration_ms ?? 0;
    }
  }

  return { result, events, cost_usd: costUsd, duration_ms: durationMs };
}

export type ClaudeEvent = {
  type: string;
  subtype?: string;
  message?: {
    content: Array<{
      type: string;
      name?: string;
      input?: Record<string, unknown>;
      text?: string;
    }>;
  };
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
};
