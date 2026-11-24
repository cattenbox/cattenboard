export type ShortcutEvent = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean };

export function isSaveShortcut(event: ShortcutEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's';
}

export function hasUnsavedChanges(changeVersion: number, savedVersion: number): boolean {
  return changeVersion > savedVersion;
}

export function resolveSaveStatusLabel({
  dirty,
  saving,
  status,
  unsavedLabel,
  failedLabel,
}: {
  dirty: boolean;
  saving: boolean;
  status: string;
  unsavedLabel: string;
  failedLabel: string;
}): string {
  if (saving || status === failedLabel) return status;
  if (dirty) return unsavedLabel;
  return status;
}
