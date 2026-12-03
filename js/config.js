export const APP_CONFIG = {
  appName: "SurveyPoin",
  publisherName: "SurveyPoin Platform",
  contactEmail: "support@surveypoin.app",
  currency: "IDR",
  minWithdraw: 100000,
  targetWithdraw: 100000,
  pointsPerRupiah: 1,
  pointDisplayRateLabel: "100 Poin = Rp1.000",
  referralWithdrawRate: 0.1, // 10% saat WD teman disetujui admin
  adminEmails: ["rnaklon@gmail.com"]
};

/**
 * Daftar penyedia survei / offerwall.
 * Aktifkan (enabled: true) dan isi urlTemplate / appId hanya untuk provider
 * yang sudah menyetujui akunmu agar user tidak menemui halaman error.
 */
export const SURVEY_PROVIDERS = [
  {
    id: "internal-featured",
    name: "Survei Internal Unggulan",
    category: "Internal",
    estTime: "3 menit",
    rewardLabel: "Rp20.000",
    enabled: true,
    mode: "internal_featured",
    description: "Survei internal singkat harian untuk membuka akses bonus harian dan menambah saldo."
  },
  {
    id: "internal-profile",
    name: "Survei Profil Demografi",
    category: "Profil",
    estTime: "4 menit",
    rewardLabel: "Rp20.000",
    enabled: true,
    mode: "internal_profile",
    description: "Lengkapi data demografi dasar agar pencocokan survei lebih akurat."
  },
  {
    id: "partner-slot-1",
    name: "Mitra Survei Eksternal A",
    category: "Offerwall",
    estTime: "5–12 menit",
    rewardLabel: "Bervariasi",
    enabled: false,
    mode: "external_url",
    urlTemplate: "", // Contoh: "https://example-offerwall.com/wall?uid={uid}&email={email}"
    description: "Slot penyedia survei eksternal. Aktifkan setelah API/Offerwall Key disetujui."
  },
  {
    id: "partner-slot-2",
    name: "Mitra Survei Eksternal B",
    category: "Offerwall",
    estTime: "3–10 menit",
    rewardLabel: "Bervariasi",
    enabled: false,
    mode: "external_url",
    urlTemplate: "",
    description: "Slot penyedia survei eksternal kedua untuk rotasi inventori survei."
  }
];
