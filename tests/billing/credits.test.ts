import { describe, expect, it } from "vitest";
import {
  calculateCredits,
  calculateModelCostPicoUsd,
} from "@/lib/billing/credits";

describe("credit calculation", () => {
  it("uses the default paid-plan multiplier", () => {
    const result = calculateCredits({
      models: [
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 45_125,
          outputTokens: 788,
        },
      ],
    });

    expect(result.modelCostNanoUsd).toBe(6_538_140);
    expect(result.credits).toBe(46);
    expect(result.creditMultiplier).toBe(7);
  });

  it("rounds once after summing every model step", () => {
    const result = calculateCredits({
      models: [
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 3_000,
          outputTokens: 0,
        },
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 3_000,
          outputTokens: 0,
        },
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 3_000,
          outputTokens: 0,
        },
      ],
    });

    // Each step costs $0.00042, but the whole task costs $0.00126.
    expect(result.credits).toBe(9);
  });

  it("uses cached-input rates without double-counting cached tokens", () => {
    const cost = calculateModelCostPicoUsd({
      modelId: "deepseek/deepseek-v4-flash-0731",
      inputTokens: 1_000,
      cacheReadTokens: 400,
      outputTokens: 100,
    });

    // 600 regular × 140,000 + 400 cached × 28,000 + 100 output × 280,000
    expect(cost).toBe(BigInt(123_200_000));
  });

  it("adds actual metered tool cost before rounding", () => {
    const result = calculateCredits({
      models: [
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 1_000,
          outputTokens: 0,
        },
      ],
      toolCostNanoUsd: 1_000_000,
    });

    expect(result.credits).toBe(8);
  });

  it("applies the explicit multiplier after actual cost", () => {
    const result = calculateCredits({
      models: [
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 45_125,
          outputTokens: 788,
        },
      ],
      creditMultiplier: 2,
    });

    expect(result.credits).toBe(14);
  });

  it("supports the free-plan multiplier", () => {
    const result = calculateCredits({
      models: [
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 45_125,
          outputTokens: 788,
        },
      ],
      creditMultiplier: 8.5,
    });

    expect(result.credits).toBe(56);
    expect(result.creditMultiplier).toBe(8.5);
  });

  it("charges a minimum of one credit for a successful billable task", () => {
    const result = calculateCredits({
      models: [
        {
          modelId: "deepseek/deepseek-v4-flash-0731",
          inputTokens: 0,
          outputTokens: 0,
        },
      ],
    });

    expect(result.credits).toBe(1);
  });
});
