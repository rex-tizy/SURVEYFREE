import { db, isFirebaseConfigured } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";
import {
  doc,
  runTransaction,
  collection,
  addDoc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

export const SURVEY_CONFIG = {
  featuredSurvey: {
    id: "survey-featured-3m",
    title: "Survei Singkat Harian (3 Menit)",
    reward: 20000
  },
  dailyBonus: {
    defaultReward: 500,
    day7Reward: 1000,
    cycleDays: 7,
    cooldownMs: 24 * 60 * 60 * 1000
  }
};

export const DEFAULT_MISSIONS = [
  {
    id: "mission-profile",
    title: "Lengkapi Survei Profil Demografi",
    desc: "Jawab 11 pertanyaan profil (usia, lahir, gender, lokasi, status, anak, pendidikan, pekerjaan, penghasilan, peran belanja) untuk mencocokkan survei.",
    reward: 20000
  }
];

export function escapeHtml(str = "") {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function getDailyCycleDay(streakCount = 0) {
  const safeStreak = Math.max(0, Number(streakCount) || 0);
  return (safeStreak % SURVEY_CONFIG.dailyBonus.cycleDays) + 1;
}

export function getDailyStreakReward(cycleDay = 1) {
  return Number(cycleDay) === SURVEY_CONFIG.dailyBonus.cycleDays
    ? SURVEY_CONFIG.dailyBonus.day7Reward
    : SURVEY_CONFIG.dailyBonus.defaultReward;
}

export function hasCompletedAnySurvey(completedSet) {
  if (!completedSet) return false;
  if (typeof completedSet.has === "function") {
    for (const id of completedSet) {
      if (String(id).toLowerCase().includes("survey")) return true;
    }
    return false;
  }
  if (Array.isArray(completedSet)) {
    return completedSet.some((id) => String(id).toLowerCase().includes("survey"));
  }
  return false;
}

export function getReferralCode(uid = "") {
  const clean = String(uid || "MEMBER").replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
  return `SP-${clean || "MEMBER"}`;
}

export function subscribeUserRealtime(uid, onData) {
  if (!isFirebaseConfigured || !db || !uid) return () => {};
  const userRef = doc(db, "users", uid);
  return onSnapshot(userRef, (snap) => {
    if (snap.exists()) {
      onData({ uid: snap.id, ...snap.data() });
    }
  });
}

export function subscribePointHistory(uid, onData, onError) {
  if (!isFirebaseConfigured || !db || !uid) return () => {};
  const histRef = collection(db, "users", uid, "point_history");
  const q = query(histRef, orderBy("created_at", "desc"), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      onData(rows);
    },
    (err) => {
      console.error("[Features] Gagal subscribe point_history:", err);
      if (typeof onError === "function") onError(err);
    }
  );
}

export function subscribeReferralMembers(uid, onData, onError) {
  if (!isFirebaseConfigured || !db || !uid) return () => {};
  const refCol = collection(db, "users", uid, "referrals");
  const q = query(refCol, orderBy("joined_at", "desc"), limit(30));
  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      onData(rows);
    },
    (err) => {
      console.warn("[Features] Gagal subscribe referrals:", err);
      if (typeof onError === "function") onError(err);
    }
  );
}

export async function getCompletedMissionIds(uid) {
  const set = new Set();
  if (!isFirebaseConfigured || !db || !uid) return set;

  try {
    const userSnap = await getDoc(doc(db, "users", uid));
    if (userSnap.exists()) {
      const uData = userSnap.data();
      if (Array.isArray(uData.completed_missions)) {
        uData.completed_missions.forEach((id) => set.add(id));
      }
      if (uData.profile_completed) {
        set.add("mission-profile");
      }
    }
  } catch (err) {
    console.warn("[Features] Gagal baca completed_missions di user doc:", err);
  }

  try {
    const snap = await getDocs(collection(db, "users", uid, "completed_missions"));
    snap.forEach((d) => set.add(d.id));
  } catch (err) {
    console.warn("[Features] Gagal baca subkoleksi completed_missions:", err);
  }

  return set;
}

export async function recordPointHistory(uid, entry = {}) {
  const record = {
    title: entry.title || "Aktivitas Poin",
    amount: Number(entry.amount) || 0,
    type: entry.type || "reward",
    note: entry.note || "",
    created_at: new Date().toISOString()
  };

  if (!isFirebaseConfigured || !db || !uid) {
    return { item: record, error: null };
  }

  try {
    const histRef = collection(db, "users", uid, "point_history");
    await addDoc(histRef, {
      ...record,
      created_at: serverTimestamp()
    });
    return { item: record, error: null };
  } catch (err) {
    console.error("[Features] Gagal menyimpan point_history:", err);
    return { item: record, error: err };
  }
}

export async function settleReferralBonusOnApprove(referredUid, withdrawAmount, wdId = "") {
  const rate = Number(APP_CONFIG.referralWithdrawRate ?? 0.1);
  const bonus = Math.max(0, Math.round((Number(withdrawAmount) || 0) * rate));
  if (!isFirebaseConfigured || !db || !referredUid || bonus <= 0) {
    return { bonus: 0, referrerUid: null };
  }

  const referredUserRef = doc(db, "users", referredUid);
  const referredSnap = await getDoc(referredUserRef);
  if (!referredSnap.exists()) {
    return { bonus: 0, referrerUid: null };
  }

  const referredData = referredSnap.data() || {};
  const referrerUid = String(referredData.referred_by || "").trim();
  if (!referrerUid || referrerUid === referredUid) {
    return { bonus: 0, referrerUid: null };
  }

  const referrerRef = doc(db, "users", referrerUid);

  await runTransaction(db, async (tx) => {
    const refSnap = await tx.get(referrerRef);
    if (!refSnap.exists()) return;
    const refData = refSnap.data() || {};
    const curSaldo = Number(refData.saldo ?? refData.poin ?? 0);
    const curPoin = Number(refData.poin ?? curSaldo);
    const curRefBonus = Number(refData.referral_bonus ?? 0);

    tx.set(
      referrerRef,
      {
        saldo: curSaldo + bonus,
        poin: curPoin + bonus,
        referral_bonus: curRefBonus + bonus
      },
      { merge: true }
    );
  });

  await recordPointHistory(referrerUid, {
    type: "referral_bonus",
    title: "Bonus Referral 10%",
    note: `Dari WD disetujui (${referredData.nama || referredUid})${wdId ? ` #${wdId.slice(-6)}` : ""}`,
    amount: bonus
  });

  return { bonus, referrerUid };
}

export async function applyReferralCode(currentUid, rawCode) {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!code) {
    return { applied: false, reason: "Kode referral tidak boleh kosong." };
  }

  if (!isFirebaseConfigured || !db) {
    return { applied: true, referrerUid: "demo-referrer" };
  }

  const usersRef = collection(db, "users");
  const snap = await getDocs(usersRef);
  let referrerDoc = null;

  snap.forEach((docSnap) => {
    const data = docSnap.data();
    const generated = getReferralCode(docSnap.id);
    const savedCode = String(data.referral_code || "").trim().toUpperCase();
    if (savedCode === code || generated === code) {
      referrerDoc = { id: docSnap.id, data };
    }
  });

  if (!referrerDoc) {
    return { applied: false, reason: "Kode referral tidak ditemukan." };
  }

  if (referrerDoc.id === currentUid) {
    return { applied: false, reason: "Tidak bisa menggunakan kode referral milik sendiri." };
  }

  const currentUserRef = doc(db, "users", currentUid);
  const referrerRef = doc(db, "users", referrerDoc.id);
  const refMemberDocRef = doc(db, "users", referrerDoc.id, "referrals", currentUid);

  let alreadyReferred = false;
  let newUserNama = "Anggota Baru";
  let newUserSaldo = 0;

  await runTransaction(db, async (tx) => {
    const curSnap = await tx.get(currentUserRef);
    const refSnap = await tx.get(referrerRef);
    if (!curSnap.exists() || !refSnap.exists()) {
      throw new Error("Data pengguna tidak ditemukan.");
    }

    const curData = curSnap.data();
    if (curData.referred_by) {
      alreadyReferred = true;
      return;
    }

    newUserNama = String(curData.nama || curData.email || "Anggota Baru").trim();
    newUserSaldo = Number(curData.saldo ?? curData.poin ?? 0);

    const refData = refSnap.data();
    const currentCount = Number(refData.referral_count ?? refData.teman_bergabung ?? 0);

    tx.update(currentUserRef, {
      referred_by: referrerDoc.id,
      referred_code: code
    });

    tx.update(referrerRef, {
      referral_count: currentCount + 1,
      teman_bergabung: currentCount + 1
    });

    tx.set(
      refMemberDocRef,
      {
        uid: currentUid,
        nama: newUserNama,
        saldo: newUserSaldo,
        poin: newUserSaldo,
        badge: "Referral Kamu",
        joined_at: serverTimestamp()
      },
      { merge: true }
    );
  });

  if (alreadyReferred) {
    return { applied: false, reason: "Akun kamu sudah pernah menautkan kode referral." };
  }

  return { applied: true, referrerUid: referrerDoc.id };
}

export async function claimDailyBonus(uid, completedSet = null) {
  if (!isFirebaseConfigured || !db || !uid) {
    const setToCheck = completedSet || new Set();
    if (!hasCompletedAnySurvey(setToCheck)) {
      return { reward: 0, surveyRequired: true, historyItem: null, historyError: null };
    }
    const nextStreak = 1;
    const reward = getDailyStreakReward(1);
    const { item, error } = await recordPointHistory(uid, {
      title: "Bonus Harian (Hari ke-1)",
      amount: reward,
      type: "daily_bonus",
      note: "Klaim bonus harian setelah menyelesaikan survei"
    });
    return { reward, nextStreak, historyItem: item, historyError: error };
  }

  const missionSet = completedSet || (await getCompletedMissionIds(uid));
  if (!hasCompletedAnySurvey(missionSet)) {
    return { reward: 0, surveyRequired: true, historyItem: null, historyError: null };
  }

  const userRef = doc(db, "users", uid);
  const cooldownMs = SURVEY_CONFIG.dailyBonus.cooldownMs;
  let grantedReward = 0;
  let remainingMs = 0;
  let nextStreakValue = 0;
  let cycleDayValue = 1;

  await runTransaction(db, async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists()) throw new Error("Dokumen user tidak ditemukan.");

    const data = snap.data();
    const now = Date.now();
    const lastClaim = data.last_daily_claim?.toMillis
      ? data.last_daily_claim.toMillis()
      : Number(data.last_daily_claim || 0);

    if (lastClaim && now - lastClaim < cooldownMs) {
      remainingMs = cooldownMs - (now - lastClaim);
      grantedReward = 0;
      return;
    }

    const prevStreak = Number(data.daily_streak || 0);
    cycleDayValue = getDailyCycleDay(prevStreak);
    grantedReward = getDailyStreakReward(cycleDayValue);
    nextStreakValue = prevStreak + 1;

    const currentSaldo = Number(data.saldo ?? data.poin ?? 0);
    const currentPoin = Number(data.poin ?? currentSaldo);

    tx.update(userRef, {
      saldo: currentSaldo + grantedReward,
      poin: currentPoin + grantedReward,
      daily_streak: nextStreakValue,
      last_daily_claim: now
    });
  });

  if (grantedReward <= 0) {
    return { reward: 0, remainingMs, historyItem: null, historyError: null };
  }

  const { item, error } = await recordPointHistory(uid, {
    title: `Bonus Harian (Hari ke-${cycleDayValue})`,
    amount: grantedReward,
    type: "daily_bonus",
    note: `Klaim harian streak ke-${nextStreakValue}`
  });

  return {
    reward: grantedReward,
    remainingMs: 0,
    nextStreak: nextStreakValue,
    cycleDay: cycleDayValue,
    historyItem: item,
    historyError: error
  };
}

export async function claimMissionReward(uid, mission) {
  const reward = Number(mission?.reward) || 0;
  const missionId = mission?.id || `mission-${Date.now()}`;
  const missionTitle = mission?.title || "Hadiah Misi";

  if (!isFirebaseConfigured || !db || !uid) {
    const { item, error } = await recordPointHistory(uid, {
      title: missionTitle,
      amount: reward,
      type: "mission",
      note: "Penyelesaian misi / survei"
    });
    return { reward, alreadyClaimed: false, historyItem: item, historyError: error };
  }

  const userRef = doc(db, "users", uid);
  const completedRef = doc(db, "users", uid, "completed_missions", missionId);
  let alreadyClaimed = false;

  await runTransaction(db, async (tx) => {
    const [userSnap, compSnap] = await Promise.all([tx.get(userRef), tx.get(completedRef)]);
    if (!userSnap.exists()) throw new Error("Dokumen user tidak ditemukan.");

    const userData = userSnap.data();
    const list = Array.isArray(userData.completed_missions) ? userData.completed_missions : [];
    if (compSnap.exists() || list.includes(missionId)) {
      alreadyClaimed = true;
      return;
    }

    const currentSaldo = Number(userData.saldo ?? userData.poin ?? 0);
    const currentPoin = Number(userData.poin ?? currentSaldo);

    tx.set(completedRef, {
      mission_id: missionId,
      title: missionTitle,
      reward,
      claimed_at: serverTimestamp()
    });

    tx.update(userRef, {
      saldo: currentSaldo + reward,
      poin: currentPoin + reward,
      completed_missions: [...list, missionId]
    });
  });

  if (alreadyClaimed) {
    return { reward: 0, alreadyClaimed: true, historyItem: null, historyError: null };
  }

  const { item, error } = await recordPointHistory(uid, {
    title: missionTitle,
    amount: reward,
    type: "mission",
    note: `Misi selesai: ${missionTitle}`
  });

  return { reward, alreadyClaimed: false, historyItem: item, historyError: error };
}

export async function saveProfileSurveyAndClaim(uid, surveyData, reward = 20000) {
  const missionId = "mission-profile";
  const missionTitle = "Survei Profil Demografi";
  const safeReward = Number(reward) || 20000;

  const cleanProfile = {
    age: Number(surveyData.age),
    birth_date: String(surveyData.birth_date || "").trim(),
    birth_year: Number(surveyData.birth_year),
    gender: String(surveyData.gender || "").trim(),
    location: String(surveyData.location || "").trim(),
    area_type: String(surveyData.area_type || "").trim(),
    marital_status: String(surveyData.marital_status || "").trim(),
    children_status: String(surveyData.children_status || "").trim(),
    education: String(surveyData.education || "").trim(),
    employment_status: String(surveyData.employment_status || "").trim(),
    monthly_income: String(surveyData.monthly_income || "").trim(),
    household_decision: String(surveyData.household_decision || "").trim(),
    updated_at: new Date().toISOString()
  };

  if (!isFirebaseConfigured || !db || !uid) {
    const { item, error } = await recordPointHistory(uid, {
      title: missionTitle,
      amount: safeReward,
      type: "profile_survey",
      note: `Profil ${cleanProfile.gender}, ${cleanProfile.age} th, ${cleanProfile.location}`
    });
    return {
      reward: safeReward,
      alreadyClaimed: false,
      profileSurvey: cleanProfile,
      historyItem: item,
      historyError: error
    };
  }

  const userRef = doc(db, "users", uid);
  const completedRef = doc(db, "users", uid, "completed_missions", missionId);
  let alreadyClaimed = false;

  await runTransaction(db, async (tx) => {
    const [userSnap, compSnap] = await Promise.all([tx.get(userRef), tx.get(completedRef)]);
    if (!userSnap.exists()) throw new Error("Dokumen user tidak ditemukan.");

    const userData = userSnap.data();
    const list = Array.isArray(userData.completed_missions) ? userData.completed_missions : [];
    const alreadyDone = compSnap.exists() || list.includes(missionId) || Boolean(userData.profile_completed);

    if (alreadyDone) {
      alreadyClaimed = true;
      tx.set(
        completedRef,
        {
          mission_id: missionId,
          title: missionTitle,
          reward: safeReward,
          profile_survey: cleanProfile,
          updated_at: serverTimestamp()
        },
        { merge: true }
      );
      tx.update(userRef, {
        profile_survey: cleanProfile,
        profile_completed: true,
        completed_missions: list.includes(missionId) ? list : [...list, missionId]
      });
      return;
    }

    const currentSaldo = Number(userData.saldo ?? userData.poin ?? 0);
    const currentPoin = Number(userData.poin ?? currentSaldo);

    tx.set(completedRef, {
      mission_id: missionId,
      title: missionTitle,
      reward: safeReward,
      profile_survey: cleanProfile,
      claimed_at: serverTimestamp()
    });

    tx.update(userRef, {
      saldo: currentSaldo + safeReward,
      poin: currentPoin + safeReward,
      profile_survey: cleanProfile,
      profile_completed: true,
      completed_missions: [...list, missionId]
    });
  });

  if (alreadyClaimed) {
    return {
      reward: 0,
      alreadyClaimed: true,
      profileSurvey: cleanProfile,
      historyItem: null,
      historyError: null
    };
  }

  const { item, error } = await recordPointHistory(uid, {
    title: missionTitle,
    amount: safeReward,
    type: "profile_survey",
    note: `Profil ${cleanProfile.gender}, ${cleanProfile.age} th, ${cleanProfile.location}`
  });

  return {
    reward: safeReward,
    alreadyClaimed: false,
    profileSurvey: cleanProfile,
    historyItem: item,
    historyError: error
  };
}
