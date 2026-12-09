export function stripMarkdownJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenced ? fenced[1].trim() : trimmed;
}

export function extractJsonFromModelText(rawText: string): unknown {
  const cleaned = stripMarkdownJsonFences(rawText);
  return JSON.parse(cleaned);
}

/**
 * Fallback helper that proxies Gemini prompts through `/api/ai/gemini` in browser contexts
 * when direct Firebase AI Logic calls return 403/permission-denied.
 */
export async function requestServerGeminiFallback(params: {
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
}): Promise<string | null> {
  if (typeof window === "undefined") {
    return null;
  }

  try {
    const res = await fetch("/api/ai/gemini", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: params.prompt,
        temperature: params.temperature ?? 0.1,
        maxOutputTokens: params.maxOutputTokens ?? 2048,
      }),
      signal: params.signal,
    });

    if (!res.ok) {
      return null;
    }

    const data = (await res.json()) as { text?: unknown };
    return typeof data.text === "string" && data.text.length > 0 ? data.text : null;
  } catch {
    return null;
  }
}
