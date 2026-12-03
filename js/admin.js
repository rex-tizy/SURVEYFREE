import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { auth, db } from "./firebaseConfig.js";

export async function approveWithdraw({ withdrawId, adminUid, note = "" }) {
  const cleanWithdrawId = String(withdrawId || "").trim();
  const cleanAdminUid = String(adminUid || "").trim();

  if (!cleanWithdrawId || !cleanAdminUid) {
    return { ok: false, message: "ID penarikan atau UID admin tidak valid." };
  }

  const withdrawRef = doc(db, "withdrawals", cleanWithdrawId);
  const txRef = doc(db, "transactions", `wd_${cleanWithdrawId}`);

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

      const cleanNote = String(note || "").trim() || "Disetujui oleh admin";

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

export function listenWithdrawals(containerEl, onStatusMessage) {
  if (!containerEl) return () => {};

  const q = query(collection(db, "withdrawals"), orderBy("createdAt", "desc"));

  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        containerEl.innerHTML = `<p style="color:#94a3b8;">Belum ada permintaan penarikan.</p>`;
        return;
      }

      containerEl.innerHTML = snapshot.docs
        .map((snap) => {
          const item = snap.data() || {};
          const id = snap.id;
          const status = String(item.status || "pending");
          const amount = Number(item.amount || 0).toLocaleString("id-ID");
          const isPending = status === "pending";

          return `
            <div data-wd-id="${id}" style="border:1px solid #334155;border-radius:12px;padding:14px;margin-bottom:12px;background:#1e293b;">
              <div><strong>Rp${amount}</strong> — <span style="text-transform:uppercase;">${status}</span></div>
              <div style="font-size:0.9rem;color:#cbd5e1;margin-top:4px;">
                ${item.method || "-"} • ${item.accountNumber || "-"} (${item.accountName || "-"})
              </div>
              <div style="font-size:0.82rem;color:#94a3b8;margin-top:4px;">
                User: ${item.email || item.uid || "-"}
              </div>
              ${
                isPending
                  ? `<div style="margin-top:10px;display:flex;gap:8px;">
                      <button type="button" data-action="approve" data-id="${id}">Setujui</button>
                      <button type="button" data-action="reject" data-id="${id}">Tolak &amp; Refund</button>
                    </div>`
                  : item.adminNote
                    ? `<div style="font-size:0.82rem;color:#94a3b8;margin-top:6px;">Catatan: ${item.adminNote}</div>`
                    : ""
              }
            </div>
          `;
        })
        .join("");
    },
    (err) => {
      if (typeof onStatusMessage === "function") {
        onStatusMessage(err?.message || "Gagal memuat daftar penarikan.");
      }
    }
  );
}

export function initAdminWithdrawPanel({ listSelector = "#withdrawList", statusSelector = "#adminStatus" } = {}) {
  const listEl = document.querySelector(listSelector);
  const statusEl = document.querySelector(statusSelector);

  const setStatus = (msg) => {
    if (statusEl) statusEl.textContent = msg;
  };

  let unsubscribe = null;
  let currentAdminUid = "";

  onAuthStateChanged(auth, (user) => {
    if (typeof unsubscribe === "function") {
      unsubscribe();
      unsubscribe = null;
    }

    if (!user) {
      currentAdminUid = "";
      setStatus("Silakan login sebagai admin terlebih dahulu.");
      return;
    }

    currentAdminUid = user.uid;
    setStatus("Memuat data penarikan...");
    unsubscribe = listenWithdrawals(listEl, setStatus);
  });

  if (listEl) {
    listEl.addEventListener("click", async (event) => {
      const btn = event.target.closest("button[data-action][data-id]");
      if (!btn) return;

      const action = btn.getAttribute("data-action");
      const withdrawId = btn.getAttribute("data-id");

      if (!currentAdminUid) {
        setStatus("Sesi admin belum aktif.");
        return;
      }

      btn.disabled = true;
      setStatus("Memproses permintaan...");

      const res =
        action === "approve"
          ? await approveWithdraw({ withdrawId, adminUid: currentAdminUid })
          : await rejectWithdraw({ withdrawId, adminUid: currentAdminUid });

      setStatus(res.message);
      btn.disabled = false;
    });
  }
}
