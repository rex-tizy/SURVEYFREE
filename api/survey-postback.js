import crypto from "node:crypto";

const FIRESTORE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || "";
const POSTBACK_SECRET = process.env.SURVEY_POSTBACK_SECRET || "";
const CPX_SECURE_HASH = process.env.CPX_SECURE_HASH || "";
const REFERRAL_COMMISSION_RATE = 0.1;

function getServiceAccountCreds() {
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || "";
  if (!rawJson) return null;

  const parsed = JSON.parse(rawJson);
  const clientEmail = parsed.client_email;
  const privateKey = String(parsed.private_key || "").replace(/\\n/g, "\n");

  if (!clientEmail || !privateKey) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON tidak lengkap.");
  }

  return { clientEmail, privateKey };
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

async function getGoogleAccessToken() {
  const creds = getServiceAccountCreds();
  if (!creds) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON belum diatur.");
  }
  const { clientEmail, privateKey } = creds;
  const now = Math.floor(Date.now() / 1000);

  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: "https://www.googleapis.com/auth/datastore",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600
    })
  );

  const unsignedToken = `${header}.${payload}`;
  const signature = crypto.createSign("RSA-SHA256").update(unsignedToken).sign(privateKey);
  const assertion = `${unsignedToken}.${base64UrlEncode(signature)}`;

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gagal mengambil access token Google: ${errText}`);
  }

  const data = await res.json();
  return data.access_token;
}

function parseFirestoreValue(val) {
  if (!val || typeof val !== "object") return null;
  if ("stringValue" in val) return val.stringValue;
  if ("integerValue" in val) return Number(val.integerValue);
  if ("doubleValue" in val) return Number(val.doubleValue);
  if ("booleanValue" in val) return Boolean(val.booleanValue);
  if ("nullValue" in val) return null;
  return null;
}

function parseDocFields(docJson) {
  const fields = docJson?.fields || {};
  const result = {};
  for (const [k, v] of Object.entries(fields)) {
    result[k] = parseFirestoreValue(v);
  }
  return result;
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === null || v === undefined) {
      fields[k] = { nullValue: null };
    } else if (typeof v === "boolean") {
      fields[k] = { booleanValue: v };
    } else if (typeof v === "number") {
      if (Number.isInteger(v)) {
        fields[k] = { integerValue: String(v) };
      } else {
        fields[k] = { doubleValue: v };
      }
    } else {
      fields[k] = { stringValue: String(v) };
    }
  }
  return fields;
}

function docUrl(collectionName, docId) {
  return `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/${collectionName}/${encodeURIComponent(docId)}`;
}

async function firestoreGet(token, collectionName, docId) {
  const res = await fetch(docUrl(collectionName, docId), {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Firestore GET ${collectionName}/${docId} gagal (${res.status}).`);
  }
  return await res.json();
}

async function firestorePatch(token, collectionName, docId, updates, fieldPaths = null) {
  const params = new URLSearchParams();
  const keys = fieldPaths || Object.keys(updates);
  for (const key of keys) {
    params.append("updateMask.fieldPaths", key);
  }

  const res = await fetch(`${docUrl(collectionName, docId)}?${params.toString()}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ fields: toFirestoreFields(updates) })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore PATCH ${collectionName}/${docId} gagal (${res.status}): ${errText}`);
  }
  return await res.json();
}

async function firestoreCreateIfAbsent(token, collectionName, docId, data) {
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/(default)/documents/${collectionName}?documentId=${encodeURIComponent(docId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ fields: toFirestoreFields(data) })
    }
  );

  if (res.status === 409) {
    return false;
  }
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Firestore CREATE ${collectionName}/${docId} gagal (${res.status}): ${errText}`);
  }
  return true;
}

function extractPayload(req) {
  if (req.method === "POST") {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    return { ...(req.query || {}), ...body };
  }
  return req.query || {};
}

function verifyPostbackAuth(data, req, txId) {
  const providedSecret = String(
    data.secret || data.token || req.headers["x-postback-secret"] || ""
  ).trim();

  // 1. Cek secret token umum jika dikonfigurasi
  if (POSTBACK_SECRET && providedSecret === POSTBACK_SECRET) {
    return true;
  }

  // 2. Cek MD5 hash CPX Research: md5(trans_id + "-" + CPX_SECURE_HASH)
  const providedHash = String(data.hash || data.secure_hash || "").trim().toLowerCase();
  if (CPX_SECURE_HASH && providedHash && txId) {
    const expected = crypto
      .createHash("md5")
      .update(`${txId}-${CPX_SECURE_HASH}`)
      .digest("hex")
      .toLowerCase();
    if (providedHash === expected) {
      return true;
    }
  }

  // Tolak jika secret/hash sudah dikonfigurasi tetapi tidak cocok
  if (POSTBACK_SECRET || CPX_SECURE_HASH) {
    return false;
  }

  return false;
}

export default async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  if (!FIRESTORE_PROJECT_ID) {
    return res.status(500).json({ ok: false, error: "FIREBASE_PROJECT_ID belum diatur" });
  }

  try {
    const data = extractPayload(req);

    const uid = String(
      data.uid ||
        data.UID ||
        data.ext_user_id ||
        data.user_id ||
        data.subid ||
        data.external_identifier ||
        ""
    ).trim();

    const txId = String(
      data.tx_id || data.TXID || data.trans_id || data.transaction_id || ""
    ).trim();

    const rawStatus = String(data.status || data.type || "1").trim().toLowerCase();
    const isReversal = rawStatus === "2" || rawStatus === "reversed" || rawStatus === "reconciliation";

    const rewardAmount = Math.floor(
      Number(
        data.reward ??
          data.amount ??
          data.amount_local ??
          data.currency_amount ??
          data.val ??
          data.VAL ??
          data.payout ??
          data.points ??
          0
      )
    );

    const providerName = String(
      data.provider || data.network || data.offer_name || data.source || "Mitra Survei"
    ).trim();

    if (!verifyPostbackAuth(data, req, txId)) {
      return res.status(401).json({
        ok: false,
        error: "Unauthorized: SURVEY_POSTBACK_SECRET / hash tidak valid atau belum diatur"
      });
    }

    if (!uid || !txId) {
      return res.status(400).json({
        ok: false,
        error: "Parameter uid dan tx_id wajib diisi"
      });
    }

    if (isReversal || rewardAmount <= 0) {
      return res.status(200).json({
        ok: true,
        ignored: true,
        txId,
        reason: isReversal ? "Reversal / chargeback diabaikan" : "Reward <= 0"
      });
    }

    const token = await getGoogleAccessToken();

    // Cek user terlebih dahulu sebelum mencatat txId ke postbacks
    const userDoc = await firestoreGet(token, "users", uid);
    if (!userDoc) {
      return res.status(404).json({ ok: false, error: "User tidak ditemukan" });
    }

    const postbackCreated = await firestoreCreateIfAbsent(token, "postbacks", txId, {
      txId,
      uid,
      reward: rewardAmount,
      provider: providerName,
      status: "processed",
      createdAt: new Date().toISOString()
    });

    if (!postbackCreated) {
      return res.status(200).json({
        ok: true,
        duplicate: true,
        txId,
        message: "Postback sudah pernah diproses sebelumnya"
      });
    }

    const userFields = parseDocFields(userDoc);
    const currentPoints = Number(userFields.points || 0);
    const currentBalance = Number(userFields.balance || 0);
    const currentCompleted = Number(userFields.surveysCompleted || 0);
    const nextPoints = currentPoints + rewardAmount;
    const nextBalance = currentBalance + rewardAmount;

    await firestorePatch(token, "users", uid, {
      points: nextPoints,
      balance: nextBalance,
      surveysCompleted: currentCompleted + 1,
      updatedAt: new Date().toISOString()
    });

    await firestoreCreateIfAbsent(token, "transactions", `pb_${txId}`, {
      txId: `pb_${txId}`,
      uid,
      type: "external_survey_completed",
      title: `Penyelesaian Survei (${providerName})`,
      amount: rewardAmount,
      pointsDelta: rewardAmount,
      balanceDelta: rewardAmount,
      provider: providerName,
      createdAt: new Date().toISOString()
    });

    const referrerUid = String(userFields.referredBy || "").trim();
    const commissionAmount = Math.floor(rewardAmount * REFERRAL_COMMISSION_RATE);

    if (referrerUid && referrerUid !== uid && commissionAmount > 0) {
      const refDoc = await firestoreGet(token, "users", referrerUid);
      if (refDoc) {
        const refFields = parseDocFields(refDoc);
        const refPoints = Number(refFields.points || 0) + commissionAmount;
        const refBalance = Number(refFields.balance || 0) + commissionAmount;

        await firestorePatch(token, "users", referrerUid, {
          points: refPoints,
          balance: refBalance,
          updatedAt: new Date().toISOString()
        });

        await firestoreCreateIfAbsent(token, "transactions", `ref_${txId}`, {
          txId: `ref_${txId}`,
          uid: referrerUid,
          type: "referral_commission",
          title: `Komisi Referral 10% dari ${userFields.displayName || uid}`,
          amount: commissionAmount,
          pointsDelta: commissionAmount,
          balanceDelta: commissionAmount,
          sourceTxId: txId,
          createdAt: new Date().toISOString()
        });
      }
    }

    return res.status(200).json({
      ok: true,
      duplicate: false,
      txId,
      uid,
      reward: rewardAmount,
      referralCommission: referrerUid && referrerUid !== uid ? commissionAmount : 0,
      newBalance: nextBalance,
      newPoints: nextPoints
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err?.message || "Internal server error"
    });
  }
}
