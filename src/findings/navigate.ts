// Stepping from finding to finding in the open file, the way F8 steps through problems.

export interface Step {
  /** Zero-based line to move to. */
  line: number;
  /** Which stop this is, counting from 1, and how many there are in the file. */
  position: number;
  total: number;
  /** True when the step went past the last stop back to the first, or the other way round. */
  wrapped: boolean;
}

/**
 * The stop after (`direction` 1) or before (-1) `line`, among the lines where findings start.
 * Findings that start on the same line are one stop: moving to that line shows all of them.
 * Past the end it wraps round, so the command can be pressed again and again. Null when the
 * file has no findings.
 */
export function step(starts: readonly number[], line: number, direction: 1 | -1): Step | null {
  const stops = [...new Set(starts)].sort((a, b) => a - b);
  if (stops.length === 0) return null;
  let index = direction === 1 ? stops.findIndex((at) => at > line) : stops.findLastIndex((at) => at < line);
  const wrapped = index === -1;
  if (wrapped) index = direction === 1 ? 0 : stops.length - 1;
  return { line: stops[index], position: index + 1, total: stops.length, wrapped };
}
