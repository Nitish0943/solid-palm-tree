import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import { getFirebaseServices } from "./config";

export interface AuthUserSummary {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

function toAuthSummary(user: User | null): AuthUserSummary | null {
  if (!user) return null;
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    photoURL: user.photoURL,
  };
}

export function formatFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code?: unknown }).code)
      : "";

  switch (code) {
    case "auth/configuration-not-found":
      return "Firebase Authentication is not initialized for this project yet. In Firebase Console → Build → Authentication, click 'Get started' and enable the Google sign-in provider.";
    case "auth/operation-not-allowed":
      return "Google Sign-In is disabled in Firebase Console. Enable Google under Authentication → Sign-in method.";
    case "auth/unauthorized-domain":
      return "This origin is not authorized for Firebase Auth. Add this domain (e.g., localhost) under Authentication → Settings → Authorized domains.";
    case "auth/popup-blocked":
      return "Sign-in popup was blocked by the browser. Allow popups for this site and try again.";
    case "auth/popup-closed-by-user":
      return "Google Sign-In popup was closed before completing authentication.";
    default:
      return error instanceof Error ? error.message : "Authentication failed.";
  }
}

export function subscribeToAuthState(
  onUserChange: (user: AuthUserSummary | null) => void,
  onError?: (error: Error) => void
): () => void {
  const services = getFirebaseServices();
  if (!services) {
    onUserChange(null);
    return () => {};
  }

  return onAuthStateChanged(
    services.auth,
    (user) => onUserChange(toAuthSummary(user)),
    (err) => {
      if (onError) {
        onError(new Error(formatFirebaseAuthError(err)));
      }
    }
  );
}

export async function signInWithGoogle(): Promise<AuthUserSummary> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error(
      "Firebase Authentication is not configured. Add NEXT_PUBLIC_FIREBASE_* variables in .env.local to enable Google Sign-In."
    );
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });

  try {
    const credential = await signInWithPopup(services.auth, provider);
    const summary = toAuthSummary(credential.user);
    if (!summary) {
      throw new Error("Google sign-in completed without a user profile.");
    }
    return summary;
  } catch (error) {
    throw new Error(formatFirebaseAuthError(error));
  }
}

export async function signOutUser(): Promise<void> {
  const services = getFirebaseServices();
  if (!services) {
    return;
  }
  await signOut(services.auth);
}
