/**
 * Normalize pagination parameters to safe values.
 * @param {{ limit?: number, offset?: number }} params
 * @returns {{ limit: number, offset: number }}
 */
export function normalizePagination(params = {}) {
  if (!params) return null;
  const hasLimit = params.limit !== undefined && params.limit !== null && params.limit !== "";
  const hasOffset = params.offset !== undefined && params.offset !== null && params.offset !== "";

  if (!hasLimit && !hasOffset) {
    return null;
  }

  const parsedLimit = Number(params.limit);
  const safeLimit = Math.min(Math.max(Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 50, 1), 100);
  const safeOffset = Math.max(Number(params.offset) || 0, 0);

  return { limit: safeLimit, offset: safeOffset };
}
