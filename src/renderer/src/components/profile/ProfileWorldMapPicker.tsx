import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { WorldCoordinates } from "../../../../shared/world";
import { createWorldMap } from "../../screens/World/worldMap";
import { useThemeAppearance } from "../ThemeProvider";
import { useI18n } from "../useI18n";
import "maplibre-gl/dist/maplibre-gl.css";
import "../../screens/World/world.css";

export default function ProfileWorldMapPicker({
  location,
  busy,
  onSelect,
  onCancel,
}: {
  location: WorldCoordinates | null;
  busy: boolean;
  onSelect: (location: WorldCoordinates) => void;
  onCancel: () => void;
}): React.JSX.Element {
  const { t } = useI18n();
  const appearance = useThemeAppearance();
  const getMapAppearance = useEffectEvent(() => appearance);
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<ReturnType<typeof createWorldMap>>(null);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    if (!container.current) return;
    const picker = createWorldMap(container.current, undefined, {
      persistView: false,
      appearance: getMapAppearance(),
    });
    try {
      picker.setVisible(true);
      if (location)
        picker.flyToLocation({
          center: location,
          accuracy: 1_000,
          approximate: true,
        });
      map.current = picker;
    } catch {
      setUnavailable(true);
    }
    return () => {
      picker.setVisible(false);
      map.current = null;
    };
  }, [location]);

  useEffect(() => {
    map.current?.setAppearance(appearance);
  }, [appearance]);

  return (
    <div className="profile-world-picker">
      {unavailable ? (
        <p role="alert">{t("navigation.worldMap.unavailable")}</p>
      ) : (
        <div className="profile-world-map">
          <div className="world-canvas" ref={container} />
          <span className="world-map-center" aria-hidden>
            +
          </span>
        </div>
      )}
      <div className="profile-world-actions">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy || unavailable}
          onClick={() => {
            const center = map.current?.getCenter();
            if (center) onSelect(center);
          }}
        >
          {t("agents.world.saveLocation")}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={onCancel}
        >
          {t("common.cancel")}
        </button>
      </div>
    </div>
  );
}
