import { useEffect, useState, useCallback } from "react";
import { admin, shares as sharesApi, type AppUser, type FileEntry, type Permission, type Share } from "./api";

export default function AdminShares({ onBack }: { onBack: () => void }) {
  const [existing, setExisting] = useState<Share[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [editingAccessFor, setEditingAccessFor] = useState<string | null>(null);

  const loadExisting = useCallback(async () => {
    try {
      setExisting(await sharesApi.list());
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }, []);

  const loadUsers = useCallback(async () => {
    try {
      setUsers(await admin.users.list());
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }, []);

  const loadBrowse = useCallback(async (p: string) => {
    setErr(null);
    try {
      const r = await admin.browse(p, true);
      setEntries(r.entries);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
      setEntries([]);
    }
  }, []);

  useEffect(() => {
    loadExisting();
    loadUsers();
  }, [loadExisting, loadUsers]);

  useEffect(() => {
    loadBrowse(path);
  }, [path, loadBrowse]);

  const segments = path ? path.split("/") : [];
  const nonAdminUsers = users.filter((u) => !u.isAdmin);

  async function createShareHere() {
    const suggested = segments[segments.length - 1] || "root";
    const name = prompt("Όνομα share:", suggested);
    if (!name) return;
    try {
      await admin.createShare(name, path);
      await loadExisting();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  async function removeShare(s: Share) {
    if (!confirm(`Κατάργηση share "${s.name}"; (τα αρχεία ΔΕΝ διαγράφονται)`)) return;
    try {
      await admin.deleteShare(s.id);
      await loadExisting();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  /** "" = καμία πρόσβαση, "read" ή "write" — replaces this user's entry in the share's access list. */
  async function setUserPermission(share: Share, userId: string, permission: Permission | "") {
    const current = (share.access ?? []).filter((a) => a.userId !== userId);
    const next = permission ? [...current, { userId, permission }] : current;
    try {
      await admin.setShareAccess(share.id, next);
      await loadExisting();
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
        <h1>Διαχείριση shares</h1>
      </div>

      {err && <div className="banner">{err}</div>}

      <section className="admin__section">
        <h2>Υπάρχοντα shares</h2>
        {existing.length === 0 && <div className="muted">Κανένα share ακόμα.</div>}
        <div className="admin__existing">
          {existing.map((s) => (
            <div key={s.id}>
              <div className="admin__existing-row">
                <span>
                  🗂 {s.name}{" "}
                  <span className="share-card__badge">{(s.access ?? []).length} χρήστες</span>
                </span>
                <div className="fm__rowactions">
                  <button onClick={() => setEditingAccessFor(editingAccessFor === s.id ? null : s.id)}>
                    🔑 Πρόσβαση
                  </button>
                  <button className="danger" onClick={() => removeShare(s)}>
                    Κατάργηση
                  </button>
                </div>
              </div>
              {editingAccessFor === s.id && (
                <div
                  className="admin__existing-row"
                  style={{ flexDirection: "column", alignItems: "flex-start", gap: 8 }}
                >
                  {nonAdminUsers.length === 0 && (
                    <span className="muted">Δεν υπάρχουν μη-admin χρήστες ακόμα.</span>
                  )}
                  {nonAdminUsers.map((u) => {
                    const entry = (s.access ?? []).find((a) => a.userId === u.id);
                    return (
                      <label key={u.id} style={{ display: "flex", gap: 10, alignItems: "center" }}>
                        <span style={{ minWidth: 120 }}>{u.username}</span>
                        <select
                          value={entry?.permission ?? ""}
                          onChange={(e) =>
                            setUserPermission(s, u.id, e.target.value as Permission | "")
                          }
                        >
                          <option value="">Καμία πρόσβαση</option>
                          <option value="read">Μόνο ανάγνωση</option>
                          <option value="write">Πλήρης πρόσβαση</option>
                        </select>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="admin__section">
        <h2>Δημιουργία νέου share</h2>
        <p className="muted">Περιήγηση στους φακέλους του Pi και επιλογή ενός για να γίνει share.</p>

        <div className="fm__bar">
          <div className="breadcrumb">
            <button onClick={() => setPath("")}>🗀 root</button>
            {segments.map((seg, i) => (
              <span key={i}>
                <span className="breadcrumb__sep">/</span>
                <button onClick={() => setPath(segments.slice(0, i + 1).join("/"))}>{seg}</button>
              </span>
            ))}
          </div>
          <div className="fm__actions">
            <button onClick={createShareHere}>+ Share εδώ</button>
          </div>
        </div>

        <div className="fm__list">
          {path && (
            <button className="fm__row fm__up" onClick={() => setPath(segments.slice(0, -1).join("/"))}>
              <span className="fm__icon">↑</span>
              <span className="fm__name">..</span>
            </button>
          )}
          {entries.map((entry) => (
            <button
              key={entry.name}
              className="fm__row fm__open"
              onClick={() => setPath(path ? `${path}/${entry.name}` : entry.name)}
            >
              <span className="fm__icon">🗀</span>
              <span className="fm__name">{entry.name}</span>
            </button>
          ))}
          {entries.length === 0 && !err && <div className="muted empty">Κανένας υποφάκελος.</div>}
        </div>
      </section>
    </div>
  );
}
