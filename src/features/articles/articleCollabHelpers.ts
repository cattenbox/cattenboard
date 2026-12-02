import type * as Y from 'yjs';

/**
 * Computes the minimal common-prefix / common-suffix diff between `yText.toString()`
 * and `nextValue` and applies ONLY that minimal `delete` + `insert` slice inside a
 * single `Y.Doc` transaction. Prevents concurrent title duplication when two users
 * edit the collaborative article title simultaneously.
 */
export function applyMinimalYTextDiff(yText: Y.Text, nextValue: string): boolean {
  const current = yText.toString();
  if (current === nextValue) return false;

  const minLen = Math.min(current.length, nextValue.length);
  let prefix = 0;
  while (prefix < minLen && current.charCodeAt(prefix) === nextValue.charCodeAt(prefix)) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    current.charCodeAt(current.length - 1 - suffix) ===
      nextValue.charCodeAt(nextValue.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  const deleteCount = current.length - prefix - suffix;
  const inserted = nextValue.slice(prefix, nextValue.length - suffix);

  const apply = () => {
    if (deleteCount > 0) {
      yText.delete(prefix, deleteCount);
    }
    if (inserted.length > 0) {
      yText.insert(prefix, inserted);
    }
  };

  if (yText.doc) {
    yText.doc.transact(apply);
  } else {
    apply();
  }

  return true;
}

/**
 * Returns true if a brand-new collaborative article's `Y.Doc` should be seeded ONCE
 * from `initialDraft` (e.g. AI Synthesize Article or Bookmark-to-Article).
 */
export function shouldSeedCollabInitialDraft(params: {
  hasInitialDraft: boolean;
  readOnly: boolean;
  articleLoading: boolean;
  alreadySeededKey: string | null;
  draftKey: string;
  yTitleLength: number;
  editorIsEmpty: boolean;
}): boolean {
  if (!params.hasInitialDraft || params.readOnly || params.articleLoading) {
    return false;
  }
  if (params.alreadySeededKey === params.draftKey) {
    return false;
  }
  return params.yTitleLength === 0 && params.editorIsEmpty;
}
