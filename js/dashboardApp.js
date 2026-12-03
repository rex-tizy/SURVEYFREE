import { watchSession, logoutUser } from "./auth.js";
import { initWithdrawSection, formatRupiah } from "./withdraw.js";
import { isFirebaseConfigured } from "./firebaseConfig.js";
import {
  subscribeUserRealtime,
  applyReferralCode,
  getReferralCode
} from "./features.js";

const TARGET_WD = 100000;
let currentUser = null;
let unsubscribeUser = null;
let withdrawController = null;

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
}

document.getElementById("btnLogout")?.addEventListener("click", () => {
  if (typeof unsubscribeUser === "function") {
    unsubscribeUser();
    unsubscribeUser = null;
  }
  logoutUser();
});

document.getElementById("btnCopyReferral")?.addEventListener("click", async () => {
  const code = document.getElementById("referralCodeBox")?.textContent?.trim() || "";
  try {
    await navigator.clipboard.writeText(code);
    showDashAlert(`Kode undangan ${code} disalin.`, "success");
  } catch {
    showDashAlert(`Kode undangan kamu: ${code}`, "info");
  }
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
      showReferralMsg("Kode berhasil terhubung! Kamu akan memberi bonus 10% ke teman saat menarik dana.", "success");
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

document.getElementById("btnStartSurvey")?.addEventListener("click", () => {
  showDashAlert("Fitur survei akan dihubungkan setelah integrasi database aktif.", "info");
});

document.getElementById("btnExploreGame")?.addEventListener("click", () => {
  showDashAlert("Daftar game & misi akan dihubungkan pada tahap berikutnya.", "info");
});

watchSession((userData) => {
  if (!isFirebaseConfigured) {
    showDashAlert("Tampilan & alur berjalan di mode awal Vercel. Hubungkan Firebase di js/firebaseConfig.js untuk menyimpan data asli.", "info");
  }

  const normalized = {
    ...userData,
    referral_code: userData.referral_code || getReferralCode(userData.uid || "")
  };

  updateUserUI(normalized);

  if (typeof unsubscribeUser === "function") {
    unsubscribeUser();
  }
  if (normalized.uid && isFirebaseConfigured) {
    unsubscribeUser = subscribeUserRealtime(normalized.uid, (liveData) => {
      updateUserUI(liveData);
      withdrawController?.syncUser(liveData);
    });
  }

  withdrawController = initWithdrawSection(
    normalized,
    (updatedUser) => updateUserUI(updatedUser),
    (msg, type) => showDashAlert(msg, type)
  );
});
