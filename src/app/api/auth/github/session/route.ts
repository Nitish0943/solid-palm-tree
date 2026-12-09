import { NextResponse } from "next/server";
import {
  getGitHubOAuthStatus,
  getGitHubSessionFromRequest,
} from "@/lib/github/oauth";

export async function GET(request: Request) {
  const oauthStatus = getGitHubOAuthStatus();
  const session = getGitHubSessionFromRequest(request);

  return NextResponse.json({
    configured: oauthStatus.configured,
    missingKeys: oauthStatus.missingKeys,
    authenticated: Boolean(session),
    login: session?.login ?? null,
    avatarUrl: session?.avatarUrl ?? null,
    scope: session?.scope ?? null,
  });
}
