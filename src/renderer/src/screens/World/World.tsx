import { memo, useEffect, useRef, useState } from "react";
import { Globe } from "../../assets/icons";
import { useI18n } from "../../components/useI18n";
import { createWorldGlobe } from "./worldGlobe";
import "@cesium/engine/Source/Widget/CesiumWidget.css";
import "./world.css";

// @lat: [[world-preview#Desktop preview]]
const World = memo(function World({ visible }: { visible: boolean }) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const globe = useRef<ReturnType<typeof createWorldGlobe>>(null);
  const [state, setState] = useState<"loading" | "ready" | "unavailable">(
    "loading",
  );

  useEffect(() => {
    const syncVisibility = (): void => {
      const active = visible && document.visibilityState === "visible";
      if (active && !globe.current && container.current) {
        try {
          globe.current = createWorldGlobe(container.current, () =>
            setState("unavailable"),
          );
          setState("ready");
        } catch {
          container.current.replaceChildren();
          setState("unavailable");
        }
      }
      globe.current?.setVisible(active);
    };

    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () =>
      document.removeEventListener("visibilitychange", syncVisibility);
  }, [visible]);

  useEffect(
    () => () => {
      globe.current?.destroy();
      globe.current = null;
    },
    [],
  );

  return (
    <section className="world-screen" aria-label={t("navigation.world")}>
      <div className="world-canvas" ref={container} />
      {state === "unavailable" ? (
        <p className="world-error" role="status">
          {t("navigation.worldMap.unavailable")}
        </p>
      ) : (
        <div className="world-toolbar">
          <button
            type="button"
            disabled={state !== "ready"}
            onClick={() => globe.current?.flyTo("newYork")}
          >
            {t("navigation.worldMap.newYork")}
          </button>
          <button
            type="button"
            className="world-reset"
            aria-label={t("navigation.worldMap.resetView")}
            title={t("navigation.worldMap.resetView")}
            disabled={state !== "ready"}
            onClick={() => globe.current?.flyTo("globe")}
          >
            <Globe size={16} aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
});

export default World;
