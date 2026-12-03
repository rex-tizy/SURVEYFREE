import { db, isFirebaseConfigured } from "./firebaseConfig.js";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  onSnapshot,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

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
    reward: 35000
  },
  {
    id: "mission-game-1",
    title: "Main Mini Game Skor Target",
    desc: "Selesaikan putaran mini game harian untuk tambahan poin.",
    reward: 15000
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

export function getReferralCode(uid = "") {
  const clean = String(uid || "").replace(/[^a-zA-Z0-9]/g, "");
  if (!clean) return "SURVEYPOIN";
  return ("SP" + clean.slice(0, 6)).toUpperCase();
}

/**
 * 1. Pantau perubahan saldo, poin, dan total_wd secara real-time
 */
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
          total_wd: Number(data.total_wd ?? 0)
        });
      }
    },
    (err) => {
      console.error("[Features] Gagal memantau user:", err?.code || err?.message);
    }
  );
}

/**
 * 2. Klaim poin misi / survei (cegah klaim ganda)
 */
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

/**
 * 3. Klaim harian / mini game dengan jeda 24 jam
 */
export async function claimDailyBonus(uid, reward = 10000) {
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

/**
 * 4. Terapkan kode referral saat akun baru mendaftar
 */
export async function applyReferralCode(newUid, rawCode, bonus = 15000) {
  const code = String(rawCode || "").trim().toUpperCase();
  if (!isFirebaseConfigured || !newUid || !code) return { applied: false };

  const myCode = getReferralCode(newUid);
  if (code === myCode) {
    return { applied: false, reason: "Tidak bisa memakai kode referral sendiri." };
  }

  const q = query(collection(db, "users"), where("referral_code", "==", code));
  const snap = await getDocs(q);
  if (snap.empty) {
    return { applied: false, reason: "Kode referral tidak ditemukan." };
  }

  const referrerDoc = snap.docs[0];
  const referrerUid = referrerDoc.id;

  await updateDoc(doc(db, "users", newUid), {
    referred_by: referrerUid,
    referral_code: myCode,
    poin: increment(bonus),
    saldo: increment(bonus)
  });

  await updateDoc(doc(db, "users", referrerUid), {
    poin: increment(bonus),
    saldo: increment(bonus),
    referral_count: increment(1)
  });

  return { applied: true, bonus };
}
