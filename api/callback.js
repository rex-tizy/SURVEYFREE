import crypto from 'crypto';
import admin from 'firebase-admin';

if (!admin.apps.length) {
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
  });
}

const db = admin.firestore();

export default async function handler(req, res) {
  const { user_id, reward, tx_id, hash } = req.query;

  if (!user_id || !reward || !tx_id || !hash) {
    return res.status(400).send('Missing parameters');
  }

  try {
    const protocol = req.headers['x-forwarded-proto'] || 'https';
    const host = req.headers.host;
    const fullUrl = `${protocol}://${host}${req.url}`;
    const urlWithoutHash = fullUrl.split('&hash=')[0];
    const secretKey = process.env.THEOREMREACH_SECRET_KEY;

    const expectedHash = crypto
      .createHmac('sha1', secretKey)
      .update(urlWithoutHash)
      .digest('hex');

    if (hash !== expectedHash) {
      return res.status(403).send('Invalid hash');
    }

    const txRef = db.collection('transactions').doc(String(tx_id));
    const txDoc = await txRef.get();

    if (txDoc.exists) {
      return res.status(200).send('1');
    }

    const pointsToAdd = Number(reward);
    const userRef = db.collection('users').doc(String(user_id));

    await db.runTransaction(async (t) => {
      t.set(txRef, {
        userId: String(user_id),
        points: pointsToAdd,
        provider: 'theoremreach',
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      });

      t.set(userRef, {
        points: admin.firestore.FieldValue.increment(pointsToAdd)
      }, { merge: true });
    });

    return res.status(200).send('1');
  } catch (error) {
    console.error('Callback Error:', error);
    return res.status(500).send('Server Error');
  }
}
