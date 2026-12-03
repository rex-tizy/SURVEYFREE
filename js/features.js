import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebaseConfig.js";

const PROFILE_SURVEY_REWARD = 1000;

export async function submitProfileSurvey(uid, profileData = {}) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    return { ok: false, message: "UID pengguna tidak valid." };
  }

  const ageGroup = String(profileData.ageGroup || "").trim();
  const gender = String(profileData.gender || "").trim();
  const city = String(profileData.city || "").trim();
  const occupation = String(profileData.occupation || "").trim();
  const interest = String(profileData.interest || "").trim();

  if (!ageGroup || !gender || !city || !occupation) {
    return {
      ok: false,
      message: "Lengkapi kelompok usia, jenis kelamin, kota/provinsi, dan pekerjaan terlebih dahulu."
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
        ageGroup,
        gender,
        city,
        occupation,
        interest,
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

      transaction.update(userRef, {
        profileSurvey: cleanSurvey,
        profileSurveyCompleted: true,
        points: currentPoints + PROFILE_SURVEY_REWARD,
        balance: currentBalance + PROFILE_SURVEY_REWARD,
        updatedAt: serverTimestamp()
      });

      transaction.set(txRef, {
        txId,
        uid: cleanUid,
        type: "profile_survey",
        title: "Bonus Survei Profil & Demografi",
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
        message: `Profil survei tersimpan dan bonus +Rp${result.reward.toLocaleString("id-ID")} masuk ke saldo.`
      };
    }

    return {
      ok: true,
      reward: 0,
      message: "Profil survei berhasil diperbarui (bonus survei profil sebelumnya sudah diklaim)."
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || "Gagal menyimpan survei profil."
    };
  }
}

export function subscribeUserTransactions(uid, onData, onError) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    if (typeof onData === "function") onData([]);
    return () => {};
  }

  const q = query(
    collection(db, "transactions"),
    where("uid", "==", cleanUid),
    orderBy("createdAt", "desc"),
    limit(25)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data()
      }));
      if (typeof onData === "function") onData(items);
    },
    (err) => {
      if (typeof onError === "function") {
        onError(err?.message || "Gagal memuat riwayat transaksi.");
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
