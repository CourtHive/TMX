/** A refused generation in words: the factory's error message, and its reason when it gives one. */
export function generationRefusalMessage(result: any): string {
  const info = typeof result?.info === 'string' ? result.info : undefined;
  return [result?.error?.message || 'Error', info].filter(Boolean).join(': ');
}
