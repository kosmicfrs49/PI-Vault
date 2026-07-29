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
- No two-way sync — files stay on the host, browsed/uploaded/downloaded
  on-demand.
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
