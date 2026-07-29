import { useEffect, useState } from "react";
import { shares as sharesApi, type Share } from "./api";

export default function SharesList({
  isAdmin,
  onOpen,
  onAdmin,
  onUsers,
  onSettings,
  onLogout,
}: {
  isAdmin: boolean;
  onOpen: (share: Share) => void;
  onAdmin: () => void;
  onUsers: () => void;
  onSettings: () => void;
  onLogout: () => void;
}) {
  const [list, setList] = useState<Share[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    setErr(null);
    try {
      setList(await sharesApi.list());
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div className="page">
      <div className="topbar">
        <h1>Pi Vault</h1>
        <div className="topbar__actions">
          {isAdmin && <button onClick={onAdmin}>⚙ Διαχείριση shares</button>}
          {isAdmin && <button onClick={onUsers}>👥 Χρήστες</button>}
          <button onClick={onSettings}>👤 Ρυθμίσεις</button>
          <button onClick={onLogout}>Αποσύνδεση</button>
        </div>
      </div>

      {err && <div className="banner">{err}</div>}
      {loading && <div className="muted">Φόρτωση…</div>}

      {!loading && list.length === 0 && !err && (
        <div className="empty-state">
          {isAdmin ? (
            <>
              Δεν υπάρχουν shares ακόμα. Πήγαινε στη{" "}
              <button className="linklike" onClick={onAdmin}>
                Διαχείριση shares
              </button>{" "}
              για να προσθέσεις έναν φάκελο.
            </>
          ) : (
            "Δεν έχεις πρόσβαση σε κανένα share ακόμα. Ζήτα από τον διαχειριστή να σου δώσει πρόσβαση."
          )}
        </div>
      )}

      <div className="share-grid">
        {list.map((s) => (
          <button key={s.id} className="share-card" onClick={() => onOpen(s)}>
            <span className="share-card__icon">🗂</span>
            <span className="share-card__name">{s.name}</span>
            {s.readOnly && <span className="share-card__badge">μόνο ανάγνωση</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
