import { escapeHtml } from "./features.js";

export function buildReferralShareText(code = "SP-MEMBER", appName = "SurveyPoin") {
  const cleanCode = String(code || "SP-MEMBER").trim().toUpperCase();
  return `Yuk gabung di ${appName}! Kumpulin poin dari survei & misi, lalu tarik saldo mulai Rp100.000. Pakai kode referral gua: ${cleanCode}`;
}

export async function shareReferralInvite(code, onNotify) {
  const text = buildReferralShareText(code);

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        title: "Undangan SurveyPoin",
        text
      });
      if (typeof onNotify === "function") {
        onNotify("Undangan referral berhasil dibagikan!", "success");
      }
      return true;
    } catch (err) {
      if (err?.name === "AbortError") {
        return false;
      }
    }
  }

  try {
    await navigator.clipboard.writeText(text);
    if (typeof onNotify === "function") {
      onNotify("Pesan undangan & kode referral disalin. Tinggal paste ke WA/sosmed!", "success");
    }
    return true;
  } catch {
    if (typeof onNotify === "function") {
      onNotify(text, "info");
    }
    return false;
  }
}

export function computeWeeklyMilestone(completedMissionIds = new Set(), user = {}) {
  const completedCount = completedMissionIds ? completedMissionIds.size : 0;
  const refCount = Number(user?.referral_count ?? user?.teman_bergabung ?? 0);
  const streak = Number(user?.daily_streak || 0);

  const score = Math.min(3, completedCount + Math.min(1, refCount + (streak > 0 ? 1 : 0)));
  const pct = Math.min(100, Math.round((score / 3) * 100));

  let statusLabel = "Ayo mulai 1 survei untuk menyalakan progres mingguanmu.";
  if (score === 1) {
    statusLabel = "Bagus! Selesaikan 1 misi/survei lagi untuk mempercepat target mingguan.";
  } else if (score === 2) {
    statusLabel = "Hampir tuntas! Tinggal 1 langkah lagi untuk target mingguan penuh.";
  } else if (score >= 3) {
    statusLabel = "Target mingguan tercapai! Pertahankan ritme harianmu menuju WD Rp100.000.";
  }

  return {
    score,
    maxScore: 3,
    pct,
    statusLabel
  };
}

export function buildCommunityHighlightRows(
  currentUser = {},
  formatRupiahFn = (v) => `Rp${v}`,
  referralMembers = []
) {
  const hasUid = Boolean(currentUser?.uid || currentUser?.email || currentUser?.nama);
  if (!hasUid) return [];

  const mySaldo = Number(currentUser?.saldo ?? currentUser?.poin ?? 0);
  const rawName = String(currentUser?.nama || currentUser?.email || "Kamu").trim() || "Kamu";
  const firstWord = rawName.split(/\s+/)[0].slice(0, 14);

  const rows = [
    {
      label: `${firstWord} (Kamu)`,
      badge: "Akunmu",
      points: mySaldo,
      isSelf: true
    }
  ];

  if (Array.isArray(referralMembers) && referralMembers.length > 0) {
    referralMembers.forEach((member) => {
      const mName = String(member?.nama || member?.name || member?.label || "Anggota Referral").trim();
      const mPoints = Number(member?.saldo ?? member?.poin ?? member?.points ?? 0);
      const mBadge = String(member?.badge || "Referral Kamu").trim();
      rows.push({
        label: mName,
        badge: mBadge,
        points: mPoints,
        isSelf: false
      });
    });
  }

  rows.sort((a, b) => b.points - a.points);

  return rows.map((row, idx) => ({
    rank: idx + 1,
    label: escapeHtml(row.label),
    badge: escapeHtml(row.badge),
    formattedPoints: formatRupiahFn(row.points),
    isSelf: row.isSelf
  }));
}

export function renderCommunityLeaderboard(rows = []) {
  const el = document.getElementById("communityBoardList");
  if (!el) return;

  if (!rows.length) {
    el.innerHTML = `<p class="text-xs text-slate-500">Belum ada aktivitas komunitas. Bagikan kode referralmu agar daftar ini terisi.</p>`;
    return;
  }

  el.innerHTML = rows
    .map((r) => {
      const cardStyle = r.isSelf
        ? "bg-skysoft/45 border-skydeep/40"
        : "bg-skypale/70 border-skysoft/70";
      return `
        <div class="p-3 rounded-2xl border ${cardStyle} flex items-center justify-between gap-2.5">
          <div class="flex items-center gap-2.5 min-w-0">
            <span class="w-6 h-6 rounded-full bg-white border border-skysoft flex items-center justify-center text-[11px] font-extrabold text-slate-900 shrink-0">
              #${r.rank}
            </span>
            <div class="min-w-0">
              <div class="text-xs font-bold text-slate-900 truncate">${r.label}</div>
              <div class="text-[10px] text-slate-500">${r.badge}</div>
            </div>
          </div>
          <span class="text-xs font-extrabold text-slate-900 shrink-0">${r.formattedPoints}</span>
        </div>
      `;
    })
    .join("");
}
