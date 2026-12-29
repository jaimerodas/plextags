import { useId, useState, type Ref } from "react";

export interface ComboOption {
  key: string;
  label: string;
  hint: string;
  onPick: () => void;
}

/** A search box with a list of matches, worked by mouse or by arrow keys. */
export function Combo(props: {
  label: string;
  placeholder: string;
  find: (query: string) => ComboOption[];
  className: string;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const q = query.trim().toLowerCase();
  const options = open && q ? props.find(q) : [];

  function pick(o: ComboOption) {
    setQuery("");
    setOpen(false);
    o.onPick();
  }

  return (
    <div className={`combo ${props.className}`}>
      <input
        ref={props.inputRef}
        role="combobox"
        aria-label={props.label}
        aria-expanded={options.length > 0}
        aria-controls={listId}
        aria-activedescendant={
          options[active] ? `${listId}-${active}` : undefined
        }
        autoComplete="off"
        placeholder={props.placeholder}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          else if (e.key === "Enter" && options[active]) pick(options[active]);
          else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            setActive((i) => Math.max(0, Math.min(options.length - 1, i + step)));
          }
        }}
      />
      {open && q && (
        // Keep focus in the input, or its blur would close the list mid-click.
        <div className="drop" onMouseDown={(e) => e.preventDefault()}>
          <div id={listId} role="listbox" aria-label={props.label}>
            {options.map((o, i) => (
              <div
                key={o.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o)}
              >
                <span>{o.label}</span>
                <small>{o.hint}</small>
              </div>
            ))}
          </div>
          {options.length === 0 && <p>Nothing matches.</p>}
        </div>
      )}
    </div>
  );
}
