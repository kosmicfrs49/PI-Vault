import { useState } from "react";
import { auth } from "./api";

/** First-run screen: create the admin account, then log straight in. */
export function SetupScreen({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (password !== confirm) return setErr("Οι κωδικοί δεν ταιριάζουν.");
    setBusy(true);
    try {
      await auth.setup(username, password);
      await auth.login(username, password);
      onDone();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Pi Vault" subtitle="Δημιούργησε τον λογαριασμό διαχειριστή">
      <form onSubmit={submit} className="auth__form">
        <Field label="Username (τουλάχιστον 3 χαρακτήρες)" value={username} onChange={setUsername} autoFocus />
        <Field label="Κωδικός (τουλάχιστον 10 χαρακτήρες)" type="password" value={password} onChange={setPassword} />
        <Field label="Επιβεβαίωση κωδικού" type="password" value={confirm} onChange={setConfirm} />
        {err && <div className="auth__err">{err}</div>}
        <button className="auth__btn" disabled={busy}>
          {busy ? "Δημιουργία…" : "Δημιουργία διαχειριστή"}
        </button>
      </form>
    </AuthShell>
  );
}

/** Returning user: log in. */
export function LoginScreen({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await auth.login(username, password);
      onDone();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Pi Vault" subtitle="Σύνδεση">
      <form onSubmit={submit} className="auth__form">
        <Field label="Username" value={username} onChange={setUsername} autoFocus />
        <Field label="Κωδικός" type="password" value={password} onChange={setPassword} />
        {err && <div className="auth__err">{err}</div>}
        <button className="auth__btn" disabled={busy}>
          {busy ? "Σύνδεση…" : "Σύνδεση"}
        </button>
      </form>
    </AuthShell>
  );
}

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="auth">
      <div className="auth__card">
        <div className="auth__logo">🔒</div>
        <h1 className="auth__title">{title}</h1>
        <p className="auth__subtitle">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  autoFocus?: boolean;
}) {
  return (
    <label className="auth__field">
      <span>{label}</span>
      <input type={type} value={value} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
