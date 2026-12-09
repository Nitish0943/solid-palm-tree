import { createHmac, randomBytes, timingSafeEqual } from "crypto";

export const GITHUB_SESSION_COOKIE = "proofpatch_gh_session";
export const GITHUB_STATE_COOKIE = "proofpatch_gh_oauth_state";

export interface GitHubOAuthSession {
  accessToken: string;
  login: string;
  avatarUrl: string | null;
  scope: string;
  issuedAt: number;
}

export interface GitHubOAuthEnvStatus {
  configured: boolean;
  missingKeys: string[];
}

const globalForSecret = globalThis as typeof globalThis & {
  __proofpatchDevSessionSecret?: string;
};

function getSigningSecret(): string {
  const envSecret = process.env.AUTH_SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "AUTH_SESSION_SECRET (minimum 16 chars) is required in production to sign GitHub OAuth cookies."
    );
  }
  if (!globalForSecret.__proofpatchDevSessionSecret) {
    globalForSecret.__proofpatchDevSessionSecret = randomBytes(32).toString("hex");
  }
  return globalForSecret.__proofpatchDevSessionSecret;
}

export function getGitHubOAuthStatus(): GitHubOAuthEnvStatus {
  const missingKeys: string[] = [];
  if (!process.env.GITHUB_CLIENT_ID?.trim()) missingKeys.push("GITHUB_CLIENT_ID");
  if (!process.env.GITHUB_CLIENT_SECRET?.trim()) missingKeys.push("GITHUB_CLIENT_SECRET");
  return {
    configured: missingKeys.length === 0,
    missingKeys,
  };
}

export function buildGitHubAuthorizeUrl(params: {
  state: string;
  redirectUri: string;
}): string {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  if (!clientId) {
    throw new Error("GITHUB_CLIENT_ID is not configured.");
  }

  const url = new URL("https://github.com/login/oauth/authorize");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("scope", "repo read:user");
  url.searchParams.set("state", params.state);
  return url.toString();
}

export function generateOAuthState(): string {
  return randomBytes(24).toString("hex");
}

function signPayload(payloadB64: string): string {
  return createHmac("sha256", getSigningSecret())
    .update(payloadB64)
    .digest("base64url");
}

export function encodeSignedSession(session: GitHubOAuthSession): string {
  const payloadB64 = Buffer.from(JSON.stringify(session), "utf8").toString(
    "base64url"
  );
  const sig = signPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

export function decodeSignedSession(
  cookieValue: string | undefined
): GitHubOAuthSession | null {
  if (!cookieValue) return null;
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  let expectedSig: string;
  try {
    expectedSig = signPayload(payloadB64);
  } catch {
    return null;
  }

  const a = Buffer.from(providedSig, "utf8");
  const b = Buffer.from(expectedSig, "utf8");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8")
    ) as Partial<GitHubOAuthSession>;
    if (
      typeof parsed.accessToken !== "string" ||
      !parsed.accessToken ||
      typeof parsed.login !== "string" ||
      !parsed.login
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      login: parsed.login,
      avatarUrl: typeof parsed.avatarUrl === "string" ? parsed.avatarUrl : null,
      scope: typeof parsed.scope === "string" ? parsed.scope : "",
      issuedAt: typeof parsed.issuedAt === "number" ? parsed.issuedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function parseCookieHeader(
  cookieHeader: string | null,
  cookieName: string
): string | undefined {
  if (!cookieHeader) return undefined;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex === -1) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === cookieName) {
      return decodeURIComponent(pair.slice(eqIndex + 1).trim());
    }
  }
  return undefined;
}

export function getGitHubSessionFromRequest(
  request: Request
): GitHubOAuthSession | null {
  const raw = parseCookieHeader(
    request.headers.get("cookie"),
    GITHUB_SESSION_COOKIE
  );
  return decodeSignedSession(raw);
}
