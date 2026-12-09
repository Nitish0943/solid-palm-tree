import type { InvestigationInput } from "@/lib/schemas/investigation";

export const SAMPLE_INVESTIGATION: InvestigationInput = {
  language: "typescript",
  errorLog: `TypeError: Cannot read properties of undefined (reading 'trim')
    at normalizeUserEmail (src/utils/userParser.ts:7:20)
    at parseCheckoutPayload (src/services/checkout.ts:19:17)`,
  sourceFiles: [
    {
      id: "sample-file-1",
      fileName: "src/utils/userParser.ts",
      content: `export interface RawUser {
  id: string;
  email?: string | null;
}

export function normalizeUserEmail(user: RawUser): string {
  return user.email.trim().toLowerCase();
}`,
    },
  ],
  expectedBehavior:
    "normalizeUserEmail should safely return an empty string or throw a descriptive ValidationError when user.email is null or undefined.",
};
