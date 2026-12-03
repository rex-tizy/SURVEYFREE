import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  updateDoc,
  where
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { db } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";

const PROFILE_SURVEY_REWARD = Number(APP_CONFIG.profileSurveyReward || 20000);

function toTimestampMs(val) {
  if (!val) return 0;
  if (typeof val.toMillis === "function") return val.toMillis();
  if (typeof val.seconds === "number") return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function submitProfileSurvey(uid, profileData = {}) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    return { ok: false, message: "UID pengguna tidak valid." };
  }

  const birthDate = String(profileData.birthDate || "").trim();
  const age = Number(profileData.age || 0);
  const gender = String(profileData.gender || "").trim();
  const location = String(profileData.location || "").trim();
  const areaType = String(profileData.areaType || "").trim();
  const maritalStatus = String(profileData.maritalStatus || "").trim();
  const childrenStatus = String(profileData.childrenStatus || "").trim();
  const education = String(profileData.education || "").trim();
  const employment = String(profileData.employment || "").trim();
  const monthlyIncome = String(profileData.monthlyIncome || "").trim();
  const householdDecision = String(profileData.householdDecision || "").trim();

  if (
    !birthDate ||
    !Number.isFinite(age) ||
    age < 13 ||
    age > 100 ||
    !gender ||
    !location ||
    !areaType ||
    !maritalStatus ||
    !childrenStatus ||
    !education ||
    !employment ||
    !monthlyIncome ||
    !householdDecision
  ) {
    return {
      ok: false,
      message: "Harap lengkapi seluruh pertanyaan survei profil responden dengan benar."
    };
  }

  const userRef = doc(db, "users", cleanUid);
  const txId = `profile_survey_${cleanUid}`;
  const txRef = doc(db, "transactions", txId);

  try {
    const result = await runTransaction(db, async (transaction) => {
      const userSnap = await transaction.get(userRef);
      const txSnap = await transaction.get(txRef);

      if (!userSnap.exists()) {
        throw new Error("Dokumen profil pengguna belum ditemukan.");
      }

      const userData = userSnap.data() || {};
      const alreadyRewarded = Boolean(txSnap.exists() || userData.profileSurveyCompleted);

      const cleanSurvey = {
        birthDate,
        age,
        gender,
        location,
        areaType,
        maritalStatus,
        childrenStatus,
        education,
        employment,
        monthlyIncome,
        householdDecision,
        updatedAt: new Date().toISOString()
      };

      if (alreadyRewarded) {
        transaction.update(userRef, {
          profileSurvey: cleanSurvey,
          profileSurveyCompleted: true,
          updatedAt: serverTimestamp()
        });

        return {
          rewarded: false,
          reward: 0
        };
      }

      const currentPoints = Number(userData.points || 0);
      const currentBalance = Number(userData.balance || 0);
      const currentCompleted = Number(userData.surveysCompleted || 0);

      transaction.update(userRef, {
        profileSurvey: cleanSurvey,
        profileSurveyCompleted: true,
        surveysCompleted: currentCompleted + 1,
        points: currentPoints + PROFILE_SURVEY_REWARD,
        balance: currentBalance + PROFILE_SURVEY_REWARD,
        updatedAt: serverTimestamp()
      });

      transaction.set(txRef, {
        txId,
        uid: cleanUid,
        type: "profile_survey",
        title: "Bonus Survei Profil Responden",
        amount: PROFILE_SURVEY_REWARD,
        pointsDelta: PROFILE_SURVEY_REWARD,
        balanceDelta: PROFILE_SURVEY_REWARD,
        createdAt: serverTimestamp()
      });

      return {
        rewarded: true,
        reward: PROFILE_SURVEY_REWARD
      };
    });

    if (result.rewarded) {
      return {
        ok: true,
        reward: result.reward,
        message: `Profil survei tersimpan & bonus +Rp${result.reward.toLocaleString("id-ID")} masuk ke saldo!`
      };
    }

    return {
      ok: true,
      reward: 0,
      message: "Profil survei berhasil diperbarui (bonus survei profil sudah diklaim sebelumnya)."
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || "Gagal menyimpan survei profil."
    };
  }
}

export async function applyReferralCode(uid, rawCode) {
  const cleanUid = String(uid || "").trim();
  const cleanCode = String(rawCode || "").trim().toUpperCase();

  if (!cleanUid) {
    return { ok: false, message: "Sesi akun tidak valid." };
  }
  if (!cleanCode) {
    return { ok: false, message: "Masukkan kode referral terlebih dahulu." };
  }

  try {
    const userRef = doc(db, "users", cleanUid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      return { ok: false, message: "Akun pengguna tidak ditemukan." };
    }

    const userData = userSnap.data() || {};
    if (userData.referredBy) {
      return { ok: false, message: "Akun kamu sudah terhubung dengan kode referral." };
    }
    if (String(userData.referralCode || "").toUpperCase() === cleanCode) {
      return { ok: false, message: "Kamu tidak bisa memakai kode referral milik sendiri." };
    }

    const q = query(collection(db, "users"), where("referralCode", "==", cleanCode));
    const refSnap = await getDocs(q);
    if (refSnap.empty) {
      return { ok: false, message: "Kode referral tidak ditemukan." };
    }

    const referrerUid = refSnap.docs[0].id;
    if (referrerUid === cleanUid) {
      return { ok: false, message: "Kamu tidak bisa memakai kode referral milik sendiri." };
    }

    await updateDoc(userRef, {
      referredBy: referrerUid,
      updatedAt: serverTimestamp()
    });

    return {
      ok: true,
      message: `Kode referral ${cleanCode} berhasil dihubungkan!`
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || "Gagal menghubungkan kode referral."
    };
  }
}

export async function fetchReferralStats(uid) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) return { count: 0, bonusTotal: 0 };

  try {
    const refUsersQuery = query(collection(db, "users"), where("referredBy", "==", cleanUid));
    const refUsersSnap = await getDocs(refUsersQuery);

    const refTxQuery = query(collection(db, "transactions"), where("uid", "==", cleanUid));
    const refTxSnap = await getDocs(refTxQuery);

    let bonusTotal = 0;
    refTxSnap.forEach((d) => {
      const data = d.data() || {};
      if (data.type === "referral_commission") {
        bonusTotal += Number(data.amount || 0);
      }
    });

    return {
      count: refUsersSnap.size,
      bonusTotal
    };
  } catch {
    return { count: 0, bonusTotal: 0 };
  }
}

export function subscribeUserTransactions(uid, onData, onError) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    if (typeof onData === "function") onData([]);
    return () => {};
  }

  // Tanpa orderBy di Firestore agar tidak butuh composite index manual
  const q = query(collection(db, "transactions"), where("uid", "==", cleanUid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt))
        .slice(0, 25);
      if (typeof onData === "function") onData(items);
    },
    (err) => {
      if (typeof onError === "function") {
        onError(err?.message || "Gagal memuat riwayat transaksi.");
      }
    }
  );
}

export function subscribeUserWithdrawals(uid, onData, onError) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    if (typeof onData === "function") onData([]);
    return () => {};
  }

  // Tanpa orderBy di Firestore agar tidak butuh composite index manual
  const q = query(collection(db, "withdrawals"), where("uid", "==", cleanUid));

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data()
        }))
        .sort((a, b) => toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt))
        .slice(0, 15);
      if (typeof onData === "function") onData(items);
    },
    (err) => {
      if (typeof onError === "function") {
        onError(err?.message || "Gagal memuat riwayat penarikan.");
      }
    }
  );
}

export async function fetchLeaderboard(maxItems = 10) {
  try {
    const q = query(
      collection(db, "users"),
      orderBy("points", "desc"),
      limit(Math.max(1, Math.min(50, Number(maxItems) || 10)))
    );
    const snap = await getDocs(q);
    return snap.docs.map((docSnap, index) => {
      const data = docSnap.data() || {};
      return {
        rank: index + 1,
        uid: docSnap.id,
        displayName: data.displayName || (data.email ? data.email.split("@")[0] : "Pengguna"),
        points: Number(data.points || 0)
      };
    });
  } catch {
    return [];
  }
}
