import { NextResponse } from "next/server";
import { z } from "zod";
import { verifyRepositoryRepair } from "@/lib/repo/sandboxVerifier";
import { RepoRepairProposalSchema } from "@/lib/schemas/repository";
import { checkRateLimit, getClientIp } from "@/lib/security/rateLimit";

const RepoVerifyRequestSchema = z.object({
  proposal: RepoRepairProposalSchema,
  fileContents: z
    .record(z.string().max(300), z.string().max(250_000))
    .refine(
      (record) => Object.keys(record).length <= 120,
      "At most 120 indexed repository files can be verified per request."
    ),
  packageDependencies: z.array(z.string().max(120)).max(200).optional(),
});

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limitResult = checkRateLimit(`repo-verify:${ip}`, 30, 60_000);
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
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = RepoVerifyRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Verification payload validation failed.",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 }
    );
  }

  const report = await verifyRepositoryRepair(parsed.data);
  return NextResponse.json(report);
}
