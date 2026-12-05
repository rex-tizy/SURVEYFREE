import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import { auth, db } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function showAdminAlert(message, isError = false) {
  const el = document.querySelector("#adminAlert");
  if (!el) return;
  if (!message) {
    el.className = "hidden";
    el.textContent = "";
    return;
  }
  el.textContent = message;
  el.className = isError
    ? "p-3 rounded-2xl text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200"
    : "p-3 rounded-2xl text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200";
}

export async function approveWithdraw({ withdrawId, adminUid, note = "" }) {
  const cleanWithdrawId = String(withdrawId || "").trim();
  const cleanAdminUid = String(adminUid || "").trim();

  if (!cleanWithdrawId || !cleanAdminUid) {
    return { ok: false, message: "ID penarikan atau UID admin tidak valid." };
  }

  const withdrawRef = doc(db, "withdrawals", cleanWithdrawId);
  const txRef = doc(db, "transactions", `wd_${cleanWithdrawId}`);
  const commissionRate = Number(APP_CONFIG.referralCommissionRate || 0.1);

  try {
    await runTransaction(db, async (transaction) => {
      const withdrawSnap = await transaction.get(withdrawRef);
      if (!withdrawSnap.exists()) {
        throw new Error("Data penarikan tidak ditemukan.");
      }

      const data = withdrawSnap.data() || {};
      if (data.status !== "pending") {
        throw new Error(`Penarikan sudah berstatus "${data.status}".`);
      }

      const targetUid = String(data.uid || "").trim();
      const amount = Math.max(0, Math.floor(Number(data.amount || 0)));
      const userRef = doc(db, "users", targetUid);
      const userSnap = await transaction.get(userRef);

      const userData = userSnap.exists() ? userSnap.data() || {} : {};
      const referrerUid = String(userData.referredBy || "").trim();
      const commissionAmount = Math.floor(amount * commissionRate);

      let refSnap = null;
      let refUserRef = null;
      if (referrerUid && referrerUid !== targetUid && commissionAmount > 0) {
        refUserRef = doc(db, "users", referrerUid);
        refSnap = await transaction.get(refUserRef);
      }

      const cleanNote = String(note || "").trim() || "Disetujui oleh admin";

      if (userSnap.exists()) {
        const currentWithdrawn = Number(userData.totalWithdrawn || 0);
        transaction.update(userRef, {
          totalWithdrawn: currentWithdrawn + amount,
          updatedAt: serverTimestamp()
        });
      }

      if (refSnap && refSnap.exists() && refUserRef) {
        const refData = refSnap.data() || {};
        transaction.update(refUserRef, {
          points: Number(refData.points || 0) + commissionAmount,
          balance: Number(refData.balance || 0) + commissionAmount,
          updatedAt: serverTimestamp()
        });

        const refTxRef = doc(db, "transactions", `ref_wd_${cleanWithdrawId}`);
        transaction.set(refTxRef, {
          txId: `ref_wd_${cleanWithdrawId}`,
          uid: referrerUid,
          type: "referral_commission",
          title: `Komisi Referral 10% Penarikan ${userData.displayName || targetUid}`,
          amount: commissionAmount,
          pointsDelta: commissionAmount,
          balanceDelta: commissionAmount,
          withdrawId: cleanWithdrawId,
          createdAt: serverTimestamp()
        });
      }

      transaction.update(withdrawRef, {
        status: "approved",
        adminNote: cleanNote,
        reviewedBy: cleanAdminUid,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      transaction.set(
        txRef,
        {
          status: "approved",
          adminNote: cleanNote,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );
    });

    return { ok: true, message: "Penarikan berhasil disetujui." };
  } catch (err) {
    return { ok: false, message: err?.message || "Gagal menyetujui penarikan." };
  }
}

export async function rejectWithdraw({ withdrawId, adminUid, reason = "" }) {
  const cleanWithdrawId = String(withdrawId || "").trim();
  const cleanAdminUid = String(adminUid || "").trim();

  if (!cleanWithdrawId || !cleanAdminUid) {
    return { ok: false, message: "ID penarikan atau UID admin tidak valid." };
  }

  const withdrawRef = doc(db, "withdrawals", cleanWithdrawId);
  const txRef = doc(db, "transactions", `wd_${cleanWithdrawId}`);
  const refundTxRef = doc(db, "transactions", `wd_refund_${cleanWithdrawId}`);

  try {
    await runTransaction(db, async (transaction) => {
      const withdrawSnap = await transaction.get(withdrawRef);
      if (!withdrawSnap.exists()) {
        throw new Error("Data penarikan tidak ditemukan.");
      }

      const wData = withdrawSnap.data() || {};
      if (wData.status !== "pending") {
        throw new Error(`Penarikan sudah berstatus "${wData.status}".`);
      }

      const targetUid = String(wData.uid || "").trim();
      const refundAmount = Math.max(0, Math.floor(Number(wData.amount || 0)));
      const userRef = doc(db, "users", targetUid);
      const userSnap = await transaction.get(userRef);

      if (!userSnap.exists()) {
        throw new Error("Akun pengguna tujuan refund tidak ditemukan.");
      }

      const uData = userSnap.data() || {};
      const currentBalance = Number(uData.balance || 0);
      const currentPoints = Number(uData.points || 0);
      const cleanReason = String(reason || "").trim() || "Ditolak oleh admin — saldo dikembalikan";

      transaction.update(userRef, {
        balance: currentBalance + refundAmount,
        points: currentPoints + refundAmount,
        updatedAt: serverTimestamp()
      });

      transaction.update(withdrawRef, {
        status: "rejected",
        adminNote: cleanReason,
        refunded: true,
        reviewedBy: cleanAdminUid,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      transaction.set(
        txRef,
        {
          status: "rejected",
          adminNote: cleanReason,
          updatedAt: serverTimestamp()
        },
        { merge: true }
      );

      transaction.set(refundTxRef, {
        txId: `wd_refund_${cleanWithdrawId}`,
        uid: targetUid,
        type: "withdraw_refund",
        title: `Refund Penolakan Penarikan (${wData.method || "Saldo"})`,
        amount: refundAmount,
        pointsDelta: refundAmount,
        balanceDelta: refundAmount,
        withdrawId: cleanWithdrawId,
        createdAt: serverTimestamp()
      });
    });

    return { ok: true, message: "Penarikan ditolak dan saldo pengguna sudah otomatis dikembalikan." };
  } catch (err) {
    return { ok: false, message: err?.message || "Gagal menolak penarikan." };
  }
}

export function listenWithdrawals(containerEl, onError) {
  if (!containerEl) return () => {};

  const q = query(collection(db, "withdrawals"), orderBy("createdAt", "desc"));

  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        containerEl.innerHTML = `<div class="bg-white p-6 rounded-3xl border border-skysoft text-center text-xs text-slate-500">Belum ada permintaan penarikan.</div>`;
        return;
      }

      containerEl.innerHTML = snapshot.docs
        .map((snap) => {
          const item = snap.data() || {};
          const id = snap.id;
          const status = String(item.status || "pending");
          const amount = Number(item.amount || 0).toLocaleString("id-ID");
          const isPending = status === "pending";

          const statusStyle =
            status === "approved"
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : status === "rejected"
                ? "bg-rose-50 text-rose-700 border-rose-200"
                : "bg-amber-50 text-amber-700 border-amber-200";

          return `
            <div data-wd-id="${escapeHtml(id)}" class="bg-white border border-skysoft rounded-3xl p-4 shadow-sm space-y-2">
              <div class="flex items-center justify-between gap-2">
                <strong class="text-sm text-slate-900">Rp${amount}</strong>
                <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase border ${statusStyle}">
                  ${escapeHtml(status)}
                </span>
              </div>
              <div class="text-xs text-slate-700 font-medium">
                ${escapeHtml(item.method || "-")} • ${escapeHtml(item.accountNumber || "-")} (${escapeHtml(item.accountName || "-")})
              </div>
              <div class="text-[11px] text-slate-500">
                User: ${escapeHtml(item.email || item.uid || "-")}
              </div>
              ${
                isPending
                  ? `<div class="pt-2 flex gap-2">
                      <button type="button" data-action="approve" data-id="${escapeHtml(id)}" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition">Setujui</button>
                      <button type="button" data-action="reject" data-id="${escapeHtml(id)}" class="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition">Tolak &amp; Refund</button>
                    </div>`
                  : item.adminNote
                    ? `<div class="text-[11px] text-slate-600">Catatan: ${escapeHtml(item.adminNote)}</div>`
                    : ""
              }
            </div>
          `;
        })
        .join("");
    },
    (err) => {
      if (typeof onError === "function") {
        onError(err?.message || "Gagal memuat daftar penarikan.");
      }
    }
  );
}

export function initAdminWithdrawPanel() {
  const listEl = document.querySelector("#adminWdList");
  const emailLabel = document.querySelector("#adminEmailLabel");
  const refreshBtn = document.querySelector("#adminRefreshBtn");
  const logoutBtn = document.querySelector("#adminLogoutBtn");

  let unsubscribe = null;
  let currentAdminUid = "";

  const startListening = () => {
    if (typeof unsubscribe === "function") {
      unsubscribe();
      unsubscribe = null;
    }
    if (!currentAdminUid || !listEl) return;
    unsubscribe = listenWithdrawals(listEl, (msg) => showAdminAlert(msg, true));
  };

  onAuthStateChanged(auth, async (user) => {
    if (typeof unsubscribe === "function") {
      unsubscribe();
      unsubscribe = null;
    }

    if (!user) {
      currentAdminUid = "";
      if (emailLabel) emailLabel.textContent = "Belum login";
      showAdminAlert("Silakan login dengan akun admin di halaman utama terlebih dahulu.", true);
      if (listEl) listEl.innerHTML = "";
      return;
    }

    try {
      const userSnap = await getDoc(doc(db, "users", user.uid));
      const role = userSnap.exists() ? userSnap.data()?.role : "";
      if (role !== "admin") {
        currentAdminUid = "";
        if (emailLabel) emailLabel.textContent = `${user.email || user.uid} (Bukan Admin)`;
        showAdminAlert("Akses ditolak: akun ini tidak memiliki role admin di Firestore.", true);
        if (listEl) listEl.innerHTML = "";
        return;
      }

      currentAdminUid = user.uid;
      if (emailLabel) emailLabel.textContent = `Admin: ${user.email || user.uid}`;
      showAdminAlert("");
      startListening();
    } catch (err) {
      showAdminAlert(err?.message || "Gagal memverifikasi sesi admin.", true);
    }
  });

  refreshBtn?.addEventListener("click", () => {
    startListening();
    showAdminAlert("Daftar penarikan diperbarui.", false);
  });

  logoutBtn?.addEventListener("click", async () => {
    await signOut(auth);
    window.location.replace("./index.html");
  });

  listEl?.addEventListener("click", async (event) => {
    const btn = event.target.closest("button[data-action][data-id]");
    if (!btn) return;

    const action = btn.getAttribute("data-action");
    const withdrawId = btn.getAttribute("data-id");

    if (!currentAdminUid) {
      showAdminAlert("Sesi admin belum aktif.", true);
      return;
    }

    btn.disabled = true;
    showAdminAlert("Memproses permintaan...", false);

    const res =
      action === "approve"
        ? await approveWithdraw({ withdrawId, adminUid: currentAdminUid })
        : await rejectWithdraw({ withdrawId, adminUid: currentAdminUid });

    showAdminAlert(res.message, !res.ok);
    btn.disabled = false;
  });
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    if (document.querySelector("#adminWdList")) {
      initAdminWithdrawPanel();
    }
  });
}
