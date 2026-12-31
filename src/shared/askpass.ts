export const ASKPASS_SUBMIT_CHANNEL = "askpass-submit";

/** Escape literal text for password dialog body and double-quoted attributes. */
export function escapeAskpassHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
