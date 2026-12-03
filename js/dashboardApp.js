import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { db } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";
import { subscribeAuthState, logoutUser } from "./auth.js";
import { claimDailyBonus } from "./engagement.js";
import { getSurveyProviders, openSurveyProvider } from "./surveyProviders.js";
import { submitProfileSurvey, subscribeUserTransactions, fetchLeaderboard } from "./features.js";
import { submitWithdrawRequest } from "./withdraw.js";

function formatRupiah(num = 0) {
  return `Rp${Number(num || 0).toLocaleString("id-ID")}`;
}

function setText(selector, value) {
  const el = document.querySelector(selector);
  if (el) el.textContent = value;
}

function showMessage(selector, message, isError = false) {
  const el = document.querySelector(selector);
  if (!el) return;
  el.textContent = message || "";
  el.style.color = isError ? "#f87171" : "#34d399";
}

function renderBalanceGoal(balance = 0) {
  const minWithdraw = Number(APP_CONFIG.minWithdraw || 100000);
  const current = Math.max(0, Number(balance || 0));
  const pct = Math.min(100, Math.round((current / minWithdraw) * 100));

  setText("#userBalance", formatRupiah(current));
  setText("#withdrawTargetText", `${formatRupiah(current)} / ${formatRupiah(minWithdraw)} (${pct}%)`);

  const barEl = document.querySelector("#withdrawProgressBar");
  if (barEl) {
    barEl.style.width = `${pct}%`;
  }
}

function renderProviders(uid) {
  const container = document.querySelector("#providersList");
  if (!container) return;

  const providers = getSurveyProviders(uid);
  container.innerHTML = providers
    .map(
      (p) => `
      <div style="border:1px solid #334155;border-radius:12px;padding:14px;margin-bottom:10px;background:#0f172a;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <strong>${p.name}</strong>
          <span style="font-size:0.78rem;padding:2px 8px;border-radius:999px;background:#1e293b;color:#38bdf8;">
            ${p.badge || "Survei"}
          </span>
        </div>
        <p style="font-size:0.88rem;color:#cbd5e1;margin:6px 0;">${p.description || ""}</p>
        <div style="font-size:0.8rem;color:#94a3b8;margin-bottom:10px;">
          Estimasi: ${p.estimatedReward || "-"} • Durasi: ${p.estimatedTime || "-"}
        </div>
        <button
          type="button"
          data-provider-id="${p.id}"
          ${p.isReady ? "" : "disabled"}
          style="padding:8px 14px;border-radius:8px;border:0;cursor:${p.isReady ? "pointer" : "not-allowed"};background:${p.isReady ? "#0284c7" : "#334155"};color:#fff;"
        >
          ${p.isReady ? "Buka Survei" : "Segera Hadir"}
        </button>
      </div>
    `
    )
    .join("");
}

function renderTransactions(items = []) {
  const container = document.querySelector("#transactionsList");
  if (!container) return;

  if (!items.length) {
    container.innerHTML = `<p style="color:#94a3b8;font-size:0.9rem;">Belum ada riwayat poin atau transaksi.</p>`;
    return;
  }

  container.innerHTML = items
    .map((tx) => {
      const amt = Number(tx.amount || 0);
      const sign = amt > 0 ? "+" : "";
      const color = amt >= 0 ? "#34d399" : "#f87171";
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid #1e293b;gap:12px;">
          <div>
            <div style="font-size:0.9rem;font-weight:600;">${tx.title || tx.type || "Aktivitas"}</div>
            <div style="font-size:0.78rem;color:#94a3b8;">${tx.status ? `Status: ${tx.status}` : tx.type || ""}</div>
          </div>
          <div style="font-weight:700;color:${color};white-space:nowrap;">
            ${sign}${formatRupiah(amt)}
          </div>
        </div>
      `;
    })
    .join("");
}

async function renderLeaderboard() {
  const container = document.querySelector("#leaderboardList");
  if (!container) return;

  const rows = await fetchLeaderboard(10);
  if (!rows.length) {
    container.innerHTML = `<p style="color:#94a3b8;font-size:0.9rem;">Data peringkat belum tersedia.</p>`;
    return;
  }

  container.innerHTML = rows
    .map(
      (r) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid #1e293b;">
        <span><strong>#${r.rank}</strong> ${r.displayName}</span>
        <span style="color:#38bdf8;font-weight:600;">${Number(r.points || 0).toLocaleString("id-ID")} poin</span>
      </div>
    `
    )
    .join("");
}

export function initDashboardApp() {
  let activeUid = "";
  let stopUserListener = null;
  let stopTxListener = null;

  subscribeAuthState(async (user, initialProfile) => {
    if (typeof stopUserListener === "function") {
      stopUserListener();
      stopUserListener = null;
    }
    if (typeof stopTxListener === "function") {
      stopTxListener();
      stopTxListener = null;
    }

    if (!user) {
      activeUid = "";
      if (window.location.pathname.endsWith("dashboard.html")) {
        window.location.replace("./index.html");
      }
      return;
    }

    activeUid = user.uid;
    renderProviders(activeUid);
    renderLeaderboard();

    if (initialProfile) {
      setText("#userName", initialProfile.displayName || user.email || "Pengguna");
      setText("#userPoints", `${Number(initialProfile.points || 0).toLocaleString("id-ID")} poin`);
      setText("#dailyStreak", `${Number(initialProfile.dailyStreak || 0)} hari`);
      setText("#referralCodeText", initialProfile.referralCode || "-");
      renderBalanceGoal(initialProfile.balance || 0);
    }

    const userRef = doc(db, "users", activeUid);
    stopUserListener = onSnapshot(userRef, (snap) => {
      if (!snap.exists()) return;
      const data = snap.data() || {};
      setText("#userName", data.displayName || user.email || "Pengguna");
      setText("#userPoints", `${Number(data.points || 0).toLocaleString("id-ID")} poin`);
      setText("#dailyStreak", `${Number(data.dailyStreak || 0)} hari`);
      setText("#referralCodeText", data.referralCode || "-");
      renderBalanceGoal(data.balance || 0);
    });

    stopTxListener = subscribeUserTransactions(
      activeUid,
      (items) => renderTransactions(items),
      (errMsg) => showMessage("#dashboardStatus", errMsg, true)
    );
  });

  const logoutBtn = document.querySelector("#logoutBtn");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      logoutBtn.disabled = true;
      await logoutUser();
      window.location.replace("./index.html");
    });
  }

  const dailyBtn = document.querySelector("#claimDailyBtn");
  if (dailyBtn) {
    dailyBtn.addEventListener("click", async () => {
      if (!activeUid) return;
      dailyBtn.disabled = true;
      const res = await claimDailyBonus(activeUid);
      showMessage("#dailyBonusStatus", res.message, !res.ok);
      dailyBtn.disabled = false;
    });
  }

  const providersEl = document.querySelector("#providersList");
  if (providersEl) {
    providersEl.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-provider-id]");
      if (!btn) return;
      const pid = btn.getAttribute("data-provider-id");
      const res = openSurveyProvider(pid, activeUid);
      if (!res.ok) {
        showMessage("#providerStatus", res.message, true);
      }
    });
  }

  const profileForm = document.querySelector("#profileSurveyForm");
  if (profileForm) {
    profileForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeUid) return;

      const formData = new FormData(profileForm);
      const submitBtn = profileForm.querySelector("button[type='submit']");
      if (submitBtn) submitBtn.disabled = true;

      const res = await submitProfileSurvey(activeUid, {
        ageGroup: formData.get("ageGroup"),
        gender: formData.get("gender"),
        city: formData.get("city"),
        occupation: formData.get("occupation"),
        interest: formData.get("interest")
      });

      showMessage("#profileSurveyStatus", res.message, !res.ok);
      if (submitBtn) submitBtn.disabled = false;
    });
  }

  const withdrawForm = document.querySelector("#withdrawForm");
  if (withdrawForm) {
    withdrawForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeUid) return;

      const formData = new FormData(withdrawForm);
      const submitBtn = withdrawForm.querySelector("button[type='submit']");
      if (submitBtn) submitBtn.disabled = true;

      const res = await submitWithdrawRequest({
        uid: activeUid,
        amount: formData.get("amount"),
        method: formData.get("method"),
        accountNumber: formData.get("accountNumber"),
        accountName: formData.get("accountName")
      });

      showMessage("#withdrawStatus", res.message, !res.ok);
      if (res.ok) withdrawForm.reset();
      if (submitBtn) submitBtn.disabled = false;
    });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    if (document.querySelector("#userBalance") || document.querySelector("#providersList")) {
      initDashboardApp();
    }
  });
}
