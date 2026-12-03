// The slice of a Cantina finding this extension uses. Field names follow the Cantina API's
// Finding object (GET /api/v0/repositories/{repo_id}/findings).

export const SEVERITIES = [
  'critical',
  'high',
  'medium',
  'low',
  'informational',
  'gas_optimization',
  'unknown',
] as const;

export type Severity = (typeof SEVERITIES)[number];

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  informational: 'Informational',
  gas_optimization: 'Gas',
  unknown: 'Unrated',
};

/** Inclusive line range, numbered as Cantina reports it. */
export interface LineRange {
  start: number;
  end: number;
}

export interface RelatedFile {
  path: string;
  /** Null when the finding names a file but no lines. */
  lines: LineRange | null;
  language?: string;
  /** The code Cantina captured for those lines. Used to re-anchor the range when the file has changed. */
  relevantContent: string | null;
}

export interface Finding {
  id: string;
  number: number | null;
  title: string;
  description: string;
  status: string;
  severity: Severity;
  relatedFiles: RelatedFile[];
  createdBy?: string;
  labels: string[];
}

export function findingLabel(finding: Finding): string {
  return finding.number === null ? finding.title : `#${finding.number} ${finding.title}`;
}

export function locationLabel(file: RelatedFile): string {
  if (!file.lines) return file.path;
  const { start, end } = file.lines;
  return start === end ? `${file.path}:${start}` : `${file.path}:${start}-${end}`;
}
