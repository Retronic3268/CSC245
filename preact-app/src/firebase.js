import { initializeApp } from "firebase/app";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getFunctions, connectFunctionsEmulator } from "firebase/functions";
import { getAuth, connectAuthEmulator, GoogleAuthProvider } from "firebase/auth";

// Import the functions you need from the SDKs you need
// import { initializeApp } from "firebase/app";
import { getAnalytics } from "firebase/analytics";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyDS-Vgze6HKQWLTiZYlBeLB6d8aBECzlfs",
  authDomain: "jonathancsc245-98891.firebaseapp.com",
  projectId: "jonathancsc245-98891",
  storageBucket: "jonathancsc245-98891.firebasestorage.app",
  messagingSenderId: "870271854756",
  appId: "1:870271854756:web:6fd053b19d168ebb321e31",
  measurementId: "G-RL2H9L3ZMB"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const functions = getFunctions(app);
const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

// Connect to emulators if running locally
if (window.location.hostname === "localhost" || location.hostname === "127.0.0.1") {
  console.log("Development mode: Connecting to local Firebase emulators...");
  connectFirestoreEmulator(db, 'localhost', 8080);
  connectFunctionsEmulator(functions, 'localhost', 5001);
  connectAuthEmulator(auth, "http://127.0.0.1:9099");
} else {
  console.log("Production mode: Connecting to live Firebase services.");
}

export { app, db, functions, auth, googleProvider };
