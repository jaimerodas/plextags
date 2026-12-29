import type { Item } from "../api";
import { effectiveTags, type Edits } from "../state/edits";
import { cutsOf, type LiveSuggestion } from "../state/suggestions";

interface Props {
  items: Item[];
  live: Map<string, LiveSuggestion>;
  edits: Edits;
  onAccept: (items: Item[]) => void;
  onKeep: (item: Item) => void;
  onOpenTitle: (item: Item) => void;
  onBack: () => void;
}

/** Every title over the genre limit, with the list it would end up with. */
export function TrimPane({ items, live, ...props }: Props) {
  const isClose = (item: Item) => {
    const s = live.get(item.ratingKey)!;
    return s.trim.some((g) => s.close.includes(g));
  };
  const clear = items.filter((i) => !isClose(i));
  const close = items.filter(isClose);
  const limit = live.get(items[0]?.ratingKey)?.limit;

  const list = (titles: Item[]) => (
    <div className="suggested-list">
      {titles.map((item) => {
        const s = live.get(item.ratingKey)!;
        const cuts = cutsOf(s);
        return (
          <div className="suggested-row" key={item.ratingKey}>
            <div>
              <button className="title" onClick={() => props.onOpenTitle(item)}>
                {item.title}
              </button>{" "}
              <span className="year">{item.year}</span>
              <p className="verdict">
                {effectiveTags(item, props.edits, item.genres)
                  .filter((g) => !cuts.includes(g))
                  .join(", ")}{" "}
                <del>{cuts.join(", ")}</del>
              </p>
              {s.why && (
                <p title={s.raw.join(", ")}>Wikipedia calls it “{s.why}”.</p>
              )}
            </div>
            <button
              className="accept"
              aria-label={`Accept for ${item.title}`}
              onClick={() => props.onAccept([item])}
            >
              Accept
            </button>
            <button
              className="text"
              aria-label={`Keep all genres of ${item.title}`}
              onClick={() => props.onKeep(item)}
            >
              Keep all
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <button className="back text" onClick={props.onBack}>
        ‹ All channels
      </button>
      <div className="pane-head">
        <h1>Too many genres</h1>
        <p>
          {items.length} title{items.length === 1 ? "" : "s"}
        </p>
      </div>
      <p className="tip">
        {items.length === 0
          ? "Nothing left to trim."
          : `These titles have more than ${limit} genres. Accept removes the crossed-out ones. To choose others, click the title.`}
      </p>
      {clear.length > 0 && (
        <section className="suggested">
          <div className="suggested-head">
            <h3>Clear cuts ({clear.length})</h3>
            {clear.length > 1 && (
              <button className="text" onClick={() => props.onAccept(clear)}>
                Accept all {clear.length}
              </button>
            )}
          </div>
          {list(clear)}
        </section>
      )}
      {close.length > 0 && (
        <section className="suggested">
          <div className="suggested-head">
            <h3>Close calls ({close.length})</h3>
          </div>
          <p className="muted">
            A crossed-out genre has as much support as one that stays, so check
            these one by one.
          </p>
          {list(close)}
        </section>
      )}
    </>
  );
}
