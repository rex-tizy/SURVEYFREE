import { db, isFirebaseConfigured } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";
import { recordPointHistory, escapeHtml } from "./features.js";
import {
  collection,
  doc,
  addDoc,
  query,
  where,
  onSnapshot,
  runTransaction,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

export const MIN_WITHDRAW = APP_CONFIG.minWithdraw;

export function formatRupiah(amount = 0) {
  const safe = Math.max(0, Number(amount) || 0);
  return "Rp" + safe.toLocaleString("id-ID");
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
  const normalized = String(status || "pending").toLowerCase();
  if (normalized === "approved" || normalized === "disetujui") {
    return `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">Disetujui</span>`;
  }
  if (normalized === "rejected" || normalized === "ditolak") {
    return `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-300">Ditolak</span>`;
  }
  return `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-skysoft/70 text-slate-900 border border-skysoft">Pending</span>`;
}

export function renderWithdrawProgress(saldo = 0) {
  const safeSaldo = Math.max(0, Number(saldo) || 0);
  const remaining = Math.max(0, MIN_WITHDRAW - safeSaldo);
  const pct = Math.min(100, Math.round((safeSaldo / MIN_WITHDRAW) * 100));

  const remText = document.getElementById("wdRemainingText");
  const bar = document.getElementById("wdProgressBar");
  const curLabel = document.getElementById("wdCurrentSaldoLabel");

  if (remText) {
    remText.textContent =
      remaining > 0
        ? `Tambah ${formatRupiah(remaining)} lagi untuk bisa menarik saldo`
        : `Saldo sudah memenuhi syarat minimum penarikan (${formatRupiah(MIN_WITHDRAW)})`;
  }
  if (bar) {
    bar.style.width = `${pct}%`;
  }
  if (curLabel) {
    curLabel.textContent = `Saldo: ${formatRupiah(safeSaldo)}`;
  }
}

export function renderWithdrawHistory(items = []) {
  const listEl = document.getElementById("withdrawHistoryList");
  if (!listEl) return;

  if (!items.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-500">Belum ada riwayat penarikan.</p>`;
    return;
  }

  listEl.innerHTML = items
    .map((item) => {
      const noteText = item.catatan ?? item.admin_note ?? "";
      const noteHtml = noteText
        ? `<p class="text-[11px] text-slate-600 mt-1">Catatan: ${escapeHtml(noteText)}</p>`
        : "";
      const methodLabel = escapeHtml(item.method || item.metode || "DANA");
      const targetLabel = escapeHtml(item.target || item.tujuan || "-");

      return `
        <div class="p-3.5 rounded-2xl bg-skypale/70 border border-skysoft/80 flex items-start justify-between gap-3">
          <div>
            <div class="text-sm font-bold text-slate-900">${formatRupiah(item.nominal)} • ${methodLabel}</div>
            <div class="text-xs text-slate-600 mt-0.5">Tujuan: ${targetLabel}</div>
            <div class="text-[11px] text-slate-400 mt-0.5">${formatDateId(item.created_at)}</div>
            ${noteHtml}
          </div>
          <div class="shrink-0">
            ${renderStatusBadge(item.status)}
          </div>
        </div>
      `;
    })
    .join("");
}

export function initWithdrawSection(initialUser, onUserUpdated, onNotify) {
  let activeUser = { ...(initialUser || {}) };
  let selectedMethod = "DANA";
  let unsubscribeWd = null;
  let localHistory = [];

  const notify = (msg, type = "info") => {
    if (typeof onNotify === "function") onNotify(msg, type);
  };

  const getSaldo = () => Number(activeUser?.saldo ?? activeUser?.poin ?? 0);

  renderWithdrawProgress(getSaldo());
  renderWithdrawHistory(localHistory);

  document.querySelectorAll(".wd-method-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      selectedMethod = btn.dataset.method || "DANA";
      document.querySelectorAll(".wd-method-btn").forEach((b) => {
        const active = b === btn;
        b.className = active
          ? "wd-method-btn p-3.5 rounded-2xl border-2 border-skydeep bg-skysoft/35 text-left transition"
          : "wd-method-btn p-3.5 rounded-2xl border border-skysoft/80 bg-skypale/50 text-left transition";
      });
    });
  });

  const subscribeHistory = (uid) => {
    if (typeof unsubscribeWd === "function") {
      unsubscribeWd();
      unsubscribeWd = null;
    }
    if (!isFirebaseConfigured || !uid) return;

    const q = query(collection(db, "withdrawals"), where("uid", "==", uid));
    unsubscribeWd = onSnapshot(
      q,
      (snap) => {
        const rows = [];
        snap.forEach((d) => rows.push({ id: d.id, ...d.data() }));
        rows.sort((a, b) => toMillis(b.created_at) - toMillis(a.created_at));
        localHistory = rows;
        renderWithdrawHistory(localHistory);
      },
      (err) => {
        console.warn("[Withdraw] Gagal memantau riwayat WD:", err?.code || err?.message);
      }
    );
  };

  if (activeUser?.uid) {
    subscribeHistory(activeUser.uid);
  }

  const form = document.getElementById("withdrawForm");
  if (form && !form.dataset.bound) {
    form.dataset.bound = "true";
    form.addEventListener("submit", async (e) => {
      e.preventDefault();

      const amountInput = document.getElementById("wdAmount");
      const targetInput = document.getElementById("wdTarget");
      const submitBtn = form.querySelector("button[type='submit']");

      const nominal = Number(amountInput?.value || 0);
      const target = String(targetInput?.value || "").trim();
      const currentSaldo = getSaldo();

      if (!activeUser?.uid) {
        notify("Sesi pengguna belum siap. Silakan muat ulang halaman.", "error");
        return;
      }

      if (!Number.isFinite(nominal) || nominal < MIN_WITHDRAW) {
        notify(`Minimum penarikan dana adalah ${formatRupiah(MIN_WITHDRAW)}.`, "error");
        return;
      }

      if (nominal > currentSaldo) {
        notify(`Saldo tidak mencukupi. Saldo kamu saat ini ${formatRupiah(currentSaldo)}.`, "error");
        return;
      }

      if (!target || target.length < 5) {
        notify("Masukkan nomor akun e-wallet atau rekening tujuan yang valid.", "error");
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Mengajukan...";
      }

      try {
        if (!isFirebaseConfigured) {
          const nextSaldo = currentSaldo - nominal;
          const nextPoin = Math.max(0, Number(activeUser?.poin ?? currentSaldo) - nominal);
          activeUser = { ...activeUser, saldo: nextSaldo, poin: nextPoin };
          localHistory = [
            {
              id: `local-${Date.now()}`,
              uid: activeUser.uid,
              nominal,
              method: selectedMethod,
              target,
              status: "pending",
              created_at: Date.now()
            },
            ...localHistory
          ];
          renderWithdrawProgress(nextSaldo);
          renderWithdrawHistory(localHistory);
          if (typeof onUserUpdated === "function") onUserUpdated(activeUser);
          if (amountInput) amountInput.value = "";
          if (targetInput) targetInput.value = "";
          notify("Pengajuan tarik dana berhasil dibuat (mode awal).", "success");
          return;
        }

        const userRef = doc(db, "users", activeUser.uid);

        await runTransaction(db, async (tx) => {
          const uSnap = await tx.get(userRef);
          const uData = uSnap.exists() ? uSnap.data() : {};
          const freshSaldo = Number(uData.saldo ?? uData.poin ?? 0);
          const freshPoin = Number(uData.poin ?? freshSaldo);

          if (freshSaldo < nominal) {
            throw new Error("Saldo tidak mencukupi saat diproses.");
          }

          tx.set(
            userRef,
            {
              saldo: freshSaldo - nominal,
              poin: Math.max(0, freshPoin - nominal)
            },
            { merge: true }
          );
        });

        await addDoc(collection(db, "withdrawals"), {
          uid: activeUser.uid,
          email: activeUser.email || "",
          nama: activeUser.nama || "",
          nominal,
          method: selectedMethod,
          metode: selectedMethod,
          target,
          tujuan: target,
          status: "pending",
          referral_rewarded: false,
          created_at: serverTimestamp()
        });

        await recordPointHistory(activeUser.uid, {
          type: "withdraw_request",
          title: `Tarik Dana via ${selectedMethod}`,
          note: `Tujuan: ${target} (Pending)`,
          amount: -nominal
        });

        if (amountInput) amountInput.value = "";
        if (targetInput) targetInput.value = "";
        notify(
          `Pengajuan WD ${formatRupiah(nominal)} via ${selectedMethod} berhasil dikirim. Bonus referral 10% akan diproses saat WD disetujui admin.`,
          "success"
        );
      } catch (err) {
        notify(`Gagal mengajukan tarik dana: ${err?.code || err?.message}`, "error");
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Ajukan Tarik Dana";
        }
      }
    });
  }

  return {
    syncUser(nextUser) {
      activeUser = { ...activeUser, ...(nextUser || {}) };
      renderWithdrawProgress(getSaldo());
      if (activeUser?.uid && !unsubscribeWd) {
        subscribeHistory(activeUser.uid);
      }
    },
    destroy() {
      if (typeof unsubscribeWd === "function") {
        unsubscribeWd();
        unsubscribeWd = null;
      }
    }
  };
}
