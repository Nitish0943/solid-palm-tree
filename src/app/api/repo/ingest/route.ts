import { NextResponse } from "next/server";
import { z } from "zod";
import { GitHubApiError } from "@/lib/github/client";
import { getGitHubSessionFromRequest } from "@/lib/github/oauth";
import { ingestGitHubRepository } from "@/lib/repo/ingestion";
import { parseGitHubRepoUrl } from "@/lib/schemas/repository";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit";

const IngestRequestSchema = z.object({
  repoUrl: z.string().trim().min(3, "Repository URL is required.").max(300),
});

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limitResult = checkRateLimit(`ingest:${ip}`, 10, 60_000);
  if (!limitResult.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded. Please retry shortly." },
      {
        status: 429,
        headers: { "Retry-After": String(limitResult.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = IngestRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid repository request." },
      { status: 400 }
    );
  }

  if (!parseGitHubRepoUrl(parsed.data.repoUrl)) {
    return NextResponse.json(
      {
        error:
          "Invalid GitHub repository URL. Only https://github.com/<owner>/<repo> or <owner>/<repo> is permitted.",
      },
      { status: 400 }
    );
  }

  const session = getGitHubSessionFromRequest(request);

  try {
    const bundle = await ingestGitHubRepository({
      repoUrl: parsed.data.repoUrl,
      githubToken: session?.accessToken,
    });
    return NextResponse.json(bundle);
  } catch (error) {
    if (error instanceof GitHubApiError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status === 404 ? 404 : error.status === 401 ? 401 : 502 }
      );
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Repository ingestion failed.",
      },
      { status: 500 }
    );
  }
}
