import { initializeApp, getApps } from "firebase/app";
import {
  getFirestore,
  doc,
  runTransaction,
  collection,
  addDoc,
  serverTimestamp
} from "firebase/firestore";

const firebaseConfig = {
  apiKey: process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY,
  authDomain: process.env.FIREBASE_AUTH_DOMAIN || process.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.FIREBASE_APP_ID || process.env.VITE_FIREBASE_APP_ID
};

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const db = getFirestore(app);

function readPostbackPayload(req) {
  const q = req.query || {};
  const b = req.body && typeof req.body === "object" ? req.body : {};

  return {
    secret: String(b.secret || q.secret || req.headers["x-postback-secret"] || "").trim(),
    uid: String(b.uid || b.user_id || q.uid || q.user_id || "").trim(),
    txId: String(
      b.tx_id || b.transaction_id || b.conversion_id || q.tx_id || q.transaction_id || q.conversion_id || ""
    ).trim(),
    provider: String(b.provider || q.provider || "Mitra Survei").trim(),
    reward: Number(b.reward ?? b.amount ?? b.payout ?? q.reward ?? q.amount ?? q.payout ?? 0),
    title: String(b.title || b.survey_name || q.title || q.survey_name || "").trim()
  };
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const expectedSecret = String(process.env.SURVEY_POSTBACK_SECRET || "").trim();
  const payload = readPostbackPayload(req);

  if (!expectedSecret) {
    return res.status(500).json({
      ok: false,
      error: "SURVEY_POSTBACK_SECRET belum diatur di Environment Variables Vercel"
    });
  }

  if (!payload.secret || payload.secret !== expectedSecret) {
    return res.status(401).json({ ok: false, error: "Unauthorized postback secret" });
  }

  if (!payload.uid || !payload.txId) {
    return res.status(400).json({ ok: false, error: "Parameter uid dan tx_id wajib ada" });
  }

  if (!Number.isFinite(payload.reward) || payload.reward <= 0 || payload.reward > 500000) {
    return res.status(400).json({ ok: false, error: "Nominal reward tidak valid" });
  }

  const cleanTxId = payload.txId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const txDocRef = doc(db, "offerwall_transactions", cleanTxId);
  const userDocRef = doc(db, "users", payload.uid);
  const completedSurveyRef = doc(db, "users", payload.uid, "completed_missions", `survey-ext-${cleanTxId}`);
  const historyRef = collection(db, "users", payload.uid, "point_history");

  try {
    let alreadyProcessed = false;
    let finalSaldo = 0;

    await runTransaction(db, async (tx) => {
      const [txSnap, userSnap] = await Promise.all([tx.get(txDocRef), tx.get(userDocRef)]);

      if (txSnap.exists()) {
        alreadyProcessed = true;
        return;
      }

      if (!userSnap.exists()) {
        throw new Error("User tidak ditemukan");
      }

      const userData = userSnap.data() || {};
      const curSaldo = Number(userData.saldo ?? userData.poin ?? 0);
      const curPoin = Number(userData.poin ?? curSaldo);
      const missionsList = Array.isArray(userData.completed_missions) ? userData.completed_missions : [];
      const missionKey = `survey-ext-${cleanTxId}`;

      finalSaldo = curSaldo + payload.reward;

      tx.set(txDocRef, {
        tx_id: payload.txId,
        uid: payload.uid,
        provider: payload.provider,
        reward: payload.reward,
        status: "credited",
        created_at: serverTimestamp()
      });

      tx.set(
        completedSurveyRef,
        {
          mission_id: missionKey,
          title: payload.title || `Survei ${payload.provider}`,
          reward: payload.reward,
          source: "postback",
          claimed_at: serverTimestamp()
        },
        { merge: true }
      );

      tx.set(
        userDocRef,
        {
          saldo: finalSaldo,
          poin: curPoin + payload.reward,
          external_survey_completed: true,
          completed_missions: missionsList.includes(missionKey)
            ? missionsList
            : [...missionsList, missionKey]
        },
        { merge: true }
      );
    });

    if (alreadyProcessed) {
      return res.status(200).json({
        ok: true,
        duplicate: true,
        message: "Transaksi sudah pernah diproses"
      });
    }

    await addDoc(historyRef, {
      title: payload.title || `Survei ${payload.provider}`,
      amount: payload.reward,
      type: "external_survey",
      note: `TX: ${payload.txId} (${payload.provider})`,
      created_at: serverTimestamp()
    });

    return res.status(200).json({
      ok: true,
      uid: payload.uid,
      tx_id: payload.txId,
      reward: payload.reward,
      saldo: finalSaldo
    });
  } catch (err) {
    console.error("[SurveyPostback] Error:", err);
    return res.status(500).json({
      ok: false,
      error: err?.message || "Gagal memproses postback survei"
    });
  }
}
