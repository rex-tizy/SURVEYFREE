import {
  collection,
  doc,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { db } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";

const ALLOWED_METHODS = [
  "BCA",
  "BRI",
  "BANK BRI",
  "BNI",
  "MANDIRI",
  "SEABANK",
  "JAGO",
  "DANA",
  "GOPAY",
  "OVO",
  "SHOPEEPAY"
];

export async function submitWithdrawRequest({
  uid,
  amount,
  method,
  accountNumber,
  accountName
}) {
  const cleanUid = String(uid || "").trim();
  const numericAmount = Math.floor(Number(amount || 0));
  const cleanMethod = String(method || "").trim().toUpperCase();
  const cleanAccountNumber = String(accountNumber || "").trim();
  const cleanAccountName = String(accountName || "").trim();
  const minWithdraw = Number(APP_CONFIG.minWithdraw || 100000);

  if (!cleanUid) {
    return { ok: false, message: "Silakan masuk ke akun terlebih dahulu." };
  }

  if (!Number.isFinite(numericAmount) || numericAmount < minWithdraw) {
    return {
      ok: false,
      message: `Minimal penarikan saldo adalah Rp${minWithdraw.toLocaleString("id-ID")}.`
    };
  }

  if (!ALLOWED_METHODS.includes(cleanMethod)) {
    return { ok: false, message: "Metode tujuan penarikan tidak valid." };
  }

  if (cleanAccountNumber.length < 6) {
    return { ok: false, message: "Nomor rekening atau nomor tujuan terlalu pendek." };
  }

  if (cleanAccountName.length < 3) {
    return { ok: false, message: "Nama pemilik rekening/e-wallet wajib diisi (minimal 3 karakter)." };
  }

  const userRef = doc(db, "users", cleanUid);
  const withdrawRef = doc(collection(db, "withdrawals"));
  const txId = `wd_${withdrawRef.id}`;
  const txRef = doc(db, "transactions", txId);

  try {
    const result = await runTransaction(db, async (transaction) => {
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists()) {
        throw new Error("Akun pengguna tidak ditemukan.");
      }

      const userData = userSnap.data() || {};
      const currentBalance = Number(userData.balance || 0);
      const currentPoints = Number(userData.points || 0);

      if (currentBalance < numericAmount) {
        throw new Error("Saldo tidak mencukupi untuk jumlah penarikan tersebut.");
      }

      const nextBalance = currentBalance - numericAmount;
      const nextPoints = Math.max(0, currentPoints - numericAmount);

      transaction.update(userRef, {
        balance: nextBalance,
        points: nextPoints,
        updatedAt: serverTimestamp()
      });

      transaction.set(withdrawRef, {
        id: withdrawRef.id,
        uid: cleanUid,
        email: userData.email || "",
        method: cleanMethod,
        accountNumber: cleanAccountNumber,
        accountName: cleanAccountName,
        amount: numericAmount,
        status: "pending",
        adminNote: "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      transaction.set(txRef, {
        txId,
        uid: cleanUid,
        type: "withdraw_request",
        title: `Pengajuan Penarikan (${cleanMethod} - ${cleanAccountNumber})`,
        amount: -numericAmount,
        pointsDelta: -numericAmount,
        balanceDelta: -numericAmount,
        status: "pending",
        withdrawId: withdrawRef.id,
        createdAt: serverTimestamp()
      });

      return {
        withdrawId: withdrawRef.id,
        remainingBalance: nextBalance
      };
    });

    return {
      ok: true,
      withdrawId: result.withdrawId,
      remainingBalance: result.remainingBalance,
      message: `Pengajuan penarikan Rp${numericAmount.toLocaleString("id-ID")} berhasil dikirim dan menunggu persetujuan admin.`
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || "Gagal mengajukan penarikan saldo."
    };
  }
}
