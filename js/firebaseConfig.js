import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyAL7Hvt-Yhb8egbaXnenj6trGm54uWnfbY",
  authDomain: "surveypay-6d284.firebaseapp.com",
  projectId: "surveypay-6d284",
  storageBucket: "surveypay-6d284.firebasestorage.app",
  messagingSenderId: "306797221968",
  appId: "1:306797221968:web:62d628bd8c3a0da4501955",
  measurementId: "G-VM0ED7E3VJ"
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId
);

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
