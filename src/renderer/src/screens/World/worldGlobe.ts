import {
  Cartesian3,
  Cesium3DTileset,
  CesiumTerrainProvider,
  CesiumWidget,
  Color,
  DistanceDisplayCondition,
  EllipsoidTerrainProvider,
  GeographicTilingScheme,
  ImageryLayer,
  IonResource,
  Math as CesiumMath,
  PointPrimitiveCollection,
  UrlTemplateImageryProvider,
  buildModuleUrl,
} from "@cesium/engine";

const GLOBE_VIEW = {
  destination: Cartesian3.fromDegrees(-28, 26, 17_000_000),
  orientation: { heading: 0, pitch: -CesiumMath.PI_OVER_TWO, roll: 0 },
};
const NEW_YORK_VIEW = {
  destination: Cartesian3.fromDegrees(-74.08, 40.67, 18_000),
  orientation: {
    heading: CesiumMath.toRadians(37),
    pitch: CesiumMath.toRadians(-62),
    roll: 0,
  },
};

const CITY_DETAIL_ENTER_HEIGHT = 150_000;
const CITY_DETAIL_EXIT_HEIGHT = 220_000;
const MEBIBYTE = 1_024 * 1_024;
const ION_WORLD_TERRAIN = 1;
const ION_OSM_BUILDINGS = 96_188;

interface WorldGlobe {
  setVisible(visible: boolean): void;
  flyTo(destination: "globe" | "newYork"): void;
  destroy(): void;
}

// @lat: [[world-preview#Rendering and tiles]]
export function createWorldGlobe(
  container: HTMLDivElement,
  onRenderError: () => void,
): WorldGlobe {
  Object.assign(globalThis, {
    CESIUM_BASE_URL: new URL("./cesium/", document.baseURI).href,
  });

  const ellipsoid = new EllipsoidTerrainProvider();
  const widget = new CesiumWidget(container, {
    baseLayer: new ImageryLayer(
      new UrlTemplateImageryProvider({
        url: `${buildModuleUrl("Assets/Textures/NaturalEarthII")}/{z}/{x}/{reverseY}.jpg`,
        tilingScheme: new GeographicTilingScheme(),
        maximumLevel: 2,
        credit: "Natural Earth",
      }),
    ),
    terrainProvider: ellipsoid,
    skyBox: false,
    scene3DOnly: true,
    shadows: false,
    msaaSamples: 1,
    shouldAnimate: false,
    maximumRenderTimeChange: Infinity,
    requestRenderMode: true,
    useDefaultRenderLoop: false,
    showRenderLoopErrors: false,
  });
  const { camera, primitives } = widget.scene;
  camera.setView(GLOBE_VIEW);
  primitives.add(new PointPrimitiveCollection()).add({
    position: Cartesian3.fromDegrees(-74.006, 40.7128, 750),
    pixelSize: 9,
    color: Color.fromCssColorString("#8be6ff"),
    outlineColor: Color.fromCssColorString("#132332"),
    outlineWidth: 2,
    distanceDisplayCondition: new DistanceDisplayCondition(
      0,
      CITY_DETAIL_EXIT_HEIGHT,
    ),
  });

  const token = import.meta.env.VITE_WORLD_CESIUM_ION_TOKEN?.trim();
  let visible = false;
  let disposed = false;
  let renderFailed = false;
  let cityDetailVisible = false;
  let detailRequested = false;
  let terrain: CesiumTerrainProvider | undefined;
  let buildings: Cesium3DTileset | undefined;

  async function loadCityDetail(accessToken: string): Promise<void> {
    const [terrainAsset, buildingsAsset] = await Promise.allSettled([
      IonResource.fromAssetId(ION_WORLD_TERRAIN, { accessToken }),
      IonResource.fromAssetId(ION_OSM_BUILDINGS, { accessToken }),
    ]);
    if (!visible || disposed) {
      detailRequested = false;
      return;
    }

    const [terrainResult, buildingsResult] = await Promise.allSettled([
      terrainAsset.status === "fulfilled" &&
        CesiumTerrainProvider.fromUrl(terrainAsset.value),
      buildingsAsset.status === "fulfilled" &&
        Cesium3DTileset.fromUrl(buildingsAsset.value, {
          cacheBytes: 128 * MEBIBYTE,
          maximumCacheOverflowBytes: 64 * MEBIBYTE,
          maximumScreenSpaceError: 24,
          preloadFlightDestinations: false,
          preloadWhenHidden: false,
        }),
    ]);
    if (buildingsResult.status === "fulfilled" && buildingsResult.value) {
      if (disposed) {
        buildingsResult.value.destroy();
        return;
      }
      buildings = buildingsResult.value;
      buildings.show = visible && cityDetailVisible;
      primitives.add(buildings);
    }
    if (disposed) return;

    if (terrainResult.status === "fulfilled" && terrainResult.value) {
      terrain = terrainResult.value;
    }
    if (!terrain || !buildings) {
      console.warn("World could not load all Cesium ion city detail.");
    }
    syncCityDetail();
  }

  function syncCityDetail(): void {
    if (!visible) return;
    cityDetailVisible =
      camera.positionCartographic.height <
      (cityDetailVisible ? CITY_DETAIL_EXIT_HEIGHT : CITY_DETAIL_ENTER_HEIGHT);
    const provider = (cityDetailVisible && terrain) || ellipsoid;
    if (widget.scene.terrainProvider !== provider) {
      widget.scene.terrainProvider = provider;
    }
    if (buildings) buildings.show = cityDetailVisible;
    if (token && cityDetailVisible && !detailRequested) {
      detailRequested = true;
      void loadCityDetail(token);
    }
    widget.scene.requestRender();
  }

  function setVisible(next: boolean): void {
    if (visible === next || disposed || renderFailed) return;
    visible = next;
    widget.useDefaultRenderLoop = visible;
    if (visible) {
      widget.resize();
      syncCityDetail();
    } else {
      camera.cancelFlight();
      if (buildings) buildings.show = false;
    }
  }

  const stopWatchingCamera = camera.moveEnd.addEventListener(syncCityDetail);
  const stopWatchingErrors = widget.scene.renderError.addEventListener(() => {
    setVisible(false);
    renderFailed = true;
    onRenderError();
  });

  return {
    setVisible,
    flyTo(destination: "globe" | "newYork"): void {
      if (!visible) return;
      camera.flyTo({
        ...(destination === "globe" ? GLOBE_VIEW : NEW_YORK_VIEW),
        duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 0
          : 1.6,
      });
      widget.scene.requestRender();
    },
    destroy(): void {
      stopWatchingCamera();
      stopWatchingErrors();
      setVisible(false);
      disposed = true;
      widget.destroy();
    },
  };
}
