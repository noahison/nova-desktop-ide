import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ModelEntry } from "@/components/nova/ModelMeta";
import "@/lib/i18n";

const GB = 1024 ** 3;

describe("model info", () => {
  it("shows the mini tooltip only on the info icon and opens details only from that icon", () => {
    const choose = vi.fn();
    render(
      <ModelEntry
        model={{ id: "qwen2.5-7b-instruct", label: "Qwen2.5 7B Instruct Q4_K_M", bytes: 4_683_074_240, fits: true }}
        machine={{ ramBytes: 32 * GB, vramBytes: 8 * GB }}
        onChoose={choose}
      />,
    );
    const row = screen.getByTestId("model-row-qwen2.5-7b-instruct");
    const info = screen.getByTestId("model-info-qwen2.5-7b-instruct");
    fireEvent.mouseEnter(row);
    expect(screen.queryByTestId("model-tooltip")).toBeNull();
    fireEvent.click(screen.getByRole("option"));
    expect(choose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("model-detail")).toBeNull();

    fireEvent.mouseEnter(info);
    const tip = screen.getByTestId("model-tooltip");
    expect(tip.textContent).toContain("Speicherbedarf");
    expect(tip.textContent).toContain("~5,2 GB VRAM");
    expect(tip.textContent).toContain("Intelligenz: 76/100");
    expect(tip.textContent).toContain("Geeignet");
    expect(tip.textContent).toContain("Coding");
    fireEvent.mouseLeave(info);
    expect(screen.queryByTestId("model-tooltip")).toBeNull();

    fireEvent.click(info);
    expect(choose).toHaveBeenCalledTimes(1);
    const detail = screen.getByTestId("model-detail");
    expect(detail.textContent).toContain("Q4_K_M");
    expect(detail.textContent).toContain("7 Mrd. Parameter");
    expect(detail.textContent).toContain("Coding");
    expect(detail.textContent).toContain("Dieser PC");
    expect(screen.queryByTestId("model-tooltip")).toBeNull();
  });
});