// 1) Indsæt din Firebase web-config (Firebase Console → Project settings → Your apps → Web app)
export const firebaseConfig = {
  apiKey: "INDSÆT",
  authDomain: "INDSÆT.firebaseapp.com",
  projectId: "INDSÆT",
  storageBucket: "INDSÆT.appspot.com",
  messagingSenderId: "INDSÆT",
  appId: "INDSÆT",
};

// 2) Din e-mail = admin. Skal også stå i firestore.rules (isAdmin).
export const ADMIN_EMAILS = ["din@email.dk"];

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
