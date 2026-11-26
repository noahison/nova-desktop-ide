import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, CalendarDays, Check, FileSpreadsheet, FileText, FileType, Pencil, Plus, Presentation, Trash2 } from "lucide-react";
import { useMilestones, useProjectProgress, type Milestone } from "@/lib/milestones";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { TASKS, type Project } from "@/lib/demo";
import { LineTabs, btn } from "@/components/nova/primitives";
import { Avatar, HUES, IconBadge, Pill, Ring, ThickBar } from "@/components/nova/visual";
import { cn } from "@/lib/utils";

const ROLES = ["Project lead", "Strategy", "Research", "Content", "Design", "Operations"];

const FILES: Record<string, { name: string; kind: "doc" | "sheet" | "slides" | "pdf"; size: string; updated: string }[]> = {
  p1: [
    { name: "Launch plan DACH.docx", kind: "doc", size: "420 KB", updated: "Today" },
    { name: "EU pricing benchmark.xlsx", kind: "sheet", size: "640 KB", updated: "Today" },
    { name: "Board notes — 4 June.pdf", kind: "pdf", size: "1.2 MB", updated: "4 Jun" },
    { name: "Investor update Q3.pptx", kind: "slides", size: "3.4 MB", updated: "Yesterday" },
  ],
  p2: [
    { name: "Customer interviews (14).zip", kind: "doc", size: "8.4 MB", updated: "10 Jun" },
    { name: "Themes synthesis.docx", kind: "doc", size: "210 KB", updated: "Today" },
    { name: "NPS export May.xlsx", kind: "sheet", size: "1.1 MB", updated: "2 Jun" },
  ],
};
const FALLBACK_FILES = [
  { name: "Project brief.docx", kind: "doc" as const, size: "120 KB", updated: "Last week" },
  { name: "Tracking sheet.xlsx", kind: "sheet" as const, size: "260 KB", updated: "3 days ago" },
  { name: "Kick-off deck.pptx", kind: "slides" as const, size: "2.2 MB", updated: "2 weeks ago" },
];
const KIND_META = {
  doc: { icon: FileText, hue: "sky" as const, label: "Document" },
  sheet: { icon: FileSpreadsheet, hue: "sage" as const, label: "Spreadsheet" },
  slides: { icon: Presentation, hue: "coral" as const, label: "Slides" },
  pdf: { icon: FileType, hue: "rose" as const, label: "PDF" },
};

type Tab = "timeline" | "files" | "team";

function MilestoneRow({ m, index, isLast, isActive, hue, openTasks, onToggle, onRename, onRemove }: {
  m: Milestone; index: number; isLast: boolean; isActive: boolean; hue: string; openTasks: number;
  onToggle: (origin: { x: number; y: number }) => void; onRename: (t: string) => void; onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(m.title);
  const commit = () => {
    const t = val.trim();
    if (t && t !== m.title) onRename(t);
    else setVal(m.title);
    setEditing(false);
  };
  return (
    <li className="group relative flex gap-4 pb-5 last:pb-0" data-testid={`milestone-${index}`} data-state={m.done ? "done" : isActive ? "active" : "upcoming"}>
      {!isLast && <span className={cn("absolute left-[15px] top-9 h-[calc(100%-28px)] w-0.5 rounded-full", !m.done && "bg-line")} style={m.done ? { background: hue } : undefined} />}
      <button
        type="button"
        role="checkbox"
        aria-checked={m.done}
        aria-label={m.done ? `Mark "${m.title}" as not done` : `Mark "${m.title}" as done`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onToggle({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
        }}
        data-testid={`milestone-toggle-${index}`}
        className="grid size-8 shrink-0 place-items-center rounded-full border transition-[background-color,border-color,transform] duration-150 hover:scale-110"
        style={{
          background: m.done ? hue : isActive ? `${hue}22` : "transparent",
          borderColor: m.done ? hue : isActive ? `${hue}66` : "#30323D",
          color: m.done ? "#0D0E12" : hue,
        }}
      >
        {m.done ? <Check className="size-4" strokeWidth={2.5} /> : isActive ? <span className="size-2 rounded-full animate-live" style={{ background: hue }} /> : null}
      </button>
      <div className="flex min-w-0 flex-1 items-start justify-between gap-4 pt-1">
        <div className="min-w-0 flex-1">
          {editing ? (
            <input
              autoFocus
              value={val}
              onChange={(e) => setVal(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commit();
                if (e.key === "Escape") {
                  setVal(m.title);
                  setEditing(false);
                }
              }}
              className="h-8 w-full rounded-lg border border-amber/40 bg-page px-2.5 text-[15px] text-ink outline-none"
              data-testid={`milestone-rename-input-${index}`}
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditing(true)}
              title="Click to rename"
              className={cn("group/t flex max-w-full items-center gap-2 text-left text-[16px] font-medium transition-colors duration-150 hover:text-amber", m.done ? "text-ink-2 line-through decoration-ink-3" : isActive ? "text-ink" : "text-ink-2")}
              data-testid={`milestone-title-${index}`}
            >
              <span className="truncate">{m.title}</span>
              <Pencil className="size-3.5 shrink-0 text-ink-3 opacity-0 transition-opacity duration-150 group-hover/t:opacity-100" />
            </button>
          )}
          <div className="mt-0.5 text-[13px] text-ink-3">{m.done ? "Completed" : isActive ? `Next up · ${openTasks} open tasks` : "Upcoming"}</div>
        </div>
        <span className="flex items-center gap-1.5 whitespace-nowrap pt-1 text-[13px] text-ink-3">
          <CalendarDays className="size-3.5" />
          {m.date}
        </span>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Delete "${m.title}"`}
          className="grid size-7 shrink-0 place-items-center rounded-lg text-ink-3 opacity-0 transition-[opacity,background-color,color] duration-150 hover:bg-raised hover:text-err focus:opacity-100 group-hover:opacity-100"
          data-testid={`milestone-delete-${index}`}
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </li>
  );
}

function Timeline({ project, openTasks }: { project: Project; openTasks: number }) {
  const { items, toggle, rename, add, remove } = useMilestones(project.id);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const hue = HUES[project.hue];
  const activeIdx = items.findIndex((m) => !m.done);
  const done = items.filter((m) => m.done).length;
  return (
    <div className="animate-fade-up" data-testid="project-detail-timeline">
      <div className="mb-5 flex items-center gap-4 rounded-xl border border-line bg-page/50 px-4 py-3">
        <span className="whitespace-nowrap text-[14px] text-ink-2" data-testid="milestone-summary">
          <span className="num font-semibold text-ink">{done}</span> of {items.length} milestones done
        </span>
        <ThickBar value={items.length ? (done / items.length) * 100 : 0} hue={project.hue} />
      </div>
      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line px-5 py-8 text-center text-[14px] text-ink-3" data-testid="milestones-empty">No milestones yet. Add the first one below.</div>
      ) : (
        <ol>
          {items.map((m, i) => (
            <MilestoneRow
              key={m.id}
              m={m}
              index={i}
              isLast={i === items.length - 1}
              isActive={i === activeIdx}
              hue={hue}
              openTasks={openTasks}
              onToggle={(o) => toggle(m.id, o)}
              onRename={(t) => rename(m.id, t)}
              onRemove={() => remove(m.id)}
            />
          ))}
        </ol>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!title.trim()) return;
          add(title.trim(), date.trim());
          setTitle("");
          setDate("");
        }}
        className="mt-5 flex items-center gap-2 rounded-xl border border-dashed border-line p-2 pl-4 transition-colors duration-150 focus-within:border-amber/40"
        data-testid="milestone-add-form"
      >
        <Plus className="size-4 shrink-0 text-amber" />
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add a milestone…"
          className="h-9 min-w-0 flex-1 bg-transparent text-[15px] text-ink outline-none placeholder:text-ink-3"
          data-testid="milestone-add-title"
        />
        <input
          value={date}
          onChange={(e) => setDate(e.target.value)}
          placeholder="Date, e.g. 18 Jul"
          className="h-9 w-36 rounded-lg border border-line bg-page px-2.5 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:border-[#3A3A42]"
          data-testid="milestone-add-date"
        />
        <button type="submit" disabled={!title.trim()} className={btn.primary} data-testid="milestone-add-button">
          Add
        </button>
      </form>
    </div>
  );
}

export default function ProjectDetailDialog({ project, onOpenChange }: { project: Project | null; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("timeline");
  const milestones = useMilestones(project?.id ?? null);
  const progressOf = useProjectProgress();
  if (!project) return null;
  const files = FILES[project.id] ?? FALLBACK_FILES;
  const tasks = TASKS.filter((t) => t.project === project.name);

  return (
    <Dialog
      open={project !== null}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v) setTab("timeline");
      }}
    >
      <DialogContent className="max-h-[88vh] gap-0 overflow-hidden rounded-2xl border-line bg-panel p-0 sm:max-w-[780px]" data-testid="project-detail-modal">
        {/* Header */}
        <div className="glow-hero flex items-center gap-6 border-b border-line px-8 py-7">
          <Ring value={progressOf(project.id)} size={96} stroke={9} hue={project.hue} testId="project-detail-ring">
            <span className="num text-[22px] font-semibold text-ink">{progressOf(project.id)}%</span>
          </Ring>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <IconBadge icon={project.icon} hue={project.hue} size="md" />
              <Pill tone={project.status === "active" ? "ok" : project.status === "shipped" ? "neutral" : "warn"}>{project.status}</Pill>
            </div>
            <DialogTitle className="mt-3 text-[26px] font-semibold tracking-[-0.02em] text-ink" data-testid="project-detail-name">
              {project.name}
            </DialogTitle>
            <DialogDescription className="mt-1 text-[15px] text-ink-2">{project.description}</DialogDescription>
          </div>
        </div>

        <div className="px-8 pt-4">
          <LineTabs
            testIdPrefix="project-detail-tab"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: "timeline", label: "Timeline", badge: `${milestones.items.filter((m) => m.done).length}/${milestones.items.length}` },
              { value: "files", label: "Files", badge: String(files.length) },
              { value: "team", label: "Team", badge: String(project.members.length) },
            ]}
          />
        </div>

        <div className="max-h-[46vh] overflow-y-auto px-8 py-6" key={tab}>
          {tab === "timeline" && <Timeline project={project} openTasks={tasks.filter((t) => t.status !== "done").length} />}

          {tab === "files" && (
            <div className="grid grid-cols-1 gap-3 animate-fade-up sm:grid-cols-2" data-testid="project-detail-files">
              {files.map((f, i) => {
                const meta = KIND_META[f.kind];
                return (
                  <button
                    key={f.name}
                    type="button"
                    onClick={() => navigate("/knowledge")}
                    className="flex items-center gap-4 rounded-xl border border-line bg-page/50 p-4 text-left transition-[background-color,border-color] duration-150 hover:border-[#30323D] hover:bg-raised"
                    data-testid={`project-file-${i}`}
                  >
                    <IconBadge icon={meta.icon} hue={meta.hue} size="md" />
                    <div className="min-w-0">
                      <div className="truncate text-[15px] text-ink">{f.name}</div>
                      <div className="mt-0.5 text-[13px] text-ink-3">{meta.label} · {f.size} · {f.updated}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {tab === "team" && (
            <div className="grid grid-cols-1 gap-3 animate-fade-up sm:grid-cols-2" data-testid="project-detail-team">
              {project.members.map((m, i) => {
                const load = [82, 64, 45, 70, 30, 55][i % 6];
                return (
                  <div key={m} className="rounded-xl border border-line bg-page/50 p-4" data-testid={`project-member-${i}`}>
                    <div className="flex items-center gap-3">
                      <Avatar name={m} size={40} />
                      <div className="min-w-0">
                        <div className="truncate text-[15px] font-medium text-ink">{m}</div>
                        <div className="text-[13px] text-ink-3">{i === 0 ? ROLES[0] : ROLES[(i % (ROLES.length - 1)) + 1]}</div>
                      </div>
                    </div>
                    <div className="mt-4 flex justify-between text-[12px]">
                      <span className="text-ink-3">Workload</span>
                      <span className="num text-ink-2">{load}%</span>
                    </div>
                    <ThickBar value={load} hue={load > 75 ? "warn" : project.hue} className="mt-1.5 h-1.5" />
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-8 py-4">
          <span className="text-[13px] text-ink-3">{project.docs} documents · updated {project.updated}</span>
          <button
            type="button"
            className={btn.primary}
            onClick={() => {
              onOpenChange(false);
              navigate(`/projects?p=${project.id}`);
            }}
            data-testid="project-detail-open-workspace"
          >
            Open workspace <ArrowRight className="size-4" />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
