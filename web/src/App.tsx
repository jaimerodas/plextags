import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  ApiError,
  ApplyResult,
  AuthStatus,
  ClassifyJob,
  Item,
  Library,
  RefreshJob,
  Section,
} from "./api";
import {
  buildChannels,
  clearItem,
  Edits,
  editCount,
  emptyEdits,
  moveTag,
  queueAdd,
  queueRemove,
  stageGenres,
  toPayload,
} from "./state/edits";
import {
  buildCollectionChannels,
  CollectionChannel,
  collectionEditCount,
  CollectionOps,
  collectionPayload,
  deleteStagedCreate,
  emptyOps,
  hasEmptyCreates,
  stageCreate,
  stageDelete,
  stageRename,
  stageSummary,
  unstageDelete,
} from "./state/collections";
import { readStaged, reconcile, writeStaged } from "./state/staged";
import {
  buildGuide,
  channelKey,
  type ChannelKind,
  type GuideChannel,
  REVIEW_KEY,
} from "./state/guide";
import { ServerPicker, SignIn } from "./views/Auth";
import { ChannelPane } from "./views/ChannelPane";
import { Combo } from "./views/Combo";
import { Dialog, MergeDialog, NameDialog } from "./views/Dialog";
import { EditsTray } from "./views/EditsTray";
import { Guide } from "./views/Guide";
import { Popover } from "./views/Popover";
import { ReviewPane } from "./views/ReviewPane";
import { TitleEditor } from "./views/TitleEditor";

const OFFLINE_SECTIONS: Section[] = [
  { id: "seed-movie", kind: "movie", title: "Movies (cached)" },
  { id: "seed-show", kind: "show", title: "TV Shows (cached)" },
];

interface Toast {
  text: string;
  undo: () => void;
  /** A bulk change can only be undone while nothing was edited after it. */
  edits: Edits;
}

const genresOf = (item: Item) => item.genres;
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export default function App() {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [offline, setOffline] = useState(false);

  const [sectionId, setSectionId] = useState<string | null>(null);
  const [library, setLibrary] = useState<Library | null>(null);
  const [libraryMissing, setLibraryMissing] = useState(false);
  const [edits, setEdits] = useState<Edits>(emptyEdits());
  const [collectionEdits, setCollectionEdits] = useState<Edits>(emptyEdits());
  const [collectionOps, setCollectionOps] = useState<CollectionOps>(emptyOps());
  const [extraChannels, setExtraChannels] = useState<string[]>([]);
  /** The open channel and the open title, by key so a re-download cannot stale them. */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [titleKey, setTitleKey] = useState<string | null>(null);
  const [dialog, setDialog] = useState<
    | { type: "new"; kind: ChannelKind }
    | { type: "rename" | "merge"; channel: GuideChannel }
    | null
  >(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [classifyJob, setClassifyJob] = useState<ClassifyJob | null>(null);
  /** A finished job, waiting to be staged against the state of that moment. */
  const [classified, setClassified] = useState<ClassifyJob | null>(null);
  const classifyPollRef = useRef<number | undefined>(undefined);

  const [job, setJob] = useState<RefreshJob | null>(null);
  const [saving, setSaving] = useState(false);
  const [applyResults, setApplyResults] = useState<ApplyResult[] | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const pollRef = useRef<number | undefined>(undefined);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      setStatus(await api.authStatus());
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    return () => {
      window.clearInterval(pollRef.current);
      window.clearInterval(classifyPollRef.current);
    };
  }, [loadStatus]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const typing = (e.target as HTMLElement).closest(
        "input, textarea, select, dialog",
      );
      if (e.key !== "/" || e.metaKey || e.ctrlKey || typing) return;
      e.preventDefault();
      searchRef.current?.focus();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const authed = status?.authenticated ?? false;
  const sections = offline ? OFFLINE_SECTIONS : status?.sections ?? null;
  const section =
    sections?.find((s) => s.id === sectionId) ?? sections?.[0] ?? null;
  const serverUrl = offline ? "offline" : (status?.server?.url ?? "");
  // The section on screen, so a slow response for another one is ignored.
  const wantedSection = useRef<string | undefined>(undefined);

  /**
   * Load a section with its staged work. Returns how many changes are left, or
   * null when the library did not load.
   */
  async function loadItems(sec: Section): Promise<number | null> {
    let lib: Library;
    try {
      lib = await api.items(sec.id, sec.kind);
    } catch (e) {
      if (wantedSection.current !== sec.id) return null;
      setLibrary(null);
      setLibraryMissing(e instanceof ApiError && e.status === 404);
      return null;
    }
    if (wantedSection.current !== sec.id) return null;
    const s = reconcile(readStaged(serverUrl, sec.id), lib);
    setLibrary(lib);
    setLibraryMissing(false);
    setEdits(s.edits);
    setCollectionEdits(s.collectionEdits);
    setCollectionOps(s.ops);
    return editCount(s.edits) + collectionEditCount(s.collectionEdits, s.ops);
  }

  useEffect(() => {
    wantedSection.current = section?.id;
    // Staged work stays in localStorage: with no library loaded, clearing the
    // state here is not written back over it.
    setLibrary(null);
    setLibraryMissing(false);
    clearEdits();
    if (section) loadItems(section);
  }, [section?.id, serverUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!library) return;
    writeStaged(serverUrl, library.sectionId, {
      edits,
      collectionEdits,
      ops: collectionOps,
      titles: new Map((library.collections ?? []).map((c) => [c.ratingKey, c.title])),
    });
  }, [library, edits, collectionEdits, collectionOps]); // eslint-disable-line react-hooks/exhaustive-deps

  function pollJob(
    sec: Section,
    onDone?: (error: string | null, left: number) => void,
  ) {
    window.clearInterval(pollRef.current);
    pollRef.current = window.setInterval(async () => {
      const j = await api.refreshStatus(sec.id);
      setJob(j);
      if (!j.running) {
        window.clearInterval(pollRef.current);
        setJob(null);
        const left = j.error ? null : await loadItems(sec);
        const error =
          j.error ?? (left === null ? "the library did not load" : null);
        if (error) setBanner(`Refresh failed: ${error}`);
        onDone?.(error, left ?? 0);
      }
    }, 600);
  }

  async function startRefresh(
    onDone?: (error: string | null, left: number) => void,
  ) {
    if (!section) return;
    setBanner(null);
    const j = await api.refreshStart(section.id, section.kind);
    setJob(j);
    pollJob(section, onDone);
  }

  async function startClassify() {
    if (!section) return;
    setBanner(null);
    try {
      setClassifyJob(await api.classifyStart(section.id, section.kind));
    } catch (e) {
      setBanner(`Classify failed: ${e instanceof Error ? e.message : e}`);
      return;
    }
    window.clearInterval(classifyPollRef.current);
    classifyPollRef.current = window.setInterval(async () => {
      const j = await api.classifyStatus(section.id);
      setClassifyJob(j);
      if (j.running) return;
      window.clearInterval(classifyPollRef.current);
      setClassifyJob(null);
      if (j.error) setBanner(`Classify failed: ${j.error}`);
      else setClassified(j);
    }, 700);
  }

  // An effect and not the poll itself, which would stage against the edits and
  // the library from when the job started.
  useEffect(() => {
    if (!classified) return;
    setClassified(null);
    const { edits: next, changed, skipped } = stageGenres(
      edits,
      items,
      classified.genres ?? {},
    );
    if (changed > 0) {
      bulkEdit(next, `New genres for ${plural(changed, "title")}.`);
      setOpenKey(REVIEW_KEY);
    }
    const failed = classified.failed ?? [];
    setBanner(
      [
        changed > 0
          ? `Classified: ${plural(changed, "title")} with new genres. Review the changes, then save.`
          : "Classified: no title needs new genres.",
        skipped > 0 && `Skipped ${plural(skipped, "title")} with pending changes.`,
        failed.length > 0 && `No answer for ${failed.join(", ")}.`,
      ]
        .filter(Boolean)
        .join(" "),
    );
  }, [classified]); // eslint-disable-line react-hooks/exhaustive-deps

  function confirmDiscard(): boolean {
    const n = totalEditCount;
    if (n === 0) return true;
    return window.confirm(`Discard ${plural(n, "pending change")}?`);
  }

  /** Drop every staged change, genre and collection alike. */
  function clearEdits() {
    setEdits(emptyEdits());
    setCollectionEdits(emptyEdits());
    setCollectionOps(emptyOps());
  }

  function switchSection(id: string) {
    if (id === section?.id || saving) return;
    setExtraChannels([]);
    setSectionId(id);
  }

  const onAdd = (item: Item, genre: string) =>
    setEdits((e) => queueAdd(e, item, genre, item.genres));
  const onRemove = (item: Item, genre: string) =>
    setEdits((e) => queueRemove(e, item, genre, item.genres));

  /** Stage a change to many titles at once, with one Undo for all of it. */
  function bulkEdit(next: Edits, text: string) {
    setEdits(next);
    setToast({ text, undo: () => setEdits(edits), edits: next });
  }

  /** Case-insensitive, because Plex matches tags that way. */
  const findGenre = (name: string) =>
    guide.find(
      (c) => c.kind === "genre" && c.name.toLowerCase() === name.toLowerCase(),
    );

  function newGenre(name: string): string | null {
    if (!name) return "Give the genre a name.";
    const twin = findGenre(name);
    if (twin && twin.count > 0) return `“${twin.name}” already exists.`;
    const g = twin?.name ?? name;
    if (!twin) setExtraChannels((cs) => [...cs, g]);
    setOpenKey(channelKey("genre", g));
    return null;
  }

  function moveGenre(from: string, to: string) {
    const moved = channels
      .find((c) => c.name === from)
      ?.entries.filter((e) => e.status !== "removed").length;
    bulkEdit(
      moveTag(edits, items, from, to, genresOf),
      `Moved ${plural(moved ?? 0, "title")} from ${from} to ${to}.`,
    );
    setOpenKey(channelKey("genre", to));
  }

  function renameGenre(ch: GuideChannel, name: string): string | null {
    if (!name) return "Give the genre a name.";
    if (name === ch.name) return null;
    const twin = findGenre(name);
    if (twin?.key === ch.key)
      return "Plex ignores capital letters in genre names, so this changes nothing.";
    if (twin && twin.count > 0)
      return `“${twin.name}” already exists. Use “Merge into…” to combine them.`;
    moveGenre(ch.name, twin?.name ?? name);
    return null;
  }

  // ---- collections. Every rule lives in state/collections.ts; these only
  // hand it the current state and route what comes back.

  const onCollAdd = (item: Item, title: string) =>
    setCollectionEdits((e) => queueAdd(e, item, title, item.collections ?? []));
  const onCollRemove = (item: Item, title: string) =>
    setCollectionEdits((e) =>
      queueRemove(e, item, title, item.collections ?? []),
    );

  function newCollection(name: string): string | null {
    const next = stageCreate(collectionOps, name, collections);
    if (typeof next === "string") return next;
    setCollectionOps(next);
    setOpenKey(channelKey("collection", name));
    return null;
  }

  function onCollRename(ch: CollectionChannel, title: string): string | null {
    const r = stageRename(
      collectionOps,
      collectionEdits,
      ch.meta ? { ratingKey: ch.meta.ratingKey } : { createTitle: ch.name },
      title,
      collections,
    );
    if (r.error) return r.error;
    if (r.ops) setCollectionOps(r.ops);
    if (r.edits) setCollectionEdits(r.edits);
    if (ch.isNew) setOpenKey(channelKey("collection", title));
    return null;
  }

  function onCollSummary(ch: CollectionChannel, text: string) {
    const meta = ch.meta;
    if (!meta) return;
    setCollectionOps((o) => stageSummary(o, meta, text));
  }

  function onCollDelete(ch: CollectionChannel) {
    const r = ch.isNew
      ? deleteStagedCreate(collectionOps, collectionEdits, ch.name)
      : ch.meta
        ? stageDelete(collectionOps, collectionEdits, ch.meta)
        : null;
    if (!r) return;
    setCollectionOps(r.ops);
    setCollectionEdits(r.edits);
  }

  function onCollUndelete(ch: CollectionChannel) {
    const meta = ch.meta;
    if (!meta) return;
    setCollectionOps((o) => unstageDelete(o, meta.ratingKey));
  }

  /**
   * Undo one staged op from the tray. Creates and deletes go back through
   * state/collections.ts because other state hangs off them (a create owns its
   * membership adds; a delete already dropped everything it shadowed). Renames
   * and summaries are coupled to nothing, so dropping the map entry is the
   * whole undo.
   */
  function onUndoOp(
    kind: "create" | "rename" | "summary" | "delete",
    key: string,
  ) {
    if (kind === "create") {
      const r = deleteStagedCreate(collectionOps, collectionEdits, key);
      setCollectionOps(r.ops);
      setCollectionEdits(r.edits);
      return;
    }
    if (kind === "delete") {
      setCollectionOps((o) => unstageDelete(o, key));
      return;
    }
    setCollectionOps((o) => {
      const next = new Map(kind === "rename" ? o.rename : o.summary);
      next.delete(key);
      return kind === "rename"
        ? { ...o, rename: next }
        : { ...o, summary: next };
    });
  }

  const reloadFailed = (error: string) =>
    `Changes were sent to Plex, but the re-download failed: ${error}. Use Refresh library in the ⋯ menu to see what stuck.`;

  async function save() {
    if (!section || saving || totalEditCount === 0) return;
    setSaving(true);
    setBanner(null);
    let written = false;
    const renamed = current?.coll?.pendingRename;
    try {
      const extra = collectionPayload(
        collectionEdits,
        collectionOps,
        library?.items ?? [],
        library?.collections ?? [],
      );
      const { results, ok } = await api.apply(
        section.id,
        section.kind,
        toPayload(edits, library?.items ?? []),
        extra,
      );
      written = true;
      if (!ok) setApplyResults(results);
      // Nothing is cleared here: the re-download drops what stuck and keeps
      // what did not. Creates without members were never sent, so they go now.
      const empty = new Set(hasEmptyCreates(collectionEdits, collectionOps));
      setCollectionOps((o) => ({
        ...o,
        create: o.create.filter((t) => !empty.has(t)),
      }));
      setExtraChannels([]);
      await startRefresh((error, left) => {
        setSaving(false);
        // Channels are keyed by server name, so follow the open one to its new name.
        if (ok && !error && renamed)
          setOpenKey((k) =>
            k === current?.key ? channelKey("collection", renamed) : k,
          );
        if (error) setBanner(reloadFailed(error));
        else if (ok && left === 0) setBanner("Synced to Plex and re-downloaded ✓");
        else if (ok)
          setBanner(
            `Plex accepted the save, but ${plural(left, "change")} did not show up in the re-download. ${left === 1 ? "It is" : "They are"} still queued.`,
          );
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setSaving(false);
      setBanner(written ? reloadFailed(message) : `Sync failed: ${message}`);
    }
  }

  /** The result belongs to this library, so it has to stay on screen. */
  const busy = saving || !!classifyJob;
  const items = library?.items ?? [];
  const incomplete = items.filter((i) => i.complete === false).length;
  const channels = useMemo(
    () => buildChannels(items, edits, extraChannels, genresOf),
    [items, edits, extraChannels],
  );
  const collections = useMemo(() => library?.collections ?? [], [library]);
  const collectionChannels = useMemo(
    () =>
      buildCollectionChannels(items, collections, collectionEdits, collectionOps),
    [items, collections, collectionEdits, collectionOps],
  );
  const totalEditCount = useMemo(
    () => editCount(edits) + collectionEditCount(collectionEdits, collectionOps),
    [edits, collectionEdits, collectionOps],
  );
  const allGenres = useMemo(
    () => channels.map((c) => c.name),
    [channels],
  );
  const guide = useMemo(
    () => buildGuide(channels, collectionChannels),
    [channels, collectionChannels],
  );
  const toReview = items.filter((i) => edits.has(i.ratingKey));
  const reviewing = openKey === REVIEW_KEY;
  const opened = guide.find((c) => c.key === openKey);
  // A phone shows the list until a channel is picked; a wide window always
  // has room for one, so it starts with the first.
  const current = opened ?? guide[0];
  const title = items.find((i) => i.ratingKey === titleKey);
  const openTitle = (item: Item) => setTitleKey(item.ratingKey);

  function search(q: string) {
    return [
      ...guide
        .filter((c) => c.label.toLowerCase().includes(q))
        .slice(0, 5)
        .map((c) => ({
          key: c.key,
          label: c.label,
          hint: `${c.kind === "genre" ? "Genre" : "Collection"}, ${plural(c.count, "title")}`,
          onPick: () => setOpenKey(c.key),
        })),
      ...items
        .filter((i) => i.title.toLowerCase().includes(q))
        .slice(0, 12)
        .map((i) => ({
          key: i.ratingKey,
          label: i.title,
          hint: String(i.year ?? ""),
          onPick: () => openTitle(i),
        })),
    ];
  }

  // ---------------------------------------------------------------- screens

  if (statusLoading && !status) {
    return <div className="centered pulse">Loading…</div>;
  }
  if (!offline && status && !authed) {
    return (
      <SignIn
        onAuthed={loadStatus}
        onBrowseCached={() => setOffline(true)}
      />
    );
  }
  if (!offline && status && authed && (!status.server || status.serverError)) {
    return (
      <>
        {status.serverError && (
          <div className="banner error">
            Could not reach {status.server?.name}: {status.serverError}
          </div>
        )}
        <ServerPicker onSelected={loadStatus} />
      </>
    );
  }

  return (
    <div className={`app ${opened || reviewing ? "opened" : ""}`}>
      <header className="topbar">
        <h1 className="logo">
          Plex<span>Tags</span>
        </h1>
        <select
          className="library"
          aria-label="Library"
          value={section?.id}
          disabled={busy}
          onChange={(e) => switchSection(e.target.value)}
        >
          {sections?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <Combo
          className="search"
          label="Search titles and channels"
          placeholder="Search titles and channels"
          find={search}
          inputRef={searchRef}
        />
        {classifyJob && (
          <span className="pulse progress">
            {classifyJob.note ?? "Classifying…"}{" "}
            {classifyJob.total ? `${classifyJob.done}/${classifyJob.total}` : ""}
          </span>
        )}
        {job && (
          <span className="pulse progress">
            Downloading… {job.done}/{job.total || "?"}
          </span>
        )}
        <EditsTray
          edits={edits}
          collectionEdits={collectionEdits}
          ops={collectionOps}
          collections={collections}
          items={items}
          saving={saving}
          canSave={!offline}
          onAdd={onAdd}
          onRemove={onRemove}
          onCollAdd={onCollAdd}
          onCollRemove={onCollRemove}
          onUndoOp={onUndoOp}
          onDiscardAll={() => {
            if (!confirmDiscard()) return;
            clearEdits();
            setBanner(null);
          }}
          onSave={save}
        />
        <Popover className="menu" button="⋯" label="More actions">
          {(close) => (
            <>
              <button
                onClick={() => {
                  startRefresh();
                  close();
                }}
                disabled={offline || saving || !section || !!job}
                title={offline ? "Sign in to download from Plex" : undefined}
              >
                Refresh library
              </button>
              <button
                onClick={() => {
                  startClassify();
                  close();
                }}
                disabled={offline || busy || !library || !!job}
                title="Let Jev pick the genres of every title, for you to review before you save"
              >
                Classify genres
              </button>
              <button
                disabled={busy}
                onClick={async () => {
                  if (!offline) await api.logout();
                  setOffline(false);
                  loadStatus();
                  close();
                }}
              >
                {offline ? "Sign in" : "Sign out"}
              </button>
            </>
          )}
        </Popover>
      </header>

      <div className="notices" role="status">
        {banner && (
          <div className="banner">
            <span>{banner}</span>
            <button className="icon" aria-label="Close message" onClick={() => setBanner(null)}>
              ×
            </button>
          </div>
        )}
        {library?.seeded && (
          <div className="banner muted">
            This data comes from the old CLI export. Use Refresh library in the
            ⋯ menu to download fresh data from Plex.
          </div>
        )}
        {incomplete > 0 && (
          <div className="banner muted">
            Plex did not return the full tag list for {plural(incomplete, "title")},
            marked “incomplete”. Use Refresh library in the ⋯ menu to retry.
          </div>
        )}
      </div>

      {!library && libraryMissing && (
        <div className="centered">
          <p>No downloaded data for {section?.title ?? "this library"} yet.</p>
          <button className="primary" onClick={() => startRefresh()} disabled={offline || !!job}>
            Download library
          </button>
        </div>
      )}
      {!library && !libraryMissing && !job && (
        <div className="centered muted">Loading library…</div>
      )}

      {library && (
        <Guide
          guide={guide}
          selected={reviewing ? REVIEW_KEY : current?.key}
          reviewCount={toReview.length}
          onSelect={setOpenKey}
          onNew={(kind) => setDialog({ type: "new", kind })}
        />
      )}
      {library && reviewing && (
        <main>
          <ReviewPane
            items={toReview}
            edits={edits}
            onKeep={(i) =>
              bulkEdit(clearItem(edits, i.ratingKey), `${i.title} keeps its genres.`)
            }
            onOpenTitle={openTitle}
            onBack={() => setOpenKey(null)}
          />
        </main>
      )}
      {library && current && !reviewing && (
        // Keyed, so each channel opens at its top with a clear filter.
        <main key={current.key}>
          <ChannelPane
            channel={current}
            items={items}
            edits={edits}
            onAdd={(i) =>
              (current.kind === "genre" ? onAdd : onCollAdd)(i, current.name)
            }
            onRemove={(i) =>
              (current.kind === "genre" ? onRemove : onCollRemove)(i, current.name)
            }
            onOpenTitle={openTitle}
            onRename={() => setDialog({ type: "rename", channel: current })}
            onMerge={() => setDialog({ type: "merge", channel: current })}
            onSummary={onCollSummary}
            onDelete={onCollDelete}
            onUndelete={onCollUndelete}
            onBack={() => setOpenKey(null)}
          />
        </main>
      )}

      {title && (
        <TitleEditor
          key={title.ratingKey}
          item={title}
          edits={edits}
          allGenres={allGenres}
          onAdd={onAdd}
          onRemove={onRemove}
          collectionEdits={collectionEdits}
          collections={collections}
          stagedCreates={collectionOps.create}
          onCollAdd={onCollAdd}
          onCollRemove={onCollRemove}
          onClose={() => setTitleKey(null)}
        />
      )}

      {dialog?.type === "new" && (
        <NameDialog
          title={`New ${dialog.kind}`}
          action="Create"
          onSubmit={dialog.kind === "genre" ? newGenre : newCollection}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "rename" && (
        <NameDialog
          title={`Rename ${dialog.channel.label}`}
          initial={dialog.channel.label}
          action="Rename"
          onSubmit={(name) =>
            dialog.channel.coll
              ? onCollRename(dialog.channel.coll, name)
              : renameGenre(dialog.channel, name)
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "merge" && (
        <MergeDialog
          from={dialog.channel.name}
          count={dialog.channel.count}
          targets={guide.filter(
            (c) => c.kind === "genre" && c.count > 0 && c.key !== dialog.channel.key,
          )}
          onMerge={(to) => moveGenre(dialog.channel.name, to)}
          onClose={() => setDialog(null)}
        />
      )}

      {applyResults && (
        <Dialog title="Save results" onClose={() => setApplyResults(null)}>
          <p className="muted">
            Some changes failed. The library was downloaded again, so you see
            what Plex really has. The failed changes are still pending.
          </p>
          <div className="results">
            {applyResults.map((r, i) => (
              <div key={i} className={r.ok ? "ok" : "fail"}>
                {r.ok ? "✓" : "✗"} {r.title}: {r.op}
                {!r.ok && ` (${r.status})`}
              </div>
            ))}
          </div>
        </Dialog>
      )}

      <div className="toast" role="status">
        {toast && toast.edits === edits && (
          <>
            <span>{toast.text}</span>
            <button
              className="text"
              onClick={() => {
                toast.undo();
                setToast(null);
              }}
            >
              Undo
            </button>
          </>
        )}
      </div>
    </div>
  );
}
