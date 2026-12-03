import { APP_CONFIG, SURVEY_PROVIDERS, buildProviderUrl } from "./config.js";

export function getSurveyProviders(uid = "") {
  const cleanUid = String(uid || "").trim();

  return SURVEY_PROVIDERS.map((provider) => {
    const launchUrl = cleanUid ? buildProviderUrl(provider, cleanUid) : "";
    const isReady = Boolean(provider.enabled && launchUrl);

    return {
      ...provider,
      launchUrl,
      isReady,
      postbackEndpoint: APP_CONFIG.postbackEndpoint
    };
  });
}

export function openSurveyProvider(providerId, uid = "", target = "_blank") {
  const cleanUid = String(uid || "").trim();
  const provider = SURVEY_PROVIDERS.find((item) => item.id === providerId);

  if (!provider) {
    return {
      ok: false,
      reason: "provider_not_found",
      message: "Penyedia survei tidak ditemukan."
    };
  }

  if (!cleanUid) {
    return {
      ok: false,
      reason: "missing_uid",
      message: "Silakan masuk ke akun terlebih dahulu sebelum membuka survei."
    };
  }

  const launchUrl = buildProviderUrl(provider, cleanUid);
  if (!provider.enabled || !launchUrl) {
    return {
      ok: false,
      reason: "not_enabled",
      message: `${provider.name} belum diaktifkan atau tautan penyedia belum diatur.`
    };
  }

  if (typeof window !== "undefined") {
    window.open(launchUrl, target, "noopener,noreferrer");
  }

  return {
    ok: true,
    providerId: provider.id,
    url: launchUrl
  };
}
