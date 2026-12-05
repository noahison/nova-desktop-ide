import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

export default function InfoTip({ text, label, testId }: { text: string; label: string; testId?: string }) {
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [box, setBox] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const tipId = useId();
  const open = hover || pinned;

  function place() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 280;
    const height = 132;
    const gap = 8;
    const aside = buttonRef.current?.closest("aside")?.getBoundingClientRect();
    let left = rect.right + gap;
    let top = rect.top;
    if (aside && aside.right + gap + width <= window.innerWidth - 8) {
      left = aside.right + gap;
      top = Math.max(8, aside.top);
    } else if (left + width > window.innerWidth - 8) {
      left = Math.max(8, rect.left - width - gap);
    }
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - gap);
    setBox({ top, left });
  }

  useEffect(() => {
    if (!open) return;
    place();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setHover(false);
        setPinned(false);
      }
    };
    const onPointer = (event: MouseEvent) => {
      if (!pinned) return;
      const target = event.target;
      if (target instanceof Node && buttonRef.current?.contains(target)) return;
      setPinned(false);
      setHover(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("resize", place);
    };
  }, [open, pinned]);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        data-testid={testId}
        className="inline-grid size-4 shrink-0 place-items-center rounded-full border border-line font-sans text-[10px] leading-none text-ink-3 hover:bg-raised hover:text-ink"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onMouseEnter={() => { place(); setHover(true); }}
        onMouseLeave={() => setHover(false)}
        onFocus={() => { place(); setHover(true); }}
        onBlur={() => setHover(false)}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          place();
          setPinned((value) => !value);
        }}
      >
        ?
      </button>
      {open ? createPortal(
        <div
          id={tipId}
          role="tooltip"
          className="pointer-events-none fixed z-[80] w-[280px] whitespace-normal break-words rounded-md border border-line bg-panel px-3 py-2 font-sans text-[12px] leading-5 text-ink-2 shadow-[0_12px_40px_rgba(0,0,0,0.45)]"
          style={{ top: box.top, left: box.left }}
        >
          {text}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
