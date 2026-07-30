import { useEffect, useState } from "react";

export default function SettingsScreen({
  session,
  onBack,
  onLoggedOut,
}: {
  session: { serverUrl: string; username: string };
  onBack: () => void;
  onLoggedOut: () => void;
}) {
  const [launchAtLogin, setLaunchAtLogin] = useState(false);

  useEffect(() => {
    window.pivault.getLaunchAtLogin().then(setLaunchAtLogin);
  }, []);

  async function toggleLaunchAtLogin(checked: boolean) {
    setLaunchAtLogin(checked);
    await window.pivault.setLaunchAtLogin(checked);
  }

  async function logout() {
    const ok = confirm(
      "Αποσύνδεση λογαριασμού;\n\nΌλα τα sync θα σταματήσουν. Τα τοπικά αρχεία και τα αρχεία στον server ΔΕΝ θα διαγραφούν."
    );
    if (!ok) return;
    await window.pivault.logout();
    onLoggedOut();
  }

  return (
    <div className="panel">
      <div className="topbar">
        <button className="linklike" onClick={onBack}>
          ← Shares
        </button>
        <h1>Ρυθμίσεις</h1>
      </div>

      <section className="admin__section">
        <h2>Λογαριασμός</h2>
        <p className="muted">
          {session.username} @ {session.serverUrl}
        </p>
      </section>

      <section className="admin__section">
        <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input type="checkbox" checked={launchAtLogin} onChange={(e) => toggleLaunchAtLogin(e.target.checked)} />
          <span>Εκκίνηση με τα Windows</span>
        </label>
      </section>

      <section className="admin__section">
        <button className="danger-link" onClick={logout}>
          Αποσύνδεση λογαριασμού
        </button>
      </section>
    </div>
  );
}
