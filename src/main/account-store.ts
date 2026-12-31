// @lat: [[hermes-account-login#Account store]]
import { safeStorage } from "electron";
import { existsSync, readdirSync, readFileSync, unlinkSync } from "fs";
import { join } from "path";
import { isValidProfileName, profileHome, safeWriteFile } from "./utils";
import { HERMES_HOME } from "./installer";
import { getApiUrl, normalizeApiUrl } from "./api-url";
import type {
  ChatRoutingConsent,
  ChatRoutingQuota,
} from "../shared/chat-routing";

// Persists the Hermes account session obtained via device login (see
// hermes-account.ts). The bearer access token is encrypted at rest with the OS
// keychain via Electron safeStorage — same approach as wallet-store.ts — and
// never leaves the main process. The renderer only ever sees the public profile.

const ACCOUNT_FILE = import.meta.env.DEV ? "account.dev.json" : "account.json";

export interface AccountUser {
  id: string;
  email: string | null;
  name: string | null;
  avatarUrl: string | null;
}

interface StoredAccount {
  version: 1;
  apiUrl: string;
  encryptedAccessToken: string;
  chatRoutingEnabled?: boolean;
  chatRoutingPause?: ChatRoutingQuota;
  user: AccountUser;
}

/** Public view the renderer receives — no token. */
export interface PublicAccount {
  apiUrl: string;
  user: AccountUser;
}

// profileHome() already normalizes the name (invalid/empty → default profile),
// so the store doesn't re-validate here.
function accountPath(profile?: string): string {
  return join(profileHome(profile), ACCOUNT_FILE);
}

function readAccountFile(profile?: string): StoredAccount | null {
  const file = accountPath(profile);
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(
      readFileSync(file, "utf-8"),
    ) as Partial<StoredAccount>;
    if (
      parsed &&
      parsed.version === 1 &&
      typeof parsed.apiUrl === "string" &&
      typeof parsed.encryptedAccessToken === "string" &&
      parsed.user &&
      typeof parsed.user.id === "string" &&
      (!import.meta.env.DEV || normalizeApiUrl(parsed.apiUrl) === getApiUrl())
    ) {
      return parsed as StoredAccount;
    }
  } catch {
    // Corrupt file: treat as signed out.
  }
  return null;
}

/** The signed-in account for a profile (without the token), or null. */
export function getAccount(profile?: string): PublicAccount | null {
  const stored = readAccountFile(profile);
  if (!stored) return null;
  // Normalize on read so a URL stored as http:// by an earlier login is
  // corrected (remote http→https) without forcing a re-login — the sync path
  // fetches this apiUrl, and the bearer wouldn't survive an http→https redirect.
  return { apiUrl: normalizeApiUrl(stored.apiUrl), user: stored.user };
}

/** Decrypt and return the bearer token for authenticated backend calls, or null. */
export function getAccessToken(profile?: string): string | null {
  const stored = readAccountFile(profile);
  if (!stored) return null;
  try {
    return safeStorage.decryptString(
      Buffer.from(stored.encryptedAccessToken, "base64"),
    );
  } catch {
    return null;
  }
}

// @lat: [[chat-routing#Device consent]]
// Local expiry is a privacy preflight only. The backend verifies the signature
// and checks that the user still exists before invoking Jev.
export function getChatRoutingSession(
  requireConsent = true,
): (ChatRoutingConsent & { token: string }) | null {
  const profile = findAccountProfile();
  if (!profile) return null;
  const account = readAccountFile(profile);
  if (
    !account?.user.id ||
    (requireConsent && account.chatRoutingEnabled !== true) ||
    normalizeApiUrl(account.apiUrl) !== getApiUrl()
  )
    return null;
  const token = getAccessToken(profile);
  if (!token) return null;
  try {
    const [body, signature, extra] = token.split(".");
    if (!body || !signature || extra !== undefined) return null;
    const { uid, iat } = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    );
    if (
      uid !== account.user.id ||
      !Number.isSafeInteger(iat) ||
      Date.now() - iat >= 30 * 24 * 60 * 60 * 1000
    )
      return null;
  } catch {
    return null;
  }
  const pause = currentChatRoutingQuota(account.chatRoutingPause);
  return {
    accountId: account.user.id,
    enabled: account.chatRoutingEnabled === true,
    ...(pause?.remaining === 0 && { quota: pause }),
    token,
  };
}

export function getChatRoutingConsent(): ChatRoutingConsent | null {
  const session = getChatRoutingSession(false);
  if (!session) return null;
  const { accountId, enabled, quota } = session;
  return { accountId, enabled, ...(quota && { quota }) };
}

/** Discard stale or malformed quota data, including any unrecognized fields. */
export function currentChatRoutingQuota(raw: unknown): ChatRoutingQuota | null {
  if (!raw || typeof raw !== "object") return null;
  const { limit, remaining, resetAt } = raw as ChatRoutingQuota;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 0 ||
    !Number.isSafeInteger(remaining) ||
    remaining < 0 ||
    remaining > limit ||
    !Number.isSafeInteger(resetAt) ||
    resetAt <= Date.now() ||
    resetAt > Date.now() + 86_400_000
  )
    return null;
  return { limit, remaining, resetAt };
}

// @lat: [[chat-routing#Daily pause]]
// Store only exhaustion, never a local counter. The server owns the usage
// count across devices. A stale in-flight response cannot refill the quota.
export function rememberChatRoutingQuota(
  token: string,
  quota: ChatRoutingQuota,
): ChatRoutingQuota | null {
  const session = getChatRoutingSession(false);
  if (!session || session.token !== token) return null;
  const previous = session.quota;
  if (
    previous &&
    previous.resetAt === quota.resetAt &&
    previous.limit === quota.limit
  )
    return previous;
  if (!previous && quota.remaining > 0) return quota;
  const profile = findAccountProfile();
  const account = profile && readAccountFile(profile);
  if (!profile || !account || account.user.id !== session.accountId)
    return null;
  if (quota.remaining === 0) account.chatRoutingPause = quota;
  else delete account.chatRoutingPause;
  try {
    safeWriteFile(accountPath(profile), JSON.stringify(account, null, 2));
  } catch {
    // A read-only account store must not invalidate the final allowed selection.
  }
  return quota;
}

export function setChatRoutingConsent(
  enabled: boolean,
  accountId: string,
): boolean {
  const profile = findAccountProfile();
  const account = profile && readAccountFile(profile);
  if (
    !profile ||
    !account ||
    !accountId ||
    account.user.id !== accountId ||
    typeof enabled !== "boolean" ||
    (enabled && getChatRoutingConsent()?.accountId !== accountId)
  ) {
    throw new Error(
      "The signed-in account changed. Refresh settings and try again.",
    );
  }
  // Save alongside this login. Sign-out and a fresh login both reset consent.
  safeWriteFile(
    accountPath(profile),
    JSON.stringify({ ...account, chatRoutingEnabled: enabled }, null, 2),
  );
  return enabled;
}

export function saveAccount(
  profile: string | undefined,
  data: { apiUrl: string; accessToken: string; user: AccountUser },
): void {
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("Secure storage is not available on this device.");
  }
  const stored: StoredAccount = {
    version: 1,
    apiUrl: data.apiUrl,
    encryptedAccessToken: safeStorage
      .encryptString(data.accessToken)
      .toString("base64"),
    user: data.user,
  };
  safeWriteFile(accountPath(profile), JSON.stringify(stored, null, 2));
}

/**
 * Find which profile home holds a stored account, app-wide. The device login
 * can save an account file under a named profile. Features like agent sync
 * act on all profiles at once and need the account wherever it lives. Checks
 * the default home first, then each named profile (plain fs
 * scan; deliberately avoids listProfiles(), which shells out to the CLI).
 * Returns the profile name to pass to getAccount()/getAccessToken(), or null
 * when signed out everywhere.
 */
export function findAccountProfile(): string | null {
  if (readAccountFile(undefined)) return "default";
  const profilesDir = join(HERMES_HOME, "profiles");
  let names: string[];
  try {
    names = readdirSync(profilesDir);
  } catch {
    return null;
  }
  for (const name of names.sort()) {
    // Stray dirs with names profileHome() would reject can't hold a profile.
    if (!isValidProfileName(name) || name === "default") continue;
    if (
      existsSync(join(profilesDir, name, ACCOUNT_FILE)) &&
      readAccountFile(name)
    ) {
      return name;
    }
  }
  return null;
}

/** Sign out: remove the stored account for a profile. */
export function clearAccount(profile?: string): void {
  const file = accountPath(profile);
  if (!existsSync(file)) return;
  try {
    unlinkSync(file);
  } catch {
    // Best-effort — the token is encrypted at rest regardless.
  }
}

/**
 * Sign out everywhere: the account is device-wide, so logout must remove
 * the current build's account files from the profile homes that hold them.
 * Older versions could leave multiple files when signing in from different
 * profiles, and any one can keep the device signed in. The seen-guard stops the
 * sweep if a file can't be unlinked (clearAccount is best-effort).
 */
export function clearAllAccounts(): void {
  const seen = new Set<string>();
  let profile = findAccountProfile();
  while (profile && !seen.has(profile)) {
    seen.add(profile);
    clearAccount(profile);
    profile = findAccountProfile();
  }
}
