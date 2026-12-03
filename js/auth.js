import { auth, db, isFirebaseConfigured } from "./firebaseConfig.js";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { applyReferralCode, getReferralCode } from "./features.js";

const DEMO_SESSION_KEY = "surveypoin_demo_user";

function showAuthAlert(message, type = "info") {
  const box = document.getElementById("alertBox");
  if (!box) return;

  const styles = {
    error: "bg-rose-100 text-rose-800 border border-rose-300",
    success: "bg-emerald-100 text-emerald-800 border border-emerald-300",
    info: "bg-skypale text-slate-800 border border-skysoft"
  };

  box.className = `mb-4 p-3 rounded-xl text-xs font-medium ${styles[type] || styles.info}`;
  box.textContent = message;
  box.classList.remove("hidden");
}

function getDemoUser() {
  try {
    return JSON.parse(localStorage.getItem(DEMO_SESSION_KEY) || "null");
  } catch {
    return null;
  }
}

function setDemoUser(userData) {
  if (!userData) {
    localStorage.removeItem(DEMO_SESSION_KEY);
  } else {
    localStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(userData));
  }
}

function normalizeUserData(rawData, fallbackUser) {
  const base = {
    uid: fallbackUser?.uid || "",
    nama: fallbackUser?.displayName || fallbackUser?.nama || "Member",
    email: fallbackUser?.email || "",
    poin: 0,
    saldo: 0,
    total_wd: 0,
    referral_code: getReferralCode(fallbackUser?.uid || ""),
    status_akun: "aktif"
  };

  const merged = rawData ? { ...base, ...rawData } : base;
  merged.uid = rawData?.uid || fallbackUser?.uid || merged.uid || "";
  merged.referral_code = merged.referral_code || getReferralCode(merged.uid);
  return merged;
}

const registerForm = document.getElementById("registerForm");
if (registerForm) {
  if (!isFirebaseConfigured) {
    showAuthAlert(
      "Mode awal Vercel aktif (Firebase belum dikonfigurasi). Kamu bisa tes masuk atau daftar dulu.",
      "info"
    );
  }

  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const nama = document.getElementById("regName").value.trim();
    const email = document.getElementById("regEmail").value.trim();
    const password = document.getElementById("regPassword").value;

    if (!isFirebaseConfigured) {
      const demoUid = "demo-" + Date.now();
      setDemoUser({
        uid: demoUid,
        nama,
        email,
        poin: 0,
        saldo: 0,
        total_wd: 0,
        referral_code: getReferralCode(demoUid),
        status_akun: "aktif"
      });
      window.location.href = "./dashboard.html";
      return;
    }

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: nama });
      setDemoUser(null);

      await setDoc(doc(db, "users", cred.user.uid), {
        uid: cred.user.uid,
        nama,
        email,
        poin: 0,
        saldo: 0,
        total_wd: 0,
        referral_code: getReferralCode(cred.user.uid),
        status_akun: "aktif",
        created_at: serverTimestamp()
      });

      showAuthAlert("Akun berhasil dibuat! Mengalihkan...", "success");
      window.location.href = "./dashboard.html";
    } catch (err) {
      showAuthAlert(`Gagal daftar: ${err.code || err.message}`, "error");
    }
  });
}

const loginForm = document.getElementById("loginForm");
if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = document.getElementById("loginEmail").value.trim();
    const password = document.getElementById("loginPassword").value;
    const refInput = document.getElementById("loginReferral");
    const refCode = refInput ? refInput.value.trim() : "";

    if (!isFirebaseConfigured) {
      const fallbackName = email.split("@")[0] || "Member";
      setDemoUser({
        uid: "demo-member",
        nama: fallbackName,
        email,
        poin: 0,
        saldo: 0,
        total_wd: 0,
        referral_code: getReferralCode("demo-member"),
        status_akun: "aktif"
      });
      window.location.href = "./dashboard.html";
      return;
    }

    try {
      const cred = await signInWithEmailAndPassword(auth, email, password);
      setDemoUser(null);

      const userRef = doc(db, "users", cred.user.uid);
      const snap = await getDoc(userRef);
      const data = snap.exists() ? snap.data() : null;

      if (data && data.status_akun === "banned") {
        await signOut(auth);
        showAuthAlert("Akun ini diblokir.", "error");
        return;
      }

      if (data && !data.referral_code) {
        await updateDoc(userRef, {
          referral_code: getReferralCode(cred.user.uid)
        });
      }

      if (refCode) {
        const refResult = await applyReferralCode(cred.user.uid, refCode);
        if (!refResult.applied && refResult.reason) {
          showAuthAlert(`Login berhasil, tetapi kode referral tidak dipakai: ${refResult.reason}`, "info");
          setTimeout(() => {
            window.location.href = "./dashboard.html";
          }, 1200);
          return;
        }
      }

      window.location.href = "./dashboard.html";
    } catch (err) {
      showAuthAlert(`Gagal masuk: ${err.code || err.message}`, "error");
    }
  });
}

export function watchSession(onReady) {
  if (!isFirebaseConfigured) {
    const demo = normalizeUserData(getDemoUser(), {
      uid: "demo-member",
      nama: "Member",
      email: "member@surveypoin.local"
    });
    setDemoUser(demo);
    onReady(demo);
    return;
  }

  onAuthStateChanged(auth, async (user) => {
    if (!user) {
      window.location.href = "./index.html";
      return;
    }

    setDemoUser(null);

    let rawData = null;
    try {
      const snap = await getDoc(doc(db, "users", user.uid));
      if (snap.exists()) {
        rawData = snap.data();
      }
    } catch (err) {
      console.error("Gagal membaca profil user di Firestore:", err);
    }

    const userData = normalizeUserData(rawData, user);

    if (userData.status_akun === "banned") {
      await signOut(auth);
      window.location.href = "./index.html";
      return;
    }

    onReady(userData);
  });
}

export async function logoutUser() {
  setDemoUser(null);
  if (!isFirebaseConfigured) {
    window.location.href = "./index.html";
    return;
  }
  await signOut(auth);
  window.location.href = "./index.html";
}

export { getDemoUser, setDemoUser };
