import { useState, type KeyboardEvent } from "react";
import {
  REVIEW_KEY,
  sizeOf,
  sortGuide,
  type ChannelKind,
  type GuideChannel,
  type GuideSort,
} from "../state/guide";

interface Props {
  guide: GuideChannel[];
  selected: string | undefined;
  /** Titles with pending genre changes. */
  reviewCount: number;
  onSelect: (key: string) => void;
  onNew: (kind: ChannelKind) => void;
}

const GROUPS: { kind: ChannelKind; label: string }[] = [
  { kind: "genre", label: "Genres" },
  { kind: "collection", label: "Collections" },
];

/** The channel list. Up and down move between channels, like a cable guide. */
export function Guide({ guide, selected, reviewCount, onSelect, onNew }: Props) {
  const [sort, setSort] = useState<GuideSort>("name");
  const [folded, setFolded] = useState<ReadonlySet<ChannelKind>>(new Set());
  const size = sizeOf(guide);
  const unit = guide.some((c) => c.minutes > 0) ? "hours" : "titles";
  const max = Math.max(1, ...guide.map(size));
  const sorted = sortGuide(guide, sort);

  function toggle(kind: ChannelKind) {
    const next = new Set(folded);
    if (!next.delete(kind)) next.add(kind);
    setFolded(next);
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".channel")];
    const at = rows.indexOf(e.target as HTMLElement);
    const next = at < 0 ? undefined : rows[at + (e.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    e.preventDefault();
    next.focus();
    // On a phone, selecting leaves this list, so there arrows only move focus.
    if (matchMedia("(min-width: 601px)").matches) onSelect(next.dataset.key!);
  }

  return (
    <nav className="guide" aria-label="Channels" onKeyDown={onKeyDown}>
      <label className="sort">
        Sort
        <select value={sort} onChange={(e) => setSort(e.target.value as GuideSort)}>
          <option value="name">A to Z</option>
          <option value="most">Most {unit}</option>
          <option value="least">Fewest {unit}</option>
        </select>
      </label>
      {(reviewCount > 0 || selected === REVIEW_KEY) && (
        <button
          data-key={REVIEW_KEY}
          className="channel"
          aria-current={selected === REVIEW_KEY ? "true" : undefined}
          onClick={() => onSelect(REVIEW_KEY)}
        >
          <strong>Review changes</strong>
          <span className="count">{reviewCount}</span>
        </button>
      )}
      {GROUPS.map(({ kind, label }) => {
        const channels = sorted.filter((c) => c.kind === kind);
        const open = !folded.has(kind);
        return (
          <section key={kind}>
            <div className="group">
              <h2>
                <button aria-expanded={open} onClick={() => toggle(kind)}>
                  <svg viewBox="0 0 10 10" aria-hidden="true">
                    <path d="M3 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" />
                  </svg>
                  {label} <span>{channels.length}</span>
                </button>
              </h2>
              <button className="text" aria-label={`New ${kind}`} onClick={() => onNew(kind)}>
                New
              </button>
            </div>
            {/* A folded group still shows the open channel, to keep your place. */}
            {channels
              .filter((c) => open || c.key === selected)
              .map((c) => {
                const gone =
                  c.coll?.deleted || (c.count === 0 && c.entries.length > 0);
                return (
                  <button
                    key={c.key}
                    data-key={c.key}
                    className={`channel ${gone ? "gone" : ""}`}
                    aria-current={c.key === selected ? "true" : undefined}
                    onClick={() => onSelect(c.key)}
                  >
                    <strong>{c.label}</strong>
                    <span className="count">{c.count}</span>
                    <span className="size">
                      <span style={{ width: `${(size(c) / max) * 100}%` }} />
                    </span>
                  </button>
                );
              })}
          </section>
        );
      })}
    </nav>
  );
}
