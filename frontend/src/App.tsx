import { useEffect, useState, useCallback } from "react";
import { auth, settings, getToken, clearToken, setUnauthorizedHandler, type Share } from "./api";
import { SetupScreen, LoginScreen } from "./Auth";
import SharesList from "./SharesList";
import FileBrowser from "./FileBrowser";
import AdminShares from "./AdminShares";
import AdminUsers from "./AdminUsers";
import Settings from "./Settings";

type Gate = "loading" | "setup" | "login" | "ready";
type View =
  | { kind: "shares" }
  | { kind: "browse"; share: Share }
  | { kind: "admin" }
  | { kind: "users" }
  | { kind: "settings" };

export default function App() {
  const [gate, setGate] = useState<Gate>("loading");
  const [view, setView] = useState<View>({ kind: "shares" });
  const [isAdmin, setIsAdmin] = useState(false);

  const decide = useCallback(async () => {
    try {
      const { configured } = await auth.status();
      if (!configured) return setGate("setup");
      setGate(getToken() ? "ready" : "login");
    } catch {
      setGate("login");
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setGate("login"));
    decide();
  }, [decide]);

  useEffect(() => {
    if (gate === "ready") settings.get().then((s) => setIsAdmin(s.isAdmin)).catch(() => {});
  }, [gate]);

  function logout() {
    clearToken();
    setGate("login");
  }

  if (gate === "loading") return <div className="boot">Φόρτωση…</div>;
  if (gate === "setup") return <SetupScreen onDone={() => setGate("ready")} />;
  if (gate === "login") return <LoginScreen onDone={() => setGate("ready")} />;

  if (view.kind === "browse")
    return <FileBrowser share={view.share} onBack={() => setView({ kind: "shares" })} />;
  if (view.kind === "admin") return <AdminShares onBack={() => setView({ kind: "shares" })} />;
  if (view.kind === "users") return <AdminUsers onBack={() => setView({ kind: "shares" })} />;
  if (view.kind === "settings") return <Settings onBack={() => setView({ kind: "shares" })} />;

  return (
    <SharesList
      isAdmin={isAdmin}
      onOpen={(share) => setView({ kind: "browse", share })}
      onAdmin={() => setView({ kind: "admin" })}
      onUsers={() => setView({ kind: "users" })}
      onSettings={() => setView({ kind: "settings" })}
      onLogout={logout}
    />
  );
}
