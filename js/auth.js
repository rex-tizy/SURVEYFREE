import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { auth, db } from "./firebaseConfig.js";

function mapAuthError(err, fallback) {
  const code = err?.code || "";
  const map = {
    "auth/invalid-email": "Format email tidak valid.",
    "auth/user-not-found": "Email belum terdaftar.",
    "auth/wrong-password": "Password salah.",
    "auth/invalid-credential": "Email atau password salah.",
    "auth/email-already-in-use": "Email ini sudah terdaftar. Silakan login.",
    "auth/weak-password": "Password terlalu lemah (minimal 6 karakter).",
    "auth/too-many-requests": "Terlalu banyak percobaan. Tunggu beberapa saat lalu coba lagi.",
    "auth/network-request-failed": "Koneksi internet bermasalah. Periksa jaringan kamu."
  };
  return map[code] || err?.message || fallback;
}

function generateReferralCode(uid = "") {
  const cleanSeed = String(uid || "").replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 4);
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `SP-${cleanSeed || "USER"}${rand}`;
}

async function findReferrerUidByCode(code) {
  const cleanCode = String(code || "").trim().toUpperCase();
  if (!cleanCode) return "";

  try {
    const q = query(collection(db, "users"), where("referralCode", "==", cleanCode));
    const snap = await getDocs(q);
    if (snap.empty) return "";
    return snap.docs[0].id;
  } catch {
    return "";
  }
}

export async function ensureUserProfileDoc(user, options = {}) {
  if (!user || !user.uid) return null;

  const userRef = doc(db, "users", user.uid);
  const snap = await getDoc(userRef);

  if (snap.exists()) {
    const existing = snap.data() || {};
    if (!existing.referralCode) {
      const code = generateReferralCode(user.uid);
      await setDoc(userRef, { referralCode: code, updatedAt: serverTimestamp() }, { merge: true });
      return { id: snap.id, ...existing, referralCode: code };
    }
    return { id: snap.id, ...existing };
  }

  let referrerUid = options.referralCode
    ? await findReferrerUidByCode(options.referralCode)
    : "";

  if (referrerUid === user.uid) {
    referrerUid = "";
  }

  const newProfile = {
    uid: user.uid,
    email: user.email || "",
    displayName: options.displayName || user.displayName || (user.email ? user.email.split("@")[0] : "Pengguna"),
    role: "user",
    points: 0,
    balance: 0,
    totalWithdrawn: 0,
    surveysCompleted: 0,
    dailyStreak: 0,
    lastDailyClaimDate: "",
    referralCode: generateReferralCode(user.uid),
    referredBy: referrerUid || "",
    profileSurveyCompleted: false,
    profileSurvey: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  await setDoc(userRef, newProfile, { merge: true });
  return { id: user.uid, ...newProfile };
}

export async function registerUser({ email, password, displayName = "", referralCode = "" }) {
  const cleanEmail = String(email || "").trim();
  const cleanPassword = String(password || "");
  const cleanName = String(displayName || "").trim();

  if (!cleanEmail || cleanPassword.length < 6) {
    return {
      ok: false,
      message: "Email wajib diisi dan kata sandi minimal 6 karakter."
    };
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPassword);
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName });
    }

    const profile = await ensureUserProfileDoc(cred.user, {
      displayName: cleanName,
      referralCode
    });

    return {
      ok: true,
      user: cred.user,
      profile,
      message: "Pendaftaran akun berhasil."
    };
  } catch (err) {
    return {
      ok: false,
      message: mapAuthError(err, "Gagal mendaftarkan akun.")
    };
  }
}

export async function loginUser({ email, password }) {
  const cleanEmail = String(email || "").trim();
  const cleanPassword = String(password || "");

  if (!cleanEmail || !cleanPassword) {
    return {
      ok: false,
      message: "Email dan kata sandi wajib diisi."
    };
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);
    const profile = await ensureUserProfileDoc(cred.user);

    return {
      ok: true,
      user: cred.user,
      profile,
      message: "Berhasil masuk."
    };
  } catch (err) {
    return {
      ok: false,
      message: mapAuthError(err, "Gagal masuk ke akun.")
    };
  }
}

export async function logoutUser() {
  try {
    await signOut(auth);
    return { ok: true, message: "Berhasil keluar dari akun." };
  } catch (err) {
    return { ok: false, message: err?.message || "Gagal keluar dari akun." };
  }
}

export function subscribeAuthState(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      callback(null, null);
      return;
    }
    try {
      const profile = await ensureUserProfileDoc(user);
      callback(user, profile, null);
    } catch (err) {
      callback(user, null, err);
    }
  });
}

function showAuthAlert(message, isError = true) {
  const box = document.getElementById("alertBox");
  if (!box) return;
  box.textContent = message;
  box.className = isError
    ? "mb-4 p-3 rounded-xl text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200"
    : "mb-4 p-3 rounded-xl text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200";
}

function initAuthPage() {
  const loginForm = document.getElementById("loginForm");
  const registerForm = document.getElementById("registerForm");
  if (!loginForm && !registerForm) return;

  // Auto-isi kode referral jika membuka link ?ref=KODE
  const params = new URLSearchParams(window.location.search);
  const urlRef = params.get("ref");
  const regReferralInput = document.getElementById("regReferral");
  if (urlRef && regReferralInput) {
    regReferralInput.value = urlRef.trim().toUpperCase();
    document.getElementById("tabRegister")?.click();
  }

  let isSubmitting = false;

  subscribeAuthState((user) => {
    if (user && !isSubmitting) {
      window.location.replace("./dashboard.html");
    }
  });

  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const email = document.getElementById("loginEmail")?.value || "";
      const password = document.getElementById("loginPassword")?.value || "";
      const submitBtn = loginForm.querySelector("button[type='submit']");

      isSubmitting = true;
      if (submitBtn) submitBtn.disabled = true;

      const res = await loginUser({ email, password });
      if (res.ok) {
        showAuthAlert("Berhasil masuk! Mengalihkan ke dashboard...", false);
        window.location.replace("./dashboard.html");
        return;
      }

      isSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
      showAuthAlert(res.message, true);
    });
  }

  if (registerForm) {
    registerForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const displayName = document.getElementById("regName")?.value || "";
      const email = document.getElementById("regEmail")?.value || "";
      const password = document.getElementById("regPassword")?.value || "";
      const referralCode = document.getElementById("regReferral")?.value || "";
      const submitBtn = registerForm.querySelector("button[type='submit']");

      isSubmitting = true;
      if (submitBtn) submitBtn.disabled = true;

      const res = await registerUser({ email, password, displayName, referralCode });
      if (res.ok) {
        showAuthAlert("Akun berhasil dibuat! Mengalihkan ke dashboard...", false);
        window.location.replace("./dashboard.html");
        return;
      }

      isSubmitting = false;
      if (submitBtn) submitBtn.disabled = false;
      showAuthAlert(res.message, true);
    });
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", initAuthPage);
}
