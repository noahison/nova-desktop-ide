import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { formatUsd, parseBudget } from "./budget";
import { errorText } from "./errors";

describe("budget snapshot", () => {
  it("rejects anything that is not a status object", () => {
    for (const body of [null, [], "x", {}, { monthlyEstimatedUsd: -1, monthlyLimitUsd: 5 }, { monthlyEstimatedUsd: Number.NaN, monthlyLimitUsd: 5 }]) {
      expect(parseBudget(body)).toBeNull();
    }
  });

  it("computes the level from usage when the backend sends none", () => {
    expect(parseBudget({ monthlyEstimatedUsd: 1, monthlyLimitUsd: 5, dailyEstimatedUsd: 0 })).toMatchObject({ level: "ok", dailyLimitUsd: null, dailyBound: false });
    expect(parseBudget({ monthlyEstimatedUsd: 4.2, monthlyLimitUsd: 5, dailyEstimatedUsd: 0 })?.level).toBe("warning");
    expect(parseBudget({ monthlyEstimatedUsd: 1, monthlyLimitUsd: 5, dailyEstimatedUsd: 0.5, dailyLimitUsd: 0.5 })).toMatchObject({ level: "exhausted", dailyBound: true });
    expect(parseBudget({ monthlyEstimatedUsd: 0, monthlyLimitUsd: 0 })?.level).toBe("exhausted");
  });

  it("prefers the backend's budget state", () => {
    expect(parseBudget({ monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, budgetState: "warning" })?.level).toBe("warning");
    expect(parseBudget({ monthlyEstimatedUsd: 0, monthlyLimitUsd: 5, budgetState: "bogus" })?.level).toBe("ok");
  });

  it("formats small amounts with more precision", () => {
    expect(formatUsd(0.0123)).toBe("$0.0123");
    expect(formatUsd(4.5)).toBe("$4.50");
  });
});

describe("API errors", () => {
  it("localizes budget failures by reason and keeps other server messages", () => {
    const budget = new ApiError(500, { error: "Server text", code: "budget_error", reason: "daily_limit" });
    expect(budget.message).toMatch(/Tageslimit/);
    expect(budget.code).toBe("budget_error");
    expect(budget.reason).toBe("daily_limit");
    expect(new ApiError(500, { error: "Server text", code: "budget_error", reason: "unknown_reason" }).message).toBe("Server text");
    expect(new ApiError(400, { error: "Ungültig" }).message).toBe("Ungültig");
    expect(new ApiError(502, null).message).toMatch(/502/);
    expect(new ApiError(502, null).code).toBeUndefined();
  });

  it("extracts error text only from Error instances", () => {
    expect(errorText(new Error("kaputt"))).toBe("kaputt");
    expect(errorText("kaputt")).toBe("");
    expect(errorText(new Error("")) || "fallback").toBe("fallback");
  });
});
