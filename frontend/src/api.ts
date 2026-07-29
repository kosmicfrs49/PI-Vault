// --- Token storage ---

const TOKEN_KEY = "pivault_token";
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

// Lets App react to an expired/invalid session (kick back to login).
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

function authHeaders(): Record<string, string> {
  const t = getToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, {
    ...init,
    headers: { "Content-Type": "application/json", ...authHeaders(), ...(init?.headers || {}) },
  });
  if (r.status === 401) {
    clearToken();
    onUnauthorized();
    throw new Error("unauthorized");
  }
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new Error(body.error || `${r.status}`);
  }
  return r.json();
}

// --- Auth ---

export const auth = {
  status: () => request<{ configured: boolean }>("/api/setup/status"),
  setup: (username: string, password: string) =>
    request<{ ok: true }>("/api/setup", { method: "POST", body: JSON.stringify({ username, password }) }),
  login: async (username: string, password: string) => {
    const { token } = await request<{ token: string }>("/api/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    setToken(token);
  },
};

// --- Shares ---

export type Permission = "read" | "write";

export interface ShareAccessEntry {
  userId: string;
  permission: Permission;
}

export interface Share {
  id: string;
  name: string;
  readOnly: boolean;
  access?: ShareAccessEntry[]; // only present for admins
}

export const shares = {
  list: () => request<Share[]>("/api/shares"),
};

// --- Settings ---

export const settings = {
  get: () => request<{ username: string; isAdmin: boolean }>("/api/settings"),
  changePassword: (current: string, next: string) =>
    request<{ ok: true }>("/api/settings/password", {
      method: "POST",
      body: JSON.stringify({ current, next }),
    }),
  changeUsername: (password: string, newUsername: string) =>
    request<{ ok: true; username: string }>("/api/settings/username", {
      method: "POST",
      body: JSON.stringify({ password, newUsername }),
    }),
};

// --- Admin: browse the host filesystem + manage shares ---

export interface FileEntry {
  name: string;
  type: "dir" | "file";
  size: number;
  mtimeMs: number;
}

export interface AppUser {
  id: string;
  username: string;
  isAdmin: boolean;
  createdAt: string;
}

export const admin = {
  browse: (path: string, dirsOnly = false) =>
    request<{ path: string; entries: FileEntry[] }>(
      `/api/admin/browse?path=${encodeURIComponent(path)}${dirsOnly ? "&dirsOnly=1" : ""}`
    ),
  createShare: (name: string, hostPath: string) =>
    request<Share>("/api/admin/shares", {
      method: "POST",
      body: JSON.stringify({ name, hostPath }),
    }),
  deleteShare: (id: string) => request<{ ok: true }>(`/api/admin/shares/${id}`, { method: "DELETE" }),
  setShareAccess: (id: string, access: ShareAccessEntry[]) =>
    request<{ id: string; access: ShareAccessEntry[] }>(`/api/admin/shares/${id}/access`, {
      method: "POST",
      body: JSON.stringify({ access }),
    }),

  users: {
    list: () => request<AppUser[]>("/api/admin/users"),
    create: (username: string, password: string, isAdmin: boolean) =>
      request<AppUser>("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({ username, password, isAdmin }),
      }),
    remove: (id: string) => request<{ ok: true }>(`/api/admin/users/${id}`, { method: "DELETE" }),
    setAdmin: (id: string, isAdmin: boolean) =>
      request<{ ok: true }>(`/api/admin/users/${id}/admin`, {
        method: "POST",
        body: JSON.stringify({ isAdmin }),
      }),
  },

  trustedHosts: {
    list: () => request<string[]>("/api/admin/trusted-hosts"),
    add: (host: string) =>
      request<string[]>("/api/admin/trusted-hosts", { method: "POST", body: JSON.stringify({ host }) }),
    remove: (host: string) =>
      request<string[]>(`/api/admin/trusted-hosts/${encodeURIComponent(host)}`, { method: "DELETE" }),
  },
};

// --- Per-share file operations ---

export function filesApi(shareId: string) {
  const base = `/api/shares/${shareId}/files`;
  return {
    list: (path: string) =>
      request<{ path: string; entries: FileEntry[] }>(`${base}?path=${encodeURIComponent(path)}`),
    mkdir: (path: string, name: string) =>
      request<{ ok: true }>(`${base}/mkdir`, { method: "POST", body: JSON.stringify({ path, name }) }),
    rename: (path: string, newName: string) =>
      request<{ ok: true }>(`${base}/rename`, { method: "POST", body: JSON.stringify({ path, newName }) }),
    move: (srcPath: string, destPath: string) =>
      request<{ ok: true }>(`${base}/move`, { method: "POST", body: JSON.stringify({ srcPath, destPath }) }),
    remove: (path: string) => request<{ ok: true }>(`${base}?path=${encodeURIComponent(path)}`, { method: "DELETE" }),

    async upload(dirPath: string, file: File): Promise<void> {
      const fd = new FormData();
      fd.append("file", file);
      const r = await fetch(`${base}/upload?path=${encodeURIComponent(dirPath)}`, {
        method: "POST",
        headers: authHeaders(), // no Content-Type — browser sets the multipart boundary
        body: fd,
      });
      if (r.status === 401) {
        clearToken();
        onUnauthorized();
        throw new Error("unauthorized");
      }
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `${r.status}`);
    },

    async download(filePath: string, name: string): Promise<void> {
      const r = await fetch(`${base}/download?path=${encodeURIComponent(filePath)}`, {
        headers: authHeaders(),
      });
      if (!r.ok) throw new Error(`${r.status}`);
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    },
  };
}
