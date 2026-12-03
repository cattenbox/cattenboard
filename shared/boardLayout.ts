// Shared types and deterministic layout-check constants for `check_board_layout`.
// Pure TypeScript with zero browser/DOM/Konva dependencies so both server/ and src/ can import it.

export const LAYOUT_ISSUE_CODES = [
  'node_overlap',
  'text_overflow',
  'frame_out_of_bounds',
  'dangling_connector',
  'extreme_aspect_ratio',
] as const;

export type LayoutIssueCode = (typeof LAYOUT_ISSUE_CODES)[number];

export type LayoutIssueSeverity = 'error' | 'warning';

export type LayoutRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type LayoutTranslationVector = {
  dx: number;
  dy: number;
};

export type LayoutMinSize = {
  minWidth: number;
  minHeight: number;
};

export type LayoutBalancedSize = {
  width: number;
  height: number;
};

export type LayoutCheckSuggestion = {
  action: string;
  /** Minimal separation translation vector for `node_overlap` (applied to `shapeIds[1]`). */
  translate?: LayoutTranslationVector;
  /** Recommended minimum outer box dimensions for `text_overflow`. */
  minSize?: LayoutMinSize;
  /** Recommended expanded parent frame rect for `frame_out_of_bounds`. */
  expandedFrame?: LayoutRect;
  /** Missing bound target IDs for `dangling_connector`. */
  missingBindingIds?: string[];
  /** Recommended balanced dimensions for `extreme_aspect_ratio`. */
  balancedSize?: LayoutBalancedSize;
};

export type LayoutCheckIssue = {
  code: LayoutIssueCode;
  severity: LayoutIssueSeverity;
  shapeIds: string[];
  frameId?: string;
  message: string;
  /** Overlap pixel area (populated for `node_overlap`). */
  overlapArea?: number;
  /** `intersectionArea / min(areaA, areaB)` (populated for `node_overlap`). */
  overlapRatio?: number;
  /** Estimated rendered text width in px (populated for `text_overflow`). */
  estimatedWidth?: number;
  /** Estimated rendered text height in px (populated for `text_overflow`). */
  estimatedHeight?: number;
  /** Available inner text width in px (populated for `text_overflow`). */
  availableWidth?: number;
  /** Available inner text height in px (populated for `text_overflow`). */
  availableHeight?: number;
  /** Computed `max(w, h) / min(w, h)` (populated for `extreme_aspect_ratio`). */
  aspectRatio?: number;
  suggestion: LayoutCheckSuggestion;
};

export type BoardLayoutCheckOptions = {
  /** Optional Frame ID to scope layout checks to that Frame and shapes inside/overlapping it. */
  frameId?: string;
};

export type BoardLayoutCheckReport = {
  ok: boolean;
  checkedAt: string;
  shapeCount: number;
  issueCount: number;
  countsByCode: Record<LayoutIssueCode, number>;
  issues: LayoutCheckIssue[];
  summary: string;
};

// ── Deterministic layout check thresholds ──

export const NODE_OVERLAP_RATIO_THRESHOLD = 0.15;
export const NODE_SEPARATION_GAP_PX = 16;

export const TEXT_OVERFLOW_TOLERANCE_RATIO = 0.1;
export const TEXT_LINE_HEIGHT_FACTOR = 1.35;
export const TEXT_CJK_WIDTH_FACTOR = 1.0;
export const TEXT_LATIN_WIDTH_FACTOR = 0.58;

export const FRAME_HEADER_HEIGHT_PX = 44;
export const FRAME_INNER_PADDING_PX = 16;
export const FRAME_BOUNDS_TOLERANCE_PX = 4;

export const EXTREME_ASPECT_RATIO_LIMIT = 8;

export function createEmptyLayoutCounts(): Record<LayoutIssueCode, number> {
  return {
    node_overlap: 0,
    text_overflow: 0,
    frame_out_of_bounds: 0,
    dangling_connector: 0,
    extreme_aspect_ratio: 0,
  };
}

export function isLayoutIssueCode(value: unknown): value is LayoutIssueCode {
  return typeof value === 'string' && (LAYOUT_ISSUE_CODES as readonly string[]).includes(value);
}

export function isBoardLayoutCheckReport(value: unknown): value is BoardLayoutCheckReport {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.ok === 'boolean' &&
    typeof record.checkedAt === 'string' &&
    typeof record.shapeCount === 'number' &&
    typeof record.issueCount === 'number' &&
    Boolean(record.countsByCode && typeof record.countsByCode === 'object') &&
    Array.isArray(record.issues) &&
    typeof record.summary === 'string'
  );
}
