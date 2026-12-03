import { auth, db, isFirebaseConfigured } from "./firebaseConfig.js";
import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  collection,
  getDocs,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { settleReferralBonusOnApprove, recordPointHistory } from "./features.js";

const ADMIN_EMAILS = ["rnaklon@gmail.com"];

function formatRupiah(num = 0) {
  return "Rp" + (Number(num) || 0).toLocaleString("id-ID");
}

function getCreatedAtMs(val) {
  if (!val) return 0;
  if (typeof val.toMillis === "function") return val.toMillis();
  if (typeof val.seconds === "number") return val.seconds * 1000;
  if (typeof val === "number") return val;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function statusBadge(status) {
  const st = String(status || "pending").toLowerCase();
  if (st === "approved") {
    return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">approved</span>`;
  }
  if (st === "rejected") {
    return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">rejected</span>`;
  }
  return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800">pending</span>`;
}

function setAlert(message, type = "info") {
  const box = document.getElementById("adminAlert");
  if (!box) return;

  const styles = {
    error: "bg-rose-100 text-rose-800 border border-rose-300",
    success: "bg-emerald-100 text-emerald-800 border border-emerald-300",
    info: "bg-sky-100 text-sky-900 border border-sky-300"
  };

  box.className = `mb-4 p-3 rounded-xl text-xs font-medium ${styles[type] || styles.info}`;
  box.textContent = message;
  box.classList.remove("hidden");
}

export async function updateWithdrawalStatus(wdId, nextStatus, catatan = "") {
  const validStatuses = ["pending", "approved", "rejected"];
  if (!validStatuses.includes(nextStatus)) {
    throw new Error("Status tidak valid.");
  }

  const wdRef = doc(db, "withdrawals", wdId);
  const wdSnap = await getDoc(wdRef);
  if (!wdSnap.exists()) {
    throw new Error("Data penarikan tidak ditemukan.");
  }

  const wdData = wdSnap.data() || {};
  const prevStatus = String(wdData.status || "pending").toLowerCase();
  const amount = Math.max(0, Number(wdData.nominal ?? wdData.jumlah_poin ?? 0));
  const uid = String(wdData.uid || "").trim();
  const cleanNote = String(catatan || "").trim();

  // Refund saldo & poin otomatis jika status baru menjadi "rejected"
  if (nextStatus === "rejected" && prevStatus !== "rejected" && uid && amount > 0) {
    const userRef = doc(db, "users", uid);
    await setDoc(
      userRef,
      {
        saldo: increment(amount),
        poin: increment(amount)
      },
      { merge: true }
    );

    await recordPointHistory(uid, {
      type: "withdraw_refund",
      title: "Pengembalian Dana WD Ditolak",
      note: cleanNote || "Saldo & poin dikembalikan oleh admin",
      amount
    });
  }

  // Catat total_wd & proses bonus referral 10% saat status menjadi "approved"
  let referralBonus = 0;
  let referralError = null;

  if (nextStatus === "approved" && prevStatus !== "approved") {
    if (uid && amount > 0) {
      await setDoc(
        doc(db, "users", uid),
        { total_wd: increment(amount) },
        { merge: true }
      );
    }

    try {
      const refRes = await settleReferralBonusOnApprove(uid, amount, wdId);
      referralBonus = Number(refRes?.bonus || 0);
    } catch (err) {
      referralError = err;
    }
  }

  const updatePayload = {
    status: nextStatus,
    catatan: cleanNote,
    admin_note: cleanNote,
    updated_at: serverTimestamp()
  };

  if (nextStatus === "approved") {
    updatePayload.approved_at = serverTimestamp();
  } else if (nextStatus === "rejected") {
    updatePayload.rejected_at = serverTimestamp();
  }

  await updateDoc(wdRef, updatePayload);

  return {
    status: nextStatus,
    amount,
    referralBonus,
    referralError
  };
}

async function renderWithdrawals() {
  const container = document.getElementById("adminWdList");
  if (!container) return;

  container.innerHTML = `<p class="text-xs text-slate-500">Memuat data penarikan...</p>`;

  try {
    const snap = await getDocs(collection(db, "withdrawals"));
    const items = [];
    snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
    items.sort((a, b) => getCreatedAtMs(b.created_at) - getCreatedAtMs(a.created_at));

    if (!items.length) {
      container.innerHTML = `<p class="text-xs text-slate-500">Belum ada pengajuan penarikan.</p>`;
      return;
    }

    container.innerHTML = items
      .map((it) => {
        const nominal = Number(it.nominal ?? it.jumlah_poin ?? 0);
        const metode = it.metode || it.method || "-";
        const tujuan = it.tujuan || it.target || "-";
        const catatanVal = it.catatan ?? it.admin_note ?? "";
        const st = String(it.status || "pending").toLowerCase();
        const isFinal = st === "approved" || st === "rejected";

        const refLine = it.referral_rewarded
          ? `<div class="text-[11px] font-semibold text-emerald-700 mt-0.5">Bonus Referral 10%: ${formatRupiah(it.referral_bonus_amount || 0)}</div>`
          : "";

        return `
          <div class="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-3" data-wd-id="${it.id}">
            <div class="flex items-start justify-between gap-2">
              <div>
                <div class="text-sm font-bold text-slate-900">${formatRupiah(nominal)}</div>
                <div class="text-xs text-slate-600">${metode} • ${tujuan}</div>
                <div class="text-[11px] text-slate-500 mt-0.5">
                  User: ${it.nama || "-"} (${it.email || it.uid || "-"})
                </div>
                ${refLine}
              </div>
              <div>${statusBadge(st)}</div>
            </div>

            <div>
              <input
                type="text"
                id="note-${it.id}"
                value="${String(catatanVal).replace(/"/g, "&quot;")}"
                placeholder="Catatan (opsional, misal: Sudah ditransfer / No salah)"
                class="w-full px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:border-slate-500"
              />
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                data-action="approved"
                data-id="${it.id}"
                ${isFinal ? "disabled" : ""}
                class="wd-action-btn flex-1 py-2 px-3 rounded-xl text-xs font-bold bg-emerald-600 text-white disabled:opacity-40"
              >
                Approve (+10% Ref)
              </button>
              <button
                type="button"
                data-action="rejected"
                data-id="${it.id}"
                ${isFinal ? "disabled" : ""}
                class="wd-action-btn flex-1 py-2 px-3 rounded-xl text-xs font-bold bg-rose-600 text-white disabled:opacity-40"
              >
                Reject & Refund
              </button>
            </div>
          </div>
        `;
      })
      .join("");

    container.querySelectorAll(".wd-action-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const wdId = btn.dataset.id;
        const nextStatus = btn.dataset.action;
        const noteInput = document.getElementById(`note-${wdId}`);
        const catatan = noteInput ? noteInput.value : "";

        const card = btn.closest("[data-wd-id]");
        const buttons = card ? card.querySelectorAll("button") : [];
        buttons.forEach((b) => (b.disabled = true));

        try {
          const result = await updateWithdrawalStatus(wdId, nextStatus, catatan);

          if (nextStatus === "rejected") {
            setAlert("Penarikan ditolak dan saldo user otomatis dikembalikan.", "success");
          } else if (result?.referralError) {
            setAlert(
              `Penarikan berhasil di-approve, namun bonus referral 10% gagal diproses: ${result.referralError?.code || result.referralError?.message}`,
              "info"
            );
          } else if (result?.referralBonus > 0) {
            setAlert(
              `Penarikan berhasil di-approve! Bonus referral 10% (${formatRupiah(result.referralBonus)}) masuk ke pengundang.`,
              "success"
            );
          } else {
            setAlert("Penarikan berhasil di-approve.", "success");
          }

          await renderWithdrawals();
        } catch (err) {
          setAlert(`Gagal memperbarui status: ${err?.code || err?.message}`, "error");
          buttons.forEach((b) => (b.disabled = false));
        }
      });
    });
  } catch (err) {
    container.innerHTML = `<p class="text-xs text-rose-700">Gagal memuat daftar: ${err?.code || err?.message}</p>`;
  }
}

const logoutBtn = document.getElementById("adminLogoutBtn");
if (logoutBtn) {
  logoutBtn.addEventListener("click", async () => {
    await signOut(auth);
    window.location.href = "./index.html";
  });
}

const refreshBtn = document.getElementById("adminRefreshBtn");
if (refreshBtn) {
  refreshBtn.addEventListener("click", () => renderWithdrawals());
}

if (!isFirebaseConfigured) {
  setAlert("Firebase belum dikonfigurasi.", "error");
} else {
  onAuthStateChanged(auth, async (user) => {
    const email = (user?.email || "").toLowerCase();
    const allowed = ADMIN_EMAILS.map((e) => e.toLowerCase());

    if (!user || !allowed.includes(email)) {
      setAlert("Akses khusus admin. Mengalihkan...", "error");
      window.location.href = "./dashboard.html";
      return;
    }

    const label = document.getElementById("adminEmailLabel");
    if (label) label.textContent = user.email;

    await renderWithdrawals();
  });
}
