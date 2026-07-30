import { useEffect, useState } from "react";
import LoginScreen from "./LoginScreen";
import SharesScreen from "./SharesScreen";
import SettingsScreen from "./SettingsScreen";

type Session = { serverUrl: string; username: string };
type View = "shares" | "settings";

export default function App() {
  const [session, setSession] = useState<Session | null | "loading">("loading");
  const [view, setView] = useState<View>("shares");

  const refresh = () => window.pivault.getSession().then(setSession);

  useEffect(() => {
    refresh();
    return window.pivault.onLoggedOut(() => setSession(null));
  }, []);

  if (session === "loading") return <div className="boot">Φόρτωση…</div>;
  if (!session) return <LoginScreen onDone={refresh} />;

  if (view === "settings")
    return (
      <SettingsScreen
        session={session}
        onBack={() => setView("shares")}
        onLoggedOut={() => {
          setSession(null);
          setView("shares");
        }}
      />
    );

  return <SharesScreen onSettings={() => setView("settings")} />;
}
