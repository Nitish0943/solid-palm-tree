import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("Firebase App Check (reCAPTCHA Enterprise) initialization", () => {
  const callOrder: string[] = [];

  const mockApp = { name: "[DEFAULT]" };
  const initializeAppMock = vi.fn(() => {
    callOrder.push("initializeApp");
    return mockApp;
  });
  const getAppsMock = vi.fn(() => []);
  const getAppMock = vi.fn(() => mockApp);

  const enterpriseConstructorCalls: string[] = [];
  class MockReCaptchaEnterpriseProvider {
    siteKey: string;
    constructor(siteKey: string) {
      this.siteKey = siteKey;
      enterpriseConstructorCalls.push(siteKey);
    }
  }

  const initializeAppCheckMock = vi.fn(() => {
    callOrder.push("initializeAppCheck");
    return { app: mockApp };
  });
  const getAuthMock = vi.fn(() => {
    callOrder.push("getAuth");
    return { name: "auth" };
  });
  const getFirestoreMock = vi.fn(() => {
    callOrder.push("getFirestore");
    return { name: "firestore" };
  });
  const getAIMock = vi.fn(() => {
    callOrder.push("getAI");
    return { name: "ai" };
  });
  const getGenerativeModelMock = vi.fn(() => ({ name: "model" }));
  class MockGoogleAIBackend {}

  beforeEach(() => {
    vi.resetModules();
    callOrder.length = 0;
    enterpriseConstructorCalls.length = 0;
    initializeAppMock.mockClear();
    initializeAppCheckMock.mockClear();
    getAuthMock.mockClear();
    getFirestoreMock.mockClear();
    getAIMock.mockClear();
    getGenerativeModelMock.mockClear();

    delete (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: unknown })
      .FIREBASE_APPCHECK_DEBUG_TOKEN;

    vi.stubEnv("NEXT_PUBLIC_FIREBASE_API_KEY", "test-api-key");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", "test.firebaseapp.com");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "test-project");
    vi.stubEnv("NEXT_PUBLIC_FIREBASE_APP_ID", "1:123:web:abc");
    vi.stubEnv("NEXT_PUBLIC_RECAPTCHA_ENTERPRISE_SITE_KEY", "enterprise-key-123");

    vi.doMock("firebase/app", () => ({
      initializeApp: initializeAppMock,
      getApps: getAppsMock,
      getApp: getAppMock,
    }));
    vi.doMock("firebase/app-check", () => ({
      initializeAppCheck: initializeAppCheckMock,
      ReCaptchaEnterpriseProvider: MockReCaptchaEnterpriseProvider,
    }));
    vi.doMock("firebase/auth", () => ({
      getAuth: getAuthMock,
    }));
    vi.doMock("firebase/firestore", () => ({
      getFirestore: getFirestoreMock,
    }));
    vi.doMock("firebase/ai", () => ({
      getAI: getAIMock,
      getGenerativeModel: getGenerativeModelMock,
      GoogleAIBackend: MockGoogleAIBackend,
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    delete (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: unknown })
      .FIREBASE_APPCHECK_DEBUG_TOKEN;
  });

  it("initializes ReCaptchaEnterpriseProvider once and before Auth, Firestore, and AI Logic", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("window", { location: { hostname: "proofpatch.web.app" } });

    const { getFirebaseServices } = await import("@/lib/firebase/config");
    const first = getFirebaseServices();
    const second = getFirebaseServices();

    expect(first).not.toBeNull();
    expect(second).toBe(first);
    expect(enterpriseConstructorCalls).toEqual(["enterprise-key-123"]);
    expect(initializeAppCheckMock).toHaveBeenCalledTimes(1);
    expect(initializeAppCheckMock).toHaveBeenCalledWith(mockApp, {
      provider: expect.objectContaining({ siteKey: "enterprise-key-123" }),
      isTokenAutoRefreshEnabled: true,
    });
    expect(callOrder).toEqual([
      "initializeApp",
      "initializeAppCheck",
      "getAuth",
      "getFirestore",
      "getAI",
    ]);
    expect(
      (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: unknown })
        .FIREBASE_APPCHECK_DEBUG_TOKEN
    ).toBeUndefined();
  });

  it("enables App Check debug token only in local development on localhost", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubGlobal("window", { location: { hostname: "localhost" } });

    const { getFirebaseServices } = await import("@/lib/firebase/config");
    getFirebaseServices();

    expect(
      (globalThis as { FIREBASE_APPCHECK_DEBUG_TOKEN?: unknown })
        .FIREBASE_APPCHECK_DEBUG_TOKEN
    ).toBe(true);
    expect(initializeAppCheckMock).toHaveBeenCalledTimes(1);
  });
});
