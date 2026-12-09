import { getApp, getApps, initializeApp, type FirebaseApp, type FirebaseOptions } from "firebase/app";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  type AppCheck,
} from "firebase/app-check";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import { getAI, getGenerativeModel, GoogleAIBackend, type AI, type GenerativeModel } from "firebase/ai";

export interface FirebaseEnvStatus {
  mode: "firebase" | "local-dev";
  isConfigured: boolean;
  appCheckConfigured: boolean;
  appCheckProvider: "recaptcha-enterprise" | "unconfigured";
  missingCoreKeys: string[];
  missingOptionalKeys: string[];
  services: {
    app: "connected" | "awaiting-config";
    auth: "connected" | "awaiting-config";
    firestore: "connected" | "awaiting-config";
    aiLogic: "connected" | "awaiting-config";
    appCheck: "connected" | "awaiting-config";
  };
}

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  firestore: Firestore;
  ai: AI;
  model: GenerativeModel;
  appCheck: AppCheck | null;
}

const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

interface FirebaseRawEnv {
  apiKey: string | undefined;
  authDomain: string | undefined;
  projectId: string | undefined;
  storageBucket: string | undefined;
  messagingSenderId: string | undefined;
  appId: string | undefined;
  recaptchaEnterpriseSiteKey: string | undefined;
  legacyAppCheckSiteKey: string | undefined;
}

function cleanEnvValue(value: string | undefined): string | undefined {
  const cleaned = value?.trim().replace(/^["']|["']$/g, "").trim();
  return cleaned || undefined;
}

function readRawEnv(): FirebaseRawEnv {
  return {
    apiKey: cleanEnvValue(process.env.NEXT_PUBLIC_FIREBASE_API_KEY),
    authDomain: cleanEnvValue(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN),
    projectId: cleanEnvValue(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID),
    storageBucket: cleanEnvValue(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET),
    messagingSenderId: cleanEnvValue(process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID),
    appId: cleanEnvValue(process.env.NEXT_PUBLIC_FIREBASE_APP_ID),
    recaptchaEnterpriseSiteKey: cleanEnvValue(
      process.env.NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY
    ),
    legacyAppCheckSiteKey: cleanEnvValue(
      process.env.NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY
    ),
  };
}

function resolveEnterpriseSiteKey(raw: FirebaseRawEnv): string | undefined {
  return raw.recaptchaEnterpriseSiteKey ?? raw.legacyAppCheckSiteKey;
}

function configureLocalAppCheckDebugToken(): void {
  if (typeof window === "undefined") {
    return;
  }
  if (process.env.NODE_ENV !== "development") {
    return;
  }

  const hostname = window.location?.hostname;
  if (hostname === "localhost" || hostname === "127.0.0.1") {
    (
      globalThis as typeof globalThis & {
        FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string;
      }
    ).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  }
}

export function getFirebaseEnvironmentStatus(
  envOverride?: Partial<FirebaseRawEnv>
): FirebaseEnvStatus {
  const raw = envOverride ? { ...readRawEnv(), ...envOverride } : readRawEnv();
  const enterpriseSiteKey = resolveEnterpriseSiteKey(raw);

  const corePairs: Array<[string, string | undefined]> = [
    ["NEXT_PUBLIC_FIREBASE_API_KEY", raw.apiKey],
    ["NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", raw.authDomain],
    ["NEXT_PUBLIC_FIREBASE_PROJECT_ID", raw.projectId],
    ["NEXT_PUBLIC_FIREBASE_APP_ID", raw.appId],
  ];

  const optionalPairs: Array<[string, string | undefined]> = [
    ["NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", raw.storageBucket],
    ["NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID", raw.messagingSenderId],
    ["NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY", enterpriseSiteKey],
  ];

  const missingCoreKeys = corePairs.filter(([, value]) => !value).map(([key]) => key);
  const missingOptionalKeys = optionalPairs.filter(([, value]) => !value).map(([key]) => key);

  const isConfigured = missingCoreKeys.length === 0;
  const appCheckConfigured = isConfigured && Boolean(enterpriseSiteKey);

  return {
    mode: isConfigured ? "firebase" : "local-dev",
    isConfigured,
    appCheckConfigured,
    appCheckProvider: appCheckConfigured ? "recaptcha-enterprise" : "unconfigured",
    missingCoreKeys,
    missingOptionalKeys,
    services: {
      app: isConfigured ? "connected" : "awaiting-config",
      auth: isConfigured ? "connected" : "awaiting-config",
      firestore: isConfigured ? "connected" : "awaiting-config",
      aiLogic: isConfigured ? "connected" : "awaiting-config",
      appCheck: appCheckConfigured ? "connected" : "awaiting-config",
    },
  };
}

let cachedServices: FirebaseServices | null = null;
let cachedAppCheck: AppCheck | null = null;

export function getFirebaseServices(): FirebaseServices | null {
  if (typeof window === "undefined") {
    return null;
  }

  const status = getFirebaseEnvironmentStatus();
  if (!status.isConfigured) {
    return null;
  }

  if (cachedServices) {
    return cachedServices;
  }

  const raw = readRawEnv();
  const options: FirebaseOptions = {
    apiKey: raw.apiKey,
    authDomain: raw.authDomain,
    projectId: raw.projectId,
    storageBucket: raw.storageBucket,
    messagingSenderId: raw.messagingSenderId,
    appId: raw.appId,
  };

  const app = getApps().length > 0 ? getApp() : initializeApp(options);

  // Initialize App Check with reCAPTCHA Enterprise BEFORE accessing Auth, Firestore, or AI Logic.
  const enterpriseSiteKey = resolveEnterpriseSiteKey(raw);
  if (enterpriseSiteKey && !cachedAppCheck) {
    configureLocalAppCheckDebugToken();
    cachedAppCheck = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(enterpriseSiteKey),
      isTokenAutoRefreshEnabled: true,
    });
  }

  const auth = getAuth(app);
  const firestore = getFirestore(app);
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const model = getGenerativeModel(ai, { model: DEFAULT_GEMINI_MODEL });

  cachedServices = {
    app,
    auth,
    firestore,
    ai,
    model,
    appCheck: cachedAppCheck,
  };

  return cachedServices;
}
