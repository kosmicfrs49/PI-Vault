import { useEffect, useState, useCallback, useRef } from "react";
import { filesApi, type FileEntry, type Share } from "./api";
import { bytes } from "./util";

export default function FileBrowser({ share, onBack }: { share: Share; onBack: () => void }) {
  const api = filesApi(share.id);
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (p: string) => {
      setErr(null);
      try {
        const r = await api.list(p);
        setEntries(r.entries);
      } catch (e) {
        setErr(String(e instanceof Error ? e.message : e));
        setEntries([]);
      }
    },
    [share.id]
  );

  useEffect(() => {
    load(path);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, share.id]);

  const join = (name: string) => (path ? `${path}/${name}` : name);
  const segments = path ? path.split("/") : [];

  function open(entry: FileEntry) {
    if (entry.type === "dir") setPath(join(entry.name));
  }

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      await api.upload(path, file);
      await load(path);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function newFolder() {
    const name = prompt("Όνομα νέου φακέλου:");
    if (!name) return;
    try {
      await api.mkdir(path, name);
      await load(path);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  async function rename(entry: FileEntry) {
    const newName = prompt("Νέο όνομα:", entry.name);
    if (!newName || newName === entry.name) return;
    try {
      await api.rename(join(entry.name), newName);
      await load(path);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  async function move(entry: FileEntry) {
    const dest = prompt(
      "Μετακίνηση σε (πλήρης διαδρομή μέσα στο share, π.χ. archive/" + entry.name + "):",
      join(entry.name)
    );
    if (!dest || dest === join(entry.name)) return;
    try {
      await api.move(join(entry.name), dest);
      await load(path);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  async function remove(entry: FileEntry) {
    if (!confirm(`Διαγραφή "${entry.name}";`)) return;
    try {
      await api.remove(join(entry.name));
      await load(path);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  return (
    <div className="page">
      <div className="topbar">
        <button className="linklike" onClick={onBack}>
          ← Shares
        </button>
        <h1>{share.name}</h1>
        {share.readOnly && <span className="share-card__badge">μόνο ανάγνωση</span>}
      </div>

      <div className="fm__bar">
        <div className="breadcrumb">
          <button onClick={() => setPath("")}>🗀 {share.name}</button>
          {segments.map((seg, i) => (
            <span key={i}>
              <span className="breadcrumb__sep">/</span>
              <button onClick={() => setPath(segments.slice(0, i + 1).join("/"))}>{seg}</button>
            </span>
          ))}
        </div>
        {!share.readOnly && (
          <div className="fm__actions">
            <button onClick={newFolder}>+ Φάκελος</button>
            <button onClick={() => fileInput.current?.click()} disabled={busy}>
              {busy ? "Ανέβασμα…" : "↑ Upload"}
            </button>
            <input ref={fileInput} type="file" hidden onChange={onUpload} />
          </div>
        )}
      </div>

      {err && <div className="banner">{err}</div>}

      <div className="fm__list">
        {path && (
          <button className="fm__row fm__up" onClick={() => setPath(segments.slice(0, -1).join("/"))}>
            <span className="fm__icon">↑</span>
            <span className="fm__name">..</span>
          </button>
        )}
        {entries.map((entry) => (
          <div key={entry.name} className="fm__row">
            <button className="fm__open" onClick={() => open(entry)}>
              <span className="fm__icon">{entry.type === "dir" ? "🗀" : "🗎"}</span>
              <span className="fm__name">{entry.name}</span>
            </button>
            <span className="fm__size">{entry.type === "file" ? bytes(entry.size) : ""}</span>
            <div className="fm__rowactions">
              {entry.type === "file" && (
                <button onClick={() => api.download(join(entry.name), entry.name)} title="Λήψη">
                  ↓
                </button>
              )}
              {!share.readOnly && (
                <>
                  <button onClick={() => rename(entry)} title="Μετονομασία">
                    ✎
                  </button>
                  <button onClick={() => move(entry)} title="Μετακίνηση">
                    ⇄
                  </button>
                  <button onClick={() => remove(entry)} className="danger" title="Διαγραφή">
                    ✕
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
        {entries.length === 0 && !err && <div className="muted empty">Άδειος φάκελος.</div>}
      </div>
    </div>
  );
}
