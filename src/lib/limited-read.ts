export class BodyTooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`Body is larger than ${limit} bytes`);
    this.name = 'BodyTooLargeError';
  }
}

export async function readLimited(
  chunks: AsyncIterable<Uint8Array>,
  limit: number,
  declaredLength?: number | null,
): Promise<Buffer> {
  if (declaredLength != null && declaredLength > limit) throw new BodyTooLargeError(limit);
  const parts: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of chunks) {
    total += chunk.length;
    if (total > limit) throw new BodyTooLargeError(limit);
    parts.push(chunk);
  }
  return Buffer.concat(parts, total);
}
