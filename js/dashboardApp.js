import { watchSession, logoutUser } from "./auth.js";
import { initWithdrawSection, formatRupiah } from "./withdraw.js";
import { isFirebaseConfigured } from "./firebaseConfig.js";

const TARGET_WD = 100000;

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

function updateUserUI(userData) {
  const saldo = Number(userData.saldo ?? userData.poin ?? 0);
  const poin = Number(userData.poin ?? saldo);
  const totalWd = Number(userData.total_wd ?? 0);
  const pct = Math.min(100, Math.round((saldo / TARGET_WD) * 100));

  const greet = document.getElementById("userGreeting");
  if (greet) greet.textContent = `Halo, ${userData.nama || userData.email || "Member"}`;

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

  const refCode = document.getElementById("referralCodeBox");
  if (refCode) {
    const cleanUid = String(userData.uid || "MEMBER").replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
    refCode.textContent = `SP-${cleanUid}`;
  }
}

document.getElementById("btnLogout")?.addEventListener("click", () => {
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
  updateUserUI(userData);
  initWithdrawSection(
    userData,
    (updatedUser) => updateUserUI(updatedUser),
    (msg, type) => showDashAlert(msg, type)
  );
});
