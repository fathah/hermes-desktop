import { HERMESONE_BASE_URL } from "./agent-config-providers";
import { hasOAuthCredentials, readEnv } from "./config";
import { expectedEnvKeyForModel } from "./installer";
import type { SavedModel } from "./models";
import { PROVIDER_BASE_URLS } from "./provider-registry";
import { normalizeModelEndpointUrl } from "../shared/model-endpoint";

const brandUrls: Record<string, string> = {
  ...PROVIDER_BASE_URLS,
  hermesone: HERMESONE_BASE_URL,
};
const endpointBrands = new Map(
  Object.entries(brandUrls).map(([brand, url]) => [
    normalizeModelEndpointUrl(url),
    brand,
  ]),
);

// Desktop key cards whose agent slugs differ from the installer's lookup.
const cardKeys: Record<string, string> = {
  hermesone: "HERMESONE_API_KEY",
  zai: "GLM_API_KEY",
  "kimi-coding": "KIMI_API_KEY",
  "minimax-cn": "MINIMAX_CN_API_KEY",
};

/** Provider removal writes KEY= in one profile. The model library is shared
 * across profiles, so keep every row on disk and filter only the chat view. */
export function filterChatModels(
  models: SavedModel[],
  profile: string,
): SavedModel[] {
  const env = readEnv(profile);
  const visible = new Map<string, boolean>();
  return models.filter(({ provider, providerLabel, baseUrl }) => {
    // A named custom provider owns its own key even on a branded endpoint.
    if (provider === "custom" && providerLabel) return true;
    const brand =
      provider === "custom"
        ? endpointBrands.get(normalizeModelEndpointUrl(baseUrl))
        : provider;
    if (!brand) return true;
    const cached = visible.get(brand);
    if (cached !== undefined) return cached;

    const key =
      cardKeys[brand] ?? expectedEnvKeyForModel(brand, brandUrls[brand] ?? "");
    // A missing entry can mean CLI-managed credentials or a keyless endpoint.
    // A cleared API key can also coexist with a usable OAuth plan or pool.
    const show =
      !key || env[key]?.trim() !== "" || hasOAuthCredentials(brand, profile);
    visible.set(brand, show);
    return show;
  });
}
