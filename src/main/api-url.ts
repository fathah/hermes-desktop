import { HERMES_ONE_DEV_API_URL } from "../shared/account";

/** Resolve the backend for device login and debug session lookup. */
export function getApiUrl(): string {
  const override = process.env.HERMES_API_URL?.trim();
  if (override) return normalizeApiUrl(override);
  if (import.meta.env.DEV) return HERMES_ONE_DEV_API_URL;

  const configured =
    process.env.MAIN_VITE_HERMES_API_URL?.trim() ||
    import.meta.env.MAIN_VITE_HERMES_API_URL?.trim();
  return configured ? normalizeApiUrl(configured) : "http://localhost:3002";
}

/**
 * Drop trailing slashes and upgrade a remote `http://` origin to `https://`.
 * Remote backends serve https and 301-redirect http→https; Node's fetch strips
 * the `Authorization` header across that cross-origin (scheme-change) redirect,
 * so authenticated calls (agent/wallet sync) would silently 401 even though
 * anonymous device login survives the redirect. Localhost stays http so the
 * Nitro dev server still works.
 */
export function normalizeApiUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/i.test(
      url.hostname,
    );
    if (url.protocol === "http:" && !isLocal) {
      url.protocol = "https:";
      return url.toString().replace(/\/+$/, "");
    }
  } catch {
    // Not a parseable URL — return the trimmed value untouched.
  }
  return trimmed;
}
