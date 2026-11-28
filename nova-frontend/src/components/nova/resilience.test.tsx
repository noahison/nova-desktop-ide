import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ErrorBoundary from "./ErrorBoundary";
import BudgetNotice from "./BudgetNotice";
import { notifyBudgetChanged } from "@/lib/budget";

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("view error boundary", () => {
  it("contains a render failure and recovers on retry", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let explode = true;
    function Fragile() {
      const [, rerender] = useState(0);
      if (explode) throw new Error("render failure");
      return <button type="button" onClick={() => rerender((n) => n + 1)}>Ansicht ok</button>;
    }
    render(<div><nav>Navigation</nav><ErrorBoundary><Fragile /></ErrorBoundary></div>);
    expect(screen.getByTestId("view-error").textContent).toMatch(/nicht angezeigt/);
    expect(screen.getByText("Navigation")).toBeTruthy();
    explode = false;
    fireEvent.click(screen.getByTestId("view-error-retry"));
    expect(screen.getByText("Ansicht ok")).toBeTruthy();
  });
});

describe("budget notice", () => {
  it("stays hidden while the budget is fine and for unusable responses", async () => {
    const fetcher = vi.fn(async () => reply([]));
    vi.stubGlobal("fetch", fetcher);
    render(<BudgetNotice />);
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(screen.queryByTestId("budget-notice")).toBeNull();
  });

  it("warns quietly, escalates when exhausted and refreshes on demand", async () => {
    let spent = 4.2;
    vi.stubGlobal("fetch", vi.fn(async () => reply({ monthlyEstimatedUsd: spent, monthlyLimitUsd: 5, dailyEstimatedUsd: 0, dailyLimitUsd: null })));
    render(<BudgetNotice />);
    const notice = await screen.findByTestId("budget-notice");
    expect(notice.getAttribute("data-state")).toBe("warning");
    expect(notice.textContent).toMatch(/84 %/);
    spent = 5;
    await act(async () => { notifyBudgetChanged(); });
    await waitFor(() => expect(screen.getByTestId("budget-notice").getAttribute("data-state")).toBe("exhausted"));
    expect(screen.getByTestId("budget-notice").textContent).toMatch(/blockiert/);
  });

  it("names the daily limit when it is the binding one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ monthlyEstimatedUsd: 0.5, monthlyLimitUsd: 5, dailyEstimatedUsd: 0.5, dailyLimitUsd: 0.5 })));
    render(<BudgetNotice />);
    expect((await screen.findByTestId("budget-notice")).textContent).toMatch(/Tageslimit erreicht/);
  });
});
