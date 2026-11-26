import { Fragment, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "@/lib/hooks";

function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) out.push(<strong key={`${keyBase}-${i++}`} className="font-medium text-ink">{tok.slice(2, -2)}</strong>);
    else out.push(<code key={`${keyBase}-${i++}`} className="rounded-[3px] border border-line bg-panel px-1 py-px font-mono text-[13px] text-ink">{tok.slice(1, -1)}</code>);
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function CodeBlock({ lang, code, testId }: { lang: string; code: string; testId: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="my-3 overflow-hidden rounded-md border border-line bg-[#101117]" data-testid={testId}>
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="font-mono text-[12px] text-ink-3">{lang || "text"}</span>
        <button
          type="button"
          data-testid={`${testId}-copy`}
          onClick={async () => {
            await copyText(code);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          }}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-ink-3 transition-colors duration-150 hover:bg-raised hover:text-ink"
        >
          {copied ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12.5px] leading-[1.65] text-ink-2"><code>{code}</code></pre>
    </div>
  );
}

/** Minimal, dependency-free markdown: headings, lists, bold, inline code, fenced code. */
export default function Markdown({ text, testId = "markdown" }: { text: string; testId?: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      blocks.push(<CodeBlock key={k} lang={lang} code={buf.join("\n")} testId={`${testId}-code-${k}`} />);
      k++;
      continue;
    }
    if (/^#{1,3} /.test(line)) {
      const content = line.replace(/^#{1,3} /, "");
      blocks.push(<h4 key={k++} className="mb-1 mt-4 text-[15px] font-medium text-ink first:mt-0">{inline(content, `h${k}`)}</h4>);
      i++;
      continue;
    }
    if (/^(- |\d+\. )/.test(line)) {
      const ordered = /^\d+\. /.test(line);
      const items: string[] = [];
      while (i < lines.length && /^(- |\d+\. )/.test(lines[i])) items.push(lines[i++].replace(/^(- |\d+\. )/, ""));
      const Tag = ordered ? "ol" : "ul";
      blocks.push(
        <Tag key={k++} className={ordered ? "my-2 list-decimal space-y-1 pl-5 marker:text-ink-3" : "my-2 list-disc space-y-1 pl-5 marker:text-ink-3"}>
          {items.map((it, j) => <li key={j}>{inline(it, `li${k}-${j}`)}</li>)}
        </Tag>,
      );
      continue;
    }
    if (line.trim() === "") {
      i++;
      continue;
    }
    blocks.push(<p key={k++} className="my-2 first:mt-0">{inline(line, `p${k}`)}</p>);
    i++;
  }
  return <div className="text-[15px] leading-[1.7] text-ink-2" data-testid={testId}>{blocks.map((b, j) => <Fragment key={j}>{b}</Fragment>)}</div>;
}
