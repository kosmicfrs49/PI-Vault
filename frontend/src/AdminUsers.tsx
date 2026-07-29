import { useEffect, useState, useCallback } from "react";
import { admin, type AppUser } from "./api";

export default function AdminUsers({ onBack }: { onBack: () => void }) {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setUsers(await admin.users.list());
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function createUser(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await admin.users.create(username, password, isAdmin);
      setUsername("");
      setPassword("");
      setIsAdmin(false);
      await load();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleAdmin(u: AppUser) {
    try {
      await admin.users.setAdmin(u.id, !u.isAdmin);
      await load();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  async function removeUser(u: AppUser) {
    if (!confirm(`Διαγραφή χρήστη "${u.username}";`)) return;
    try {
      await admin.users.remove(u.id);
      await load();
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
        <h1>Χρήστες</h1>
      </div>

      {err && <div className="banner">{err}</div>}

      <section className="admin__section">
        <h2>Υπάρχοντες χρήστες</h2>
        <div className="admin__existing">
          {users.map((u) => (
            <div key={u.id} className="admin__existing-row">
              <span>
                👤 {u.username} {u.isAdmin && <span className="share-card__badge">admin</span>}
              </span>
              <div className="fm__rowactions">
                <button onClick={() => toggleAdmin(u)}>{u.isAdmin ? "Αφαίρεση admin" : "Κάνε admin"}</button>
                <button className="danger" onClick={() => removeUser(u)}>
                  Διαγραφή
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="admin__section">
        <h2>Νέος χρήστης</h2>
        <form onSubmit={createUser} className="auth__form" style={{ maxWidth: 340 }}>
          <label className="auth__field">
            <span>Username (τουλάχιστον 3 χαρακτήρες)</span>
            <input value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label className="auth__field">
            <span>Κωδικός (τουλάχιστον 10 χαρακτήρες)</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          <label className="auth__field" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={isAdmin} onChange={(e) => setIsAdmin(e.target.checked)} />
            <span>Δικαιώματα διαχειριστή</span>
          </label>
          <button className="auth__btn" disabled={busy}>
            {busy ? "Δημιουργία…" : "Δημιουργία χρήστη"}
          </button>
        </form>
      </section>
    </div>
  );
}
