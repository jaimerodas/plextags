import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A native modal dialog: the browser handles Escape, the focus trap and giving
 * focus back. Anything inside that wants to close it submits a
 * `<form method="dialog">`, so that focus return is never skipped.
 */
export function Dialog(props: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onClose={props.onClose}
      onClick={(e) => e.target === ref.current && ref.current.close()}
    >
      <div className="dialog-body">
        <header>
          <h2>{props.title}</h2>
          <form method="dialog">
            <button className="icon" aria-label="Close">
              ×
            </button>
          </form>
        </header>
        {props.children}
      </div>
    </dialog>
  );
}

/** Ask for a name. `onSubmit` returns the problem with it, or null to accept. */
export function NameDialog(props: {
  title: string;
  initial?: string;
  action: string;
  onSubmit: (name: string) => string | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(props.initial ?? "");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog title={props.title} onClose={props.onClose}>
      <form
        method="dialog"
        onSubmit={(e) => {
          const problem = props.onSubmit(name.trim());
          setError(problem);
          if (problem) e.preventDefault();
        }}
      >
        <label htmlFor="name-field">Name</label>
        <input
          id="name-field"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <p className="error" role="alert">
          {error}
        </p>
        <div className="dialog-actions">
          <button className="primary">{props.action}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function MergeDialog(props: {
  from: string;
  count: number;
  targets: { name: string; count: number }[];
  onMerge: (to: string) => void;
  onClose: () => void;
}) {
  const [to, setTo] = useState(props.targets[0]?.name ?? "");
  return (
    <Dialog title={`Merge ${props.from}`} onClose={props.onClose}>
      <form method="dialog" onSubmit={() => props.onMerge(to)}>
        <label htmlFor="merge-target">
          Move its {props.count} title{props.count === 1 ? "" : "s"} into
        </label>
        <select id="merge-target" value={to} onChange={(e) => setTo(e.target.value)}>
          {props.targets.map((t) => (
            <option key={t.name} value={t.name}>
              {t.name} ({t.count})
            </option>
          ))}
        </select>
        <div className="dialog-actions">
          <button className="primary" disabled={!to}>
            Merge
          </button>
        </div>
      </form>
    </Dialog>
  );
}
