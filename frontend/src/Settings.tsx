import { useEffect, useState, useCallback } from "react";
import { admin, settings } from "./api";

export default function Settings({ onBack }: { onBack: () => void }) {
  const [username, setUsername] = useState("");
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    settings
      .get()
      .then((s) => {
        setUsername(s.username);
        setIsAdmin(s.isAdmin);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="page">
      <div className="topbar">
        <button className="linklike" onClick={onBack}>
          ← Shares
        </button>
        <h1>Ρυθμίσεις</h1>
      </div>

      <section className="admin__section">
        <h2>Λογαριασμός</h2>
        <p className="muted">
          Συνδεδεμένος ως {username} {isAdmin && <span className="share-card__badge">admin</span>}
        </p>
      </section>

      <ChangeUsernameForm current={username} onChanged={setUsername} />
      <ChangePasswordForm />
      {isAdmin && <TrustedHostsSection />}
    </div>
  );
}

function TrustedHostsSection() {
  const [hosts, setHosts] = useState<string[]>([]);
  const [newHost, setNewHost] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setHosts(await admin.trustedHosts.list());
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function addHost(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      setHosts(await admin.trustedHosts.add(newHost));
      setNewHost("");
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  async function removeHost(h: string) {
    if (!confirm(`Αφαίρεση "${h}" από τα trusted hosts;`)) return;
    try {
      setHosts(await admin.trustedHosts.remove(h));
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }

  return (
    <section className="admin__section">
      <h2>Trusted hosts</h2>
      <p className="muted">
        Μόνο αιτήματα με Host header μέσα σε αυτή τη λίστα γίνονται δεκτά (π.χ. το Tailscale IP ή ένα
        hostname σαν "pi5:4001"). Το πρώτο μπήκε αυτόματα κατά το setup.
      </p>

      {err && <div className="auth__err">{err}</div>}

      <div className="admin__existing">
        {hosts.map((h) => (
          <div key={h} className="admin__existing-row">
            <span>{h}</span>
            <button className="danger" onClick={() => removeHost(h)}>
              Αφαίρεση
            </button>
          </div>
        ))}
      </div>

      <form onSubmit={addHost} className="auth__form" style={{ maxWidth: 340, marginTop: 12 }}>
        <label className="auth__field">
          <span>Νέο trusted host (π.χ. pi5:4001)</span>
          <input value={newHost} onChange={(e) => setNewHost(e.target.value)} />
        </label>
        <button className="auth__btn" disabled={busy}>
          {busy ? "Προσθήκη…" : "Προσθήκη host"}
        </button>
      </form>
    </section>
  );
}

function ChangeUsernameForm({ current, onChanged }: { current: string; onChanged: (u: string) => void }) {
  const [password, setPassword] = useState("");
  const [newUsername, setNewUsername] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setOk(false);
    setBusy(true);
    try {
      const r = await settings.changeUsername(password, newUsername);
      onChanged(r.username);
      setOk(true);
      setPassword("");
      setNewUsername("");
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin__section">
      <h2>Αλλαγή username</h2>
      <form onSubmit={submit} className="auth__form" style={{ maxWidth: 340 }}>
        <label className="auth__field">
          <span>Νέο username (τουλάχιστον 3 χαρακτήρες)</span>
          <input value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder={current} />
        </label>
        <label className="auth__field">
          <span>Κωδικός (επιβεβαίωση)</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err && <div className="auth__err">{err}</div>}
        {ok && <div className="muted">Το username άλλαξε.</div>}
        <button className="auth__btn" disabled={busy}>
          {busy ? "Αποθήκευση…" : "Αλλαγή username"}
        </button>
      </form>
    </section>
  );
}

function ChangePasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setOk(false);
    if (next !== confirm) return setErr("Οι νέοι κωδικοί δεν ταιριάζουν.");
    setBusy(true);
    try {
      await settings.changePassword(current, next);
      setOk(true);
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="admin__section">
      <h2>Αλλαγή κωδικού</h2>
      <form onSubmit={submit} className="auth__form" style={{ maxWidth: 340 }}>
        <label className="auth__field">
          <span>Τρέχων κωδικός</span>
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </label>
        <label className="auth__field">
          <span>Νέος κωδικός (τουλάχιστον 10 χαρακτήρες)</span>
          <input type="password" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <label className="auth__field">
          <span>Επιβεβαίωση νέου κωδικού</span>
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {err && <div className="auth__err">{err}</div>}
        {ok && <div className="muted">Ο κωδικός άλλαξε.</div>}
        <button className="auth__btn" disabled={busy}>
          {busy ? "Αποθήκευση…" : "Αλλαγή κωδικού"}
        </button>
      </form>
    </section>
  );
}
