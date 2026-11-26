import dns from "node:dns/promises";
import { isIP } from "node:net";
import http from "node:http";
import https from "node:https";
import type { IncomingMessage } from "node:http";
import type { ChatCompletionTool } from "openai/resources/chat/completions";

export const LOCAL_WEB_TIMEOUT_MS = 12_000;
export const LOCAL_WEB_MAX_RESPONSE_BYTES = 512 * 1024;
export const LOCAL_WEB_MAX_TEXT_CHARS = 24_000;
export const LOCAL_WEB_MAX_REDIRECTS = 3;
export const LOCAL_WEB_USER_AGENT = "LocalAgentCommandCenter/1.0 (+read-only; bounded)";

export const LOCAL_WEB_TOOLS: Extract<ChatCompletionTool, { type: "function" }>[] = [
  {
    type: "function",
    function: {
      name: "web_get",
      description: "Read public HTTP/HTTPS pages or APIs with a bounded GET request. Private/local addresses, non-HTTP protocols and unsafe redirects are blocked. HTML is reduced to readable text.",
      parameters: {
        type: "object",
        properties: { url: { type: "string", description: "Public http:// or https:// URL" } },
        required: ["url"],
        additionalProperties: false,
      },
    },
  },
];

export interface LocalWebAddress { address: string; family: 4 | 6 }
export interface LocalWebRequestOptions {
  addresses: LocalWebAddress[];
  timeoutMs: number;
  maxResponseBytes: number;
  userAgent: string;
}
export interface LocalWebResponse {
  status: number;
  headers: Record<string, string | undefined>;
  body: Buffer;
}
export interface LocalWebDependencies {
  resolveAll?: (hostname: string) => Promise<LocalWebAddress[]>;
  request?: (url: URL, options: LocalWebRequestOptions) => Promise<LocalWebResponse>;
}

class LocalWebError extends Error {}

/** Public entry point used by tests and the autonomous tool adapter. */
export async function fetchLocalWebText(target: string, dependencies: LocalWebDependencies = {}): Promise<string> {
  if (typeof target !== "string" || target.length > 2_048) throw new LocalWebError("URL is missing or too long.");
  let current: URL;
  try { current = new URL(target); }
  catch { throw new LocalWebError("A valid absolute URL is required."); }
  if (current.username || current.password) throw new LocalWebError("URLs containing credentials are not allowed.");

  const request = dependencies.request ?? requestPublicUrl;
  const resolveAll = dependencies.resolveAll ?? resolveHost;
  for (let redirect = 0; redirect <= LOCAL_WEB_MAX_REDIRECTS; redirect++) {
    const addresses = await validateAndResolve(current, resolveAll);
    const response = await request(current, {
      addresses,
      timeoutMs: LOCAL_WEB_TIMEOUT_MS,
      maxResponseBytes: LOCAL_WEB_MAX_RESPONSE_BYTES,
      userAgent: LOCAL_WEB_USER_AGENT,
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location) throw new LocalWebError("Redirect response did not include a location.");
      if (redirect === LOCAL_WEB_MAX_REDIRECTS) throw new LocalWebError("Too many redirects; request stopped.");
      let next: URL;
      try { next = new URL(location, current); }
      catch { throw new LocalWebError("Redirect URL is invalid."); }
      if (current.protocol === "https:" && next.protocol !== "https:") {
        throw new LocalWebError("HTTPS-to-HTTP downgrade redirects are not allowed.");
      }
      if (next.username || next.password) throw new LocalWebError("Redirects containing credentials are not allowed.");
      current = next;
      continue;
    }
    if (response.status < 200 || response.status >= 300) throw new LocalWebError(`Public page returned HTTP ${response.status}.`);
    const contentType = response.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const contentEncoding = response.headers["content-encoding"]?.trim().toLowerCase();
    if (contentEncoding && contentEncoding !== "identity") throw new LocalWebError("Compressed responses are not accepted by the bounded reader.");
    if (!isReadableContentType(contentType)) throw new LocalWebError("Response is not a supported text, HTML, JSON or XML document.");
    if (response.body.byteLength > LOCAL_WEB_MAX_RESPONSE_BYTES) throw new LocalWebError("Response exceeded the 512 KiB limit.");
    const raw = response.body.toString("utf8");
    const readable = contentType === "text/html" || contentType === "application/xhtml+xml"
      ? htmlToReadableText(raw)
      : raw;
    const text = readable.slice(0, LOCAL_WEB_MAX_TEXT_CHARS);
    return JSON.stringify({ url: current.href, status: response.status, contentType, truncated: readable.length > text.length, text });
  }
  throw new LocalWebError("Request did not complete safely.");
}

export async function executeLocalWebTool(
  name: string,
  rawArguments: string,
  dependencies: LocalWebDependencies = {},
): Promise<string> {
  if (name !== "web_get") return `Web tool '${name}' is not available.`;
  try {
    const parsed: unknown = JSON.parse(rawArguments || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new LocalWebError("arguments must be a JSON object.");
    const url = (parsed as Record<string, unknown>).url;
    if (typeof url !== "string") throw new LocalWebError("'url' must be text.");
    return await fetchLocalWebText(url, dependencies);
  } catch (error) {
    return `Web request refused or failed safely: ${error instanceof LocalWebError ? error.message : "public request could not be completed"}`;
  }
}

async function validateAndResolve(url: URL, resolver: (hostname: string) => Promise<LocalWebAddress[]>): Promise<LocalWebAddress[]> {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new LocalWebError("Only HTTP and HTTPS protocols are allowed.");
  if (url.hostname === "" || url.hostname.includes("%")) throw new LocalWebError("Invalid or scoped host names are not allowed.");
  const hostname = unbracket(url.hostname).toLowerCase().replace(/\.$/, "");
  if (!hostname || isReservedLocalName(hostname)) throw new LocalWebError("Local and reserved host names are not allowed.");
  const family = isIP(hostname);
  if (family) {
    if (!isPublicAddress(hostname)) throw new LocalWebError("Private, loopback, link-local or reserved IP addresses are blocked.");
    return [{ address: hostname, family: family as 4 | 6 }];
  }
  let addresses: LocalWebAddress[];
  try { addresses = await resolver(hostname); }
  catch { throw new LocalWebError("Host could not be safely resolved."); }
  if (!addresses.length || addresses.some((item) => !isIP(item.address) || !isPublicAddress(item.address))) {
    throw new LocalWebError("Host resolves to a private, loopback, link-local or reserved address.");
  }
  return addresses;
}

async function resolveHost(hostname: string): Promise<LocalWebAddress[]> {
  const answers = await dns.lookup(hostname, { all: true, verbatim: true });
  return answers.map((answer) => ({ address: answer.address, family: answer.family as 4 | 6 }));
}

function isReservedLocalName(hostname: string): boolean {
  if (hostname === "localhost" || !hostname.includes(".")) return true;
  return [".localhost", ".local", ".internal", ".home", ".home.arpa", ".lan", ".test", ".invalid", ".example", ".onion"]
    .some((suffix) => hostname === suffix.slice(1) || hostname.endsWith(suffix));
}

function unbracket(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const octets = address.split(".").map(Number);
    const [a, b, c] = octets;
    if (a === undefined || b === undefined || c === undefined) return false;
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b! >= 64 && b! <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (family !== 6 || address.includes("%")) return false;
  const firstGroup = address.split(":").find(Boolean);
  if (!firstGroup) return false;
  const first = Number.parseInt(firstGroup, 16);
  // Only global-unicast 2000::/3 is accepted. Explicitly reject transition/documentation ranges.
  if (first < 0x2000 || first > 0x3fff) return false;
  const normalized = address.toLowerCase();
  if (normalized.startsWith("2001:db8:") || normalized === "2001:db8" || normalized.startsWith("2001:0:") || normalized.startsWith("2002:")) return false;
  return true;
}

function isReadableContentType(contentType: string): boolean {
  return contentType.startsWith("text/") || contentType === "application/json" || contentType.endsWith("+json") ||
    contentType === "application/xml" || contentType.endsWith("+xml") || contentType === "application/xhtml+xml";
}

function htmlToReadableText(html: string): string {
  const links = html
    .replace(/<(script|style|noscript|svg|canvas|iframe|template|nav|footer|header|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--([\s\S]*?)-->/g, " ")
    .replace(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_all, dq: string, sq: string, bare: string, inner: string) => {
      const href = dq || sq || bare || "";
      const label = inner.replace(/<[^>]*>/g, " ").trim();
      return label && /^https?:\/\//i.test(href) ? `${label} (${href})` : label;
    });
  return decodeEntities(links
    .replace(/<(h[1-6])\b[^>]*>/gi, "\n\n# ")
    .replace(/<\/(h[1-6])\s*>/gi, "\n\n")
    .replace(/<\s*(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\s*li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(p|div|section|article|li|tr|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/\r/g, "")
    .replace(/[\t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim());
}

function decodeEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&", apos: "'", gt: ">", lt: "<", quot: '"', nbsp: " ", ndash: "–", mdash: "—", copy: "©", reg: "®", hellip: "…",
  };
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
    if (code.startsWith("#x") || code.startsWith("#X")) {
      const value = Number.parseInt(code.slice(2), 16);
      return Number.isFinite(value) && value <= 0x10ffff ? String.fromCodePoint(value) : "�";
    }
    if (code.startsWith("#")) {
      const value = Number.parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value <= 0x10ffff ? String.fromCodePoint(value) : "�";
    }
    return named[code.toLowerCase()] ?? entity;
  });
}

function requestPublicUrl(url: URL, options: LocalWebRequestOptions): Promise<LocalWebResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let total = 0;
    const chunks: Buffer[] = [];
    const hostname = unbracket(url.hostname);
    const selected = options.addresses[0];
    if (!selected) { reject(new LocalWebError("No public address is available.")); return; }
    const pinnedLookup = ((_host: string, _lookupOptions: unknown, callback: (error: NodeJS.ErrnoException | null, address: string, family: number) => void) => {
      callback(null, selected.address, selected.family);
    }) as never;
    const common = {
      hostname,
      port: url.port ? Number(url.port) : undefined,
      method: "GET",
      path: `${url.pathname}${url.search}`,
      headers: { "user-agent": options.userAgent, accept: "text/html, application/json, application/xml, text/plain;q=0.9, */*;q=0.1", "accept-encoding": "identity" },
      lookup: pinnedLookup,
      agent: false,
    };
    const onResponse = (response: IncomingMessage) => {
      const status = response.statusCode ?? 0;
      const headers: Record<string, string | undefined> = {
        location: typeof response.headers.location === "string" ? response.headers.location : undefined,
        "content-type": typeof response.headers["content-type"] === "string" ? response.headers["content-type"] : undefined,
        "content-encoding": typeof response.headers["content-encoding"] === "string" ? response.headers["content-encoding"] : undefined,
        "content-length": typeof response.headers["content-length"] === "string" ? response.headers["content-length"] : undefined,
      };
      if ([301, 302, 303, 307, 308].includes(status)) {
        response.resume();
        finish({ status, headers, body: Buffer.alloc(0) });
        return;
      }
      const length = Number(headers["content-length"]);
      if (Number.isFinite(length) && length > options.maxResponseBytes) {
        request.destroy(new Error("Response exceeded the 512 KiB limit."));
        return;
      }
      response.on("data", (chunk: Buffer | string) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += buffer.byteLength;
        if (total > options.maxResponseBytes) {
          request.destroy(new Error("Response exceeded the 512 KiB limit."));
          return;
        }
        chunks.push(buffer);
      });
      response.on("end", () => finish({ status, headers, body: Buffer.concat(chunks, total) }));
      response.on("error", (error) => fail(error));
    };
    const request = url.protocol === "https:"
      ? https.request({ ...common, servername: isIP(hostname) ? undefined : hostname }, onResponse)
      : http.request(common, onResponse);
    const timer = setTimeout(() => request.destroy(new Error("Request timed out.")), options.timeoutMs);
    const cleanup = () => clearTimeout(timer);
    const finish = (response: LocalWebResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(response);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new LocalWebError(error.message.includes("timed out") ? "Public request timed out." : error.message.includes("512 KiB") ? error.message : "Public request failed safely."));
    };
    request.on("error", fail);
    request.end();
  });
}
