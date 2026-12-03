import { APP_CONFIG, SURVEY_PROVIDERS, buildProviderUrl } from "./config.js";

function normalizeUser(userOrUid) {
  if (typeof userOrUid === "string") {
    return { uid: userOrUid.trim(), email: "", displayName: "" };
  }
  const obj = userOrUid || {};
  return {
    uid: String(obj.uid || "").trim(),
    email: String(obj.email || "").trim(),
    displayName: String(obj.displayName || "").trim()
  };
}

export function getSurveyProviders(userOrUid = "") {
  const user = normalizeUser(userOrUid);

  return SURVEY_PROVIDERS.map((provider) => {
    const launchUrl = user.uid ? buildProviderUrl(provider, user) : "";
    const isReady = Boolean(provider.enabled && launchUrl);

    return {
      ...provider,
      launchUrl,
      isReady,
      postbackEndpoint: APP_CONFIG.postbackEndpoint
    };
  });
}

export function openSurveyProvider(providerId, userOrUid = "", options = {}) {
  const user = normalizeUser(userOrUid);
  const provider = SURVEY_PROVIDERS.find((item) => item.id === providerId);

  if (!provider) {
    return {
      ok: false,
      reason: "provider_not_found",
      message: "Penyedia survei tidak ditemukan."
    };
  }

  if (!user.uid) {
    return {
      ok: false,
      reason: "missing_uid",
      message: "Silakan masuk ke akun terlebih dahulu sebelum membuka survei."
    };
  }

  const launchUrl = buildProviderUrl(provider, user);
  if (!provider.enabled || !launchUrl) {
    return {
      ok: false,
      reason: "not_enabled",
      message: `${provider.name} belum diaktifkan atau App ID / tautan penyedia belum diatur di js/config.js.`
    };
  }

  if (provider.openMode === "modal" && typeof options.onOpenModal === "function") {
    options.onOpenModal({ provider, url: launchUrl });
    return {
      ok: true,
      mode: "modal",
      providerId: provider.id,
      url: launchUrl
    };
  }

  if (typeof window !== "undefined") {
    window.open(launchUrl, options.target || "_blank", "noopener,noreferrer");
  }

  return {
    ok: true,
    mode: "tab",
    providerId: provider.id,
    url: launchUrl
  };
}
