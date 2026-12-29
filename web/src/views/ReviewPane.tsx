import type { Item } from "../api";
import type { Edits } from "../state/edits";

interface Props {
  /** Titles with pending genre changes. */
  items: Item[];
  edits: Edits;
  onKeep: (item: Item) => void;
  onOpenTitle: (item: Item) => void;
  onBack: () => void;
}

/** Every title with pending genre changes, with the list it would end up with. */
export function ReviewPane({ items, edits, onKeep, onOpenTitle, onBack }: Props) {
  return (
    <>
      <button className="back text" onClick={onBack}>
        ‹ All channels
      </button>
      <div className="pane-head">
        <h1>Review changes</h1>
        <p>
          {items.length} title{items.length === 1 ? "" : "s"}
        </p>
      </div>
      <p className="tip">
        {items.length === 0
          ? "No genre changes to review."
          : "Keep mine drops the changes to a title. To change a single genre, click the title."}
      </p>
      <div className="titles review">
        {items.map((item) => {
          const { add, remove } = edits.get(item.ratingKey)!;
          return (
            <div className="title-row" key={item.ratingKey}>
              <div>
                <button className="title" onClick={() => onOpenTitle(item)}>
                  {item.title}
                </button>{" "}
                <span className="year">{item.year}</span>
                <ul>
                  {item.genres
                    .filter((g) => !remove.has(g))
                    .map((g) => (
                      <li key={g}>{g}</li>
                    ))}
                  {[...add].map((g) => (
                    <li key={g}>
                      <ins>+{g}</ins>
                    </li>
                  ))}
                  {[...remove].map((g) => (
                    <li key={g}>
                      <del>{g}</del>
                    </li>
                  ))}
                </ul>
              </div>
              <button
                className="undo"
                aria-label={`Keep mine: ${item.title}`}
                onClick={() => onKeep(item)}
              >
                Keep mine
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
