import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const panelAction =
  "inline-flex h-auto min-h-7 max-w-full items-center whitespace-normal break-words rounded-md border border-line bg-transparent px-2.5 py-1 text-left text-[12px] leading-4 text-ink transition-colors hover:bg-raised";

export default function PanelEmpty({
  title,
  body,
  action,
  testId = "panel-empty",
  className,
}: {
  title: string;
  body: string;
  action?: ReactNode;
  testId?: string;
  className?: string;
}) {
  return (
    <div className={cn("my-2 flex flex-col items-start gap-1 rounded-md border border-dashed border-line px-3 py-3 font-sans", className)} data-testid={testId}>
      <p className="whitespace-normal break-words text-[13px] font-medium leading-5 text-ink">{title}</p>
      <p className="whitespace-normal break-words text-[12px] leading-4 text-ink-3">{body}</p>
      {action ? <div className="mt-2 max-w-full">{action}</div> : null}
    </div>
  );
}
