import { useState } from "react";
import type { Item } from "../api";
import type { CollectionChannel } from "../state/collections";
import { effectiveTags, type ChannelEntry, type Edits } from "../state/edits";
import type { GuideChannel } from "../state/guide";
import type { LiveSuggestion } from "../state/suggestions";
import { Combo } from "./Combo";

type Direction = "add" | "remove";
type Filter = "all" | "only" | "locked";

interface Props {
  channel: GuideChannel;
  items: Item[];
  edits: Edits;
  live: Map<string, LiveSuggestion>;
  hasEvidence: boolean;
  onAdd: (item: Item) => void;
  onRemove: (item: Item) => void;
  /** Accept a suggestion for one title or for many. */
  onAccept: (items: Item[], direction: Direction) => void;
  onDismiss: (item: Item, direction: Direction) => void;
  onOpenTitle: (item: Item) => void;
  onRename: () => void;
  onMerge: () => void;
  onSummary: (coll: CollectionChannel, text: string) => void;
  onDelete: (coll: CollectionChannel) => void;
  onUndelete: (coll: CollectionChannel) => void;
  onBack: () => void;
}

/** One open channel: what the sources would change about it, then its titles. */
export function ChannelPane(props: Props) {
  const { channel, items, edits, onAdd, onRemove, onOpenTitle } = props;
  const { coll } = channel;
  const [filter, setFilter] = useState<Filter>("all");
  const editable = !coll?.smart;

  const genresOf = (item: Item) => effectiveTags(item, edits, item.genres);
  const others = (item: Item) =>
    genresOf(item).filter((g) => channel.kind === "collection" || g !== channel.name);

  const shown = channel.entries.filter(({ item }) => {
    if (filter === "locked") return item.locked;
    // The saved list counts too, or removing a title's only genre would hide
    // the row together with its Undo.
    if (filter === "only")
      return item.genres.length === 1 || genresOf(item).length === 1;
    return true;
  });
  const inChannel = new Set(
    channel.entries
      .filter((e) => e.status !== "removed")
      .map((e) => e.item.ratingKey),
  );
  const hours = Math.round(channel.minutes / 60);

  return (
    <>
      <button className="back text" onClick={props.onBack}>
        ‹ All channels
      </button>
      <div className="pane-head">
        <h1>{channel.label}</h1>
        <p>
          {channel.count} title{channel.count === 1 ? "" : "s"}
          {channel.minutes > 0 && `, ${hours.toLocaleString()} hour${hours === 1 ? "" : "s"}`}
        </p>
        {coll?.smart && <span className="badge">smart</span>}
        {coll?.isNew && <span className="badge add">new</span>}
        {coll?.pendingRename && <p>was “{coll.name}”</p>}
        {coll?.deleted ? (
          <button onClick={() => props.onUndelete(coll)}>Undo delete</button>
        ) : (
          <>
            {editable && channel.entries.length + Number(!!coll) > 0 && (
              <button className="text" onClick={props.onRename}>
                Rename
              </button>
            )}
            {coll && editable && (
              <button className="text" onClick={() => props.onDelete(coll)}>
                Delete
              </button>
            )}
            {!coll && channel.count > 0 && (
              <button className="text" onClick={props.onMerge}>
                Merge into…
              </button>
            )}
          </>
        )}
      </div>

      {coll?.deleted ? (
        <p className="tip">
          Save to Plex will delete this collection for good. Its titles stay in
          your library.
        </p>
      ) : (
        <>
          {coll?.smart && (
            <p className="tip">
              Plex fills this smart collection from its own rules, so you cannot
              edit it here.
            </p>
          )}
          {coll?.meta && editable && (
            <Summary
              coll={coll}
              onSave={(text) => props.onSummary(coll, text)}
            />
          )}
          {!coll && !props.hasEvidence && (
            <p className="tip">
              Use Refresh evidence in the ⋯ menu to get suggestions from
              Wikipedia. It takes about a minute for the whole library.
            </p>
          )}

          <SuggestionBlock {...props} titles={channel.join} direction="add" others={others} />
          <SuggestionBlock {...props} titles={channel.leave} direction="remove" others={others} />

          <div className="tools">
            <div className="segments" role="group" aria-label="Filter titles">
              {(
                [
                  ["all", "All"],
                  ["only", coll ? "One genre" : "Only genre"],
                  ["locked", "Locked"],
                ] as [Filter, string][]
              ).map(([value, label]) => (
                <button
                  key={value}
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {editable && (
              <Combo
                className="add-title"
                label={`Add a title to ${channel.label}`}
                placeholder="Add a title"
                find={(q) =>
                  items
                    .filter(
                      (i) =>
                        !inChannel.has(i.ratingKey) &&
                        i.title.toLowerCase().includes(q),
                    )
                    .slice(0, 8)
                    .map((i) => ({
                      key: i.ratingKey,
                      label: i.title,
                      hint: String(i.year ?? ""),
                      onPick: () => onAdd(i),
                    }))
                }
              />
            )}
          </div>

          <div className="titles">
            {shown.map((entry) => (
              <TitleRow
                key={entry.item.ratingKey}
                entry={entry}
                channel={channel.label}
                detail={
                  others(entry.item).join(", ") ||
                  (coll || entry.status === "removed" ? "No genre" : "Only genre")
                }
                onAdd={editable ? onAdd : undefined}
                onRemove={editable ? onRemove : undefined}
                onOpenTitle={onOpenTitle}
              />
            ))}
          </div>
          {shown.length === 0 && (
            <p className="tip">
              {channel.entries.length > 0
                ? "No titles match this filter."
                : "No titles yet. Add the first one above."}
            </p>
          )}
        </>
      )}
    </>
  );
}

function SuggestionBlock(
  props: Props & {
    titles: Item[];
    direction: Direction;
    others: (item: Item) => string[];
  },
) {
  const { titles, direction, channel, live, others } = props;
  if (titles.length === 0) return null;
  const adding = direction === "add";
  // Close calls need a look each, so "all" leaves them out.
  const sure = titles.filter(
    (i) => adding || !live.get(i.ratingKey)?.close.includes(channel.name),
  );
  return (
    <section className="suggested">
      <div className="suggested-head">
        <h3>
          {adding ? "Suggested to join" : "Suggested to leave"} ({titles.length})
        </h3>
        {sure.length > 1 && (
          <button className="text" onClick={() => props.onAccept(sure, direction)}>
            {adding ? "Add all" : sure.length < titles.length ? "Remove the clear" : "Remove all"}{" "}
            {sure.length}
          </button>
        )}
      </div>
      <div className="suggested-list">
        {titles.map((item) => {
          const s = live.get(item.ratingKey);
          const replaces = adding ? s?.swap[channel.name] : undefined;
          const trimmed = !adding && s?.trim.includes(channel.name);
          const action = replaces ? "Swap" : adding ? "Add" : "Remove";
          return (
            <div className="suggested-row" key={item.ratingKey}>
              <div>
                <button className="title" onClick={() => props.onOpenTitle(item)}>
                  {item.title}
                </button>{" "}
                <span className="year">{item.year}</span>
                {/* The raw labels explain a suggestion that looks wrong. */}
                <p title={s?.raw.join(", ")}>
                  {adding ? "Now in" : "Also in"} {others(item).join(", ") || "no other genre"}.{" "}
                  {replaces && `Would replace ${replaces}. `}
                  {trimmed && `Over ${s?.limit} genres${s?.close.includes(channel.name) ? ", a close call" : ", and the others have more support"}. `}
                  {s?.why
                    ? `Wikipedia calls it “${s.why}”.`
                    : adding
                      ? "Both sources list it."
                      : !trimmed && "Neither source supports it."}
                </p>
              </div>
              <button
                className={adding ? "accept add" : "accept remove"}
                aria-label={`${action} ${item.title}`}
                onClick={() => props.onAccept([item], direction)}
              >
                {action}
              </button>
              <button
                className="text"
                aria-label={`${adding ? "Dismiss" : "Keep"} ${item.title} in ${channel.label}`}
                onClick={() => props.onDismiss(item, direction)}
              >
                {adding ? "Dismiss" : "Keep"}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function TitleRow(props: {
  entry: ChannelEntry;
  channel: string;
  detail: string;
  onAdd?: (item: Item) => void;
  onRemove?: (item: Item) => void;
  onOpenTitle: (item: Item) => void;
}) {
  const { item, status } = props.entry;
  return (
    <div className={`title-row ${status}`}>
      <div>
        <button className="title" onClick={() => props.onOpenTitle(item)}>
          {item.title}
        </button>
        <p>
          {item.year}
          {item.locked && (
            <svg viewBox="0 0 12 12" role="img" aria-label="Locked">
              <title>Locked: Plex will not change these genres</title>
              <path
                d="M3.5 5V3.5a2.5 2.5 0 015 0V5M2 5h8v6H2z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
              />
            </svg>
          )}
          <span>{props.detail}</span>
          {item.complete === false && (
            <span
              className="badge"
              title="Plex did not return the full tag list for this title. Refresh the library to retry."
            >
              incomplete
            </span>
          )}
        </p>
      </div>
      {status === "removed"
        ? props.onAdd && (
            <button className="undo" onClick={() => props.onAdd!(item)}>
              Undo
            </button>
          )
        : props.onRemove && (
            <button
              className="icon"
              aria-label={`Remove ${item.title} from ${props.channel}`}
              onClick={() => props.onRemove!(item)}
            >
              ×
            </button>
          )}
    </div>
  );
}

function Summary(props: { coll: CollectionChannel; onSave: (text: string) => void }) {
  const value = props.coll.pendingSummary ?? props.coll.meta?.summary ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return (
      <button className="summary" onClick={() => setDraft(value)}>
        {value || "Add a summary"}
      </button>
    );
  }
  return (
    <div className="summary-edit">
      <textarea
        autoFocus
        rows={3}
        aria-label="Summary"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <button
        onClick={() => {
          props.onSave(draft);
          setDraft(null);
        }}
      >
        Keep summary
      </button>
      <button className="text" onClick={() => setDraft(null)}>
        Cancel
      </button>
    </div>
  );
}
