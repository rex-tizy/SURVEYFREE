import { watchSession, logoutUser } from "./auth.js";
import { db, isFirebaseConfigured } from "./firebaseConfig.js";
import { settleReferralBonusOnApprove } from "./features.js";
import { formatRupiah } from "./withdraw.js";
import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  onSnapshot,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

const ADMIN_EMAIL = "rnaklon@gmail.com";

let currentAdmin = null;
let unsubscribeWithdrawals = null;
let withdrawalsCache = [];

function showAdminAlert(message, type = "info") {
  const box = document.getElementById("adminAlert");
  if (!box) return;

  const styles = {
    error: "bg-rose-100 text-rose-800 border border-rose-300",
    success: "bg-emerald-100 text-emerald-800 border border-emerald-300",
    info: "bg-skypale text-slate-800 border border-skysoft"
  };

  box.className = `p-3 rounded-2xl text-xs font-medium ${styles[type] || styles.info}`;
  box.textContent = message;
  box.classList.remove("hidden");
}

function toMillis(val) {
  if (!val) return 0;
  if (typeof val.toMillis === "function") return val.toMillis();
  if (typeof val.seconds === "number") return val.seconds * 1000;
  if (typeof val === "number") return val;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatDateId(val) {
  const ms = toMillis(val);
  if (!ms) return "Baru saja";
  return new Date(ms).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function renderStatusBadge(status = "pending") {
  const s = String(status || "pending").toLowerCase();
  if (s === "approved" || s === "disetujui") {
    return `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">Disetujui</span>`;
  }
  if (s === "rejected" || s === "ditolak") {
    return `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">Ditolak</span>`;
  }
  return `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-skysoft/70 text-slate-900 border border-skysoft">Pending</span>`;
}

function updateSummaryStats(rows = []) {
  const pendingCount = rows.filter((r) => String(r.status || "pending").toLowerCase() === "pending").length;
  const approvedTotal = rows
    .filter((r) => String(r.status || "").toLowerCase() === "approved")
    .reduce((sum, r) => sum + (Number(r.nominal) || 0), 0);
  const referralTotal = rows
    .filter((r) => r.referral_rewarded === true)
    .reduce((sum, r) => sum + (Number(r.referral_bonus_amount) || 0), 0);

  const pendingEl = document.getElementById("statPendingCount");
  const approvedEl = document.getElementById("statApprovedNominal");
  const refEl = document.getElementById("statReferralPaid");

  if (pendingEl) pendingEl.textContent = String(pendingCount);
  if (approvedEl) approvedEl.textContent = formatRupiah(approvedTotal);
  if (refEl) refEl.textContent = formatRupiah(referralTotal);
}

function renderWithdrawalsList(rows = []) {
  const listEl = document.getElementById("adminWithdrawalsList");
  if (!listEl) return;

  updateSummaryStats(rows);

  if (!rows.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-500">Belum ada pengajuan penarikan dana.</p>`;
    return;
  }

  listEl.innerHTML = rows
    .map((wd) => {
      const statusLower = String(wd.status || "pending").toLowerCase();
      const isPending = statusLower === "pending";
      const refInfo = wd.referral_rewarded
        ? `<p class="text-[11px] font-semibold text-emerald-700 mt-1">Bonus Referral 10% Cair: ${formatRupiah(wd.referral_bonus_amount || 0)}</p>`
        : "";
      const noteInfo = wd.admin_note
        ? `<p class="text-[11px] text-slate-600 mt-1">Catatan: ${wd.admin_note}</p>`
        : "";

      return `
        <div class="p-4 rounded-2xl bg-skypale/70 border border-skysoft/80 space-y-3">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="text-sm font-extrabold text-slate-900">${formatRupiah(wd.nominal)} • ${wd.method || "DANA"}</div>
              <div class="text-xs text-slate-700 mt-0.5">Tujuan: ${wd.target || "-"}</div>
              <div class="text-[11px] text-slate-500 mt-0.5">User: ${wd.nama || wd.email || wd.uid || "-"}</div>
              <div class="text-[11px] text-slate-400 mt-0.5">${formatDateId(wd.created_at)}</div>
              ${refInfo}
              ${noteInfo}
            </div>
            <div class="shrink-0">
              ${renderStatusBadge(wd.status)}
            </div>
          </div>

          <input
            type="text"
            data-note-for="${wd.id}"
            value="${wd.admin_note ? String(wd.admin_note).replace(/"/g, "&quot;") : ""}"
            placeholder="Catatan admin (opsional)..."
            class="w-full px-3 py-2 rounded-xl bg-white border border-skysoft text-xs focus:outline-none focus:ring-2 focus:ring-skydeep"
          />

          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-action="approve"
              data-wd-id="${wd.id}"
              ${!isPending ? "disabled" : ""}
              class="wd-action-btn py-2.5 rounded-xl text-xs font-bold border transition ${
                isPending
                  ? "bg-emerald-200 hover:bg-emerald-300 text-emerald-950 border-emerald-400"
                  : "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
              }"
            >
              Approve + 10% Ref
            </button>

            <button
              type="button"
              data-action="reject"
              data-wd-id="${wd.id}"
              ${!isPending ? "disabled" : ""}
              class="wd-action-btn py-2.5 rounded-xl text-xs font-bold border transition ${
                isPending
                  ? "bg-rose-100 hover:bg-rose-200 text-rose-900 border-rose-300"
                  : "bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed"
              }"
            >
              Reject & Refund
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll(".wd-action-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const wdId = btn.dataset.wdId;
      const action = btn.dataset.action;
      const wd = withdrawalsCache.find((item) => item.id === wdId);
      if (!wd || !wdId) return;

      const noteInput = listEl.querySelector(`input[data-note-for="${wdId}"]`);
      const note = noteInput ? String(noteInput.value || "").trim() : "";

      listEl.querySelectorAll(`button[data-wd-id="${wdId}"]`).forEach((b) => {
        b.disabled = true;
      });

      try {
        if (action === "approve") {
          await handleApproveWithdrawal(wd, note);
        } else if (action === "reject") {
          await handleRejectWithdrawal(wd, note);
        }
      } catch (err) {
        showAdminAlert(`Gagal memproses aksi: ${err?.code || err?.message}`, "error");
        listEl.querySelectorAll(`button[data-wd-id="${wdId}"]`).forEach((b) => {
          b.disabled = false;
        });
      }
    });
  });
}

async function handleApproveWithdrawal(wd, note = "") {
  const amount = Math.max(0, Number(wd.nominal) || 0);

  if (!isFirebaseConfigured) {
    withdrawalsCache = withdrawalsCache.map((item) =>
      item.id === wd.id
        ? {
            ...item,
            status: "approved",
            admin_note: note || "Disetujui (mode awal)",
            referral_rewarded: true,
            referral_bonus_amount: Math.floor(amount * 0.1)
          }
        : item
    );
    renderWithdrawalsList(withdrawalsCache);
    showAdminAlert(`WD ${formatRupiah(amount)} disetujui (mode awal).`, "success");
    return;
  }

  const wdRef = doc(db, "withdrawals", wd.id);
  const freshSnap = await getDoc(wdRef);
  if (!freshSnap.exists()) {
    throw new Error("Data penarikan tidak ditemukan.");
  }

  const freshData = freshSnap.data() || {};
  if (String(freshData.status || "pending").toLowerCase() !== "pending") {
    showAdminAlert("Penarikan ini sudah diproses sebelumnya.", "info");
    return;
  }

  await updateDoc(wdRef, {
    status: "approved",
    admin_note: note || "Disetujui oleh admin",
    approved_by: currentAdmin?.email || ADMIN_EMAIL,
    approved_at: serverTimestamp()
  });

  if (wd.uid && amount > 0) {
    await setDoc(
      doc(db, "users", wd.uid),
      { total_wd: increment(amount) },
      { merge: true }
    );
  }

  let refResult = { bonus: 0, referrerUid: null };
  try {
    refResult = await settleReferralBonusOnApprove(wd.uid, amount, wd.id);
  } catch (refErr) {
    console.warn("[Admin] Bonus referral 10% gagal diproses otomatis:", refErr);
    showAdminAlert(
      `WD ${formatRupiah(amount)} disetujui, namun bonus referral 10% perlu dicek manual (${refErr?.code || refErr?.message}).`,
      "info"
    );
    return;
  }

  if (refResult.bonus > 0) {
    showAdminAlert(
      `WD ${formatRupiah(amount)} disetujui! Bonus referral 10% (${formatRupiah(refResult.bonus)}) masuk ke pengundang.`,
      "success"
    );
  } else {
    showAdminAlert(`WD ${formatRupiah(amount)} berhasil disetujui.`, "success");
  }
}

async function handleRejectWithdrawal(wd, note = "") {
  const amount = Math.max(0, Number(wd.nominal) || 0);

  if (!isFirebaseConfigured) {
    withdrawalsCache = withdrawalsCache.map((item) =>
      item.id === wd.id
        ? {
            ...item,
            status: "rejected",
            admin_note: note || "Ditolak & saldo dikembalikan (mode awal)"
          }
        : item
    );
    renderWithdrawalsList(withdrawalsCache);
    showAdminAlert(`WD ${formatRupiah(amount)} ditolak & saldo dikembalikan (mode awal).`, "success");
    return;
  }

  const wdRef = doc(db, "withdrawals", wd.id);
  const freshSnap = await getDoc(wdRef);
  if (!freshSnap.exists()) {
    throw new Error("Data penarikan tidak ditemukan.");
  }

  const freshData = freshSnap.data() || {};
  if (String(freshData.status || "pending").toLowerCase() !== "pending") {
    showAdminAlert("Penarikan ini sudah diproses sebelumnya.", "info");
    return;
  }

  await updateDoc(wdRef, {
    status: "rejected",
    admin_note: note || "Ditolak oleh admin, saldo dikembalikan",
    rejected_by: currentAdmin?.email || ADMIN_EMAIL,
    rejected_at: serverTimestamp()
  });

  if (wd.uid && amount > 0) {
    await setDoc(
      doc(db, "users", wd.uid),
      {
        saldo: increment(amount),
        poin: increment(amount)
      },
      { merge: true }
    );
  }

  showAdminAlert(`WD ${formatRupiah(amount)} ditolak dan saldo ${formatRupiah(amount)} dikembalikan ke user.`, "success");
}

function startWithdrawalsSubscription() {
  if (typeof unsubscribeWithdrawals === "function") {
    unsubscribeWithdrawals();
    unsubscribeWithdrawals = null;
  }

  if (!isFirebaseConfigured) {
    withdrawalsCache = [];
    renderWithdrawalsList(withdrawalsCache);
    showAdminAlert("Mode awal aktif: hubungkan Firebase untuk memantau penarikan asli.", "info");
    return;
  }

  unsubscribeWithdrawals = onSnapshot(
    collection(db, "withdrawals"),
    (snap) => {
      const rows = [];
      snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
      rows.sort((a, b) => toMillis(b.created_at) - toMillis(a.created_at));
      withdrawalsCache = rows;
      renderWithdrawalsList(withdrawalsCache);
    },
    (err) => {
      console.error("[Admin] Gagal memuat withdrawals:", err?.code || err?.message);
      showAdminAlert(
        `Gagal memuat data penarikan: ${err?.code || err?.message}. Pastikan login sebagai ${ADMIN_EMAIL} dan Firestore Rules sudah di-publish.`,
        "error"
      );
    }
  );
}

document.getElementById("btnAdminLogout")?.addEventListener("click", () => {
  if (typeof unsubscribeWithdrawals === "function") {
    unsubscribeWithdrawals();
    unsubscribeWithdrawals = null;
  }
  logoutUser();
});

document.getElementById("btnRefreshWithdrawals")?.addEventListener("click", () => {
  startWithdrawalsSubscription();
  showAdminAlert("Daftar penarikan diperbarui.", "info");
});

watchSession((userData) => {
  currentAdmin = userData || {};
  const emailLower = String(currentAdmin.email || "").trim().toLowerCase();
  const statusEl = document.getElementById("adminSessionText");

  if (statusEl) {
    statusEl.textContent = currentAdmin.email
      ? `Login sebagai: ${currentAdmin.email}`
      : "Sesi Admin Aktif";
  }

  if (isFirebaseConfigured && emailLower && emailLower !== ADMIN_EMAIL) {
    showAdminAlert(
      `Akun ${currentAdmin.email} bukan akun admin (${ADMIN_EMAIL}). Beberapa aksi penarikan mungkin ditolak oleh Firestore Rules.`,
      "error"
    );
  }

  startWithdrawalsSubscription();
});
