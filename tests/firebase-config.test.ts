import { describe, expect, it } from "vitest";
import { formatFirebaseAuthError } from "@/lib/firebase/auth";
import { getFirebaseEnvironmentStatus } from "@/lib/firebase/config";
import { stripUndefinedDeep } from "@/lib/firebase/investigations";

describe("getFirebaseEnvironmentStatus", () => {
  it("reports local-dev mode when core Firebase env vars are missing", () => {
    const status = getFirebaseEnvironmentStatus({
      apiKey: undefined,
      authDomain: undefined,
      projectId: undefined,
      appId: undefined,
      recaptchaEnterpriseSiteKey: undefined,
      legacyAppCheckSiteKey: undefined,
    });

    expect(status.mode).toBe("local-dev");
    expect(status.isConfigured).toBe(false);
    expect(status.appCheckConfigured).toBe(false);
    expect(status.appCheckProvider).toBe("unconfigured");
    expect(status.missingCoreKeys).toEqual([
      "NEXT_PUBLIC_FIREBASE_API_KEY",
      "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
      "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
      "NEXT_PUBLIC_FIREBASE_APP_ID",
    ]);
    expect(status.services.app).toBe("awaiting-config");
    expect(status.services.aiLogic).toBe("awaiting-config");
  });

  it("reports firebase mode when core keys are present and App Check status separately", () => {
    const status = getFirebaseEnvironmentStatus({
      apiKey: "fake-api-key",
      authDomain: "example.firebaseapp.com",
      projectId: "example-project",
      appId: "1:123:web:abc",
      recaptchaEnterpriseSiteKey: undefined,
      legacyAppCheckSiteKey: undefined,
    });

    expect(status.mode).toBe("firebase");
    expect(status.isConfigured).toBe(true);
    expect(status.appCheckConfigured).toBe(false);
    expect(status.appCheckProvider).toBe("unconfigured");
    expect(status.services.app).toBe("connected");
    expect(status.services.auth).toBe("connected");
    expect(status.services.firestore).toBe("connected");
    expect(status.services.aiLogic).toBe("connected");
    expect(status.services.appCheck).toBe("awaiting-config");
  });

  it("reports App Check connected when site key is also provided", () => {
    const status = getFirebaseEnvironmentStatus({
      apiKey: "fake-api-key",
      authDomain: "example.firebaseapp.com",
      projectId: "example-project",
      appId: "1:123:web:abc",
      recaptchaEnterpriseSiteKey: "enterprise-site-key",
    });

    expect(status.appCheckConfigured).toBe(true);
    expect(status.appCheckProvider).toBe("recaptcha-enterprise");
    expect(status.services.appCheck).toBe("connected");
  });

  it("strips undefined fields recursively before Firestore writes", () => {
    const cleaned = stripUndefinedDeep({
      ownerUid: "u1",
      input: {
        language: "typescript",
        expectedBehavior: undefined,
      },
      nested: [{ a: 1, b: undefined }],
    });

    expect(cleaned).toEqual({
      ownerUid: "u1",
      input: { language: "typescript" },
      nested: [{ a: 1 }],
    });
    expect("expectedBehavior" in cleaned.input).toBe(false);
  });

  it("maps auth/configuration-not-found to actionable Firebase Console guidance", () => {
    const msg = formatFirebaseAuthError({ code: "auth/configuration-not-found" });
    expect(msg).toContain("Authentication");
    expect(msg).toContain("Google sign-in provider");
  });
});
