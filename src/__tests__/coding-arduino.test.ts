import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseCodingAction } from "../coding/action-parser.js";
import { runCodingAgent } from "../coding/agent-loop.js";
import { classifyDevCommand } from "../coding/command-policy.js";
import { scanProjectTree, scanWorkspace, writeCodeFile } from "../coding/workspace.js";

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function project(): { root: string; dataDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "nova-ino-"));
  scratch.push(base);
  const root = path.join(base, "project");
  const dataDir = path.join(base, "data");
  fs.mkdirSync(root);
  fs.mkdirSync(dataDir);
  return { root, dataDir };
}

const SKETCH = `const int LED_PIN = 13;
const int BUTTON_PIN = 2;
bool ledOn = false;
int lastReading = HIGH;
int stableState = HIGH;
unsigned long lastDebounceMs = 0;

void setup() {
  pinMode(LED_PIN, OUTPUT);
  pinMode(BUTTON_PIN, INPUT_PULLUP);
}

void loop() {
  int reading = digitalRead(BUTTON_PIN);
  if (reading != lastReading) lastDebounceMs = millis();
  if ((millis() - lastDebounceMs) > 40 && reading != stableState) {
    stableState = reading;
    if (stableState == LOW) {
      ledOn = !ledOn;
      digitalWrite(LED_PIN, ledOn ? HIGH : LOW);
    }
  }
  lastReading = reading;
}
`;

describe("coding workspace accepts firmware sources", () => {
  it("writes and lists .ino, .cpp, .h, .py and README.md", async () => {
    const { root, dataDir } = project();
    await writeCodeFile(root, "blink_button/blink_button.ino", SKETCH, dataDir);
    await writeCodeFile(root, "blink_button/pins.h", "#pragma once\n", dataDir);
    await writeCodeFile(root, "src/main.cpp", "int main(){return 0;}\n", dataDir);
    await writeCodeFile(root, "tools/check.py", "print('ok')\n", dataDir);
    await writeCodeFile(root, "README.md", "# Blink\n", dataDir);
    const files = await scanWorkspace(root, "", dataDir);
    expect(files.map((file) => file.path)).toEqual([
      "blink_button/blink_button.ino",
      "blink_button/pins.h",
      "README.md",
      "src/main.cpp",
      "tools/check.py",
    ].sort((left, right) => left.localeCompare(right, undefined, { sensitivity: "accent" })));
    const tree = await scanProjectTree(root, dataDir);
    expect(tree.nodes.map((node) => node.name)).toEqual(["blink_button", "src", "tools", "README.md"]);
    expect(tree.nodes[0]?.children.map((node) => node.name)).toEqual(["blink_button.ino", "pins.h"]);
  });
});

describe("coding agent writes an Arduino project from recorded model replies", () => {
  it("creates blink_button.ino and README.md on disk and reports those paths", async () => {
    const { root, dataDir } = project();
    const replies = [
      'Lege das Projekt an.\n```json\n{"action":"edit","path":"blink_button/blink_button.ino","content":' + JSON.stringify(SKETCH) + "}\n```",
      '{"action":"write_file","path":"README.md","content":"# blink_button\\nJeder gültige Tastendruck schaltet die LED um. Entprellen mit millis.\\n",}',
      '{"action":"read","path":"blink_button/blink_button.ino"}',
      '{"action":"finish","summary":"Projekt liegt im Chat."}',
    ];
    let index = 0;
    const result = await runCodingAgent({
      task: "Erstelle ein kleines Arduino-Projekt mit einer blink_button.ino, das eine LED an Pin 13 mit einem Taster an Pin 2 (INPUT_PULLUP, entprellt) umschaltet, inkl. kurzer README.md.",
      root,
      dataDir,
      complete: async () => replies[index++] ?? replies[replies.length - 1]!,
    });
    expect(result.finished).toBe(true);
    expect(fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8")).toContain("INPUT_PULLUP");
    expect(fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8")).toContain("millis()");
    expect(fs.readFileSync(path.join(root, "README.md"), "utf8")).toContain("blink_button");
    expect(result.summary).toContain("blink_button/blink_button.ino");
    expect(result.summary).toContain("README.md");
    expect(result.changes.map((change) => change.path)).toEqual(["blink_button/blink_button.ino", "README.md"]);
    const tree = await scanProjectTree(root, dataDir);
    expect(tree.nodes.some((node) => node.path === "blink_button")).toBe(true);
    expect(tree.nodes.find((node) => node.path === "blink_button")?.children.some((node) => node.name === "blink_button.ino")).toBe(true);
  });

  it("refuses finish until the requested files exist on disk", async () => {
    const { root, dataDir } = project();
    let step = 0;
    const result = await runCodingAgent({
      task: "Erstelle blink_button.ino und README.md",
      root,
      dataDir,
      maxSteps: 6,
      complete: async (_system, user) => {
        step += 1;
        if (!user.includes("Es fehlen noch Dateien")) return JSON.stringify({ action: "finish", summary: "angeblich fertig" });
        if (!fs.existsSync(path.join(root, "blink_button", "blink_button.ino"))) {
          return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: SKETCH });
        }
        if (!fs.existsSync(path.join(root, "README.md"))) {
          return JSON.stringify({ action: "edit", path: "README.md", content: "# blink_button\n" });
        }
        return JSON.stringify({ action: "finish", summary: "angeblich fertig" });
      },
    });
    expect(result.steps.some((entry) => entry.detail.includes("Dateien fehlen"))).toBe(true);
    expect(fs.existsSync(path.join(root, "blink_button", "blink_button.ino"))).toBe(true);
    expect(fs.existsSync(path.join(root, "README.md"))).toBe(true);
    expect(result.summary).toContain("blink_button/blink_button.ino");
    expect(step).toBeGreaterThan(1);
  });

  it("blocks finish until a requested debounce sketch uses millis", async () => {
    const { root, dataDir } = project();
    const weak = "void setup(){pinMode(13,OUTPUT);pinMode(2,INPUT_PULLUP);}\nvoid loop(){if(digitalRead(2)==LOW){digitalWrite(13,HIGH);delay(40);}}\n";
    const result = await runCodingAgent({
      task: "Erstelle blink_button.ino und README.md, Taster entprellt",
      root,
      dataDir,
      maxSteps: 8,
      complete: async (_system, user) => {
        if (!fs.existsSync(path.join(root, "blink_button", "blink_button.ino"))) {
          return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: weak });
        }
        if (!fs.existsSync(path.join(root, "README.md"))) {
          return JSON.stringify({ action: "edit", path: "README.md", content: "# blink_button\nJeder gültige Tastendruck schaltet die LED um. Entprellen mit millis.\n" });
        }
        if (!user.includes("finish ist erst danach erlaubt")) return JSON.stringify({ action: "finish", summary: "zu früh" });
        if (!fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8").includes("millis()")) {
          return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: SKETCH });
        }
        return JSON.stringify({ action: "finish", summary: "fertig" });
      },
      runCommand: async (_workspace, argv) => ({ command: argv.join(" "), exitCode: 0, stdout: "ok", stderr: "", output: "ok", timedOut: false }),
    });
    expect(result.steps.some((entry) => entry.detail.includes("noch falsch"))).toBe(true);
    expect(fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8")).toContain("millis()");
    expect(result.finished).toBe(true);
  });

  it("strips a leading markdown heading before writing a sketch", async () => {
    const { root, dataDir } = project();
    const result = await runCodingAgent({
      task: "Erstelle blink_button.ino",
      root,
      dataDir,
      maxSteps: 4,
      complete: async (_system, user) => {
        if (user.includes("Geändert")) return JSON.stringify({ action: "finish", summary: "geschrieben" });
        return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: `# blink_button.ino\n${SKETCH}` });
      },
      runCommand: async (_workspace, argv) => ({ command: argv.join(" "), exitCode: 0, stdout: "ok", stderr: "", output: "ok", timedOut: false }),
    });
    const written = fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8");
    expect(written.startsWith("#")).toBe(false);
    expect(written).toContain("INPUT_PULLUP");
    expect(result.changes.map((change) => change.path)).toContain("blink_button/blink_button.ino");
  });

  it("blocks finish when the Arduino compile check fails and returns the error", async () => {
    const { root, dataDir } = project();
    const seen: string[] = [];
    let compiles = 0;
    const result = await runCodingAgent({
      task: "Erstelle blink_button.ino",
      root,
      dataDir,
      maxSteps: 6,
      complete: async (_system, user) => {
        seen.push(user);
        if (!fs.existsSync(path.join(root, "blink_button", "blink_button.ino"))) {
          return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: SKETCH });
        }
        if (user.includes("fehlgeschlagen") && !fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8").includes("// fixed")) {
          return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: `${SKETCH}\n// fixed\n` });
        }
        return JSON.stringify({ action: "finish", summary: "fertig" });
      },
      runCommand: async (_workspace, argv) => {
        compiles += 1;
        const exitCode = compiles === 1 ? 1 : 0;
        const output = exitCode ? "blink_button.ino:1:1: error: invalid preprocessing directive" : "ok";
        return { command: argv.join(" "), exitCode, stdout: output, stderr: "", output, timedOut: false };
      },
    });
    expect(compiles).toBeGreaterThan(1);
    expect(seen.some((item) => item.includes("Arduino-Prüfung ist fehlgeschlagen"))).toBe(true);
    expect(result.finished).toBe(true);
    expect(fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8")).toContain("// fixed");
  });

  it("rejects a millis sketch that still toggles while the button is held", async () => {
    const { root, dataDir } = project();
    const held = `const int buttonPin = 2;
const int ledPin = 13;
unsigned long lastButtonPress = 0;
void setup(){ pinMode(buttonPin, INPUT_PULLUP); pinMode(ledPin, OUTPUT); }
void loop(){
  int buttonState = digitalRead(buttonPin);
  if (buttonState == LOW) {
    unsigned long currentTime = millis();
    if (currentTime - lastButtonPress > 40) {
      digitalWrite(ledPin, !digitalRead(ledPin));
      lastButtonPress = currentTime;
    }
  }
}
`;
    const readme = "# blink_button\nJeder gültige Tastendruck schaltet die LED um. Entprellen mit millis.\n";
    const result = await runCodingAgent({
      task: "Erstelle blink_button.ino und README.md, Taster entprellt",
      root,
      dataDir,
      maxSteps: 6,
      complete: async (_system, user) => {
        if (!fs.existsSync(path.join(root, "blink_button", "blink_button.ino"))) {
          return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: held });
        }
        if (!fs.existsSync(path.join(root, "README.md"))) {
          return JSON.stringify({ action: "edit", path: "README.md", content: readme });
        }
        if (!user.includes("finish ist erst danach erlaubt")) return JSON.stringify({ action: "finish", summary: "zu früh" });
        if (!fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8").includes("stableState")) {
          return JSON.stringify({ action: "edit", path: "blink_button/blink_button.ino", content: SKETCH });
        }
        return JSON.stringify({ action: "finish", summary: "fertig" });
      },
      runCommand: async (_workspace, argv) => ({ command: argv.join(" "), exitCode: 0, stdout: "ok", stderr: "", output: "ok", timedOut: false }),
    });
    expect(result.steps.some((entry) => entry.detail.includes("keine Flanke"))).toBe(true);
    expect(fs.readFileSync(path.join(root, "blink_button", "blink_button.ino"), "utf8")).toContain("stableState");
    expect(result.finished).toBe(true);
  });

  it("retries one transient model fetch and then continues", async () => {
    const { root, dataDir } = project();
    let calls = 0;
    const result = await runCodingAgent({
      task: "Erstelle notes.md",
      root,
      dataDir,
      maxSteps: 4,
      complete: async () => {
        calls += 1;
        if (calls === 1) throw new TypeError("fetch failed");
        if (!fs.existsSync(path.join(root, "notes.md"))) return JSON.stringify({ action: "edit", path: "notes.md", content: "ok\n" });
        return JSON.stringify({ action: "finish", summary: "geschrieben" });
      },
    });
    expect(calls).toBeGreaterThan(2);
    expect(result.steps.some((entry) => entry.detail === "fetch failed")).toBe(false);
    expect(fs.readFileSync(path.join(root, "notes.md"), "utf8")).toBe("ok\n");
    expect(result.finished).toBe(true);
  });

  it("returns a write error to the model instead of stopping the loop", async () => {
    const { root, dataDir } = project();
    const seen: string[] = [];
    const result = await runCodingAgent({
      task: "Schreibe eine Datei",
      root,
      dataDir,
      maxSteps: 4,
      complete: async (_system, user) => {
        seen.push(user);
        if (user.includes("Fehler:")) return JSON.stringify({ action: "finish", summary: "Pfad abgelehnt" });
        return JSON.stringify({ action: "edit", path: "../outside.ino", content: "nope" });
      },
    });
    expect(result.changes).toEqual([]);
    expect(seen.some((item) => item.includes("Fehler:"))).toBe(true);
    expect(result.summary).toContain("Keine Dateien geschrieben");
  });
});

describe("arduino compile command", () => {
  it("classifies arduino-cli compile as a test command", () => {
    expect(classifyDevCommand("arduino-cli compile --fqbn arduino:avr:uno blink_button").risk).toBe("test");
    expect(parseCodingAction('{"action":"test","command":"arduino-cli compile --fqbn arduino:avr:uno blink_button"}')).toMatchObject({
      action: "test",
      command: "arduino-cli compile --fqbn arduino:avr:uno blink_button",
    });
  });
});
