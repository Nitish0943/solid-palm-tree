import { NextResponse } from "next/server";
import { GitHubApiError } from "@/lib/github/client";
import { getGitHubSessionFromRequest } from "@/lib/github/oauth";
import { publishVerifiedRepairToGitHub } from "@/lib/github/publisher";
import { GitHubPublishRequestSchema } from "@/lib/schemas/repository";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit";

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limitResult = checkRateLimit(`publish:${ip}`, 10, 60_000);
  if (!limitResult.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded." },
      { status: 429 }
    );
  }

  const session = getGitHubSessionFromRequest(request);
  if (!session) {
    return NextResponse.json(
      {
        error:
          "GitHub OAuth authentication is required to create branches and pull requests.",
      },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = GitHubPublishRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid publish request.",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 }
    );
  }

  try {
    const result = await publishVerifiedRepairToGitHub({
      request: parsed.data,
      token: session.accessToken,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof GitHubApiError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status === 403 ? 403 : error.status === 404 ? 404 : 502 }
      );
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to publish Pull Request.",
      },
      { status: 400 }
    );
  }
}
