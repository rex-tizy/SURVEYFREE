import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { db } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";
import { subscribeAuthState, logoutUser } from "./auth.js";
import { claimDailyBonus, getDailyRewardForDay, getJakartaDateKey } from "./engagement.js";
import { getSurveyProviders, openSurveyProvider } from "./surveyProviders.js";
import {
  applyReferralCode,
  fetchLeaderboard,
  fetchReferralStats,
  submitProfileSurvey,
  subscribeUserTransactions,
  subscribeUserWithdrawals
} from "./features.js";
import { submitWithdrawRequest } from "./withdraw.js";

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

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
  if (!message) {
    el.className = "hidden p-3 rounded-2xl text-xs font-medium";
    el.textContent = "";
    return;
  }
  el.textContent = message;
  el.className = isError
    ? "p-3 rounded-2xl text-xs font-medium break-words bg-rose-50 text-rose-700 border border-rose-200"
    : "p-3 rounded-2xl text-xs font-medium break-words bg-emerald-50 text-emerald-700 border border-emerald-200";
}

function showReferralStatus(message, isError = false) {
  const el = document.querySelector("#referralStatusMsg");
  if (!el) return;
  el.textContent = message || "";
  el.className = isError
    ? "text-xs font-medium text-rose-600"
    : "text-xs font-medium text-emerald-600";
}

function renderBalanceAndGoals(profile = {}) {
  const minWithdraw = Number(APP_CONFIG.minWithdraw || 100000);
  const balance = Math.max(0, Number(profile.balance || 0));
  const points = Math.max(0, Number(profile.points || 0));
  const totalWithdrawn = Math.max(0, Number(profile.totalWithdrawn || 0));
  const pct = Math.min(100, Math.round((balance / minWithdraw) * 100));
  const remaining = Math.max(0, minWithdraw - balance);

  setText("#saldoText", formatRupiah(balance));
  setText(
    "#poinSubText",
    `Poin: ${points.toLocaleString("id-ID")} • Total WD: ${formatRupiah(totalWithdrawn)}`
  );
  setText("#homeProgressLabel", `${pct}% menuju penarikan`);

  const homeBar = document.querySelector("#homeProgressBar");
  if (homeBar) homeBar.style.width = `${pct}%`;

  setText("#gameSaldoText", formatRupiah(balance));
  setText("#wdCurrentSaldoLabel", `Saldo: ${formatRupiah(balance)}`);
  setText(
    "#wdRemainingText",
    remaining > 0
      ? `Tambah ${formatRupiah(remaining)} lagi untuk bisa menarik saldo`
      : "Saldo kamu sudah memenuhi batas minimal penarikan!"
  );

  const wdBar = document.querySelector("#wdProgressBar");
  if (wdBar) wdBar.style.width = `${pct}%`;
}

function renderWeeklyMilestone(profile = {}) {
  const hasProfileSurvey = Boolean(profile.profileSurveyCompleted);
  const todayKey = getJakartaDateKey();
  const claimedToday = profile.lastDailyClaimDate === todayKey;
  const externalCount = Number(profile.surveysCompleted || 0) - (hasProfileSurvey ? 1 : 0);
  const hasExternalSurvey = externalCount > 0;

  const doneCount =
    (hasProfileSurvey ? 1 : 0) + (claimedToday ? 1 : 0) + (hasExternalSurvey ? 1 : 0);
  const pct = Math.round((doneCount / 3) * 100);

  setText("#weeklyMilestoneCount", `${doneCount}/3 langkah`);
  const bar = document.querySelector("#weeklyMilestoneBar");
  if (bar) bar.style.width = `${pct}%`;

  if (doneCount === 0) {
    setText("#weeklyMilestoneDesc", "Ayo mulai 1 survei untuk menyalakan progres mingguanmu.");
  } else if (doneCount < 3) {
    setText(
      "#weeklyMilestoneDesc",
      `Bagus! ${doneCount} dari 3 target aktivitas tercapai. Lanjutkan misi lainnya.`
    );
  } else {
    setText("#weeklyMilestoneDesc", "Mantap! Semua target aktivitas utama sudah selesai.");
  }
}

function renderDailyBonusCard(profile = {}) {
  const btn = document.querySelector("#btnClaimDaily");
  const label = document.querySelector("#dailyBonusDayLabel");
  const badge = document.querySelector("#dailyBonusBadge");
  const status = document.querySelector("#dailyBonusStatus");
  if (!btn) return;

  const hasSurvey = Boolean(profile.profileSurveyCompleted || Number(profile.surveysCompleted || 0) > 0);
  const todayKey = getJakartaDateKey();
  const claimedToday = profile.lastDailyClaimDate === todayKey;
  const currentStreak = Number(profile.dailyStreak || 0);
  const nextDay = claimedToday ? Math.max(1, currentStreak) : currentStreak + 1;
  const nextReward = getDailyRewardForDay(nextDay);

  if (label) label.textContent = `Bonus Harian (Hari ke-${nextDay})`;
  if (badge) badge.textContent = `+${formatRupiah(nextReward)}`;

  if (!hasSurvey) {
    btn.disabled = true;
    btn.textContent = "Selesaikan Survei Dulu";
    btn.className =
      "w-full py-3 rounded-2xl bg-slate-200 text-slate-500 font-bold text-sm border border-slate-300 transition cursor-not-allowed";
    if (status) {
      status.textContent =
        "Selesaikan minimal 1 survei terlebih dahulu untuk membuka bonus harian (Hari 1–6: Rp500, Hari ke-7: Rp1.000).";
    }
    return;
  }

  if (claimedToday) {
    btn.disabled = true;
    btn.textContent = "Sudah Diklaim Hari Ini";
    btn.className =
      "w-full py-3 rounded-2xl bg-emerald-50 text-emerald-700 font-bold text-sm border border-emerald-200 transition cursor-not-allowed";
    if (status) {
      status.textContent = `Bonus harian hari ini sudah masuk. Streak aktif: ${currentStreak} hari.`;
    }
    return;
  }

  btn.disabled = false;
  btn.textContent = `Klaim Bonus +${formatRupiah(nextReward)}`;
  btn.className =
    "w-full py-3 rounded-2xl bg-skysoft hover:bg-[#99CCE0] text-slate-900 font-bold text-sm border border-skydeep/20 transition cursor-pointer";
  if (status) {
    status.textContent = `Bonus harian siap diklaim! Streak saat ini: ${currentStreak} hari.`;
  }
}

function renderProviders(userProfile) {
  const container = document.querySelector("#providerHubList");
  if (!container) return;

  const providers = getSurveyProviders(userProfile);
  container.innerHTML = providers
    .map(
      (p) => `
      <div class="p-3.5 rounded-2xl bg-skypale/60 border border-skysoft/80 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <strong class="text-xs font-bold text-slate-900">${escapeHtml(p.name)}</strong>
          <span class="px-2 py-0.5 rounded-full bg-skysoft text-slate-900 text-[10px] font-bold">
            ${escapeHtml(p.badge || "Survei")}
          </span>
        </div>
        <p class="text-[11px] text-slate-600 leading-relaxed">${escapeHtml(p.description || "")}</p>
        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-[11px] font-semibold text-slate-500">
            ${escapeHtml(p.estimatedReward || "-")} • ${escapeHtml(p.estimatedTime || "-")}
          </span>
          <button
            type="button"
            data-provider-id="${escapeHtml(p.id)}"
            ${p.isReady ? "" : "disabled"}
            class="px-3.5 py-1.5 rounded-xl text-xs font-bold transition ${
              p.isReady
                ? "bg-skydeep hover:bg-skydark text-white cursor-pointer"
                : "bg-slate-200 text-slate-500 cursor-not-allowed"
            }"
          >
            ${p.isReady ? "Buka Survei" : "Belum Aktif"}
          </button>
        </div>
      </div>
    `
    )
    .join("");
}

function renderMissions(profile = {}) {
  const container = document.querySelector("#missionsList");
  if (!container) return;

  const profileDone = Boolean(profile.profileSurveyCompleted);
  const todayKey = getJakartaDateKey();
  const dailyDone = profile.lastDailyClaimDate === todayKey;
  const profileReward = Number(APP_CONFIG.profileSurveyReward || 20000);
  const availableReward = (profileDone ? 0 : profileReward) + (dailyDone ? 0 : 500);

  setText("#totalMissionsRewardText", `Total Misi Tersedia: ${formatRupiah(availableReward)}`);

  const missions = [
    {
      id: "profile_survey",
      title: "Survei Profil & Demografi Responden",
      desc: "Isi 11 data demografi untuk pencocokan survei yang relevan.",
      reward: profileReward,
      done: profileDone,
      btnText: profileDone ? "Perbarui Profil" : "Kerjakan Survei"
    },
    {
      id: "daily_checkin",
      title: "Klaim Bonus Harian",
      desc: "Masuk setiap hari setelah menyelesaikan survei untuk menjaga streak.",
      reward: getDailyRewardForDay(Number(profile.dailyStreak || 0) + 1),
      done: dailyDone,
      btnText: dailyDone ? "Selesai Hari Ini" : "Klaim Sekarang"
    }
  ];

  container.innerHTML = missions
    .map(
      (m) => `
      <div class="p-3.5 rounded-2xl bg-skypale/60 border border-skysoft/80 flex items-center justify-between gap-3">
        <div>
          <div class="text-xs font-bold text-slate-900">${escapeHtml(m.title)}</div>
          <div class="text-[11px] text-slate-600 mt-0.5">${escapeHtml(m.desc)}</div>
          <div class="text-[11px] font-bold text-skydark mt-1">+${formatRupiah(m.reward)}</div>
        </div>
        <button
          type="button"
          data-mission-id="${escapeHtml(m.id)}"
          class="px-3 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition ${
            m.done && m.id !== "profile_survey"
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200 cursor-default"
              : "bg-skysoft hover:bg-[#99CCE0] text-slate-900 border border-skydeep/20 cursor-pointer"
          }"
        >
          ${escapeHtml(m.btnText)}
        </button>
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
      const colorClass = amt >= 0 ? "text-emerald-600" : "text-rose-600";
      return `
        <div class="flex items-center justify-between gap-3 py-2.5 border-b border-skysoft/50 last:border-0">
          <div>
            <div class="text-xs font-semibold text-slate-900">${escapeHtml(tx.title || tx.type || "Aktivitas")}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(tx.status ? `Status: ${tx.status}` : tx.type || "")}</div>
          </div>
          <div class="text-xs font-bold ${colorClass} whitespace-nowrap">
            ${sign}${formatRupiah(amt)}
          </div>
        </div>
      `;
    })
    .join("");
}

function renderWithdrawHistory(items = []) {
  const container = document.querySelector("#withdrawHistoryList");
  if (!container) return;

  if (!items.length) {
    container.innerHTML = `<p class="text-xs text-slate-500">Belum ada riwayat penarikan.</p>`;
    return;
  }

  const badgeColors = {
    pending: "bg-amber-50 text-amber-700 border-amber-200",
    approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
    rejected: "bg-rose-50 text-rose-700 border-rose-200"
  };

  container.innerHTML = items
    .map((wd) => {
      const status = String(wd.status || "pending").toLowerCase();
      const badge = badgeColors[status] || badgeColors.pending;
      return `
        <div class="p-3 rounded-2xl bg-skypale/50 border border-skysoft/70 flex items-center justify-between gap-3">
          <div>
            <div class="text-xs font-bold text-slate-900">${formatRupiah(wd.amount || 0)} • ${escapeHtml(wd.method || "-")}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(wd.accountNumber || "-")} (${escapeHtml(wd.accountName || "-")})</div>
            ${wd.adminNote ? `<div class="text-[11px] text-slate-600 mt-0.5">Catatan: ${escapeHtml(wd.adminNote)}</div>` : ""}
          </div>
          <span class="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase border ${badge}">
            ${escapeHtml(status)}
          </span>
        </div>
      `;
    })
    .join("");
}

async function renderLeaderboard() {
  const container = document.querySelector("#communityBoardList");
  if (!container) return;

  const rows = await fetchLeaderboard(10);
  if (!rows.length) {
    container.innerHTML = `<p class="text-xs text-slate-500">Data peringkat belum tersedia.</p>`;
    return;
  }

  container.innerHTML = rows
    .map(
      (r) => `
      <div class="flex items-center justify-between py-2 border-b border-skysoft/50 last:border-0 text-xs">
        <span class="text-slate-800"><strong>#${r.rank}</strong> ${escapeHtml(r.displayName)}</span>
        <span class="font-bold text-skydark">${Number(r.points || 0).toLocaleString("id-ID")} poin</span>
      </div>
    `
    )
    .join("");
}

function prefillProfileSurvey(profileSurvey) {
  if (!profileSurvey || typeof profileSurvey !== "object") return;
  const fieldMap = {
    surveyBirthDate: profileSurvey.birthDate,
    surveyAge: profileSurvey.age,
    surveyGender: profileSurvey.gender,
    surveyLocation: profileSurvey.location,
    surveyAreaType: profileSurvey.areaType,
    surveyMaritalStatus: profileSurvey.maritalStatus,
    surveyChildrenStatus: profileSurvey.childrenStatus,
    surveyEducation: profileSurvey.education,
    surveyEmployment: profileSurvey.employment,
    surveyMonthlyIncome: profileSurvey.monthlyIncome,
    surveyHouseholdDecision: profileSurvey.householdDecision
  };

  for (const [id, val] of Object.entries(fieldMap)) {
    const el = document.getElementById(id);
    if (el && val !== undefined && val !== null) {
      el.value = String(val);
    }
  }
}

function openSurveyModal({ provider, url }) {
  const modal = document.getElementById("surveyModal");
  const frame = document.getElementById("surveyModalFrame");
  const title = document.getElementById("surveyModalTitle");
  const extLink = document.getElementById("surveyModalExternalLink");

  if (!modal || !frame) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }

  if (title) title.textContent = provider.name || "Survei Mitra";
  if (extLink) extLink.href = url;
  frame.src = url;
  modal.classList.remove("hidden");
}

function closeSurveyModal() {
  const modal = document.getElementById("surveyModal");
  const frame = document.getElementById("surveyModalFrame");
  if (modal) modal.classList.add("hidden");
  if (frame) frame.src = "about:blank";
}

export function initDashboardApp() {
  let activeUid = "";
  let activeProfile = {};
  let selectedWithdrawMethod = "DANA";
  let stopUserListener = null;
  let stopTxListener = null;
  let stopWdListener = null;

  subscribeAuthState(async (user, initialProfile, profileError) => {
    if (typeof stopUserListener === "function") {
      stopUserListener();
      stopUserListener = null;
    }
    if (typeof stopTxListener === "function") {
      stopTxListener();
      stopTxListener = null;
    }
    if (typeof stopWdListener === "function") {
      stopWdListener();
      stopWdListener = null;
    }

    if (!user) {
      activeUid = "";
      activeProfile = {};
      window.location.replace("./index.html");
      return;
    }

    activeUid = user.uid;
    activeProfile = initialProfile || { uid: user.uid, email: user.email, displayName: user.displayName };

    const applyProfileToUI = (profile) => {
      activeProfile = { uid: activeUid, email: user.email, ...profile };
      setText("#userGreeting", `Halo, ${profile.displayName || user.email || "Pengguna"}`);
      setText("#referralCodeBox", profile.referralCode || "-");
      renderBalanceAndGoals(profile);
      renderWeeklyMilestone(profile);
      renderDailyBonusCard(profile);
      renderMissions(profile);
      renderProviders(activeProfile);
      prefillProfileSurvey(profile.profileSurvey);

      const refInput = document.querySelector("#inputReferralCode");
      const refBtn = document.querySelector("#btnApplyReferral");
      if (profile.referredBy && refInput && refBtn) {
        refInput.value = "Sudah Terhubung";
        refInput.disabled = true;
        refBtn.disabled = true;
        refBtn.classList.add("opacity-50", "cursor-not-allowed");
      }
    };

    if (profileError) {
      showDashAlert(`Gagal memuat/membuat profil Firestore: ${profileError.message || profileError}`, true);
    }

    if (initialProfile) {
      applyProfileToUI(initialProfile);
    }

    renderLeaderboard();
    fetchReferralStats(activeUid).then((stats) => {
      setText("#refBonusText", formatRupiah(stats.bonusTotal));
      setText("#refCountText", `${stats.count} teman`);
    });

    const userRef = doc(db, "users", activeUid);
    stopUserListener = onSnapshot(
      userRef,
      (snap) => {
        if (!snap.exists()) {
          showDashAlert("Dokumen akun di koleksi 'users' belum ada. Pastikan Firestore Rules sudah di-Publish lalu Logout & Login ulang.", true);
          return;
        }
        applyProfileToUI(snap.data() || {});
      },
      (err) => {
        showDashAlert(`Error membaca data akun: ${err?.message || err}`, true);
      }
    );

    stopTxListener = subscribeUserTransactions(
      activeUid,
      (items) => renderTransactions(items),
      (errMsg) => showDashAlert(errMsg, true)
    );

    stopWdListener = subscribeUserWithdrawals(
      activeUid,
      (items) => renderWithdrawHistory(items),
      (errMsg) => showDashAlert(errMsg, true)
    );
  });

  // Logout
  document.querySelector("#btnLogout")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    await logoutUser();
    window.location.replace("./index.html");
  });

  // Start Featured Survey -> buka survei profil jika belum, atau scroll ke Hub Penyedia
  document.querySelector("#btnStartSurvey")?.addEventListener("click", () => {
    if (!activeProfile.profileSurveyCompleted) {
      window.switchDashboardTab?.("game");
      document.querySelector("#profileSurveyCard")?.classList.remove("hidden");
      document.querySelector("#profileSurveyCard")?.scrollIntoView({ behavior: "smooth" });
    } else {
      document.querySelector("#providerHubList")?.scrollIntoView({ behavior: "smooth" });
    }
  });

  // Provider Hub Click
  document.querySelector("#providerHubList")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-provider-id]");
    if (!btn) return;
    const pid = btn.getAttribute("data-provider-id");
    const res = openSurveyProvider(pid, activeProfile, {
      onOpenModal: openSurveyModal
    });
    if (!res.ok) {
      showDashAlert(res.message, true);
    }
  });

  // Modal close
  document.querySelector("#btnCloseSurveyModal")?.addEventListener("click", closeSurveyModal);

  // Daily Bonus
  document.querySelector("#btnClaimDaily")?.addEventListener("click", async (e) => {
    if (!activeUid) return;
    const btn = e.currentTarget;
    btn.disabled = true;
    const res = await claimDailyBonus(activeUid);
    showDashAlert(res.message, !res.ok);
    if (!res.ok) btn.disabled = false;
  });

  // Missions list & Reload
  document.querySelector("#btnExploreGame")?.addEventListener("click", () => {
    renderMissions(activeProfile);
    showDashAlert("Daftar misi diperbarui.", false);
  });

  document.querySelector("#missionsList")?.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-mission-id]");
    if (!btn) return;
    const mid = btn.getAttribute("data-mission-id");
    if (mid === "profile_survey") {
      document.querySelector("#profileSurveyCard")?.classList.remove("hidden");
      document.querySelector("#profileSurveyCard")?.scrollIntoView({ behavior: "smooth" });
    } else if (mid === "daily_checkin") {
      window.switchDashboardTab?.("home");
      document.querySelector("#btnClaimDaily")?.click();
    }
  });

  document.querySelector("#btnCloseProfileSurvey")?.addEventListener("click", () => {
    document.querySelector("#profileSurveyCard")?.classList.add("hidden");
  });

  // Auto hitung umur dari tanggal lahir
  document.querySelector("#surveyBirthDate")?.addEventListener("change", (e) => {
    const val = e.target.value;
    const ageInput = document.querySelector("#surveyAge");
    if (!val || !ageInput) return;
    const birth = new Date(val);
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
    if (age >= 13 && age <= 100) {
      ageInput.value = String(age);
    }
  });

  // Submit Survei Profil
  document.querySelector("#profileSurveyForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeUid) return;

    const form = e.currentTarget;
    const submitBtn = form.querySelector("button[type='submit']");
    if (submitBtn) submitBtn.disabled = true;

    const res = await submitProfileSurvey(activeUid, {
      birthDate: document.querySelector("#surveyBirthDate")?.value,
      age: document.querySelector("#surveyAge")?.value,
      gender: document.querySelector("#surveyGender")?.value,
      location: document.querySelector("#surveyLocation")?.value,
      areaType: document.querySelector("#surveyAreaType")?.value,
      maritalStatus: document.querySelector("#surveyMaritalStatus")?.value,
      childrenStatus: document.querySelector("#surveyChildrenStatus")?.value,
      education: document.querySelector("#surveyEducation")?.value,
      employment: document.querySelector("#surveyEmployment")?.value,
      monthlyIncome: document.querySelector("#surveyMonthlyIncome")?.value,
      householdDecision: document.querySelector("#surveyHouseholdDecision")?.value
    });

    showDashAlert(res.message, !res.ok);
    if (res.ok) {
      document.querySelector("#profileSurveyCard")?.classList.add("hidden");
    }
    if (submitBtn) submitBtn.disabled = false;
  });

  // Copy / Share Referral
  document.querySelector("#btnCopyReferral")?.addEventListener("click", async () => {
    const code = activeProfile.referralCode || "";
    if (!code) return;
    const inviteUrl = `${window.location.origin}/index.html?ref=${encodeURIComponent(code)}`;
    const shareText = `Yuk gabung SurveyPoin dan kumpulkan saldo survei! Pakai kode undanganku: ${code} atau buka ${inviteUrl}`;

    try {
      if (navigator.share) {
        await navigator.share({ title: "Gabung SurveyPoin", text: shareText, url: inviteUrl });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareText);
        showDashAlert("Pesan & kode undangan berhasil disalin!", false);
      }
    } catch {
      showDashAlert(`Kode referral kamu: ${code}`, false);
    }
  });

  // Apply Referral Code
  document.querySelector("#btnApplyReferral")?.addEventListener("click", async (e) => {
    if (!activeUid) return;
    const btn = e.currentTarget;
    const input = document.querySelector("#inputReferralCode");
    const code = input?.value || "";
    btn.disabled = true;

    const res = await applyReferralCode(activeUid, code);
    showReferralStatus(res.message, !res.ok);
    if (!res.ok) btn.disabled = false;
  });

  // Pilih Metode Penarikan
  document.querySelector("#methodGrid")?.addEventListener("click", (e) => {
    const btn = e.target.closest(".wd-method-btn");
    if (!btn) return;
    selectedWithdrawMethod = btn.getAttribute("data-method") || "DANA";

    document.querySelectorAll(".wd-method-btn").forEach((el) => {
      const isSelected = el === btn;
      el.className = isSelected
        ? "wd-method-btn p-3.5 rounded-2xl border-2 border-skydeep bg-skysoft/35 text-left transition"
        : "wd-method-btn p-3.5 rounded-2xl border border-skysoft/80 bg-skypale/50 text-left transition";
    });
  });

  // Submit Tarik Dana
  document.querySelector("#withdrawForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeUid) return;

    const form = e.currentTarget;
    const submitBtn = form.querySelector("button[type='submit']");
    if (submitBtn) submitBtn.disabled = true;

    const res = await submitWithdrawRequest({
      uid: activeUid,
      amount: document.querySelector("#wdAmount")?.value,
      method: selectedWithdrawMethod,
      accountNumber: document.querySelector("#wdTarget")?.value,
      accountName: document.querySelector("#wdAccountName")?.value || activeProfile.displayName || ""
    });

    showDashAlert(res.message, !res.ok);
    if (res.ok) form.reset();
    if (submitBtn) submitBtn.disabled = false;
  });
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    if (document.querySelector("#saldoText") && document.querySelector("#providerHubList")) {
      initDashboardApp();
    }
  });
}
