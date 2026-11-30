import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import World from "./World";

const cesium = vi.hoisted(() => ({
  create:
    vi.fn<
      (widget: { useDefaultRenderLoop: boolean }, options: unknown) => void
    >(),
  resize: vi.fn(),
  draw: vi.fn(),
  destroy: vi.fn(),
  flyTo: vi.fn(),
  cancelFlight: vi.fn(),
  fromAssetId: vi.fn(),
  moveEnd: vi.fn<(callback: () => void) => () => void>(() => vi.fn()),
  height: 17_000_000,
}));

vi.mock("@cesium/engine", () => {
  class Placeholder {}
  return {
    Cartesian3: { fromDegrees: (...coordinates: number[]) => coordinates },
    Cesium3DTileset: { fromUrl: vi.fn() },
    CesiumTerrainProvider: { fromUrl: vi.fn() },
    CesiumWidget: class {
      useDefaultRenderLoop = false;
      scene = {
        camera: {
          setView: vi.fn(),
          flyTo: cesium.flyTo,
          cancelFlight: cesium.cancelFlight,
          moveEnd: { addEventListener: cesium.moveEnd },
          positionCartographic: {
            get height() {
              return cesium.height;
            },
          },
        },
        primitives: { add: (collection: unknown) => collection },
        renderError: { addEventListener: () => vi.fn() },
        requestRender: cesium.draw,
        terrainProvider: undefined,
      };
      resize = cesium.resize;
      destroy = cesium.destroy;

      constructor(container: HTMLDivElement, options: unknown) {
        container.append(document.createElement("canvas"));
        cesium.create(this, options);
      }
    },
    Color: { fromCssColorString: (value: string) => value },
    DistanceDisplayCondition: Placeholder,
    EllipsoidTerrainProvider: Placeholder,
    GeographicTilingScheme: Placeholder,
    ImageryLayer: Placeholder,
    IonResource: { fromAssetId: cesium.fromAssetId },
    Math: { PI_OVER_TWO: Math.PI / 2, toRadians: (value: number) => value },
    PointPrimitiveCollection: class {
      add = vi.fn();
    },
    UrlTemplateImageryProvider: Placeholder,
    buildModuleUrl: (path: string) => path,
  };
});

vi.mock("../../components/useI18n", () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

let documentVisibility: DocumentVisibilityState;

beforeEach(() => {
  vi.clearAllMocks();
  cesium.height = 17_000_000;
  documentVisibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => documentVisibility,
  );
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function setDocumentVisibility(visibility: DocumentVisibilityState): void {
  documentVisibility = visibility;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
}

// @lat: [[world-preview#Verification#The hidden tab owns no running globe]]
it("creates the globe on first visibility and retains it without a hidden loop", () => {
  setDocumentVisibility("hidden");
  const { rerender, unmount } = render(<World visible />);
  expect(cesium.create).not.toHaveBeenCalled();

  setDocumentVisibility("visible");
  const [widget, options] = cesium.create.mock.calls[0];
  expect(options).toMatchObject({
    requestRenderMode: true,
    shouldAnimate: false,
    maximumRenderTimeChange: Infinity,
    useDefaultRenderLoop: false,
  });
  expect(widget.useDefaultRenderLoop).toBe(true);

  rerender(<World visible={false} />);
  setDocumentVisibility("hidden");
  setDocumentVisibility("visible");
  expect(widget.useDefaultRenderLoop).toBe(false);
  expect(cesium.cancelFlight).toHaveBeenCalledOnce();

  rerender(<World visible />);
  expect(widget.useDefaultRenderLoop).toBe(true);
  expect(cesium.create).toHaveBeenCalledOnce();
  unmount();
  expect(widget.useDefaultRenderLoop).toBe(false);
  expect(cesium.destroy).toHaveBeenCalledOnce();
});

// @lat: [[world-preview#Verification#Camera controls use the retained scene]]
it("navigates imperatively and respects reduced motion", () => {
  render(<World visible />);
  fireEvent.click(
    screen.getByRole("button", { name: "navigation.worldMap.newYork" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "navigation.worldMap.resetView" }),
  );
  expect(cesium.flyTo).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      destination: [-74.08, 40.67, 18_000],
      duration: 0,
    }),
  );
  expect(cesium.flyTo).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      destination: [-28, 26, 17_000_000],
      duration: 0,
    }),
  );
  expect(cesium.create).toHaveBeenCalledOnce();
});

// @lat: [[world-preview#Verification#Remote detail begins at city scale]]
it("requests optional city assets once at city scale and never from orbit", () => {
  vi.stubEnv("VITE_WORLD_CESIUM_ION_TOKEN", "preview-token");
  cesium.fromAssetId.mockImplementation(() => new Promise(() => {}));
  const { rerender } = render(<World visible />);
  const onMoveEnd = cesium.moveEnd.mock.calls[0][0];
  expect(cesium.fromAssetId).not.toHaveBeenCalled();

  rerender(<World visible={false} />);
  cesium.height = 18_000;
  act(onMoveEnd);
  expect(cesium.fromAssetId).not.toHaveBeenCalled();

  rerender(<World visible />);
  act(onMoveEnd);
  expect(cesium.fromAssetId).toHaveBeenCalledTimes(2);
  expect(cesium.fromAssetId).toHaveBeenCalledWith(1, {
    accessToken: "preview-token",
  });
  expect(cesium.fromAssetId).toHaveBeenCalledWith(96_188, {
    accessToken: "preview-token",
  });
});
