import { describe, expect, it } from "vitest";
import { parseCodingAction } from "../coding/action-parser.js";

describe("coding action parser", () => {
  it("reads a bare JSON object", () => {
    expect(parseCodingAction('{"action":"edit","path":"blink_button/blink_button.ino","content":"void setup(){}"}')).toEqual({
      action: "edit",
      path: "blink_button/blink_button.ino",
      content: "void setup(){}",
    });
  });

  it("accepts prose and markdown around the JSON object", () => {
    const raw = "Ich lege die Datei an.\n```json\n{\"action\":\"write_file\",\"path\":\"README.md\",\"content\":\"# Blink\"}\n```\nFertig.";
    expect(parseCodingAction(raw)).toEqual({ action: "edit", path: "README.md", content: "# Blink" });
  });

  it("repairs a trailing comma", () => {
    expect(parseCodingAction('{"action":"list","path":"",}')).toEqual({ action: "list", path: "" });
  });

  it("reads a tool-call wrapper", () => {
    const raw = '<tool_call>{"name":"write_file","arguments":{"path":"src/main.cpp","content":"int main(){}"}}</tool_call>';
    expect(parseCodingAction(raw)).toEqual({ action: "edit", path: "src/main.cpp", content: "int main(){}" });
  });

  it("rejects a reply without a usable action", () => {
    expect(() => parseCodingAction("nur Text ohne JSON")).toThrow(/kein JSON|Ungültig|Unbekannte/i);
  });

  it("explains an edit that has no file content", () => {
    expect(() => parseCodingAction('{"action":"edit","path":"blink_button/blink_button.ino"}')).toThrow(/content/);
  });
});
