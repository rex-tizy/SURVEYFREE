import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  updateProfile
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { auth, db } from "./firebaseConfig.js";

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

export function buildFallbackProfile(user, displayName = "") {
  return {
    uid: user?.uid || "",
    email: user?.email || "",
    displayName:
      displayName ||
      user?.displayName ||
      (user?.email ? user.email.split("@")[0] : "Pengguna"),
    role: "user",
    points: 0,
    balance: 0,
    totalWithdrawn: 0,
    dailyStreak: 0,
    lastDailyClaimDate: "",
    referralCode: generateReferralCode(user?.uid || ""),
    referredBy: "",
    profileSurvey: null
  };
}

export async function ensureUserProfileDoc(user, options = {}) {
  if (!user || !user.uid) return null;

  const fallback = buildFallbackProfile(user, options.displayName || "");
  const userRef = doc(db, "users", user.uid);

  try {
    const snap = await getDoc(userRef);
    const referrerUid = options.referralCode
      ? await findReferrerUidByCode(options.referralCode)
      : "";

    if (snap.exists()) {
      const existing = snap.data() || {};
      const merged = { id: snap.id, ...fallback, ...existing };

      if (referrerUid && referrerUid !== user.uid && !existing.referredBy) {
        await updateDoc(userRef, {
          referredBy: referrerUid,
          updatedAt: serverTimestamp()
        }).catch(() => {});
        merged.referredBy = referrerUid;
      }

      return merged;
    }

    const newProfile = {
      ...fallback,
      referredBy: referrerUid && referrerUid !== user.uid ? referrerUid : "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };

    await setDoc(userRef, newProfile, { merge: true });
    return { id: user.uid, ...newProfile };
  } catch (err) {
    console.warn("ensureUserProfileDoc warning:", err?.message || err);
    return { id: user.uid, ...fallback };
  }
}

export async function registerUser({ email, password, displayName = "", referralCode = "" }) {
  const cleanEmail = String(email || "").trim();
  const cleanPassword = String(password || "");
  const cleanName = String(displayName || "").trim();

  if (!cleanEmail || cleanPassword.length < 6) {
    return {
      ok: false,
      message: "Email wajib diisi dan password minimal 6 karakter."
    };
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, cleanPassword);
    if (cleanName) {
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
    }

    const profile = await ensureUserProfileDoc(cred.user, {
      displayName: cleanName,
      referralCode
    });

    return {
      ok: true,
      user: cred.user,
      profile,
      message: "Akun berhasil dibuat."
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || "Gagal membuat akun baru."
    };
  }
}

export async function loginUser({ email, password, referralCode = "" }) {
  const cleanEmail = String(email || "").trim();
  const cleanPassword = String(password || "");

  if (!cleanEmail || !cleanPassword) {
    return {
      ok: false,
      message: "Email dan password wajib diisi."
    };
  }

  try {
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, cleanPassword);
    const profile = await ensureUserProfileDoc(cred.user, { referralCode });

    return {
      ok: true,
      user: cred.user,
      profile,
      message: "Berhasil masuk."
    };
  } catch (err) {
    return {
      ok: false,
      message: err?.message || "Email atau password salah."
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

export function redirectToDashboard(dashboardPath = "./dashboard.html") {
  if (typeof window !== "undefined") {
    window.location.replace(dashboardPath);
  }
}

export function subscribeAuthState(callback) {
  return onAuthStateChanged(auth, async (user) => {
    if (!user) {
      callback(null, null);
      return;
    }

    const fallback = buildFallbackProfile(user);
    callback(user, fallback);

    const synced = await ensureUserProfileDoc(user);
    if (synced) {
      callback(user, synced);
    }
  });
}

function initAuthPage() {
  if (typeof document === "undefined") return;

  const loginForm = document.getElementById("loginForm");
  const registerForm = document.getElementById("registerForm");
  const alertBox = document.getElementById("alertBox");

  if (!loginForm && !registerForm) return;

  const showAlert = (msg, isError = false) => {
    if (!alertBox) return;
    alertBox.textContent = msg;
    alertBox.className = isError
      ? "mb-4 p-3 rounded-xl text-xs font-medium bg-rose-50 text-rose-700 border border-rose-200"
      : "mb-4 p-3 rounded-xl text-xs font-medium bg-skysoft/50 text-slate-900 border border-skysoft";
    alertBox.classList.remove("hidden");
  };

  let isSubmitting = false;

  onAuthStateChanged(auth, async (user) => {
    if (user && !isSubmitting) {
      await ensureUserProfileDoc(user);
      redirectToDashboard("./dashboard.html");
    }
  });

  if (loginForm) {
    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      isSubmitting = true;

      const email = document.getElementById("loginEmail")?.value || "";
      const password = document.getElementById("loginPassword")?.value || "";
      const referralCode = document.getElementById("loginReferral")?.value || "";
      const btn = loginForm.querySelector("button[type='submit']");

      if (btn) btn.disabled = true;
      showAlert("Sedang masuk ke akun...", false);

      const res = await loginUser({ email, password, referralCode });
      if (res.ok) {
        showAlert("Login berhasil, membuka dashboard...", false);
        redirectToDashboard("./dashboard.html");
        return;
      }

      isSubmitting = false;
      if (btn) btn.disabled = false;
      showAlert(res.message || "Gagal login.", true);
    });
  }

  if (registerForm) {
    registerForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      isSubmitting = true;

      const displayName = document.getElementById("regName")?.value || "";
      const email = document.getElementById("regEmail")?.value || "";
      const password = document.getElementById("regPassword")?.value || "";
      const referralCode =
        document.getElementById("regReferral")?.value ||
        document.getElementById("loginReferral")?.value ||
        "";
      const btn = registerForm.querySelector("button[type='submit']");

      if (btn) btn.disabled = true;
      showAlert("Sedang membuat akun baru...", false);

      const res = await registerUser({ email, password, displayName, referralCode });
      if (res.ok) {
        showAlert("Akun berhasil dibuat, membuka dashboard...", false);
        redirectToDashboard("./dashboard.html");
        return;
      }

      isSubmitting = false;
      if (btn) btn.disabled = false;
      showAlert(res.message || "Gagal membuat akun.", true);
    });
  }
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAuthPage);
  } else {
    initAuthPage();
  }
}
