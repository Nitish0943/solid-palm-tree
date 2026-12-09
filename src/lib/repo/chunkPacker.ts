import type { AstChunk } from "@/lib/schemas/repository";

export function packChunksIntoBatches(
  chunks: AstChunk[],
  maxTokensPerBatch = 3500,
  maxBatches = 4
): AstChunk[][] {
  const batches: AstChunk[][] = [];
  let currentBatch: AstChunk[] = [];
  let currentTokens = 0;

  for (const chunk of chunks) {
    if (batches.length >= maxBatches) break;
    if (chunk.tokenEstimate > maxTokensPerBatch && currentBatch.length === 0) {
      batches.push([chunk]);
      continue;
    }
    if (
      currentTokens + chunk.tokenEstimate > maxTokensPerBatch &&
      currentBatch.length > 0
    ) {
      batches.push(currentBatch);
      if (batches.length >= maxBatches) break;
      currentBatch = [];
      currentTokens = 0;
    }
    currentBatch.push(chunk);
    currentTokens += chunk.tokenEstimate;
  }

  if (currentBatch.length > 0 && batches.length < maxBatches) {
    batches.push(currentBatch);
  }

  return batches;
}
