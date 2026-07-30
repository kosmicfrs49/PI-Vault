# Pi Vault

A self-hosted, private "cloud drive" — like an SMB share, but with a REST API +
web UI instead of the SMB protocol, and full read/write access control per
user, per folder.

- Admin picks which host folders are exposed as named **shares** (like SMB
  share definitions).
- Per-user, per-share permissions: no access / read-only / read-write.
- Multi-user, with an admin role that manages users, shares, and access.
- **Trusted-hosts allowlist**: every request is checked against a Host header
  allowlist, seeded automatically from whatever host you use for first-run
  setup, manageable afterwards from Settings.
- Optional **Windows desktop sync client** (`sync-client/`, Electron) for
  continuous two-way sync between a local folder and a share — see
  [Windows sync client](#windows-sync-client) below.
- One Docker image (Node/TS backend + React/Vite frontend, single container).

## Quick start

```bash
cp .env.example .env
# edit .env — at minimum set HOST_SHARE_ROOT to the directory you want browsable
docker compose up -d --build
```

Then open `http://<BIND_HOST>:4001` and complete first-run setup. The host you
use for that first request is automatically trusted; add more later from
**Settings → Trusted hosts** if you access it via more than one address (e.g.
both a Tailscale IP and a hostname).

See [.env.example](.env.example) for all configuration options.

## Development

```bash
cd backend && npm install && npm run dev   # http://127.0.0.1:4001
cd frontend && npm install && npm run dev  # http://127.0.0.1:5174, proxies /api to the backend
```

## Windows sync client

`sync-client/` is an Electron desktop app (Windows) that pairs a local folder
with a share and keeps them in continuous two-way sync (build/install
instructions in that folder; the packaged installer is
`sync-client/release/Pi Vault Sync Setup 0.1.0.exe`).

### Choosing the local folder

**Do not pick a folder inside OneDrive, Dropbox, or Google Drive.** Two
independent sync engines on the same files fight each other, and OneDrive in
particular turns idle files into cloud-only placeholders that this client then
sees as changed or cannot read at all. Pick a plain local path such as
`C:\PiVault\<name>`.

Avoid folders that need elevation to write to (the root of `C:\`,
`Program Files`) — UAC elevation is per-process-launch, so there is no way to
grant it "once and for all" to a background app.

### If writes are still denied

Some folders carry an inherited **DENY** entry that silently blocks
delete/rename inside subfolders. OneDrive, for example, sets
`Everyone:(CI)(DENY)(DC)` on its root to protect itself, and `(CI)` propagates
that to everything underneath. In Windows a DENY always beats an ALLOW, so
granting yourself full control does **not** clear it — you have to remove the
DENY entry itself.

Run this **once** in an elevated PowerShell window. It breaks inheritance on
that one folder and strips the DENY there only, leaving the parent's own
protection intact:

```powershell
$p = "C:\path\to\folder"
icacls $p /inheritance:d
icacls $p /remove:d "Everyone" /T /C
icacls $p /grant "$($env:USERNAME):(OI)(CI)F" /T /C
```

`/remove:d` is the part that matters — `/grant` alone cannot override a DENY.
Note that `%USERNAME%` only expands in `cmd.exe`; in PowerShell use
`$env:USERNAME` as above, or your literal username.

Inspect a folder's entries with `icacls "C:\path\to\folder"` — look for any
line containing `(DENY)`.

## Security model

- Single JSON config file (`data/config.json` inside the container, persisted
  in a named volume) holds users (bcrypt-hashed passwords), the shares
  registry, and the trusted-hosts list.
- JWTs are short-lived-per-standards (30 days) and scoped to a user id — a
  demoted or deleted user's existing token stops working immediately since
  permissions are re-checked from disk on every request, not cached in the
  token.
- Every file operation resolves paths against the specific share's root and
  rejects anything that escapes it (path traversal guard), independent of the
  admin-browse root used to create shares in the first place.
