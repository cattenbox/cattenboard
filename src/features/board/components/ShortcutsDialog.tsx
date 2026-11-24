import { X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { Button } from '@/components/ui/button';
import type { Messages } from '@/i18n';
import type { Tool } from '@/types';
import { TOOL_LOCK_SHORTCUT, TOOL_SHORTCUTS } from '../canvasShortcuts';

type ShortcutsDialogProps = {
  open: boolean;
  t: Messages;
  onOpenChange: (open: boolean) => void;
};

type Row = { label: string; keys: string };

const MOD = 'Ctrl/Cmd';

/** The reference list of canvas shortcuts and modifier gestures. */
export function ShortcutsDialog({ open, t, onOpenChange }: ShortcutsDialogProps) {
  const labels = t.shortcutLabels;
  const keys = t.shortcutKeys;

  const groups: Array<{ title: string; rows: Row[] }> = [
    {
      title: t.shortcutGroups.tools,
      rows: [
        ...(Object.entries(TOOL_SHORTCUTS) as Array<[Tool, string]>).map(([tool, key]) => ({ label: t.tools[tool], keys: key })),
        { label: t.toolLock, keys: TOOL_LOCK_SHORTCUT },
      ],
    },
    {
      title: t.shortcutGroups.edit,
      rows: [
        { label: labels.undo, keys: `${MOD} + Z` },
        { label: labels.redo, keys: `${MOD} + Shift + Z` },
        { label: labels.copy, keys: `${MOD} + C` },
        { label: labels.cut, keys: `${MOD} + X` },
        { label: labels.paste, keys: `${MOD} + V` },
        { label: labels.duplicate, keys: `${MOD} + D` },
        { label: labels.selectAll, keys: `${MOD} + A` },
        { label: labels.delete, keys: keys.delete },
        { label: labels.nudge, keys: keys.arrows },
{ label: labels.addLinkedNode, keys: `${MOD} + ${keys.arrows}` },
        { label: labels.cycle, keys: 'Tab / Shift + Tab' },
        { label: labels.deselect, keys: 'Esc' },
      ],
    },
    {
      title: t.arrange,
      rows: [
        { label: t.commandLabels.bringForward, keys: `${MOD} + ]` },
        { label: t.commandLabels.sendBackward, keys: `${MOD} + [` },
        { label: t.commandLabels.bringToFront, keys: `${MOD} + Shift + ]` },
        { label: t.commandLabels.sendToBack, keys: `${MOD} + Shift + [` },
        { label: t.commandLabels.group, keys: `${MOD} + G` },
        { label: t.commandLabels.ungroup, keys: `${MOD} + Shift + G` },
        { label: `${t.commandLabels.lock} / ${t.commandLabels.unlock}`, keys: `${MOD} + Shift + L` },
      ],
    },
    {
      title: t.shortcutGroups.view,
      rows: [
        { label: labels.zoomIn, keys: `${MOD} + +` },
        { label: labels.zoomOut, keys: `${MOD} + -` },
        { label: labels.zoomReset, keys: `${MOD} + 0` },
        { label: labels.zoomToFit, keys: 'Shift + 1' },
        { label: labels.zoomToSelection, keys: 'Shift + 2' },
        { label: labels.zoomWheel, keys: keys.scroll },
        { label: labels.pan, keys: keys.pan },
      ],
    },
    {
      title: t.shortcutGroups.gestures,
      rows: [
        { label: labels.square, keys: 'Shift' },
        { label: labels.fromCenter, keys: 'Alt' },
        { label: labels.dragDuplicate, keys: keys.altDrag },
        { label: labels.freePlacement, keys: keys.modDrag },
        { label: labels.addToSelection, keys: keys.modClick },
        { label: labels.marquee, keys: keys.dragCanvas },
        { label: labels.newText, keys: keys.dblClickCanvas },
{ label: labels.editConnectorLabel, keys: keys.dblClickConnector },
      ],
    },
  ];

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] grid max-h-[min(760px,calc(100vh-40px))] w-[min(760px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
          <div className="flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="m-0 text-xl font-black text-slate-950 dark:text-slate-50">{t.shortcutsTitle}</Dialog.Title>
              <Dialog.Description className="m-0 text-sm text-slate-500 dark:text-slate-400">{t.shortcutsHint}</Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <Button type="button" variant="ghost" size="icon-sm" aria-label={t.close}>
                <X size={16} />
              </Button>
            </Dialog.Close>
          </div>
          <div className="grid grid-cols-2 gap-x-8 gap-y-5 max-[680px]:grid-cols-1">
            {groups.map((group) => (
              <section key={group.title}>
                <h3 className="m-0 mb-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{group.title}</h3>
                <dl className="m-0 grid gap-1.5">
                  {group.rows.map((row) => (
                    <div key={row.label} className="flex items-baseline justify-between gap-4 text-sm">
                      <dt className="text-slate-700 dark:text-slate-300">{row.label}</dt>
                      <dd className="m-0 shrink-0 font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">{row.keys}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
