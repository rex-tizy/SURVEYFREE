import crypto from "node:crypto";
import { initializeApp, cert, getApps } from "firebase-admin/app";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

function getAdminDb() {
  if (!getApps().length) {
    const rawCred = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    if (!rawCred) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON belum dikonfigurasi.");
    }
    initializeApp({
      credential: cert(JSON.parse(rawCred))
    });
  }
  return getFirestore();
}

function getProviderSecret(provider) {
  const key = String(provider || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "_");
  if (!key) return "";
  return String(process.env[`SURVEY_SECRET_${key}`] || "").trim();
}

export default async function handler(req, res) {
  const q = req.query || {};
  const provider = String(q.provider || "default").trim().toLowerCase();
  const transId = String(q.trans_id || q.tx_id || "").trim();
  const uid = String(q.user_id || q.uid || "").trim();
  const amount = Math.floor(Number(q.amount_local ?? q.amount ?? q.reward ?? 0));
  const incomingHash = String(q.hash || q.sig || "").trim().toLowerCase();
  const secret = getProviderSecret(provider);

  if (!transId || !uid || !secret) {
    return res.status(400).send("Invalid request");
  }

  // Contoh verifikasi MD5(`${transId}-${secret}`); sesuaikan format hash jika provider memakai formula berbeda
  const expectedMd5 = crypto
    .createHash("md5")
    .update(`${transId}-${secret}`)
    .digest("hex")
    .toLowerCase();

  if (!incomingHash || incomingHash !== expectedMd5) {
    return res.status(403).send("Invalid signature");
  }

  if (amount <= 0) {
    return res.status(200).send("OK");
  }

  try {
    const db = getAdminDb();
    const docKey = `${provider}_${transId}`;
    const txRef = db.collection("offerwall_transactions").doc(docKey);
    const userRef = db.collection("users").doc(uid);
    const histRef = userRef.collection("point_history").doc(docKey);

    await db.runTransaction(async (tx) => {
      const txSnap = await tx.get(txRef);
      if (txSnap.exists) return;

      const uSnap = await tx.get(userRef);
      const uData = uSnap.exists() ? uSnap.data() : {};
      const curSaldo = Number(uData.saldo ?? uData.poin ?? 0);
      const curPoin = Number(uData.poin ?? curSaldo);

      tx.set(txRef, {
        provider,
        trans_id: transId,
        uid,
        amount,
        created_at: FieldValue.serverTimestamp()
      });

      tx.set(
        userRef,
        {
          saldo: curSaldo + amount,
          poin: curPoin + amount
        },
        { merge: true }
      );

      tx.set(histRef, {
        type: "partner_survey",
        title: `Survei Mitra (${provider})`,
        note: `ID Transaksi: ${transId}`,
        amount,
        created_at: FieldValue.serverTimestamp()
      });
    });

    return res.status(200).send("OK");
  } catch (err) {
    console.error("[Survey Postback Error]:", err?.message || err);
    return res.status(500).send("Server error");
  }
}
