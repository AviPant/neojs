// Per-tab session, so a refresh rejoins as the same player. sessionStorage is per tab,
// so two tabs are two players. Every access is guarded: storage can be blocked.

export interface Session {
  code: string;
  token: string;
  name: string;
}

const KEY = "sdr:session";
const NAME_KEY = "sdr:name"; // convenience only: pre-fills the name box

export function loadSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const s = raw ? (JSON.parse(raw) as Partial<Session>) : null;
    return s && typeof s.code === "string" && typeof s.token === "string" ? { code: s.code, token: s.token, name: s.name ?? "" } : null;
  } catch {
    return null;
  }
}

export function saveSession(s: Session): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(s));
    localStorage.setItem(NAME_KEY, s.name);
  } catch {
    // storage blocked: the game still works, a refresh just won't rejoin
  }
}

export function clearSession(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

export function lastName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}
