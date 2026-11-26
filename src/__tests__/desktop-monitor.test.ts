import {afterEach, describe, expect, it, vi} from "vitest";
import {DesktopMonitor} from "../heartbeat/desktop-monitor.js";
afterEach(() => vi.useRealTimers());
describe("desktop background monitor", () => {
  it("starts, checks periodically, and stops without overlapping", async () => {
    vi.useFakeTimers(); let finish!:()=>void;
    const check = vi.fn(() => new Promise<void>(r => {finish=r}));
    const m = new DesktopMonitor(check,1000);
    expect(m.status().active).toBe(false);
    m.setActive(true); await vi.advanceTimersByTimeAsync(3000);
    expect(check).toHaveBeenCalledTimes(1);
    finish(); await Promise.resolve();
    m.setActive(false); await vi.advanceTimersByTimeAsync(2000);
    expect(check).toHaveBeenCalledTimes(1); expect(m.status().active).toBe(false);
  });
  it("records a failed check without leaking errors", async () => {
    const m = new DesktopMonitor(async () => {throw new Error("sensitive");}, 1000);
    m.setActive(true); await m.tick(); expect(m.status().lastError).toBe("Hintergrundprüfung fehlgeschlagen."); m.close();
  });
});
