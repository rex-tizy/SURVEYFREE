import { db, isFirebaseConfigured } from "./firebaseConfig.js";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  getDocs,
  onSnapshot,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const REFERRAL_WITHDRAW_RATE = 0.1; // 10% dari penarikan untuk pengundang

// Atur nominal reward survei & misi langsung di sini
export const SURVEY_CONFIG = {
  featuredSurvey: {
    id: "quick-survey-featured",
    title: "Survei Unggulan Beranda",
    desc: "Survei singkat 3 menit dari kartu beranda.",
    reward: 20000
  },
  dailyBonusReward: 10000
};

export const DEFAULT_MISSIONS = [
  {
    id: "mission-profile",
    title: "Lengkapi Survei Profil",
    desc: "Isi data profil survei singkat untuk membuka lebih banyak misi.",
    reward: 25000
  },
  {
    id: "mission-survey-1",
    title: "Survei Kebiasaan Belanja Harian",
    desc: "Jawab survei singkat 2 menit seputar belanja kebutuhan harian.",
    reward: 25000
  },
  {
    id: "mission-game-1",
    title: "Main Mini Game Skor Target",
    desc: "Selesaikan putaran mini game harian untuk tambahan poin.",
    reward: 20000
  }
];

function toMillis(val) {
  if (!val) return 0;
  if (typeof val.toMillis === "function") return val.toMillis();
  if (typeof val.seconds === "number") return val.seconds * 1000;
  if (typeof val === "number") return val;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? 0 : parsed;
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

function getCandidateCodesForUser(uDocId, uData = {}) {
  const codes = new Set();
  if (uData.referral_code) {
    codes.add(normalizeReferralCode(uData.referral_code));
  }
  const cleanUid = normalizeReferralCode(uDocId);
  if (cleanUid) {
    codes.add(normalizeReferralCode("SP" + cleanUid.slice(-6)));
    codes.add(normalizeReferralCode("SP" + cleanUid.slice(0, 6)));
  }
  return codes;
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
          referral_bonus: Number(data.referral_bonus ?? 0)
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
    return { reward, alreadyClaimed: false };
  }

  const claimedRef = doc(db, "users", uid, "completed_missions", mission.id);
  const claimedSnap = await getDoc(claimedRef);
  if (claimedSnap.exists()) {
    return { reward: 0, alreadyClaimed: true };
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

  return { reward, alreadyClaimed: false };
}

export async function getCompletedMissionIds(uid) {
  if (!isFirebaseConfigured || !uid) return new Set();
  const snap = await getDocs(collection(db, "users", uid, "completed_missions"));
  const ids = new Set();
  snap.forEach((d) => ids.add(d.id));
  return ids;
}

export async function claimDailyBonus(uid, reward = SURVEY_CONFIG.dailyBonusReward) {
  if (!uid) throw new Error("Sesi pengguna tidak ditemukan.");
  const amount = Math.max(0, Number(reward) || 0);

  if (!isFirebaseConfigured) {
    return { reward: amount, remainingMs: 0 };
  }

  const userRef = doc(db, "users", uid);
  const snap = await getDoc(userRef);
  const data = snap.exists() ? snap.data() : {};
  const lastMs = toMillis(data.last_daily_claim);
  const nowMs = Date.now();

  if (lastMs && nowMs - lastMs < ONE_DAY_MS) {
    return {
      reward: 0,
      remainingMs: ONE_DAY_MS - (nowMs - lastMs)
    };
  }

  await updateDoc(userRef, {
    poin: increment(amount),
    saldo: increment(amount),
    last_daily_claim: serverTimestamp()
  });

  return { reward: amount, remainingMs: 0 };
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

  const myCodes = getCandidateCodesForUser(userUid, currentData);
  if (myCodes.has(normalizedInput)) {
    return { applied: false, reason: "Tidak bisa memakai kode referral milik sendiri." };
  }

  const usersSnap = await getDocs(collection(db, "users"));
  let referrerDoc = null;

  usersSnap.forEach((uDoc) => {
    if (referrerDoc || uDoc.id === userUid) return;
    const uData = uDoc.data() || {};
    const candidateCodes = getCandidateCodesForUser(uDoc.id, uData);
    if (candidateCodes.has(normalizedInput)) {
      referrerDoc = uDoc;
    }
  });

  if (!referrerDoc) {
    return { applied: false, reason: "Kode referral tidak ditemukan." };
  }

  const referrerUid = referrerDoc.id;
  const referrerData = referrerDoc.data() || {};

  await updateDoc(currentUserRef, {
    referred_by: referrerUid,
    referral_claimed: true,
    referral_claimed_at: serverTimestamp()
  });

  await updateDoc(doc(db, "users", referrerUid), {
    referral_count: increment(1),
    referral_code: referrerData.referral_code || getReferralCode(referrerUid)
  });

  return { applied: true, bonus: 0, referrerUid };
}

export async function rewardReferrerOnWithdraw(withdrawerUid, withdrawAmount) {
  const amount = Math.max(0, Number(withdrawAmount) || 0);
  if (!isFirebaseConfigured || !withdrawerUid || amount <= 0) {
    return { bonus: 0, referrerUid: null };
  }

  const userSnap = await getDoc(doc(db, "users", withdrawerUid));
  if (!userSnap.exists()) {
    return { bonus: 0, referrerUid: null };
  }

  const referrerUid = String(userSnap.data()?.referred_by || "").trim();
  if (!referrerUid || referrerUid === withdrawerUid) {
    return { bonus: 0, referrerUid: null };
  }

  const bonus = Math.floor(amount * REFERRAL_WITHDRAW_RATE);
  if (bonus <= 0) {
    return { bonus: 0, referrerUid };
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

  return { bonus, referrerUid };
}
