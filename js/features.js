import { db, isFirebaseConfigured } from "./firebaseConfig.js";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  addDoc,
  collection,
  getDocs,
  onSnapshot,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const REFERRAL_WITHDRAW_RATE = 0.1; // 10% dari penarikan untuk pengundang

const SURVEY_MISSION_IDS = new Set([
  "quick-survey-featured",
  "mission-profile"
]);

export const SURVEY_CONFIG = {
  featuredSurvey: {
    id: "quick-survey-featured",
    title: "Survei Unggulan Beranda",
    desc: "Survei singkat 3 menit dari kartu beranda.",
    reward: 20000
  },
  dailyBonus: {
    regularReward: 500,
    day7Reward: 1000,
    cycleDays: 7
  }
};

export const DEFAULT_MISSIONS = [
  {
    id: "mission-profile",
    title: "Lengkapi Survei Profil",
    desc: "Isi profil demografi standar (usia, lahir, lokasi, anak, pekerjaan & rumah tangga) untuk membuka survei relevan dan klaim hadiah.",
    reward: 20000
  }
];

export function getDailyStreakReward(nextStreakCount = 1) {
  const safeCount = Math.max(1, Number(nextStreakCount) || 1);
  const dayInCycle = ((safeCount - 1) % SURVEY_CONFIG.dailyBonus.cycleDays) + 1;
  return dayInCycle === SURVEY_CONFIG.dailyBonus.cycleDays
    ? SURVEY_CONFIG.dailyBonus.day7Reward
    : SURVEY_CONFIG.dailyBonus.regularReward;
}

export function getDailyCycleDay(currentStreakCount = 0) {
  const safe = Math.max(0, Number(currentStreakCount) || 0);
  return (safe % SURVEY_CONFIG.dailyBonus.cycleDays) + 1;
}

export function hasCompletedAnySurvey(completedIds = new Set()) {
  if (!completedIds) return false;
  for (const id of completedIds) {
    if (SURVEY_MISSION_IDS.has(id) || String(id).includes("survey")) {
      return true;
    }
  }
  return false;
}

function toMillis(val) {
  if (!val) return Date.now();
  if (typeof val.toMillis === "function") return val.toMillis();
  if (typeof val.seconds === "number") return val.seconds * 1000;
  if (typeof val === "number") return val;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

function formatRupiahSafe(val = 0) {
  return "Rp" + Math.max(0, Number(val) || 0).toLocaleString("id-ID");
}

export function normalizeReferralCode(rawCode = "") {
  return String(rawCode || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function getReferralCode(uid = "") {
  const clean = normalizeReferralCode(uid);
  if (!clean) return "SPMEMBER";
  const tail = clean.slice(-6);
  return ("SP" + tail).toUpperCase();
}

export async function recordPointHistory(uid, entry = {}) {
  const amount = Number(entry?.amount) || 0;
  const title = String(entry?.title || "Aktivitas Poin").trim();
  const type = String(entry?.type || "info").trim();
  const note = String(entry?.note || "").trim();

  if (!isFirebaseConfigured || !uid || amount === 0) {
    return { ok: false, amount, title };
  }

  try {
    await addDoc(collection(db, "users", uid, "point_history"), {
      type,
      title,
      note,
      amount,
      created_at: serverTimestamp()
    });
    return { ok: true, amount, title };
  } catch (err) {
    console.error("[Features] Gagal mencatat riwayat poin:", err?.code || err?.message);
    return { ok: false, error: err };
  }
}

export function subscribePointHistory(uid, onUpdate, onError) {
  if (!isFirebaseConfigured || !uid) return () => {};

  const refCol = collection(db, "users", uid, "point_history");
  return onSnapshot(
    refCol,
    (snap) => {
      const rows = [];
      snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
      rows.sort((a, b) => toMillis(b.created_at) - toMillis(a.created_at));
      if (typeof onUpdate === "function") {
        onUpdate(rows);
      }
    },
    (err) => {
      console.error("[Features] Gagal memantau riwayat poin:", err?.code || err?.message);
      if (typeof onError === "function") {
        onError(err);
      }
    }
  );
}

export function subscribeUserRealtime(uid, onUpdate) {
  if (!isFirebaseConfigured || !uid) return () => {};

  const userRef = doc(db, "users", uid);
  return onSnapshot(
    userRef,
    (snap) => {
      if (!snap.exists()) return;
      const data = snap.data();
      if (typeof onUpdate === "function") {
        onUpdate({
          uid,
          ...data,
          poin: Number(data.poin ?? data.saldo ?? 0),
          saldo: Number(data.saldo ?? data.poin ?? 0),
          total_wd: Number(data.total_wd ?? 0),
          referral_count: Number(data.referral_count ?? 0),
          referral_bonus: Number(data.referral_bonus ?? 0),
          daily_streak: Number(data.daily_streak ?? 0)
        });
      }
    },
    (err) => {
      console.error("[Features] Gagal memantau user:", err?.code || err?.message);
    }
  );
}

export async function claimMissionReward(uid, mission) {
  if (!uid) throw new Error("Sesi pengguna tidak ditemukan.");
  if (!mission?.id) throw new Error("Data misi tidak valid.");

  const reward = Math.max(0, Number(mission.reward) || 0);
  if (reward <= 0) throw new Error("Reward misi tidak valid.");

  if (!isFirebaseConfigured) {
    return {
      reward,
      alreadyClaimed: false,
      historyItem: {
        id: `local-${Date.now()}`,
        type: "mission",
        title: mission.title || mission.id,
        note: "Hadiah misi masuk ke saldo & poin",
        amount: reward,
        created_at: Date.now()
      }
    };
  }

  const claimedRef = doc(db, "users", uid, "completed_missions", mission.id);
  const claimedSnap = await getDoc(claimedRef);
  if (claimedSnap.exists()) {
    return { reward: 0, alreadyClaimed: true, historyItem: null };
  }

  await setDoc(claimedRef, {
    mission_id: mission.id,
    title: mission.title || mission.id,
    reward,
    claimed_at: serverTimestamp()
  });

  await updateDoc(doc(db, "users", uid), {
    poin: increment(reward),
    saldo: increment(reward)
  });

  const histRes = await recordPointHistory(uid, {
    type: "mission",
    title: mission.title || "Penyelesaian Survei/Misi",
    note: "Hadiah misi masuk ke saldo & poin",
    amount: reward
  });

  return {
    reward,
    alreadyClaimed: false,
    historyError: histRes?.error || null,
    historyItem: {
      id: `local-${Date.now()}`,
      type: "mission",
      title: mission.title || "Penyelesaian Survei/Misi",
      note: "Hadiah misi masuk ke saldo & poin",
      amount: reward,
      created_at: Date.now()
    }
  };
}

export async function saveProfileSurveyAndClaim(uid, profileSurvey, reward = 20000) {
  if (!uid) throw new Error("Sesi pengguna tidak ditemukan.");
  const safeReward = Math.max(0, Number(reward) || 0);
  if (safeReward <= 0) throw new Error("Nominal reward survei profil tidak valid.");

  const cleanPayload = {
    age: Number(profileSurvey?.age) || 0,
    birth_date: String(profileSurvey?.birth_date || "").trim(),
    birth_year: Number(profileSurvey?.birth_year) || 0,
    gender: String(profileSurvey?.gender || "").trim(),
    location: String(profileSurvey?.location || "").trim(),
    area_type: String(profileSurvey?.area_type || "").trim(),
    marital_status: String(profileSurvey?.marital_status || "").trim(),
    children_status: String(profileSurvey?.children_status || "").trim(),
    education: String(profileSurvey?.education || "").trim(),
    employment_status: String(profileSurvey?.employment_status || "").trim(),
    monthly_income: String(profileSurvey?.monthly_income || "").trim(),
    household_decision: String(profileSurvey?.household_decision || "").trim(),
    updated_at: new Date().toISOString()
  };

  if (!isFirebaseConfigured) {
    return {
      reward: safeReward,
      alreadyClaimed: false,
      profileSurvey: cleanPayload,
      historyItem: {
        id: `local-${Date.now()}`,
        type: "profile_survey",
        title: "Survei Profil Responden",
        note: "Data profil demografi tersimpan & bonus harian terbuka",
        amount: safeReward,
        created_at: Date.now()
      }
    };
  }

  const missionId = "mission-profile";
  const claimedRef = doc(db, "users", uid, "completed_missions", missionId);
  const claimedSnap = await getDoc(claimedRef);

  await setDoc(
    doc(db, "users", uid),
    {
      profile_survey: cleanPayload,
      profile_completed: true,
      profile_updated_at: serverTimestamp()
    },
    { merge: true }
  );

  if (claimedSnap.exists()) {
    return { reward: 0, alreadyClaimed: true, profileSurvey: cleanPayload, historyItem: null };
  }

  await setDoc(claimedRef, {
    mission_id: missionId,
    title: "Lengkapi Survei Profil",
    reward: safeReward,
    claimed_at: serverTimestamp()
  });

  await updateDoc(doc(db, "users", uid), {
    poin: increment(safeReward),
    saldo: increment(safeReward)
  });

  const histRes = await recordPointHistory(uid, {
    type: "profile_survey",
    title: "Survei Profil Responden",
    note: "Data profil demografi tersimpan & bonus harian terbuka",
    amount: safeReward
  });

  return {
    reward: safeReward,
    alreadyClaimed: false,
    profileSurvey: cleanPayload,
    historyError: histRes?.error || null,
    historyItem: {
      id: `local-${Date.now()}`,
      type: "profile_survey",
      title: "Survei Profil Responden",
      note: "Data profil demografi tersimpan & bonus harian terbuka",
      amount: safeReward,
      created_at: Date.now()
    }
  };
}

export async function getCompletedMissionIds(uid) {
  if (!isFirebaseConfigured || !uid) return new Set();
  const snap = await getDocs(collection(db, "users", uid, "completed_missions"));
  const ids = new Set();
  snap.forEach((d) => ids.add(d.id));
  return ids;
}

export async function claimDailyBonus(uid, knownCompletedIds = null) {
  if (!uid) throw new Error("Sesi pengguna tidak ditemukan.");

  let completedSet = knownCompletedIds;
  if (!completedSet && isFirebaseConfigured) {
    completedSet = await getCompletedMissionIds(uid);
  }

  if (!hasCompletedAnySurvey(completedSet || new Set())) {
    return {
      reward: 0,
      remainingMs: 0,
      surveyRequired: true,
      nextStreak: 0,
      historyItem: null
    };
  }

  if (!isFirebaseConfigured) {
    const reward = getDailyStreakReward(1);
    return {
      reward,
      remainingMs: 0,
      surveyRequired: false,
      nextStreak: 1,
      historyItem: {
        id: `local-${Date.now()}`,
        type: "daily_bonus",
        title: "Bonus Harian (Hari ke-1)",
        note: "Klaim bonus harian setelah menyelesaikan survei",
        amount: reward,
        created_at: Date.now()
      }
    };
  }

  const userRef = doc(db, "users", uid);
  const snap = await getDoc(userRef);
  const data = snap.exists() ? snap.data() : {};
  const lastMs = toMillis(data.last_daily_claim);
  const nowMs = Date.now();

  if (data.last_daily_claim && nowMs - lastMs < ONE_DAY_MS) {
    return {
      reward: 0,
      remainingMs: ONE_DAY_MS - (nowMs - lastMs),
      surveyRequired: false,
      nextStreak: Number(data.daily_streak || 0),
      historyItem: null
    };
  }

  const nextStreak = (Number(data.daily_streak || 0) % SURVEY_CONFIG.dailyBonus.cycleDays) + 1;
  const amount = getDailyStreakReward(nextStreak);

  await updateDoc(userRef, {
    poin: increment(amount),
    saldo: increment(amount),
    daily_streak: nextStreak,
    last_daily_claim: serverTimestamp()
  });

  const histRes = await recordPointHistory(uid, {
    type: "daily_bonus",
    title: `Bonus Harian (Hari ke-${nextStreak})`,
    note: "Klaim bonus harian setelah menyelesaikan survei",
    amount
  });

  return {
    reward: amount,
    remainingMs: 0,
    surveyRequired: false,
    nextStreak,
    historyError: histRes?.error || null,
    historyItem: {
      id: `local-${Date.now()}`,
      type: "daily_bonus",
      title: `Bonus Harian (Hari ke-${nextStreak})`,
      note: "Klaim bonus harian setelah menyelesaikan survei",
      amount,
      created_at: Date.now()
    }
  };
}

export async function applyReferralCode(userUid, rawCode) {
  const normalizedInput = normalizeReferralCode(rawCode);
  if (!normalizedInput) {
    return { applied: false, reason: "Kode referral kosong." };
  }

  if (!isFirebaseConfigured || !userUid) {
    return { applied: false, reason: "Firebase belum aktif." };
  }

  const currentUserRef = doc(db, "users", userUid);
  const currentSnap = await getDoc(currentUserRef);
  const currentData = currentSnap.exists() ? currentSnap.data() : {};

  if (currentData.referred_by || currentData.referral_claimed) {
    return { applied: false, reason: "Akun ini sudah pernah memakai kode referral." };
  }

  const ownCode = normalizeReferralCode(currentData.referral_code || getReferralCode(userUid));
  if (ownCode && ownCode === normalizedInput) {
    return { applied: false, reason: "Tidak bisa memakai kode referral milik sendiri." };
  }

  if (!normalizedInput.startsWith("SP") || normalizedInput.length < 4) {
    return { applied: false, reason: "Format kode referral tidak valid (contoh: SP-ABC123)." };
  }

  await updateDoc(currentUserRef, {
    referred_code_input: normalizedInput,
    referral_claimed: true,
    referral_claimed_at: serverTimestamp()
  });

  return { applied: true, bonus: 0, code: normalizedInput };
}

// Dipanggil saat admin menyetujui (approve) penarikan dana
export async function settleReferralBonusOnApprove(withdrawerUid, withdrawAmount, wdDocId = "") {
  const amount = Math.max(0, Number(withdrawAmount) || 0);
  if (!isFirebaseConfigured || !withdrawerUid || amount <= 0) {
    return { bonus: 0, referrerUid: null, alreadySettled: false };
  }

  if (wdDocId) {
    const wdRef = doc(db, "withdrawals", wdDocId);
    const wdSnap = await getDoc(wdRef);
    if (wdSnap.exists() && wdSnap.data()?.referral_rewarded === true) {
      return {
        bonus: Number(wdSnap.data()?.referral_bonus_amount || 0),
        referrerUid: wdSnap.data()?.referrer_uid || null,
        alreadySettled: true
      };
    }
  }

  const userSnap = await getDoc(doc(db, "users", withdrawerUid));
  if (!userSnap.exists()) {
    return { bonus: 0, referrerUid: null, alreadySettled: false };
  }

  const userData = userSnap.data() || {};
  let referrerUid = String(userData.referred_by || "").trim();
  const targetCode = normalizeReferralCode(userData.referred_code_input || "");

  if (!referrerUid && targetCode) {
    const usersSnap = await getDocs(collection(db, "users"));
    usersSnap.forEach((uDoc) => {
      if (referrerUid || uDoc.id === withdrawerUid) return;
      const uData = uDoc.data() || {};
      const uCode = normalizeReferralCode(uData.referral_code || getReferralCode(uDoc.id));
      if (uCode && uCode === targetCode) {
        referrerUid = uDoc.id;
      }
    });
  }

  if (!referrerUid || referrerUid === withdrawerUid) {
    return { bonus: 0, referrerUid: null, alreadySettled: false };
  }

  const bonus = Math.floor(amount * REFERRAL_WITHDRAW_RATE);
  if (bonus <= 0) {
    return { bonus: 0, referrerUid, alreadySettled: false };
  }

  await setDoc(
    doc(db, "users", referrerUid),
    {
      poin: increment(bonus),
      saldo: increment(bonus),
      referral_bonus: increment(bonus)
    },
    { merge: true }
  );

  await recordPointHistory(referrerUid, {
    type: "referral_bonus",
    title: "Bonus Referral 10%",
    note: `Dari penarikan dana teman yang disetujui (${formatRupiahSafe(amount)})`,
    amount: bonus
  });

  if (wdDocId) {
    await updateDoc(doc(db, "withdrawals", wdDocId), {
      referral_rewarded: true,
      referral_uid: referrerUid,
      referral_bonus_amount: bonus,
      referral_settled_at: serverTimestamp()
    });
  }

  return { bonus, referrerUid, alreadySettled: false };
}
