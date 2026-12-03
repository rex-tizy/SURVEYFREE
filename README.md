# SurveyPoin (SURVEYFREE)

Aplikasi web & Android wrapper (Capacitor) untuk mengumpulkan poin/saldo dari survei dan bonus harian, dengan penarikan dana via e-wallet/bank serta panel admin.

## 1. Setup Environment Variables di Vercel
Agar endpoint `/api/survey-postback` dapat memproses callback dari penyedia survei ke Firestore, atur Environment Variables berikut di Vercel Project Settings:

- `FIREBASE_PROJECT_ID` = `surveypay-6d284`
- `FIREBASE_SERVICE_ACCOUNT_JSON` = isi JSON lengkap dari Firebase Console → Project Settings → Service Accounts → Generate new private key
- `SURVEY_POSTBACK_SECRET` = string rahasia bebas (contoh: `rahasia_postback_2026`)
- `CPX_SECURE_HASH` = (opsional) Secure Hash dari dashboard CPX Research jika memakai CPX

## 2. Cara Integrasi Penyedia Survei

### A. Aktifkan di Frontend (`js/config.js`)
1. Daftar akun Publisher di penyedia survei (misalnya [CPX Research](https://www.cpx-research.com/) atau [BitLabs](https://www.bitlabs.ai/)).
2. Buka `js/config.js`, isi `appId` (App ID / Token) pada penyedia yang diinginkan, lalu ubah `enabled: false` menjadi `enabled: true`.

### B. Pasang Postback URL di Dashboard Penyedia
Arahkan postback / callback URL ke domain Vercel kamu:

- **CPX Research**:
  ```
  https://surveyfree.vercel.app/api/survey-postback?provider=CPX%20Research&uid={user_id}&tx_id={trans_id}&reward={amount_local}&status={status}&hash={secure_hash}
  ```
- **BitLabs**:
  ```
  https://surveyfree.vercel.app/api/survey-postback?provider=BitLabs&uid=[%USER:UID%]&tx_id=[%TX:ID%]&reward=[%VAL%]&secret=ISI_SURVEY_POSTBACK_SECRET
  ```
- **Penyedia Kustom / Umum**:
  ```
  https://surveyfree.vercel.app/api/survey-postback?provider=NamaMitra&uid={uid}&tx_id={tx_id}&reward={reward}&secret=ISI_SURVEY_POSTBACK_SECRET
  ```

## 3. Menjadikan Akun sebagai Admin
1. Daftar akun biasa melalui `index.html`.
2. Buka Firebase Console → Firestore Database → collection `users` → pilih dokumen UID akunmu.
3. Ubah field `role` dari `"user"` menjadi `"admin"`.
4. Buka `admin.html` untuk menyetujui atau menolak pengajuan penarikan dana.
