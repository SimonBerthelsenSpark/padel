// 1) Indsæt din Firebase web-config (Firebase Console → Project settings → Your apps → Web app)
export const firebaseConfig = {
  apiKey: "AIzaSyC1o5wCxW-7qUhsi362mFFitrY2xPorSpw",
  authDomain: "padel-80ce2.firebaseapp.com",
  projectId: "padel-80ce2",
  storageBucket: "padel-80ce2.firebasestorage.app",
  messagingSenderId: "380550740706",
  appId: "1:380550740706:web:746cdf2ae13dca187ebcbb",
};

// 2) Din e-mail = admin. Skal også stå i firestore.rules (isAdmin).
export const ADMIN_EMAILS = ["simonberthelsen@hotmail.com"];

// Standardværdier til en ny turnering (din booking 29/12)
export const DEFAULT_EVENT = {
  title: "Padel Americano",
  location: "Padel Odense, Dannebrogsgade 2",
  date: "2026-12-29",
  startTime: "11:00",
  endTime: "13:00",
  courts: ["Bilka Double Bane 4", "OBBC Double Bane 5", "Haug-El Double Bane 6"],
  points: 24,
  info: "Bord på Giraffen efterfølgende 🍻",
};
