import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  doc,
  getDoc,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";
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

function showDashAlert(message, isError = false) {
  const el = document.querySelector("#dashAlert");
  if (!el) return;
  el.textContent = message || "";
  el.className = isError
    ? "p-3 rounded-2xl text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200"
    : "p-3 rounded-2xl text-xs font-medium bg-skysoft/50 text-slate-900 border border-skysoft";
  el.classList.remove("hidden");
}

function renderBalanceGoal(balance = 0, points = 0, totalWithdrawn = 0) {
  const minWithdraw = Number(APP_CONFIG?.minWithdraw || 100000);
  const current = Math.max(0, Number(balance || 0));
  const pct = Math.min(100, Math.round((current / minWithdraw) * 100));
  const remaining = Math.max(0, minWithdraw - current);

  setText("#saldoText", formatRupiah(current));
  setText("#gameSaldoText", formatRupiah(current));
  setText(
    "#poinSubText",
    `Poin: ${Number(points || 0).toLocaleString("id-ID")} • Total WD: ${formatRupiah(totalWithdrawn)}`
  );
  setText("#homeProgressLabel", `${pct}% menuju penarikan`);
  setText("#wdCurrentSaldoLabel", `Saldo: ${formatRupiah(current)}`);
  setText(
    "#wdRemainingText",
    remaining === 0
      ? "Saldo sudah mencapai batas minimum penarikan Rp100.000"
      : `Tambah ${formatRupiah(remaining)} lagi untuk bisa menarik saldo`
  );

  const homeBar = document.querySelector("#homeProgressBar");
  if (homeBar) homeBar.style.width = `${pct}%`;

  const wdBar = document.querySelector("#wdProgressBar");
  if (wdBar) wdBar.style.width = `${pct}%`;
}

function applyProfileToUI(user, profile = {}) {
  const name =
    profile?.displayName ||
    user?.displayName ||
    (user?.email ? user.email.split("@")[0] : "Pengguna");

  setText("#userGreeting", `Halo, ${name}`);
  setText("#referralCodeBox", profile?.referralCode || "SP-MEMBER");
  renderBalanceGoal(
    profile?.balance || 0,
    profile?.points || 0,
    profile?.totalWithdrawn || 0
  );
}

function renderProviders(uid) {
  const container = document.querySelector("#providerHubList");
  if (!container) return;

  const providers = getSurveyProviders(uid);
  if (!providers || !providers.length) {
    container.innerHTML = `<p class="text-xs text-slate-500">Belum ada penyedia survei aktif.</p>`;
    return;
  }

  container.innerHTML = providers
    .map(
      (p) => `
      <div class="p-3.5 rounded-2xl bg-skypale/70 border border-skysoft/70 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-bold text-slate-900">${p.name}</span>
          <span class="px-2 py-0.5 rounded-full bg-skysoft text-slate-900 text-[10px] font-bold">${p.badge || "Survei"}</span>
        </div>
        <p class="text-xs text-slate-600">${p.description || ""}</p>
        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-[11px] text-slate-500">${p.estimatedReward || ""} • ${p.estimatedTime || ""}</span>
          <button
            type="button"
            data-provider-id="${p.id}"
            ${p.isReady ? "" : "disabled"}
            class="px-3 py-1.5 rounded-xl text-xs font-bold border ${
              p.isReady
                ? "bg-skysoft hover:bg-[#99CCE0] text-slate-900 border-skydeep/20"
                : "bg-slate-200 text-slate-500 border-slate-300 cursor-not-allowed"
            }"
          >
            ${p.isReady ? "Buka" : "Segera Hadir"}
          </button>
        </div>
      </div>
    `
    )
    .join("");
}

function renderTransactions(items = []) {
  const container = document.querySelector("#pointHistoryList");
  if (!container) return;

  if (!items.length) {
    container.innerHTML = `<p class="text-xs text-slate-500">Belum ada riwayat poin.</p>`;
    return;
  }

  container.innerHTML = items
    .map((tx) => {
      const amt = Number(tx.amount || 0);
      const sign = amt > 0 ? "+" : "";
      const colorClass = amt >= 0 ? "text-skydark" : "text-rose-600";
      return `
        <div class="flex items-center justify-between py-2 border-b border-skysoft/50 last:border-b-0 gap-2">
          <div>
            <div class="text-xs font-bold text-slate-900">${tx.title || tx.type || "Aktivitas"}</div>
            <div class="text-[11px] text-slate-500">${tx.status ? `Status: ${tx.status}` : tx.type || ""}</div>
          </div>
          <div class="text-xs font-extrabold ${colorClass} whitespace-nowrap">
            ${sign}${formatRupiah(amt)}
          </div>
        </div>
      `;
    })
    .join("");
}

async function renderCommunityBoard() {
  const container = document.querySelector("#communityBoardList");
  if (!container) return;

  const rows = await fetchLeaderboard(5).catch(() => []);
  if (!rows.length) {
    container.innerHTML = `<p class="text-xs text-slate-500">Belum ada data papan komunitas.</p>`;
    return;
  }

  container.innerHTML = rows
    .map(
      (r) => `
      <div class="flex items-center justify-between py-1.5 border-b border-skysoft/40 last:border-b-0 text-xs">
        <span class="font-semibold text-slate-800">#${r.rank} ${r.displayName}</span>
        <span class="font-bold text-skydark">${Number(r.points || 0).toLocaleString("id-ID")} poin</span>
      </div>
    `
    )
    .join("");
}

let isInitialized = false;

export function initDashboardApp() {
  if (isInitialized) return;
  isInitialized = true;

  let activeUid = "";
  let selectedMethod = "DANA";
  let stopUserListener = null;
  let stopTxListener = null;

  onAuthStateChanged(auth, async (user) => {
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
      window.location.replace("./index.html");
      return;
    }

    activeUid = user.uid;

    // Render langsung tanpa nunggu Firestore biar nggak nyangkut "Memuat akun..."
    const instantProfile = {
      displayName: user.displayName || (user.email ? user.email.split("@")[0] : "Pengguna"),
      points: 0,
      balance: 0,
      totalWithdrawn: 0,
      referralCode: "SP-MEMBER"
    };
    applyProfileToUI(user, instantProfile);
    renderProviders(activeUid);
    renderCommunityBoard();

    const userRef = doc(db, "users", activeUid);

    getDoc(userRef)
      .then((snap) => {
        if (snap.exists() && activeUid === user.uid) {
          applyProfileToUI(user, snap.data());
        }
      })
      .catch((err) => {
        console.warn("getDoc users:", err?.message || err);
      });

    try {
      stopUserListener = onSnapshot(
        userRef,
        (snap) => {
          if (snap.exists() && activeUid === user.uid) {
            applyProfileToUI(user, snap.data());
          }
        },
        (err) => {
          console.warn("onSnapshot users:", err?.message || err);
        }
      );
    } catch (err) {
      console.warn("init users listener:", err?.message || err);
    }

    try {
      stopTxListener = subscribeUserTransactions(
        activeUid,
        (items) => renderTransactions(items),
        () => renderTransactions([])
      );
    } catch (err) {
      console.warn("init tx listener:", err?.message || err);
    }
  });

  document.querySelector("#btnLogout")?.addEventListener("click", async () => {
    await signOut(auth).catch(() => {});
    window.location.replace("./index.html");
  });

  document.querySelector("#btnClaimDaily")?.addEventListener("click", async (e) => {
    if (!activeUid) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    const res = await claimDailyBonus(activeUid).catch((err) => ({
      ok: false,
      message: err?.message || "Gagal klaim bonus harian."
    }));
    showDashAlert(res.message, !res.ok);
    btn.disabled = false;
  });

  document.querySelector("#providerHubList")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-provider-id]");
    if (!btn) return;
    const res = openSurveyProvider(btn.dataset.providerId, activeUid);
    if (!res.ok) showDashAlert(res.message, true);
  });

  document.querySelector("#btnStartSurvey")?.addEventListener("click", () => {
    if (typeof window.switchDashboardTab === "function") {
      window.switchDashboardTab("game");
    }
    document.querySelector("#profileSurveyCard")?.classList.remove("hidden");
  });

  document.querySelector("#btnCloseProfileSurvey")?.addEventListener("click", () => {
    document.querySelector("#profileSurveyCard")?.classList.add("hidden");
  });

  document.querySelector("#profileSurveyForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeUid) return;

    const city = document.querySelector("#surveyLocation")?.value || "";
    const occupation = document.querySelector("#surveyEmployment")?.value || "";
    const gender = document.querySelector("#surveyGender")?.value || "";
    const ageGroup = document.querySelector("#surveyAge")?.value || "";
    const interest = document.querySelector("#surveyHouseholdDecision")?.value || "";

    const res = await submitProfileSurvey(activeUid, {
      ageGroup,
      gender,
      city,
      occupation,
      interest
    }).catch((err) => ({ ok: false, message: err?.message || "Gagal menyimpan survei." }));

    showDashAlert(res.message, !res.ok);
    if (res.ok) {
      document.querySelector("#profileSurveyCard")?.classList.add("hidden");
    }
  });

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

  document.querySelector("#withdrawForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeUid) return;

    const amount = document.querySelector("#wdAmount")?.value || 0;
    const accountNumber = document.querySelector("#wdTarget")?.value || "";
    const accountName =
      document.querySelector("#userGreeting")?.textContent?.replace(/^Halo,\s*/i, "") || "Pengguna";

    const res = await submitWithdrawRequest({
      uid: activeUid,
      amount,
      method: selectedMethod,
      accountNumber,
      accountName
    }).catch((err) => ({ ok: false, message: err?.message || "Gagal mengajukan penarikan." }));

    showDashAlert(res.message, !res.ok);
    if (res.ok) e.target.reset();
  });

  document.querySelector("#btnCopyReferral")?.addEventListener("click", async () => {
    const code = document.querySelector("#referralCodeBox")?.textContent?.trim() || "";
    if (!code) return;
    try {
      await navigator.clipboard?.writeText(code);
      showDashAlert(`Kode referral ${code} disalin.`, false);
    } catch {
      showDashAlert(`Kode referral kamu: ${code}`, false);
    }
  });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initDashboardApp);
  } else {
    initDashboardApp();
  }
}
