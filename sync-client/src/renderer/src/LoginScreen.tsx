import { useState } from "react";

export default function LoginScreen({ onDone }: { onDone: () => void }) {
  const [serverUrl, setServerUrl] = useState("http://");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      const r = await window.pivault.login(serverUrl, username, password);
      if (!r.ok) throw new Error(r.error || "login failed");
      onDone();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="wizard">
      <h1>Pi Vault Sync</h1>
      <form onSubmit={submit} className="form">
        <label>
          <span>Server URL</span>
          <input value={serverUrl} onChange={(e) => setServerUrl(e.target.value)} placeholder="http://100.x.x.x:4001" />
        </label>
        <label>
          <span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label>
          <span>Κωδικός</span>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {err && <div className="err">{err}</div>}
        <button disabled={busy}>{busy ? "Σύνδεση…" : "Σύνδεση"}</button>
      </form>
    </div>
  );
}
