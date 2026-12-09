import { NextResponse } from "next/server";
import { z } from "zod";
import { encodeSignedSession, GITHUB_SESSION_COOKIE } from "@/lib/github/oauth";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit";

const TokenAuthSchema = z.object({
  token: z.string().trim().min(10, "Enter a valid GitHub access token.").max(300),
});

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`gh-token:${ip}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many authentication attempts. Try again shortly." },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = TokenAuthSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid token format." },
      { status: 400 }
    );
  }

  try {
    const userRes = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${parsed.data.token}`,
        "User-Agent": "ProofPatch-App",
      },
      cache: "no-store",
    });

    if (!userRes.ok) {
      return NextResponse.json(
        {
          error:
            userRes.status === 401
              ? "GitHub rejected that token (401 Unauthorized)."
              : `GitHub verification failed (${userRes.status}).`,
        },
        { status: 401 }
      );
    }

    const userJson = (await userRes.json()) as {
      login?: string;
      avatar_url?: string;
    };
    if (!userJson.login) {
      return NextResponse.json(
        { error: "GitHub user profile did not include a login." },
        { status: 400 }
      );
    }

    const scope = userRes.headers.get("x-oauth-scopes") ?? "fine-grained";
    const signedCookie = encodeSignedSession({
      accessToken: parsed.data.token,
      login: userJson.login,
      avatarUrl: userJson.avatar_url ?? null,
      scope,
      issuedAt: Date.now(),
    });

    const response = NextResponse.json({
      authenticated: true,
      login: userJson.login,
      avatarUrl: userJson.avatar_url ?? null,
      scope,
    });

    response.cookies.set(GITHUB_SESSION_COOKIE, signedCookie, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 8,
    });
    return response;
  } catch {
    return NextResponse.json(
      { error: "Unable to reach GitHub API to verify token." },
      { status: 502 }
    );
  }
}
