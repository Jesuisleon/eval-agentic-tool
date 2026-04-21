import { describe, it, expect } from "bun:test";
import { z, ZodError } from "zod";
import { formatZodError } from "./loader";

describe("formatZodError", () => {
  it("formats each issue as '  path: message' under a 'Validation error in <file>:' header", () => {
    const schema = z.object({
      name: z.string(),
      count: z.number(),
    });

    let err: ZodError;
    try {
      schema.parse({ name: 42, count: "nope" });
      throw new Error("schema should have failed");
    } catch (e) {
      if (!(e instanceof ZodError)) throw e;
      err = e;
    }

    const formatted = formatZodError(err, "/path/to/file.yaml");
    expect(formatted.startsWith("Validation error in /path/to/file.yaml:\n")).toBe(true);
    // Each issue line is "  <path>: <message>"
    expect(formatted).toContain("  name: ");
    expect(formatted).toContain("  count: ");
    // Number of issue lines equals number of zod issues
    const issueLines = formatted.split("\n").slice(1);
    expect(issueLines.length).toBe(err.issues.length);
    // Each issue line starts with two spaces
    for (const line of issueLines) {
      expect(line.startsWith("  ")).toBe(true);
    }
  });

  it("renders nested paths using dot notation", () => {
    const schema = z.object({
      config: z.object({
        port: z.number(),
      }),
    });

    let err: ZodError;
    try {
      schema.parse({ config: { port: "not-a-number" } });
      throw new Error("schema should have failed");
    } catch (e) {
      if (!(e instanceof ZodError)) throw e;
      err = e;
    }

    const formatted = formatZodError(err, "cfg.yaml");
    expect(formatted).toContain("config.port:");
  });
});
