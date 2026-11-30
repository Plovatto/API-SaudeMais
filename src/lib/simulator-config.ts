import type { z } from 'zod';

export function parseConfig<T extends z.ZodType>(schema: T, input: unknown, label: string): z.infer<T> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`Invalid ${label} configuration\n- ${problems.join('\n- ')}`);
}
