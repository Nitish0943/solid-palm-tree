import { Schema } from "firebase/ai";
import { z } from "zod";
import type { GenerativeModelLike } from "@/lib/debug/analyzer";
import { isFirebaseAIPermissionError } from "@/lib/debug/geminiError";
import {
  extractJsonFromModelText,
  requestServerGeminiFallback,
} from "@/lib/debug/geminiFallback";
import {
  FeedbackSentimentReportSchema,
  type FeedbackSentimentReport,
  type GitHubFeedbackBundle,
  type GitHubFeedbackItem,
} from "@/lib/schemas/repository";

const RawSentimentPayloadSchema = z.object({
  satisfactionTrend: z.enum(["positive", "mixed", "negative"]),
  topReportedProblems: z.array(z.string()).default([]),
  recurringComplaints: z.array(z.string()).default([]),
  featureRequests: z.array(z.string()).default([]),
  repeatedBugPatterns: z.array(z.string()).default([]),
  analyzedItems: z
    .array(
      z.object({
        kind: z.enum(["issue", "pull_request", "review_comment"]),
        number: z.number().int(),
        title: z.string(),
        sentiment: z.enum(["positive", "negative", "neutral"]),
        summary: z.string(),
      })
    )
    .default([]),
});

const POSITIVE_TERMS = [
  "thanks",
  "great",
  "awesome",
  "clean",
  "works well",
  "resolved",
  "nice",
  "love",
  "helpful",
  "lgtm",
];

const NEGATIVE_TERMS = [
  "bug",
  "crash",
  "broken",
  "fail",
  "error",
  "regression",
  "slow",
  "vulnerability",
  "issue",
  "frustrating",
  "hang",
  "undefined",
  "leak",
];

const FEATURE_TERMS = [
  "feature",
  "support",
  "enhancement",
  "request",
  "would be nice",
  "add ",
  "allow ",
];

function classifyItemDeterministically(
  item: GitHubFeedbackItem
): "positive" | "negative" | "neutral" {
  const haystack = `${item.title} ${item.body}`.toLowerCase();
  const posHits = POSITIVE_TERMS.filter((t) => haystack.includes(t)).length;
  const negHits = NEGATIVE_TERMS.filter((t) => haystack.includes(t)).length;
  if (negHits > posHits) return "negative";
  if (posHits > negHits) return "positive";
  return "neutral";
}

export function runDeterministicFeedbackSentiment(
  feedback: GitHubFeedbackBundle
): FeedbackSentimentReport {
  if (!feedback.accessible || feedback.items.length === 0) {
    return FeedbackSentimentReportSchema.parse({
      accessible: feedback.accessible,
      unavailableReason:
        feedback.unavailableReason ??
        "No accessible GitHub issues, pull requests, or review comments were found.",
      analyzedCount: 0,
      sentimentCounts: { positive: 0, negative: 0, neutral: 0 },
      satisfactionTrend: "unavailable",
      topReportedProblems: [],
      recurringComplaints: [],
      featureRequests: [],
      repeatedBugPatterns: [],
      analyzedItems: [],
    });
  }

  const analyzedItems = feedback.items.slice(0, 25).map((item) => {
    const sentiment = classifyItemDeterministically(item);
    return {
      kind: item.kind,
      number: item.number,
      title: item.title,
      sentiment,
      summary: (item.body || item.title).slice(0, 140),
    };
  });

  const positive = analyzedItems.filter((i) => i.sentiment === "positive").length;
  const negative = analyzedItems.filter((i) => i.sentiment === "negative").length;
  const neutral = analyzedItems.filter((i) => i.sentiment === "neutral").length;

  const satisfactionTrend: FeedbackSentimentReport["satisfactionTrend"] =
    negative > positive + neutral
      ? "negative"
      : positive > negative
        ? "positive"
        : "mixed";

  const topReportedProblems = feedback.items
    .filter((item) => classifyItemDeterministically(item) === "negative")
    .slice(0, 5)
    .map((item) => `#${item.number}: ${item.title}`);

  const featureRequests = feedback.items
    .filter((item) => {
      const text = `${item.title} ${item.body}`.toLowerCase();
      return FEATURE_TERMS.some((term) => text.includes(term));
    })
    .slice(0, 5)
    .map((item) => `#${item.number}: ${item.title}`);

  return FeedbackSentimentReportSchema.parse({
    accessible: true,
    analyzedCount: analyzedItems.length,
    sentimentCounts: { positive, negative, neutral },
    satisfactionTrend,
    topReportedProblems,
    recurringComplaints: topReportedProblems.slice(0, 3),
    featureRequests,
    repeatedBugPatterns: topReportedProblems.slice(0, 3),
    analyzedItems,
  });
}

const SENTIMENT_RESPONSE_SCHEMA = Schema.object({
  properties: {
    satisfactionTrend: Schema.enumString({
      enum: ["positive", "mixed", "negative"],
    }),
    topReportedProblems: Schema.array({ items: Schema.string() }),
    recurringComplaints: Schema.array({ items: Schema.string() }),
    featureRequests: Schema.array({ items: Schema.string() }),
    repeatedBugPatterns: Schema.array({ items: Schema.string() }),
    analyzedItems: Schema.array({
      items: Schema.object({
        properties: {
          kind: Schema.enumString({
            enum: ["issue", "pull_request", "review_comment"],
          }),
          number: Schema.integer(),
          title: Schema.string(),
          sentiment: Schema.enumString({
            enum: ["positive", "negative", "neutral"],
          }),
          summary: Schema.string(),
        },
      }),
    }),
  },
});

export async function analyzeFeedbackSentiment(
  feedback: GitHubFeedbackBundle,
  model?: GenerativeModelLike | null
): Promise<FeedbackSentimentReport> {
  if (!feedback.accessible || feedback.items.length === 0) {
    return runDeterministicFeedbackSentiment(feedback);
  }

  if (!model) {
    return runDeterministicFeedbackSentiment(feedback);
  }

  const boundedItems = feedback.items.slice(0, 20);
  const prompt = [
    "You are ProofPatch Sentiment Analyzer.",
    "Analyze ONLY the accessible GitHub issues, PRs, and review comments below.",
    "Separate developer feedback sentiment from technical code analysis.",
    "Do NOT invent feedback items that are not listed below.",
    "",
    ...boundedItems.map(
      (item) =>
        `[${item.kind} #${item.number}] (${item.state}) ${item.title}\n${item.body.slice(0, 400)}`
    ),
  ].join("\n\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    let rawText: string;
    try {
      const res = await model.generateContent(
        {
          contents: [{ role: "user", parts: [{ type: "text", text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: SENTIMENT_RESPONSE_SCHEMA,
            temperature: 0.1,
            maxOutputTokens: 1500,
          },
        },
        { signal: controller.signal }
      );
      rawText = res.response.text();
    } catch (err) {
      if (isFirebaseAIPermissionError(err)) {
        const fbText = await requestServerGeminiFallback({
          prompt: `${prompt}\n\nReturn ONLY valid JSON: { "satisfactionTrend": "positive"|"mixed"|"negative", "topReportedProblems": string[], "recurringComplaints": string[], "featureRequests": string[], "repeatedBugPatterns": string[], "analyzedItems": [{ "kind": "issue"|"pull_request"|"review_comment", "number": number, "title": string, "sentiment": "positive"|"negative"|"neutral", "summary": string }] }`,
          temperature: 0.1,
          maxOutputTokens: 1500,
        });
        if (!fbText) throw err;
        rawText = fbText;
      } else {
        throw err;
      }
    }

    const validated = RawSentimentPayloadSchema.safeParse(
      extractJsonFromModelText(rawText)
    );
    if (!validated.success) {
      return runDeterministicFeedbackSentiment(feedback);
    }
    const parsed = validated.data;

    const positive = parsed.analyzedItems.filter((i) => i.sentiment === "positive").length;
    const negative = parsed.analyzedItems.filter((i) => i.sentiment === "negative").length;
    const neutral = parsed.analyzedItems.filter((i) => i.sentiment === "neutral").length;

    return FeedbackSentimentReportSchema.parse({
      accessible: true,
      analyzedCount: parsed.analyzedItems.length,
      sentimentCounts: { positive, negative, neutral },
      satisfactionTrend: parsed.satisfactionTrend,
      topReportedProblems: parsed.topReportedProblems,
      recurringComplaints: parsed.recurringComplaints,
      featureRequests: parsed.featureRequests,
      repeatedBugPatterns: parsed.repeatedBugPatterns,
      analyzedItems: parsed.analyzedItems,
    });
  } catch {
    // Fall back gracefully to deterministic feedback classification on transient Gemini errors.
    return runDeterministicFeedbackSentiment(feedback);
  } finally {
    clearTimeout(timer);
  }
}
