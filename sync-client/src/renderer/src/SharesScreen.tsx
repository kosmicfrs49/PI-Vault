import { useEffect, useState, useCallback } from "react";
import type { PairStatus, Share, SyncStatusUpdate } from "../../shared/types";

const INTERVAL_OPTIONS: Array<[number, string]> = [
  [15, "15 δευτερόλεπτα"],
  [30, "30 δευτερόλεπτα"],
  [60, "1 λεπτό"],
  [300, "5 λεπτά"],
  [900, "15 λεπτά"],
  [1800, "30 λεπτά"],
  [3600, "1 ώρα"],
];

export default function SharesScreen({ onSettings }: { onSettings: () => void }) {
  const [shares, setShares] = useState<Share[]>([]);
  const [pairs, setPairs] = useState<PairStatus[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [addingShareId, setAddingShareId] = useState<string | null>(null);
  const [intervalChoice, setIntervalChoice] = useState<Record<string, number>>({});

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([window.pivault.listShares(), window.pivault.listPairs()]);
      setShares(s);
      setPairs(p);
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    }
  }, []);

  useEffect(() => {
    load();
    return window.pivault.onPairsChanged(setPairs);
  }, [load]);

  function pairFor(shareId: string): PairStatus | undefined {
    return pairs.find((p) => p.pair.shareId === shareId);
  }

  async function addSync(share: Share) {
    setAddingShareId(share.id);
    setErr(null);
    try {
      const folder = await window.pivault.pickFolder();
      if (!folder) return;
      const info = await window.pivault.folderInfo(folder);
      if (info.exists && !info.empty) {
        const ok = confirm(
          "Ο φάκελος δεν είναι άδειος — ο πρώτος συγχρονισμός θα συγχωνεύσει το περιεχόμενο, δεν θα σβήσει τίποτα. Συνέχεια;"
        );
        if (!ok) return;
      }
      const intervalSec = intervalChoice[share.id] ?? 60;
      const r = await window.pivault.addPair(share.id, share.name, folder, intervalSec);
      if (!r.ok) throw new Error(r.error || "add failed");
      await load();
    } catch (e) {
      setErr(String(e instanceof Error ? e.message : e));
    } finally {
      setAddingShareId(null);
    }
  }

  async function changeInterval(p: PairStatus, intervalSec: number) {
    setIntervalChoice((prev) => ({ ...prev, [p.pair.shareId]: intervalSec }));
    await window.pivault.setPairInterval(p.pair.id, intervalSec);
    await load();
  }

  async function removeSync(p: PairStatus) {
    const ok = confirm(
      `Αφαίρεση sync για "${p.pair.shareName}";\n\nΤα τοπικά αρχεία στο ${p.pair.localFolderPath} ΔΕΝ θα διαγραφούν, ούτε τα αρχεία στον server. Απλά θα σταματήσει ο συγχρονισμός.`
    );
    if (!ok) return;
    await window.pivault.removePair(p.pair.id);
    await load();
  }

  return (
    <div className="panel">
      <div className="topbar">
        <h1>Pi Vault Sync</h1>
        <button className="linklike" onClick={onSettings}>
          ⚙ Ρυθμίσεις
        </button>
      </div>

      {err && <div className="err">{err}</div>}
      {shares.length === 0 && !err && <p className="muted">Δεν έχεις πρόσβαση σε κανένα share.</p>}

      <div className="share-list">
        {shares.map((share) => {
          const p = pairFor(share.id);
          return (
            <div key={share.id} className="share-row">
              <div className="share-row__main">
                <span className="share-row__name">
                  🗂 {share.name} {share.readOnly && <span className="badge">μόνο ανάγνωση</span>}
                </span>
                {p && <span className="muted">{p.pair.localFolderPath}</span>}
                {p && <span className="pair-status">{statusLabel(p.status.state)}</span>}
                {p?.status.state === "error" && <div className="err">{p.status.lastError}</div>}
              </div>
              <div className="share-row__actions">
                <select
                  aria-label="Συχνότητα ελέγχου"
                  value={p ? p.pair.syncIntervalSec : intervalChoice[share.id] ?? 60}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (p) void changeInterval(p, v);
                    else setIntervalChoice((prev) => ({ ...prev, [share.id]: v }));
                  }}
                >
                  {INTERVAL_OPTIONS.map(([sec, label]) => (
                    <option key={sec} value={sec}>
                      κάθε {label}
                    </option>
                  ))}
                </select>
                {!p && (
                  <button disabled={addingShareId === share.id} onClick={() => addSync(share)}>
                    {addingShareId === share.id ? "…" : "+ Προσθήκη sync"}
                  </button>
                )}
                {p && (
                  <>
                    <button
                      onClick={() =>
                        p.status.state === "paused" ? window.pivault.resumePair(p.pair.id) : window.pivault.pausePair(p.pair.id)
                      }
                    >
                      {p.status.state === "paused" ? "Συνέχιση" : "Παύση"}
                    </button>
                    <button onClick={() => window.pivault.syncPairNow(p.pair.id)}>Τώρα</button>
                    <button className="danger-link" onClick={() => removeSync(p)}>
                      Αφαίρεση
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function statusLabel(s: SyncStatusUpdate["state"]): string {
  switch (s) {
    case "idle":
      return "✅ Ενημερωμένο";
    case "syncing":
      return "🔄 Συγχρονισμός…";
    case "paused":
      return "⏸ Σε παύση";
    case "error":
      return "⚠️ Σφάλμα";
  }
}
