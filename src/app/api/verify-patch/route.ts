import { NextResponse } from "next/server";
import { z } from "zod";
import { runProofGate } from "@/lib/debug/proofGate";
import {
  DebugResultSchema,
  InvestigationInputSchema,
} from "@/lib/schemas/investigation";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit";

const VerifyPatchRequestSchema = z.object({
  input: InvestigationInputSchema,
  diagnosis: DebugResultSchema,
});

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limitResult = checkRateLimit(`verify-patch:${ip}`, 30, 60_000);
  if (!limitResult.allowed) {
    return NextResponse.json(
      { error: "Rate limit exceeded." },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = VerifyPatchRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Request validation failed.",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 }
    );
  }

  const proofGateResult = runProofGate(parsed.data.input, parsed.data.diagnosis);
  return NextResponse.json(proofGateResult);
}
