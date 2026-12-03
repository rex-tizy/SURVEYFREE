export const APP_CONFIG = {
  appName: "SurveyPoin",
  minWithdraw: 100000,
  referralCommissionRate: 0.1,
  dailyBonusDefault: 500,
  postbackEndpoint: "/api/survey-postback"
};

export const SURVEY_PROVIDERS = [
  {
    id: "partner-slot-1",
    name: "Mitra Survei Utama",
    badge: "Populer",
    description: "Survei profil & riset pasar dengan reward langsung ke saldo setelah verifikasi postback.",
    estimatedReward: "Rp2.000 – Rp25.000",
    estimatedTime: "5–12 menit",
    enabled: false,
    urlTemplate: ""
    // Contoh format kalau sudah aktif:
    // urlTemplate: "https://contoh-penyedia.com/offerwall?user_id={uid}&subid={uid}"
  },
  {
    id: "partner-slot-2",
    name: "Router Riset Tambahan",
    badge: "Ekstra",
    description: "Tambahan kuota survei harian untuk membantu membuka bonus harian dan mengejar target Rp100.000.",
    estimatedReward: "Rp1.500 – Rp15.000",
    estimatedTime: "3–10 menit",
    enabled: false,
    urlTemplate: ""
  }
];

export function buildProviderUrl(provider, uid) {
  if (!provider || !provider.enabled || !provider.urlTemplate || !uid) {
    return "";
  }
  return String(provider.urlTemplate).replaceAll("{uid}", encodeURIComponent(String(uid).trim()));
}
