import { useRef, useState } from "preact/hooks";
import { signInWithPopup, signOut } from "firebase/auth";
import { auth, googleProvider } from "../firebase";

export function Login({ user }) {
  const isSigningInRef = useRef(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [loginError, setLoginError] = useState("");

  async function handleGoogleLogin() {
    if (isSigningInRef.current) return;

    isSigningInRef.current = true;
    setIsSigningIn(true);
    setLoginError("");
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      console.error("Login failed:", err);
      setLoginError(
        err?.code === "auth/missing-or-invalid-nonce"
          ? "Google returned a duplicate or invalid sign-in credential. Close any open sign-in windows and try again."
          : err instanceof Error
            ? err.message
            : "Unable to sign in. Please try again.",
      );
    } finally {
      isSigningInRef.current = false;
      setIsSigningIn(false);
    }
  }

  async function handleLogout() {
    await signOut(auth);
  }

  if (!user) {
    return (
      <div class="flex flex-col items-center justify-center h-screen space-y-4">
        <h2 class="text-2xl font-bold">Welcome to Procrastinot</h2>
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={isSigningIn}
          aria-busy={isSigningIn}
          class="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
        >
          {isSigningIn ? "Signing in..." : "Sign in with Google"}
        </button>
        {loginError && <p role="alert">{loginError}</p>}
      </div>
    );
  }

  return (
    <footer class="profile-footer">
      {user.photoURL && (
        <img src={user.photoURL} alt="" class="profile-avatar" />
      )}
      <p class="profile-greeting">Hello, {user.displayName || user.email}!</p>
      <button
        type="button"
        class="sign-out-button"
        onClick={handleLogout}
      >
        Sign Out
      </button>
    </footer>
  );
}