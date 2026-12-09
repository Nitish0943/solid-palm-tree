import { NextResponse } from "next/server";
import {
  buildGitHubAuthorizeUrl,
  generateOAuthState,
  getGitHubOAuthStatus,
  GITHUB_STATE_COOKIE,
} from "@/lib/github/oauth";

export async function GET(request: Request) {
  const oauthStatus = getGitHubOAuthStatus();
  if (!oauthStatus.configured) {
    return NextResponse.json(
      {
        error: "GitHub OAuth is not configured on the server.",
        missingKeys: oauthStatus.missingKeys,
      },
      { status: 503 }
    );
  }

  const origin = new URL(request.url).origin;
  const redirectUri =
    process.env.GITHUB_OAUTH_REDIRECT_URI?.trim() ||
    `${origin}/api/auth/github/callback`;
  const state = generateOAuthState();
  const authorizeUrl = buildGitHubAuthorizeUrl({ state, redirectUri });

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set(GITHUB_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  });
  return response;
}
