import { NextResponse } from "next/server";
import { z } from "zod";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit";

const ServerGeminiRequestSchema = z.object({
  prompt: z.string().min(5).max(40000),
  temperature: z.number().min(0).max(1).default(0.1),
  maxOutputTokens: z.number().int().min(128).max(4096).default(2048),
});

const UPSTREAM_TIMEOUT_MS = 20_000;

export async function POST(request: Request) {
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return NextResponse.json(
      { error: "Cross-site requests to Gemini proxy are forbidden." },
      { status: 403 }
    );
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      { error: "Server GEMINI_API_KEY is not configured." },
      { status: 503 }
    );
  }

  const ip = getClientIp(request);
  const limit = checkRateLimit(`gemini-fallback:${ip}`, 20, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded." },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = ServerGeminiRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid Gemini request payload." },
      { status: 400 }
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: parsed.data.prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: parsed.data.temperature,
            maxOutputTokens: parsed.data.maxOutputTokens,
          },
        }),
        cache: "no-store",
        signal: controller.signal,
      }
    );

    if (!res.ok) {
      return NextResponse.json(
        { error: `Gemini API returned HTTP ${res.status}.` },
        { status: 502 }
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return NextResponse.json(
        { error: "Gemini API returned an empty candidate." },
        { status: 502 }
      );
    }

    return NextResponse.json({ text });
  } catch {
    if (controller.signal.aborted) {
      return NextResponse.json(
        { error: "Gemini Developer API request timed out." },
        { status: 504 }
      );
    }
    return NextResponse.json(
      { error: "Failed to reach Gemini Developer API." },
      { status: 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}
