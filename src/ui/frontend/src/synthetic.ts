export const DEFAULT_CENTER_FIELD = 3350;

export function parseNoiseSeed(value: string): string | undefined {
  const input = value.trim();
  if (!input) return '0';
  if (!/^[+-]?\d+$/.test(input)) return undefined;
  const seed = BigInt(input);
  return seed >= -(1n << 63n) && seed < (1n << 63n) ? String(seed) : undefined;
}
