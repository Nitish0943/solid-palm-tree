import { NextResponse } from "next/server";
import {
  encodeSignedSession,
  GITHUB_SESSION_COOKIE,
  GITHUB_STATE_COOKIE,
  parseCookieHeader,
} from "@/lib/github/oauth";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const oauthError = url.searchParams.get("error");

  if (oauthError) {
    return NextResponse.redirect(
      new URL(`/?github_error=${encodeURIComponent(oauthError)}`, url.origin)
    );
  }

  const expectedState = parseCookieHeader(
    request.headers.get("cookie"),
    GITHUB_STATE_COOKIE
  );

  if (!code || !state || !expectedState || state !== expectedState) {
    return NextResponse.redirect(
      new URL("/?github_error=invalid_oauth_state", url.origin)
    );
  }

  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      new URL("/?github_error=github_oauth_not_configured", url.origin)
    );
  }

  try {
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri:
          process.env.GITHUB_OAUTH_REDIRECT_URI?.trim() ||
          `${url.origin}/api/auth/github/callback`,
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(
        new URL("/?github_error=token_exchange_failed", url.origin)
      );
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      scope?: string;
      error?: string;
    };

    if (!tokenJson.access_token) {
      return NextResponse.redirect(
        new URL(
          `/?github_error=${encodeURIComponent(tokenJson.error ?? "missing_token")}`,
          url.origin
        )
      );
    }

    const userRes = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${tokenJson.access_token}`,
        "User-Agent": "ProofPatch-App",
      },
    });

    if (!userRes.ok) {
      return NextResponse.redirect(
        new URL("/?github_error=profile_fetch_failed", url.origin)
      );
    }

    const userJson = (await userRes.json()) as {
      login: string;
      avatar_url?: string;
    };

    const signedCookie = encodeSignedSession({
      accessToken: tokenJson.access_token,
      login: userJson.login,
      avatarUrl: userJson.avatar_url ?? null,
      scope: tokenJson.scope ?? "",
      issuedAt: Date.now(),
    });

    const response = NextResponse.redirect(new URL("/?github_connected=1", url.origin));
    response.cookies.set(GITHUB_SESSION_COOKIE, signedCookie, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 8,
    });
    response.cookies.delete(GITHUB_STATE_COOKIE);
    return response;
  } catch {
    return NextResponse.redirect(
      new URL("/?github_error=oauth_callback_exception", url.origin)
    );
  }
}
