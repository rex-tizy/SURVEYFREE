import {
  doc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";

function getJakartaDateKey(date = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  });
  return formatter.format(date);
}

function getYesterdayJakartaDateKey(date = new Date()) {
  const yesterday = new Date(date.getTime() - 24 * 60 * 60 * 1000);
  return getJakartaDateKey(yesterday);
}

export async function claimDailyBonus(uid) {
  const cleanUid = String(uid || "").trim();
  if (!cleanUid) {
    return { ok: false, message: "UID pengguna tidak valid." };
  }

  const userRef = doc(db, "users", cleanUid);
  const todayKey = getJakartaDateKey();
  const yesterdayKey = getYesterdayJakartaDateKey();
  const txId = `daily_${cleanUid}_${todayKey}`;
  const txRef = doc(db, "transactions", txId);

  try {
    const result = await runTransaction(db, async (transaction) => {
      const userSnap = await transaction.get(userRef);
      const txSnap = await transaction.get(txRef);

      if (!userSnap.exists()) {
        throw new Error("Akun pengguna tidak ditemukan.");
      }

      if (txSnap.exists() || userSnap.data()?.lastDailyClaimDate === todayKey) {
        return {
          alreadyClaimed: true,
          streak: Number(userSnap.data()?.dailyStreak || 0),
          reward: 0
        };
      }

      const data = userSnap.data() || {};
      const prevDate = data.lastDailyClaimDate || "";
      const prevStreak = Number(data.dailyStreak || 0);
      const nextStreak = prevDate === yesterdayKey ? prevStreak + 1 : 1;

      const baseReward = Number(APP_CONFIG.dailyBonusDefault || 500);
      const streakBonus = Math.min(nextStreak - 1, 7) * 100;
      const reward = baseReward + streakBonus;

      const currentPoints = Number(data.points || 0);
      const currentBalance = Number(data.balance || 0);

      transaction.update(userRef, {
        points: currentPoints + reward,
        balance: currentBalance + reward,
        dailyStreak: nextStreak,
        lastDailyClaimDate: todayKey,
        updatedAt: serverTimestamp()
      });

      transaction.set(txRef, {
        txId,
        uid: cleanUid,
        type: "daily_bonus",
        title: `Bonus Harian (Streak Hari ke-${nextStreak})`,
        amount: reward,
        pointsDelta: reward,
        balanceDelta: reward,
        dateKey: todayKey,
        createdAt: serverTimestamp()
      });

      return {
        alreadyClaimed: false,
        streak: nextStreak,
        reward
      };
    });

    if (result.alreadyClaimed) {
      return {
        ok: false,
        alreadyClaimed: true,
        streak: result.streak,
        message: "Bonus harian hari ini sudah diklaim."
      };
    }

    return {
      ok: true,
      reward: result.reward,
      streak: result.streak,
      message: `Berhasil klaim bonus harian +Rp${result.reward.toLocaleString("id-ID")} (Streak ${result.streak} hari).`
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || "Gagal memproses bonus harian."
    };
  }
}
