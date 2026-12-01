import {
  MAX_BROWSER_EXTRACT_CHARS,
  MAX_BROWSER_TEXT_LENGTH,
  browserLogLine,
  checkBrowserUrl,
  isBrowserScrollDirection,
  type BrowserScrollDirection,
} from "../../core/browser-policy.js";
import { describeElements, parseInteractiveNodes, type IndexedElement } from "./dom-parser.js";
import { highlightPlan, renderHighlightScript } from "./highlighter.js";

export class BrowserActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserActionError";
  }
}

export interface BrowserTransport {
  readonly available: boolean;
  navigate(url: string): Promise<void>;
  collect(): Promise<unknown>;
  highlight(script: string): Promise<void>;
  click(uid: string): Promise<void>;
  type(uid: string, text: string): Promise<void>;
  scroll(direction: BrowserScrollDirection): Promise<void>;
  extractText(): Promise<string>;
  close(): Promise<void>;
}

export interface BrowserObservation {
  url: string;
  summary: string;
  elements: IndexedElement[];
}

/** Drives one hidden browser session. Observations are indexed; secrets are not returned. */
export class BrowserController {
  private elements: IndexedElement[] = [];
  private url = "";

  constructor(private readonly transport: BrowserTransport) {}

  get available(): boolean { return this.transport.available; }

  element(index: number): IndexedElement | undefined {
    return this.elements.find((item) => item.index === index);
  }

  async navigate(url: string): Promise<string> {
    const issue = checkBrowserUrl(url);
    if (issue === "credentials") throw new BrowserActionError("Die Adresse darf keine Zugangsdaten enthalten.");
    if (issue) throw new BrowserActionError("Diese Adresse ist nicht erlaubt. Erlaubt sind http und https.");
    await this.transport.navigate(url);
    this.url = url;
    return this.refresh(browserLogLine("navigate"));
  }

  async click(index: number): Promise<string> {
    const target = this.require(index);
    await this.transport.click(target.uid);
    return this.refresh(browserLogLine("click"));
  }

  async type(index: number, text: string): Promise<string> {
    if (typeof text !== "string" || text.length === 0 || text.length > MAX_BROWSER_TEXT_LENGTH || /[\r\n\0]/.test(text)) {
      throw new BrowserActionError("Der Text für das Feld ist ungültig oder zu lang.");
    }
    const target = this.require(index);
    await this.transport.type(target.uid, text);
    const summary = await this.refresh(browserLogLine("type"));
    return target.password ? `Passwortfeld [${index}] ausgefüllt.\n${summary}` : `Text in [${index}] eingegeben.\n${summary}`;
  }

  async scroll(direction: BrowserScrollDirection): Promise<string> {
    if (!isBrowserScrollDirection(direction)) throw new BrowserActionError("Die Scrollrichtung ist ungültig.");
    await this.transport.scroll(direction);
    return this.refresh(browserLogLine("scroll"));
  }

  async extract(): Promise<string> {
    const text = (await this.transport.extractText()).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").slice(0, MAX_BROWSER_EXTRACT_CHARS);
    return text.trim();
  }

  async close(): Promise<void> {
    this.elements = [];
    this.url = "";
    await this.transport.close();
  }

  private require(index: number): IndexedElement {
    if (!Number.isInteger(index) || index < 1) throw new BrowserActionError("Die Elementnummer ist ungültig.");
    const target = this.element(index);
    if (!target) throw new BrowserActionError("Dieses Element ist auf der Seite nicht mehr vorhanden. Bitte die neue Liste verwenden.");
    return target;
  }

  private async refresh(prefix: string): Promise<string> {
    const snapshot = await this.transport.collect();
    this.elements = parseInteractiveNodes(snapshot);
    const reported = snapshot && typeof snapshot === "object" && "url" in snapshot && typeof (snapshot as { url?: unknown }).url === "string"
      ? (snapshot as { url: string }).url.slice(0, 2_000)
      : this.url;
    this.url = checkBrowserUrl(reported) === null ? reported : this.url;
    if (this.elements.length) await this.transport.highlight(renderHighlightScript(highlightPlan(this.elements)));
    return `${prefix}\n${describeElements(this.elements, this.url)}`;
  }
}
