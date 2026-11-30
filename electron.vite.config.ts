import { resolve } from "path";
import { defineConfig } from "electron-vite";
import { loadEnv, normalizePath } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { viteStaticCopy } from "vite-plugin-static-copy";

const rendererPort = Number(process.env.HERMES_DESKTOP_RENDERER_PORT || 0);
const cesiumBuildDir = "node_modules/@cesium/engine/Build";

export default defineConfig(({ command, mode }) => ({
  main: {
    build: {
      rollupOptions: {
        external: ["better-sqlite3"],
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: resolve("src/preload/index.ts"),
          askpass: resolve("src/preload/askpass.ts"),
        },
      },
    },
  },
  renderer: {
    ...(rendererPort > 0
      ? {
          server: {
            port: rendererPort,
            strictPort: false,
          },
        }
      : {}),
    resolve: {
      alias: {
        "@renderer": resolve("src/renderer/src"),
      },
      // Ensure a single Three.js instance across our code, @react-three/fiber,
      // drei and troika — multiple copies break `instanceof THREE.*` checks in
      // the ported office agent renderer.
      dedupe: ["three"],
    },
    // Discover the optional Office stack together before its first navigation.
    // @lat: [[main-process#Deferred Office loading]]
    optimizeDeps: {
      include: [
        "@react-three/drei",
        "@react-three/fiber",
        "three",
        "troika-three-text",
        "three/examples/jsm/utils/SkeletonUtils.js",
      ],
    },
    plugins: [
      tailwindcss(),
      react(),
      ...(command === "serve" ||
      loadEnv(mode, process.cwd(), "VITE_").VITE_WORLD_PREVIEW === "true"
        ? viteStaticCopy({
            targets: ["Assets", "ThirdParty", "Workers"].map((directory) => ({
              src: normalizePath(resolve(cesiumBuildDir, directory)),
              dest: "cesium",
              rename: { stripBase: cesiumBuildDir.split("/").length },
            })),
          })
        : []),
    ],
  },
}));
