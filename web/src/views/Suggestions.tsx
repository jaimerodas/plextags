import type { Item } from "../api";
import type { LiveSuggestion } from "../state/suggestions";

interface Props {
  item: Item;
  suggestion: LiveSuggestion | null;
  /** Null when evidence has never been downloaded. */
  hasEvidence: boolean;
  onAccept: (items: Item[], genre: string, direction: "add" | "remove") => void;
  onDismiss: (item: Item, genres: string[], direction: "add" | "remove") => void;
}

/**
 * The evidence for one title, in the title editor.
 *
 * Every row shows *why* — the Wikipedia lead phrase, and the raw Wikidata
 * labels on hover. Suggestions that can't be explained shouldn't be trusted:
 * every wrong result during the original study came from a normalisation quirk
 * that was invisible until the evidence was shown next to it.
 */
export function Suggestions({
  item,
  suggestion,
  hasEvidence,
  onAccept,
  onDismiss,
}: Props) {
  if (!hasEvidence) {
    return (
      <p className="muted suggestion-empty">
        No Wikipedia data downloaded yet. Use Refresh evidence in the ⋯ menu.
      </p>
    );
  }
  if (!suggestion) {
    return (
      <p className="muted suggestion-empty">
        Wikidata and Wikipedia list no genres for this title. If it is new to
        your library, use Refresh evidence in the ⋯ menu.
      </p>
    );
  }

  const row = (dir: "add" | "remove", reason: (g: string) => string) =>
    (genre: string) => ({ genre, dir, reason: reason(genre) });
  const rows = [
    ...suggestion.add.map(row("add", () => "both sources list it")),
    ...Object.keys(suggestion.swap).map(
      row("add", (g) => `would replace ${suggestion.swap[g]}, which has less support`),
    ),
    ...suggestion.remove.map(row("remove", () => "neither source supports it")),
    ...suggestion.trim.map(
      row("remove", (g) =>
        suggestion.close.includes(g)
          ? `over ${suggestion.limit} genres, a close call`
          : `over ${suggestion.limit} genres, the others have more support`,
      ),
    ),
  ];

  return (
    <div className="suggestions">
      <div className="suggestion-head">
        <h3>Suggestions</h3>
        {suggestion.article && (
          <a href={suggestion.article} target="_blank" rel="noreferrer noopener">
            Wikipedia ↗
          </a>
        )}
      </div>

      {suggestion.why && (
        <p className="suggestion-why" title={suggestion.raw.join(", ")}>
          Wikipedia calls it <em>“{suggestion.why}”</em>
        </p>
      )}

      {rows.length === 0 && (
        <p className="muted suggestion-none">
          {suggestion.agrees
            ? "Nothing to suggest. Wikidata and Wikipedia agree with these genres."
            : "No open suggestions, but Wikidata and Wikipedia do not fully back these genres."}
        </p>
      )}

      {rows.map(({ genre, dir, reason }) => (
        <div key={`${dir}:${genre}`} className={`suggestion ${dir}`}>
          <span className="what">
            {dir === "add" ? "Add" : "Remove"} <strong>{genre}</strong>
          </span>
          <span className="reason">
            {reason}
          </span>
          <button
            className={`accept ${dir}`}
            onClick={() => onAccept([item], genre, dir)}
          >
            {suggestion.swap[genre] ? "Swap" : dir === "add" ? "Add" : "Remove"}
          </button>
          <button className="text" onClick={() => onDismiss(item, [genre], dir)}>
            {dir === "add" ? "Dismiss" : "Keep"}
          </button>
        </div>
      ))}

      {suggestion.removeSoft.length > 0 && (
        <p className="suggestion-note">
          <strong>{suggestion.removeSoft.join(", ")}</strong> {" "}
          {suggestion.removeSoft.length === 1 ? "isn't" : "aren't"} mentioned
          outside Plex, but Wikidata rarely records audience genres — not
          suggested for removal, your call.
        </p>
      )}

      {suggestion.outside.length > 0 && (
        <p className="suggestion-note">
          Also described as {suggestion.outside.slice(0, 6).join(", ")} — no Plex
          equivalent.
        </p>
      )}
    </div>
  );
}
