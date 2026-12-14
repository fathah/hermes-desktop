import type { App } from "electron";

export interface ManagedQuitController {
  isQuitting: () => boolean;
}

/** Electron must keep its event loop alive until owned-child cleanup settles. */
export function registerManagedQuit(
  app: App,
  cleanup: () => Promise<void>,
  onStart?: () => void,
): ManagedQuitController {
  let started = false;
  let complete = false;
  app.on("before-quit", (event) => {
    if (complete) return;
    event.preventDefault();
    if (started) return;
    started = true;
    onStart?.();
    void Promise.resolve()
      .then(cleanup)
      .catch((error) => console.error("[SHUTDOWN] Cleanup failed:", error))
      .finally(() => {
        // Yield out of Electron's before-quit microtask checkpoint before
        // calling app.quit(). Native macOS Cmd+Q (`Browser::Quit`) drains
        // microtasks before `HandleBeforeQuit()` returns `false`; calling
        // `app.quit()` inside that checkpoint closes windows while the outer
        // `is_quitting_ = false` overwrites the inner quit flag.
        setTimeout(() => {
          complete = true;
          app.quit();
        }, 0);
      });
  });
  return {
    isQuitting: () => started,
  };
}
