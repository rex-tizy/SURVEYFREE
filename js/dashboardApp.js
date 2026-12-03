import { watchSession, logoutUser } from "./auth.js";
import { initWithdrawSection, renderWithdrawProgress, formatRupiah } from "./withdraw.js";
import { getActiveSurveyProviders, buildProviderLaunchUrl } from "./surveyProviders.js";
import {
  shareReferralInvite,
  computeWeeklyMilestone,
  buildCommunityHighlightRows,
  renderCommunityLeaderboard
} from "./engagement.js";
import { isFirebaseConfigured } from "./firebaseConfig.js";
import { APP_CONFIG } from "./config.js";
import {
  SURVEY_CONFIG,
  DEFAULT_MISSIONS,
  escapeHtml,
  getDailyStreakReward,
  getDailyCycleDay,
  hasCompletedAnySurvey,
  subscribeUserRealtime,
  subscribePointHistory,
  subscribeReferralMembers,
  applyReferralCode,
  getReferralCode,
  claimDailyBonus,
  claimMissionReward,
  saveProfileSurveyAndClaim,
  getCompletedMissionIds
} from "./features.js";

const TARGET_WD = APP_CONFIG.targetWithdraw;

let currentUser = null;
let unsubscribeUser = null;
let unsubscribeHistory = null;
let unsubscribeReferrals = null;
let withdrawController = null;
let completedMissionIds = new Set();
let localPointHistory = [];
let liveReferralMembers = [];
let sessionResolved = false;

function showDashAlert(message, type = "info") {
  const box = document.getElementById("dashAlert");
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

function showReferralMsg(message, type = "info") {
  const el = document.getElementById("referralStatusMsg");
  if (!el) return;

  const styles = {
    error: "text-rose-700",
    success: "text-emerald-700",
    info: "text-slate-600"
  };

  el.className = `text-xs font-medium ${styles[type] || styles.info}`;
  el.textContent = message;
  el.classList.remove("hidden");
}

function formatRemainingTime(ms = 0) {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) return `${hours} jam ${mins} menit`;
  return `${mins} menit`;
}

function formatHistoryTime(val) {
  if (!val) return "Baru saja";
  const ms = typeof val.toMillis === "function"
    ? val.toMillis()
    : typeof val.seconds === "number"
      ? val.seconds * 1000
      : typeof val === "number"
        ? val
        : Date.parse(val);
  if (!ms || Number.isNaN(ms)) return "Baru saja";
  return new Date(ms).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function syncEngagementWidgets() {
  const milestone = computeWeeklyMilestone(completedMissionIds, currentUser || {});
  const bar = document.getElementById("weeklyMilestoneBar");
  const countText = document.getElementById("weeklyMilestoneCount");
  const descText = document.getElementById("weeklyMilestoneDesc");

  if (bar) bar.style.width = `${milestone.pct}%`;
  if (countText) countText.textContent = `${milestone.score}/${milestone.maxScore} langkah`;
  if (descText) descText.textContent = milestone.statusLabel;

  const boardRows = buildCommunityHighlightRows(
    currentUser || {},
    formatRupiah,
    liveReferralMembers
  );
  renderCommunityLeaderboard(boardRows);
}

function renderPointHistory(items = []) {
  const listEl = document.getElementById("pointHistoryList");
  if (!listEl) return;

  if (!items.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-500">Belum ada riwayat poin.</p>`;
    return;
  }

  listEl.innerHTML = items.slice(0, 15).map((item) => {
    const amt = Number(item.amount) || 0;
    const isPlus = amt >= 0;
    const signText = isPlus ? `+${formatRupiah(amt)}` : `-${formatRupiah(Math.abs(amt))}`;
    const badgeClass = isPlus
      ? "text-emerald-700 bg-emerald-50 border-emerald-200"
      : "text-rose-700 bg-rose-50 border-rose-200";
    const safeTitle = escapeHtml(item.title || "Aktivitas Poin");
    const safeNote = item.note ? escapeHtml(item.note) : "";

    return `
      <div class="p-3 rounded-2xl bg-skypale/60 border border-skysoft/70 flex items-center justify-between gap-2.5">
        <div class="min-w-0">
          <div class="text-xs font-bold text-slate-900 truncate">${safeTitle}</div>
          ${safeNote ? `<div class="text-[11px] text-slate-500 truncate mt-0.5">${safeNote}</div>` : ""}
          <div class="text-[10px] text-slate-400 mt-0.5">${formatHistoryTime(item.created_at)}</div>
        </div>
        <span class="px-2.5 py-1 rounded-xl text-xs font-extrabold border shrink-0 ${badgeClass}">
          ${signText}
        </span>
      </div>
    `;
  }).join("");
}

function pushLocalHistoryFallback(historyItem) {
  if (!historyItem) return;
  localPointHistory = [historyItem, ...localPointHistory];
  renderPointHistory(localPointHistory);
}

function applyLocalRewardIfOffline(amount) {
  if (isFirebaseConfigured) return;
  const safeAmount = Math.max(0, Number(amount) || 0);
  const nextSaldo = Number(currentUser?.saldo ?? currentUser?.poin ?? 0) + safeAmount;
  const nextPoin = Number(currentUser?.poin ?? nextSaldo) + safeAmount;
  updateUserUI({ saldo: nextSaldo, poin: nextPoin });
  renderWithdrawProgress(nextSaldo);
  withdrawController?.syncUser({ saldo: nextSaldo, poin: nextPoin });
}

function prefillProfileSurveyForm() {
  const saved = currentUser?.profile_survey || {};
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && val !== undefined && val !== null && val !== "") {
      el.value = val;
    }
  };

  setVal("surveyBirthDate", saved.birth_date);
  setVal("surveyAge", saved.age);
  setVal("surveyGender", saved.gender);
  setVal("surveyLocation", saved.location);
  setVal("surveyAreaType", saved.area_type);
  setVal("surveyMaritalStatus", saved.marital_status);
  setVal("surveyChildrenStatus", saved.children_status);
  setVal("surveyEducation", saved.education);
  setVal("surveyEmployment", saved.employment_status);
  setVal("surveyMonthlyIncome", saved.monthly_income);
  setVal("surveyHouseholdDecision", saved.household_decision);
}

function toggleProfileSurveyCard(show) {
  const card = document.getElementById("profileSurveyCard");
  if (!card) return;
  if (show) {
    prefillProfileSurveyForm();
    card.classList.remove("hidden");
    card.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } else {
    card.classList.add("hidden");
  }
}

document.getElementById("surveyBirthDate")?.addEventListener("change", (e) => {
  const val = e.target.value;
  if (!val) return;
  const parts = val.split("-");
  const birthYear = Number(parts[0]);
  const birthMonth = Number(parts[1]) - 1;
  const birthDay = Number(parts[2]);
  if (!birthYear) return;

  const now = new Date();
  let age = now.getFullYear() - birthYear;
  const mDiff = now.getMonth() - birthMonth;
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < birthDay)) {
    age -= 1;
  }

  const ageInput = document.getElementById("surveyAge");
  if (ageInput && age >= 0 && age <= 120) {
    ageInput.value = age;
  }
});

document.getElementById("btnCloseProfileSurvey")?.addEventListener("click", () => {
  toggleProfileSurveyCard(false);
});

document.getElementById("profileSurveyForm")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser?.uid) return;

  const getVal = (id) => String(document.getElementById(id)?.value || "").trim();

  const birthDate = getVal("surveyBirthDate");
  const age = Number(getVal("surveyAge"));
  const gender = getVal("surveyGender");
  const location = getVal("surveyLocation");
  const areaType = getVal("surveyAreaType");
  const maritalStatus = getVal("surveyMaritalStatus");
  const childrenStatus = getVal("surveyChildrenStatus");
  const education = getVal("surveyEducation");
  const employmentStatus = getVal("surveyEmployment");
  const monthlyIncome = getVal("surveyMonthlyIncome");
  const householdDecision = getVal("surveyHouseholdDecision");

  if (
    !birthDate ||
    !age ||
    !gender ||
    !location ||
    !areaType ||
    !maritalStatus ||
    !childrenStatus ||
    !education ||
    !employmentStatus ||
    !monthlyIncome ||
    !householdDecision
  ) {
    showDashAlert("Mohon lengkapi seluruh pertanyaan survei profil terlebih dahulu.", "error");
    return;
  }

  const birthYear = Number(birthDate.split("-")[0]) || 0;
  const mission = DEFAULT_MISSIONS.find((m) => m.id === "mission-profile") || {
    id: "mission-profile",
    reward: 20000
  };

  const submitBtn = document.getElementById("btnSubmitProfileSurvey");
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = "Menyimpan ke Database...";
  }

  try {
    const res = await saveProfileSurveyAndClaim(
      currentUser.uid,
      {
        age,
        birth_date: birthDate,
        birth_year: birthYear,
        gender,
        location,
        area_type: areaType,
        marital_status: maritalStatus,
        children_status: childrenStatus,
        education,
        employment_status: employmentStatus,
        monthly_income: monthlyIncome,
        household_decision: householdDecision
      },
      mission.reward
    );

    completedMissionIds.add("mission-profile");
    currentUser = {
      ...(currentUser || {}),
      profile_survey: res.profileSurvey,
      profile_completed: true
    };

    if (res.alreadyClaimed) {
      applyLocalRewardIfOffline(0);
      renderMissionsList();
      renderProviderHub();
      syncDailyBonusUI();
      syncEngagementWidgets();
      toggleProfileSurveyCard(false);
      showDashAlert("Data survei profil berhasil diperbarui di database.", "success");
      return;
    }

    if (!isFirebaseConfigured || res.historyError) {
      pushLocalHistoryFallback(res.historyItem);
    }
    if (res.historyError) {
      showDashAlert(
        `Hadiah ${formatRupiah(res.reward)} masuk, tapi riwayat gagal tersimpan ke Firestore: ${res.historyError?.code || res.historyError?.message}`,
        "error"
      );
    } else {
      showDashAlert(
        `Survei profil tersimpan! Hadiah ${formatRupiah(res.reward)} masuk dan bonus harian terbuka.`,
        "success"
      );
    }

    applyLocalRewardIfOffline(res.reward);
    renderMissionsList();
    renderProviderHub();
    syncDailyBonusUI();
    syncEngagementWidgets();
    toggleProfileSurveyCard(false);
  } catch (err) {
    showDashAlert(`Gagal menyimpan survei profil: ${err?.code || err?.message}`, "error");
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = "Simpan Survei Profil & Klaim Rp20.000";
    }
  }
});

function syncDailyBonusUI() {
  const btn = document.getElementById("btnClaimDaily");
  const badge = document.getElementById("dailyBonusBadge");
  const dayLabel = document.getElementById("dailyBonusDayLabel");
  const statusEl = document.getElementById("dailyBonusStatus");

  const currentStreak = Number(currentUser?.daily_streak || 0);
  const nextCycleDay = getDailyCycleDay(currentStreak);
  const nextReward = getDailyStreakReward(nextCycleDay);

  if (dayLabel) {
    dayLabel.textContent = `Bonus Harian (Hari ke-${nextCycleDay})`;
  }
  if (badge) {
    badge.textContent = `+${formatRupiah(nextReward)}`;
  }

  const surveyDone = hasCompletedAnySurvey(completedMissionIds);

  if (!surveyDone) {
    if (btn) {
      btn.disabled = true;
      btn.className =
        "w-full py-3 rounded-2xl bg-slate-200 text-slate-500 font-bold text-sm border border-slate-300 transition cursor-not-allowed";
      btn.textContent = "Selesaikan Survei Dulu";
    }
    if (statusEl) {
      statusEl.textContent =
        "Selesaikan minimal 1 survei terlebih dahulu untuk membuka bonus harian (Hari 1–6: Rp500, Hari ke-7: Rp1.000).";
    }
    return;
  }

  if (btn) {
    btn.disabled = false;
    btn.className =
      "w-full py-3 rounded-2xl bg-skysoft hover:bg-[#99CCE0] text-slate-900 font-bold text-sm border border-skydeep/20 transition";
    btn.textContent = `Klaim Bonus Hari ke-${nextCycleDay} (+${formatRupiah(nextReward)})`;
  }
  if (statusEl) {
    statusEl.textContent =
      nextCycleDay === 7
        ? "Survei selesai! Hari ke-7 berhadiah Rp1.000 siap diklaim."
        : `Survei selesai! Bonus hari ke-${nextCycleDay} sebesar ${formatRupiah(nextReward)} siap diklaim.`;
  }
}

function renderRewardLabels() {
  const featuredEl = document.getElementById("featuredSurveyRewardText");
  if (featuredEl) {
    featuredEl.textContent = formatRupiah(SURVEY_CONFIG.featuredSurvey.reward);
  }

  const totalMissions = DEFAULT_MISSIONS.reduce((sum, m) => sum + (Number(m.reward) || 0), 0);
  const totalMissionsEl = document.getElementById("totalMissionsRewardText");
  if (totalMissionsEl) {
    totalMissionsEl.textContent = `Total Misi Tersedia: ${formatRupiah(totalMissions)}`;
  }

  syncDailyBonusUI();
}

function syncSurveyButtonState() {
  const btn = document.getElementById("btnStartSurvey");
  if (!btn) return;
  const done = completedMissionIds.has(SURVEY_CONFIG.featuredSurvey.id);
  btn.disabled = done;
  btn.textContent = done
    ? `Survei Selesai (+${formatRupiah(SURVEY_CONFIG.featuredSurvey.reward)} Diklaim)`
    : "Mulai Survei";
}

function renderProviderHub() {
  const listEl = document.getElementById("providerHubList");
  if (!listEl) return;

  const activeProviders = getActiveSurveyProviders();
  if (!activeProviders.length) {
    listEl.innerHTML = `<p class="text-xs text-slate-500">Belum ada penyedia survei aktif.</p>`;
    return;
  }

  listEl.innerHTML = activeProviders
    .map((prov) => {
      const safeId = escapeHtml(prov.id);
      const safeName = escapeHtml(prov.name);
      const safeCat = escapeHtml(prov.category || "Survei");
      const safeTime = escapeHtml(prov.estTime || "");
      const safeReward = escapeHtml(prov.rewardLabel || "");
      const safeDesc = escapeHtml(prov.description || "");

      let isDone = false;
      let ctaText = "Mulai";
      if (prov.mode === "internal_featured") {
        isDone = completedMissionIds.has(SURVEY_CONFIG.featuredSurvey.id);
        ctaText = isDone ? "Sudah Diklaim" : "Klaim Survei";
      } else if (prov.mode === "internal_profile") {
        isDone = completedMissionIds.has("mission-profile");
        ctaText = isDone ? "Edit Profil" : "Isi Profil";
      } else {
        ctaText = "Buka Penyedia";
      }

      return `
        <div class="p-3.5 rounded-2xl bg-skypale/70 border border-skysoft/80 flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-xs font-bold text-slate-900">${safeName}</span>
              <span class="px-2 py-0.5 rounded-full bg-skysoft/70 text-[10px] font-bold text-slate-800">${safeCat}</span>
            </div>
            <p class="text-[11px] text-slate-600 mt-0.5">${safeDesc}</p>
            <div class="text-[10px] text-slate-500 mt-1">${safeTime}${safeTime && safeReward ? " • " : ""}${safeReward}</div>
          </div>
          <button
            type="button"
            data-provider-id="${safeId}"
            ${isDone && prov.mode === "internal_featured" ? "disabled" : ""}
            class="provider-launch-btn px-3 py-2 rounded-xl text-[11px] font-bold border shrink-0 transition ${
              isDone && prov.mode === "internal_featured"
                ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                : "bg-skysoft hover:bg-[#99CCE0] text-slate-900 border-skydeep/20"
            }"
          >
            ${ctaText}
          </button>
        </div>
      `;
    })
    .join("");

  listEl.querySelectorAll(".provider-launch-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const prov = activeProviders.find((p) => p.id === btn.dataset.providerId);
      if (!prov) return;

      if (prov.mode === "internal_featured") {
        document.getElementById("btnStartSurvey")?.click();
        return;
      }

      if (prov.mode === "internal_profile") {
        window.switchDashboardTab?.("game");
        toggleProfileSurveyCard(true);
        return;
      }

      const launchUrl = buildProviderLaunchUrl(prov, currentUser);
      if (!launchUrl) {
        showDashAlert(`URL penyedia ${prov.name} belum dikonfigurasi di js/config.js.`, "info");
        return;
      }
      window.open(launchUrl, "_blank", "noopener,noreferrer");
    });
  });
}

function renderMissionsList() {
  const container = document.getElementById("missionsList");
  if (!container) return;

  if (!DEFAULT_MISSIONS.length) {
    container.innerHTML = `<p class="text-xs text-slate-500">Belum ada misi tersedia saat ini.</p>`;
    return;
  }

  container.innerHTML = DEFAULT_MISSIONS.map((mission) => {
    const isDone = completedMissionIds.has(mission.id);
    const isProfileMission = mission.id === "mission-profile";
    const safeId = escapeHtml(mission.id);
    const safeTitle = escapeHtml(mission.title);
    const safeDesc = escapeHtml(mission.desc);

    return `
      <div class="p-4 rounded-2xl bg-skypale/70 border border-skysoft/80 space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="text-sm font-bold text-slate-900">${safeTitle}</div>
            <p class="text-xs text-slate-600 mt-0.5">${safeDesc}</p>
          </div>
          <span class="px-2.5 py-1 rounded-full bg-skysoft text-slate-900 text-xs font-bold whitespace-nowrap">
            +${formatRupiah(mission.reward)}
          </span>
        </div>
        <button
          type="button"
          data-mission-id="${safeId}"
          ${isDone && !isProfileMission ? "disabled" : ""}
          class="claim-mission-btn w-full py-2.5 rounded-xl text-xs font-bold border transition ${
            isDone
              ? "bg-emerald-100 text-emerald-800 border-emerald-300"
              : "bg-skysoft hover:bg-[#99CCE0] text-slate-900 border-skydeep/20"
          }"
        >
          ${
            isProfileMission
              ? (isDone ? "Sudah Diklaim (Edit Data Profil)" : "Isi Survei Profil & Klaim")
              : (isDone ? "Sudah Diklaim" : "Selesaikan & Klaim Hadiah")
          }
        </button>
      </div>
    `;
  }).join("");

  container.querySelectorAll(".claim-mission-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const missionId = btn.dataset.missionId;
      if (missionId === "mission-profile") {
        toggleProfileSurveyCard(true);
        return;
      }

      const mission = DEFAULT_MISSIONS.find((m) => m.id === missionId);
      if (!mission || !currentUser?.uid) return;

      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = "Memproses...";

      try {
        const res = await claimMissionReward(currentUser.uid, mission);
        if (res.alreadyClaimed) {
          completedMissionIds.add(mission.id);
          renderMissionsList();
          renderProviderHub();
          syncDailyBonusUI();
          syncEngagementWidgets();
          showDashAlert("Misi ini sudah pernah diklaim sebelumnya.", "info");
          return;
        }

        if (!isFirebaseConfigured || res.historyError) {
          pushLocalHistoryFallback(res.historyItem);
        }
        completedMissionIds.add(mission.id);
        applyLocalRewardIfOffline(res.reward);
        renderMissionsList();
        renderProviderHub();
        syncDailyBonusUI();
        syncEngagementWidgets();
        showDashAlert(`Misi selesai! Bonus ${formatRupiah(res.reward)} masuk ke saldo.`, "success");
      } catch (err) {
        btn.disabled = false;
        btn.textContent = origText;
        showDashAlert(`Gagal klaim misi: ${err?.code || err?.message}`, "error");
      }
    });
  });
}

async function refreshMissionsState(uid) {
  if (!uid) return;
  try {
    completedMissionIds = await getCompletedMissionIds(uid);
  } catch (err) {
    console.warn("[Dashboard] Gagal memuat misi selesai:", err);
  }
  syncSurveyButtonState();
  renderMissionsList();
  renderProviderHub();
  syncDailyBonusUI();
  syncEngagementWidgets();
}

function updateUserUI(userData) {
  currentUser = { ...(currentUser || {}), ...userData };

  const saldo = Number(currentUser.saldo ?? currentUser.poin ?? 0);
  const poin = Number(currentUser.poin ?? saldo);
  const totalWd = Number(currentUser.total_wd ?? 0);
  const refCount = Number(currentUser.referral_count ?? currentUser.teman_bergabung ?? 0);
  const refBonus = Number(currentUser.referral_bonus ?? 0);
  const pct = Math.min(100, Math.round((saldo / TARGET_WD) * 100));

  const greet = document.getElementById("userGreeting");
  if (greet) greet.textContent = `Halo, ${currentUser.nama || currentUser.email || "Member"}`;

  const saldoText = document.getElementById("saldoText");
  if (saldoText) saldoText.textContent = formatRupiah(saldo);

  const gameSaldoText = document.getElementById("gameSaldoText");
  if (gameSaldoText) gameSaldoText.textContent = formatRupiah(saldo);

  const poinSub = document.getElementById("poinSubText");
  if (poinSub) poinSub.textContent = `Poin: ${poin.toLocaleString("id-ID")} • Total WD: ${formatRupiah(totalWd)}`;

  const bar = document.getElementById("homeProgressBar");
  if (bar) bar.style.width = `${pct}%`;

  const lbl = document.getElementById("homeProgressLabel");
  if (lbl) lbl.textContent = `${pct}% menuju penarikan`;

  const refBonusEl = document.getElementById("refBonusText");
  if (refBonusEl) refBonusEl.textContent = formatRupiah(refBonus);

  const refCountEl = document.getElementById("refCountText");
  if (refCountEl) refCountEl.textContent = `${refCount} teman`;

  const refCode = document.getElementById("referralCodeBox");
  if (refCode) {
    const cleanUid = String(currentUser.uid || "MEMBER").replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
    refCode.textContent = currentUser.referral_code || `SP-${cleanUid}`;
  }

  syncDailyBonusUI();
  syncEngagementWidgets();
}

renderRewardLabels();
renderProviderHub();
syncEngagementWidgets();

document.getElementById("btnLogout")?.addEventListener("click", () => {
  if (typeof unsubscribeUser === "function") {
    unsubscribeUser();
    unsubscribeUser = null;
  }
  if (typeof unsubscribeHistory === "function") {
    unsubscribeHistory();
    unsubscribeHistory = null;
  }
  if (typeof unsubscribeReferrals === "function") {
    unsubscribeReferrals();
    unsubscribeReferrals = null;
  }
  logoutUser();
});

document.getElementById("btnCopyReferral")?.addEventListener("click", async () => {
  const code = document.getElementById("referralCodeBox")?.textContent?.trim() || "";
  await shareReferralInvite(code, (msg, type) => showDashAlert(msg, type));
});

document.getElementById("btnApplyReferral")?.addEventListener("click", async () => {
  const input = document.getElementById("inputReferralCode");
  const rawCode = input ? input.value.trim() : "";
  if (!rawCode) {
    showReferralMsg("Masukkan kode referral teman terlebih dahulu.", "error");
    return;
  }

  if (!currentUser?.uid) {
    showReferralMsg("Sesi pengguna belum siap.", "error");
    return;
  }

  const btn = document.getElementById("btnApplyReferral");
  if (btn) btn.disabled = true;

  try {
    const res = await applyReferralCode(currentUser.uid, rawCode);
    if (res.applied) {
      if (input) input.value = "";
      showReferralMsg("Kode berhasil terhubung! Temanmu akan mendapat 10% bonus saat penarikanmu disetujui admin.", "success");
      showDashAlert("Kode referral berhasil dipakai!", "success");
    } else {
      showReferralMsg(res.reason || "Kode referral tidak dapat digunakan.", "error");
    }
  } catch (err) {
    showReferralMsg(`Gagal memakai kode: ${err?.code || err?.message}`, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById("btnStartSurvey")?.addEventListener("click", async () => {
  if (!currentUser?.uid) return;
  const btn = document.getElementById("btnStartSurvey");
  if (btn) btn.disabled = true;

  try {
    const res = await claimMissionReward(currentUser.uid, SURVEY_CONFIG.featuredSurvey);
    completedMissionIds.add(SURVEY_CONFIG.featuredSurvey.id);
    if (res.alreadyClaimed) {
      syncSurveyButtonState();
      renderProviderHub();
      syncDailyBonusUI();
      syncEngagementWidgets();
      showDashAlert("Survei unggulan ini sudah kamu klaim sebelumnya.", "info");
      return;
    }

    if (!isFirebaseConfigured || res.historyError) {
      pushLocalHistoryFallback(res.historyItem);
    }
    if (res.historyError) {
      showDashAlert(
        `Survei selesai (${formatRupiah(res.reward)}), tapi riwayat gagal tersimpan: ${res.historyError?.code || res.historyError?.message}`,
        "error"
      );
    } else {
      showDashAlert(`Survei selesai! Kamu mendapat ${formatRupiah(res.reward)} dan bonus harian terbuka.`, "success");
    }

    applyLocalRewardIfOffline(res.reward);
    syncSurveyButtonState();
    renderProviderHub();
    syncDailyBonusUI();
    syncEngagementWidgets();
  } catch (err) {
    syncSurveyButtonState();
    showDashAlert(`Gagal menyelesaikan survei: ${err?.code || err?.message}`, "error");
  }
});

document.getElementById("btnClaimDaily")?.addEventListener("click", async () => {
  if (!currentUser?.uid) return;
  const btn = document.getElementById("btnClaimDaily");
  const statusEl = document.getElementById("dailyBonusStatus");
  if (btn) btn.disabled = true;

  try {
    const res = await claimDailyBonus(currentUser.uid, completedMissionIds);

    if (res.surveyRequired) {
      syncDailyBonusUI();
      showDashAlert("Selesaikan minimal 1 survei dulu sebelum klaim bonus harian.", "info");
      return;
    }

    if (res.reward <= 0 && res.remainingMs > 0) {
      const waitText = formatRemainingTime(res.remainingMs);
      if (statusEl) {
        statusEl.textContent = `Bonus harian sudah diklaim. Klaim lagi dalam ${waitText}.`;
      }
      if (btn) btn.disabled = false;
      showDashAlert(`Bonus harian bisa diklaim lagi dalam ${waitText}.`, "info");
      return;
    }

    if (!isFirebaseConfigured || res.historyError) {
      pushLocalHistoryFallback(res.historyItem);
    }

    if (!isFirebaseConfigured) {
      const safeAmount = Math.max(0, Number(res.reward) || 0);
      const nextSaldo = Number(currentUser?.saldo ?? currentUser?.poin ?? 0) + safeAmount;
      const nextPoin = Number(currentUser?.poin ?? nextSaldo) + safeAmount;
      updateUserUI({ saldo: nextSaldo, poin: nextPoin, daily_streak: res.nextStreak });
      renderWithdrawProgress(nextSaldo);
      withdrawController?.syncUser({ saldo: nextSaldo, poin: nextPoin });
    } else if (res.nextStreak) {
      currentUser = { ...(currentUser || {}), daily_streak: res.nextStreak };
      syncDailyBonusUI();
      syncEngagementWidgets();
    }

    if (res.historyError) {
      showDashAlert(
        `Bonus harian ${formatRupiah(res.reward)} masuk, tapi riwayat gagal tersimpan: ${res.historyError?.code || res.historyError?.message}`,
        "error"
      );
    } else {
      showDashAlert(`Bonus harian ${formatRupiah(res.reward)} berhasil diklaim!`, "success");
    }
  } catch (err) {
    syncDailyBonusUI();
    showDashAlert(`Gagal klaim bonus harian: ${err?.code || err?.message}`, "error");
  }
});

document.getElementById("btnExploreGame")?.addEventListener("click", async () => {
  if (!currentUser?.uid) return;
  await refreshMissionsState(currentUser.uid);
  showDashAlert("Daftar misi diperbarui.", "info");
});

const sessionGuardTimer = setTimeout(() => {
  if (sessionResolved) return;
  const greet = document.getElementById("userGreeting");
  if (greet && greet.textContent.includes("Memuat akun")) {
    greet.textContent = "Sesi tidak terdeteksi";
  }
  showDashAlert(
    "Sesi akun belum terbaca dalam 4 detik. Mengalihkan ke halaman masuk...",
    "info"
  );
  setTimeout(() => {
    if (!sessionResolved) {
      window.location.href = "./index.html";
    }
  }, 1500);
}, 4000);

watchSession((userData) => {
  sessionResolved = true;
  clearTimeout(sessionGuardTimer);

  if (!isFirebaseConfigured) {
    showDashAlert("Tampilan & alur berjalan di mode awal. Hubungkan Firebase di js/firebaseConfig.js untuk menyimpan data asli.", "info");
  }

  liveReferralMembers = [];

  const normalized = {
    ...userData,
    referral_code: userData.referral_code || getReferralCode(userData.uid || "")
  };

  updateUserUI(normalized);
  refreshMissionsState(normalized.uid);

  if (typeof unsubscribeUser === "function") {
    unsubscribeUser();
  }
  if (typeof unsubscribeHistory === "function") {
    unsubscribeHistory();
  }
  if (typeof unsubscribeReferrals === "function") {
    unsubscribeReferrals();
  }

  if (normalized.uid && isFirebaseConfigured) {
    unsubscribeUser = subscribeUserRealtime(normalized.uid, (liveData) => {
      updateUserUI(liveData);
      withdrawController?.syncUser(liveData);
    });

    unsubscribeHistory = subscribePointHistory(
      normalized.uid,
      (rows) => {
        localPointHistory = rows;
        renderPointHistory(rows);
      },
      (histErr) => {
        showDashAlert(
          `Gagal memuat riwayat poin: ${histErr?.code || histErr?.message}. Cek Firestore Rules untuk point_history.`,
          "error"
        );
      }
    );

    unsubscribeReferrals = subscribeReferralMembers(
      normalized.uid,
      (refRows) => {
        liveReferralMembers = refRows;
        syncEngagementWidgets();
      },
      () => {
        liveReferralMembers = [];
        syncEngagementWidgets();
      }
    );
  }

  withdrawController = initWithdrawSection(
    normalized,
    (updatedUser) => updateUserUI(updatedUser),
    (msg, type) => showDashAlert(msg, type)
  );
});
