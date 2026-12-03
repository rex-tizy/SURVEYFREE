import { auth, db, isFirebaseConfigured } from "./firebaseConfig.js";
import {
  collection,
  addDoc,
  query,
  where,
  getDocs,
  doc,
  setDoc,
  increment,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { getDemoUser, setDemoUser } from "./auth.js";
import { rewardReferrerOnWithdraw } from "./features.js";

const MIN_WITHDRAW = 100000;
const DEMO_WD_KEY = "surveypoin_demo_wd";

export function formatRupiah(num = 0) {
  const safe = Number(num) || 0;
  return "Rp" + safe.toLocaleString("id-ID");
}

function showMessage(onNotify, message, type = "info") {
  console[type === "error" ? "error" : "log"]("[Withdraw]", message);
  if (typeof onNotify === "function") {
    onNotify(message, type);
  }
}

function getDemoWithdrawals(uid) {
  try {
    const all = JSON.parse(localStorage.getItem(DEMO_WD_KEY) || "[]");
    return all.filter((item) => item.uid === uid);
  } catch {
    return [];
  }
}

function saveDemoWithdrawal(entry) {
  try {
    const all = JSON.parse(localStorage.getItem(DEMO_WD_KEY) || "[]");
    all.unshift(entry);
    localStorage.setItem(DEMO_WD_KEY, JSON.stringify(all));
  } catch (err) {
    console.error("Gagal menyimpan demo WD:", err);
  }
}

function statusBadge(status) {
  const st = String(status || "pending").toLowerCase();
  if (st === "approved") {
    return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800">approved</span>`;
  }
  if (st === "rejected") {
    return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800">rejected</span>`;
  }
  return `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-skysoft text-slate-900">pending</span>`;
}

export function renderWithdrawProgress(saldo) {
  const current = Math.max(0, Number(saldo) || 0);
  const remaining = Math.max(0, MIN_WITHDRAW - current);
  const pct = Math.min(100, Math.max(0, Math.round((current / MIN_WITHDRAW) * 100)));

  const remEl = document.getElementById("wdRemainingText");
  const barEl = document.getElementById("wdProgressBar");
  const curEl = document.getElementById("wdCurrentSaldoLabel");

  if (remEl) {
    remEl.textContent =
      remaining > 0
        ? `Tambah ${formatRupiah(remaining)} lagi untuk bisa menarik saldo`
        : "Saldo sudah memenuhi batas minimal penarikan!";
  }
  if (barEl) barEl.style.width = `${pct}%`;
  if (curEl) curEl.textContent = `Saldo: ${formatRupiah(current)}`;
}

function getCreatedAtMs(val) {
  if (!val) return Date.now();
  if (typeof val.toMillis === "function") return val.toMillis();
  if (typeof val.seconds === "number") return val.seconds * 1000;
  if (typeof val === "number") return val;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

export async function loadWithdrawHistory(uid) {
  const listEl = document.getElementById("withdrawHistoryList");
  if (!listEl || !uid) return;

  let items = [];

  if (!isFirebaseConfigured) {
    items = getDemoWithdrawals(uid);
  } else {
    try {
      const q = query(collection(db, "withdrawals"), where("uid", "==", uid));
      const snap = await getDocs(q);
      snap.forEach((d) => items.push({ id: d.id, ...d.data() }));
      items.sort((a, b) => getCreatedAtMs(b.created_at) - getCreatedAtMs(a.created_at));
    } catch (err) {
      listEl.innerHTML = `<p class="text-xs text-rose-700">Gagal memuat riwayat: ${err.code || err.message}</p>`;
      return;
    }
  }

  if (!items.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-500">Belum ada riwayat penarikan.</p>`;
    return;
  }

  listEl.innerHTML = items
    .map((it) => {
      const nominal = Number(it.nominal ?? it.jumlah_poin ?? 0);
      return `
        <div class="p-3.5 rounded-2xl bg-skypale/70 border border-skysoft/80 flex items-center justify-between gap-3">
          <div>
            <div class="text-sm font-bold text-slate-900">${formatRupiah(nominal)}</div>
            <div class="text-xs text-slate-600">${it.metode || "-"} • ${it.tujuan || "-"}</div>
            ${it.catatan ? `<div class="text-[11px] text-slate-500 mt-0.5">${it.catatan}</div>` : ""}
          </div>
          <div>${statusBadge(it.status)}</div>
        </div>
      `;
    })
    .join("");
}

function extractSaldo(userObj) {
  if (!userObj) return 0;
  if (typeof userObj.saldo === "number" && Number.isFinite(userObj.saldo)) {
    return Math.max(0, userObj.saldo);
  }
  if (typeof userObj.poin === "number" && Number.isFinite(userObj.poin)) {
    return Math.max(0, userObj.poin);
  }
  const numSaldo = Number(userObj.saldo);
  if (Number.isFinite(numSaldo) && userObj.saldo !== undefined && userObj.saldo !== "") {
    return Math.max(0, numSaldo);
  }
  const numPoin = Number(userObj.poin);
  return Number.isFinite(numPoin) ? Math.max(0, numPoin) : 0;
}

export function initWithdrawSection(userData, onBalanceUpdated, onNotify) {
  let activeUser = isFirebaseConfigured
    ? { ...(userData || {}), uid: userData?.uid || auth.currentUser?.uid || "" }
    : (userData || getDemoUser() || {});

  let selectedMethod = "DANA";
  let isSubmitting = false;

  document.querySelectorAll(".wd-method-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedMethod = btn.dataset.method || "DANA";
      document.querySelectorAll(".wd-method-btn").forEach((b) => {
        const active = b.dataset.method === selectedMethod;
        b.className = active
          ? "wd-method-btn p-3.5 rounded-2xl border-2 border-skydeep bg-skysoft/35 text-left transition"
          : "wd-method-btn p-3.5 rounded-2xl border border-skysoft/80 bg-skypale/50 text-left transition";
      });
    });
  });

  const initialSaldo = extractSaldo(activeUser);
  renderWithdrawProgress(initialSaldo);
  if (activeUser.uid) {
    loadWithdrawHistory(activeUser.uid);
  }

  const form = document.getElementById("withdrawForm");
  if (!form) {
    showMessage(onNotify, "Form penarikan (#withdrawForm) tidak ditemukan di halaman.", "error");
    return {
      syncUser: () => {}
    };
  }

  const submitBtn = form.querySelector('button[type="submit"]');

  async function handleWithdrawSubmit(e) {
    if (e && typeof e.preventDefault === "function") {
      e.preventDefault();
    }
    if (isSubmitting) return;

    const fbUser = isFirebaseConfigured ? auth.currentUser : null;
    const latestUser = isFirebaseConfigured
      ? {
          ...activeUser,
          uid: activeUser.uid || fbUser?.uid || "",
          nama: activeUser.nama || fbUser?.displayName || "",
          email: activeUser.email || fbUser?.email || ""
        }
      : (getDemoUser() || activeUser || {});

    const uid = latestUser.uid || (isFirebaseConfigured ? fbUser?.uid : getDemoUser()?.uid) || "";
    if (!uid) {
      showMessage(onNotify, "Sesi pengguna tidak ditemukan. Silakan login ulang.", "error");
      return;
    }

    const amountInput = document.getElementById("wdAmount");
    const targetInput = document.getElementById("wdTarget");
    const amount = Math.floor(Number(amountInput?.value || 0));
    const target = String(targetInput?.value || "").trim();

    const currentSaldo = extractSaldo(latestUser);

    if (!amount || amount < MIN_WITHDRAW) {
      showMessage(onNotify, `Minimal penarikan adalah ${formatRupiah(MIN_WITHDRAW)}.`, "error");
      return;
    }
    if (amount > currentSaldo) {
      showMessage(onNotify, "Saldo kamu belum mencukupi untuk jumlah penarikan ini.", "error");
      return;
    }
    if (!target) {
      showMessage(onNotify, "Nomor akun atau rekening tujuan wajib diisi.", "error");
      return;
    }

    isSubmitting = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.dataset.origText = submitBtn.textContent || "Ajukan Tarik Dana";
      submitBtn.textContent = "Mengirim...";
    }

    try {
      if (!isFirebaseConfigured) {
        const nextSaldo = currentSaldo - amount;
        const nextTotalWd = (Number(latestUser.total_wd) || 0) + amount;
        const updated = {
          ...latestUser,
          uid,
          saldo: nextSaldo,
          poin: nextSaldo,
          total_wd: nextTotalWd
        };
        activeUser = updated;
        setDemoUser(updated);
        saveDemoWithdrawal({
          id: "demo-" + Date.now(),
          uid,
          metode: selectedMethod,
          tujuan: target,
          nominal: amount,
          jumlah_poin: amount,
          status: "pending",
          catatan: "Menunggu proses (mode awal)",
          created_at: Date.now()
        });
        form.reset();
        renderWithdrawProgress(nextSaldo);
        if (typeof onBalanceUpdated === "function") onBalanceUpdated(updated);
        await loadWithdrawHistory(uid);
        showMessage(onNotify, "Pengajuan tarik dana tersimpan dengan status pending.", "success");
        return;
      }

      await addDoc(collection(db, "withdrawals"), {
        uid,
        nama: latestUser.nama || "",
        email: latestUser.email || "",
        metode: selectedMethod,
        tujuan: target,
        nominal: amount,
        jumlah_poin: amount,
        status: "pending",
        catatan: "",
        created_at: serverTimestamp()
      });

      await setDoc(
        doc(db, "users", uid),
        {
          saldo: increment(-amount),
          poin: increment(-amount),
          total_wd: increment(amount)
        },
        { merge: true }
      );

      try {
        await rewardReferrerOnWithdraw(uid, amount);
      } catch (refErr) {
        console.warn("[Withdraw] Bonus referral pengundang gagal diproses:", refErr);
      }

      const nextSaldo = Math.max(0, currentSaldo - amount);
      const updated = {
        ...latestUser,
        uid,
        saldo: nextSaldo,
        poin: nextSaldo,
        total_wd: (Number(latestUser.total_wd) || 0) + amount
      };
      activeUser = updated;

      form.reset();
      renderWithdrawProgress(nextSaldo);
      if (typeof onBalanceUpdated === "function") onBalanceUpdated(updated);
      await loadWithdrawHistory(uid);
      showMessage(onNotify, "Pengajuan tarik dana berhasil dikirim (status: pending).", "success");
    } catch (err) {
      showMessage(
        onNotify,
        `Gagal mengajukan penarikan: ${err?.code || err?.message || "Terjadi kesalahan"}`,
        "error"
      );
    } finally {
      isSubmitting = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = submitBtn.dataset.origText || "Ajukan Tarik Dana";
      }
    }
  }

  form.addEventListener("submit", handleWithdrawSubmit);
  if (submitBtn) {
    submitBtn.addEventListener("click", (e) => {
      if (submitBtn.type !== "submit") {
        handleWithdrawSubmit(e);
      }
    });
  }

  return {
    syncUser(nextUserData) {
      if (!nextUserData) return;
      activeUser = { ...activeUser, ...nextUserData };
      renderWithdrawProgress(extractSaldo(activeUser));
    }
  };
}
