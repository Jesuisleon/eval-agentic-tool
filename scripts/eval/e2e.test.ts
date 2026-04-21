import { describe, it, expect } from "bun:test";
import { extractTrajectory, argsContain, checkWorkflow } from "./e2e";
import type { ClaudeEvent } from "./claude-run";
import type { TrajectoryStep, ExpectedTool } from "./types";

describe("extractTrajectory", () => {
  it("returns an empty array when events is empty", () => {
    expect(extractTrajectory([])).toEqual([]);
  });

  it("extracts a single tool_use from an assistant event", () => {
    const events: ClaudeEvent[] = [
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "Read", input: { file_path: "/tmp/x" } },
          ],
        },
      },
    ];
    expect(extractTrajectory(events)).toEqual([
      { tool_name: "Read", tool_args: { file_path: "/tmp/x" } },
    ]);
  });

  it("preserves ordering across multiple assistant events with multiple tool_uses", () => {
    const events: ClaudeEvent[] = [
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "Read", input: { file_path: "a.ts" } },
            { type: "tool_use", name: "Grep", input: { pattern: "foo" } },
          ],
        },
      },
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "Edit", input: { file_path: "a.ts" } },
          ],
        },
      },
    ];
    expect(extractTrajectory(events).map((s) => s.tool_name)).toEqual([
      "Read",
      "Grep",
      "Edit",
    ]);
  });

  it("ignores non-tool_use blocks (e.g. text) and non-assistant events (e.g. result)", () => {
    const events: ClaudeEvent[] = [
      { type: "system" },
      {
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "thinking..." },
            { type: "tool_use", name: "Bash", input: { command: "ls" } },
          ],
        },
      },
      { type: "result", result: "done" },
    ];
    expect(extractTrajectory(events)).toEqual([
      { tool_name: "Bash", tool_args: { command: "ls" } },
    ]);
  });

  it("defaults tool_args to an empty object when input is missing", () => {
    const events: ClaudeEvent[] = [
      {
        type: "assistant",
        message: {
          content: [{ type: "tool_use", name: "Glob" }],
        },
      },
    ];
    expect(extractTrajectory(events)).toEqual([
      { tool_name: "Glob", tool_args: {} },
    ]);
  });
});

describe("argsContain", () => {
  it("returns true when every expected key substring-matches the actual value", () => {
    expect(
      argsContain(
        { file_path: "/tmp/foo.ts", content: "hello world" },
        { file_path: "foo", content: "hello" },
      ),
    ).toBe(true);
  });

  it("returns false when a key is missing from actual (undefined coerces to empty string)", () => {
    expect(argsContain({ a: "x" }, { b: "x" })).toBe(false);
  });

  it("returns false when the expected substring is not found", () => {
    expect(argsContain({ file_path: "/tmp/foo.ts" }, { file_path: "bar" })).toBe(false);
  });

  it("returns true for an empty expected map (vacuous truth)", () => {
    expect(argsContain({ anything: "here" }, {})).toBe(true);
  });

  it("coerces non-string actual values to string before matching", () => {
    // String(42) includes "4"
    expect(argsContain({ count: 42 }, { count: "4" })).toBe(true);
  });
});

describe("checkWorkflow", () => {
  const traj = (...names: string[]): TrajectoryStep[] =>
    names.map((n) => ({ tool_name: n, tool_args: {} }));

  it("passes tool_match with reason 'No expected tools' when expected is empty", () => {
    const res = checkWorkflow(traj("Read"), [], [], "superset");
    expect(res.tool_match.passed).toBe(true);
    expect(res.tool_match.reason).toBe("No expected tools");
  });

  it("strict mode: passes only when trajectory equals expected in order and length", () => {
    const expected: ExpectedTool[] = [{ name: "Read" }, { name: "Edit" }];
    const ok = checkWorkflow(traj("Read", "Edit"), expected, [], "strict");
    expect(ok.tool_match.passed).toBe(true);

    const wrongOrder = checkWorkflow(traj("Edit", "Read"), expected, [], "strict");
    expect(wrongOrder.tool_match.passed).toBe(false);

    const extra = checkWorkflow(traj("Read", "Edit", "Bash"), expected, [], "strict");
    expect(extra.tool_match.passed).toBe(false);
  });

  it("unordered mode: passes when all expected tools are present regardless of order", () => {
    const expected: ExpectedTool[] = [{ name: "Read" }, { name: "Edit" }];
    const res = checkWorkflow(traj("Edit", "Bash", "Read"), expected, [], "unordered");
    expect(res.tool_match.passed).toBe(true);
  });

  it("unordered mode: fails with a 'Missing: ...' reason when an expected tool is absent", () => {
    const expected: ExpectedTool[] = [{ name: "Read" }, { name: "Edit" }];
    const res = checkWorkflow(traj("Read", "Bash"), expected, [], "unordered");
    expect(res.tool_match.passed).toBe(false);
    expect(res.tool_match.reason).toContain("Missing");
    expect(res.tool_match.reason).toContain("Edit");
  });

  it("subset mode: fails when the trajectory contains tools outside the allowed set", () => {
    const expected: ExpectedTool[] = [{ name: "Read" }];
    const res = checkWorkflow(traj("Read", "Bash"), expected, [], "subset");
    expect(res.tool_match.passed).toBe(false);
    expect(res.tool_match.reason).toContain("Unexpected");
    expect(res.tool_match.reason).toContain("Bash");
  });

  it("subset mode: passes when trajectory only uses allowed tools (even with repeats)", () => {
    const expected: ExpectedTool[] = [{ name: "Read" }];
    const res = checkWorkflow(traj("Read", "Read"), expected, [], "subset");
    expect(res.tool_match.passed).toBe(true);
  });

  it("superset mode: passes even with extra unrelated tools as long as expected are covered", () => {
    const expected: ExpectedTool[] = [{ name: "Read" }];
    const res = checkWorkflow(traj("Read", "Bash", "Grep"), expected, [], "superset");
    expect(res.tool_match.passed).toBe(true);
  });

  it("matches expected tools by args_contain when specified", () => {
    const expected: ExpectedTool[] = [
      { name: "Read", args_contain: { file_path: "foo.ts" } },
    ];
    const trajectory: TrajectoryStep[] = [
      { tool_name: "Read", tool_args: { file_path: "/tmp/other.ts" } },
      { tool_name: "Read", tool_args: { file_path: "/src/foo.ts" } },
    ];
    const res = checkWorkflow(trajectory, expected, [], "unordered");
    expect(res.tool_match.passed).toBe(true);
  });

  it("fails tool_match when no trajectory step satisfies the args_contain constraint", () => {
    const expected: ExpectedTool[] = [
      { name: "Read", args_contain: { file_path: "missing" } },
    ];
    const trajectory: TrajectoryStep[] = [
      { tool_name: "Read", tool_args: { file_path: "/tmp/other.ts" } },
    ];
    const res = checkWorkflow(trajectory, expected, [], "unordered");
    expect(res.tool_match.passed).toBe(false);
  });

  it("reports forbidden tool violations (deduplicated)", () => {
    const res = checkWorkflow(
      traj("Read", "Bash", "Bash"),
      [{ name: "Read" }],
      ["Bash"],
      "superset",
    );
    expect(res.forbidden_check.passed).toBe(false);
    expect(res.forbidden_check.violations).toEqual(["Bash"]);
  });

  it("reports no forbidden violations when the trajectory avoids them", () => {
    const res = checkWorkflow(traj("Read"), [{ name: "Read" }], ["Bash"], "superset");
    expect(res.forbidden_check.passed).toBe(true);
    expect(res.forbidden_check.violations).toEqual([]);
  });

  it("ordering_check passes when 'after' constraint is satisfied", () => {
    const expected: ExpectedTool[] = [
      { name: "Read" },
      { name: "Edit", after: "Read" },
    ];
    const res = checkWorkflow(traj("Read", "Edit"), expected, [], "unordered");
    expect(res.ordering_check.passed).toBe(true);
    expect(res.ordering_check.violations).toEqual([]);
  });

  it("ordering_check reports a violation when a tool appears before its 'after' dependency", () => {
    const expected: ExpectedTool[] = [
      { name: "Read" },
      { name: "Edit", after: "Read" },
    ];
    const res = checkWorkflow(traj("Edit", "Read"), expected, [], "unordered");
    expect(res.ordering_check.passed).toBe(false);
    expect(res.ordering_check.violations).toEqual(["Edit before Read"]);
  });
});
