import { describe, it, expect } from "bun:test";
import { computePrecisionRecallF1, parseTriggerVerdict } from "./trigger";

describe("computePrecisionRecallF1", () => {
  it("returns all zeros when there are no observations (tp=fp=fn=0)", () => {
    const { precision, recall, f1 } = computePrecisionRecallF1(0, 0, 0);
    expect(precision).toBe(0);
    expect(recall).toBe(0);
    expect(f1).toBe(0);
  });

  it("computes precision=1, recall=1, f1=1 for a perfect classifier (no fp, no fn)", () => {
    const { precision, recall, f1 } = computePrecisionRecallF1(10, 0, 0);
    expect(precision).toBeCloseTo(1, 5);
    expect(recall).toBeCloseTo(1, 5);
    expect(f1).toBeCloseTo(1, 5);
  });

  it("computes precision correctly when there are false positives but no false negatives", () => {
    // tp=4, fp=1 -> precision=0.8, recall=1, f1=2*0.8*1/(0.8+1)=0.8888...
    const { precision, recall, f1 } = computePrecisionRecallF1(4, 1, 0);
    expect(precision).toBeCloseTo(0.8, 5);
    expect(recall).toBeCloseTo(1, 5);
    expect(f1).toBeCloseTo(8 / 9, 5);
  });

  it("computes recall correctly when there are false negatives but no false positives", () => {
    // tp=3, fp=0, fn=1 -> precision=1, recall=0.75, f1=2*1*0.75/1.75=0.857142...
    const { precision, recall, f1 } = computePrecisionRecallF1(3, 0, 1);
    expect(precision).toBeCloseTo(1, 5);
    expect(recall).toBeCloseTo(0.75, 5);
    expect(f1).toBeCloseTo(6 / 7, 5);
  });

  it("returns f1=0 when tp=0 even with positives/negatives present (precision+recall=0)", () => {
    const { precision, recall, f1 } = computePrecisionRecallF1(0, 5, 5);
    expect(precision).toBe(0);
    expect(recall).toBe(0);
    expect(f1).toBe(0);
  });

  it("computes balanced f1 from moderate errors on both sides", () => {
    // tp=2, fp=2, fn=2 -> precision=0.5, recall=0.5, f1=0.5
    const { precision, recall, f1 } = computePrecisionRecallF1(2, 2, 2);
    expect(precision).toBeCloseTo(0.5, 5);
    expect(recall).toBeCloseTo(0.5, 5);
    expect(f1).toBeCloseTo(0.5, 5);
  });
});

describe("parseTriggerVerdict", () => {
  it("parses 'OUI' as true", () => {
    expect(parseTriggerVerdict("OUI")).toBe(true);
  });

  it("parses 'NON' as false", () => {
    expect(parseTriggerVerdict("NON")).toBe(false);
  });

  it("is case-insensitive (lowercase 'oui' is accepted)", () => {
    expect(parseTriggerVerdict("oui")).toBe(true);
    expect(parseTriggerVerdict("non")).toBe(false);
  });

  it("trims surrounding whitespace before parsing", () => {
    expect(parseTriggerVerdict("  OUI  \n")).toBe(true);
    expect(parseTriggerVerdict("\tNON\n")).toBe(false);
  });

  it("accepts verdicts with trailing text (startsWith match)", () => {
    expect(parseTriggerVerdict("OUI, clairement")).toBe(true);
    expect(parseTriggerVerdict("NON car ...")).toBe(false);
  });

  it("throws on unrecognized verdict", () => {
    expect(() => parseTriggerVerdict("maybe")).toThrow(/Unexpected trigger verdict/);
  });

  it("throws on empty string", () => {
    expect(() => parseTriggerVerdict("")).toThrow(/Unexpected trigger verdict/);
  });
});
