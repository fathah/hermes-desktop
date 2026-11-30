/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ANALYTICS_BASE_URL?: string;
  readonly VITE_ANALYTICS_API_KEY?: string;
  readonly VITE_HERMES_DESKTOP_APP_NAME?: string;
  readonly VITE_HERMES_DESKTOP_DASHBOARD_CHAT?: string;
  readonly VITE_HERMES_DESKTOP_DASHBOARD_EVENT_LOG?: string;
  readonly VITE_WORLD_PREVIEW?: string;
  readonly VITE_WORLD_CESIUM_ION_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
