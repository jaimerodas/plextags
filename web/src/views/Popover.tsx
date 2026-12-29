import { useEffect, useRef, useState, type ReactNode } from "react";

/** A button with a panel under it, closed by Escape or a click elsewhere. */
export function Popover(props: {
  button: ReactNode;
  label?: string;
  className: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      ref.current?.querySelector("button")?.focus();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className={`popover ${props.className}`} ref={ref}>
      <button
        aria-expanded={open}
        aria-label={props.label}
        onClick={() => setOpen((o) => !o)}
      >
        {props.button}
      </button>
      {open && <div className="panel">{props.children(() => setOpen(false))}</div>}
    </div>
  );
}
