export const APP_CONFIG = {
  appName: "SurveyPoin",
  minWithdraw: 100000,
  referralCommissionRate: 0.1,
  dailyBonusBase: 500,
  dailyBonusDay7: 1000,
  profileSurveyReward: 20000,
  postbackEndpoint: "/api/survey-postback"
};

/**
 * Daftar penyedia survei eksternal (Offerwall / Survey Router).
 * Untuk mengaktifkan penyedia:
 * 1. Daftar sebagai Publisher di dashboard penyedia (CPX Research / BitLabs / dll).
 * 2. Masukkan App ID / Token dari dashboard penyedia ke field `appId`.
 * 3. Ubah `enabled: false` menjadi `enabled: true`.
 * 4. Pasang Postback URL di dashboard penyedia ke:
 *    https://DOMAIN-KAMU.vercel.app/api/survey-postback?... (lihat README.md).
 */
export const SURVEY_PROVIDERS = [
  {
    id: "cpx-research",
    name: "CPX Research",
    badge: "Rekomendasi",
    description: "Survei riset pasar global dengan bayaran tinggi dan konfirmasi postback otomatis.",
    estimatedReward: "Rp2.000 – Rp25.000",
    estimatedTime: "5–15 menit",
    openMode: "modal",
    enabled: false,
    appId: "", // Isi dengan App ID dari dashboard CPX Research
    urlTemplate:
      "https://offers.cpx-research.com/index.php?app_id={appId}&ext_user_id={uid}&username={displayName}&email={email}"
  },
  {
    id: "bitlabs",
    name: "BitLabs Surveys",
    badge: "Populer",
    description: "Banyak pilihan survei harian berbayar dengan pencocokan profil otomatis.",
    estimatedReward: "Rp1.500 – Rp20.000",
    estimatedTime: "3–12 menit",
    openMode: "modal",
    enabled: false,
    appId: "", // Isi dengan App Token dari dashboard BitLabs
    urlTemplate: "https://web.bitlabs.ai/?token={appId}&uid={uid}"
  },
  {
    id: "custom-offerwall",
    name: "Mitra Survei Tambahan",
    badge: "Ekstra",
    description: "Slot penyedia survei atau offerwall kustom (TheoremReach, ayeT-Studios, Pollfish, dll).",
    estimatedReward: "Rp1.500 – Rp15.000",
    estimatedTime: "3–10 menit",
    openMode: "tab",
    enabled: false,
    appId: "",
    urlTemplate: ""
    // Contoh format:
    // urlTemplate: "https://contoh-penyedia.com/offerwall?app_id={appId}&uid={uid}"
  }
];

export function buildProviderUrl(provider, userOrUid) {
  if (!provider || !provider.enabled || !provider.urlTemplate) {
    return "";
  }

  const user =
    typeof userOrUid === "string"
      ? { uid: userOrUid, email: "", displayName: "" }
      : userOrUid || {};

  const uid = String(user.uid || "").trim();
  if (!uid) return "";

  const appId = String(provider.appId || "").trim();
  if (provider.urlTemplate.includes("{appId}") && !appId) {
    return "";
  }

  return String(provider.urlTemplate)
    .replaceAll("{appId}", encodeURIComponent(appId))
    .replaceAll("{uid}", encodeURIComponent(uid))
    .replaceAll("{email}", encodeURIComponent(String(user.email || "").trim()))
    .replaceAll("{displayName}", encodeURIComponent(String(user.displayName || "").trim()));
}
