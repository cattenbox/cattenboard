import type { ReactElement } from 'react';
import { ChevronRight } from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import type { Messages } from '@/i18n';
import type { BoardCommand } from '../canvasShortcuts';

export type CanvasContextMenuState = {
  selectionCount: number;
  /** Selected shapes that are not locked. */
  editableCount: number;
  hasLocked: boolean;
  hasGroup: boolean;
  canPaste: boolean;
};

type CanvasContextMenuProps = {
  children: ReactElement;
  disabled?: boolean;
  state: CanvasContextMenuState;
  t: Messages;
  onCommand: (command: BoardCommand) => void;
};

const MOD = 'Ctrl/Cmd';

const contentClassName =
  'z-[120] min-w-52 overflow-hidden rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95';
const itemClassName =
  'flex cursor-pointer items-center justify-between gap-6 rounded-md px-2 py-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-[disabled]:cursor-not-allowed data-[disabled]:opacity-45';
const shortcutClassName = 'font-mono text-[11px] text-muted-foreground';
const separatorClassName = 'my-1 h-px bg-foreground/10';

/** Right-click menu for the canvas. What it offers follows the current selection. */
export function CanvasContextMenu({ children, disabled, state, t, onCommand }: CanvasContextMenuProps) {
  const labels = t.commandLabels;
  const { selectionCount, editableCount, hasLocked, hasGroup, canPaste } = state;

  const item = (command: BoardCommand, label: string, shortcut?: string, enabled = true) => (
    <ContextMenu.Item key={command} className={itemClassName} disabled={!enabled} onSelect={() => onCommand(command)}>
      <span>{label}</span>
      {shortcut ? <span className={shortcutClassName}>{shortcut}</span> : null}
    </ContextMenu.Item>
  );

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={contentClassName}>
          {selectionCount > 0 ? (
            <>
              {item('cut', labels.cut, `${MOD}+X`, editableCount > 0)}
              {item('copy', labels.copy, `${MOD}+C`)}
            </>
          ) : null}
          {item('paste', labels.paste, `${MOD}+V`, canPaste)}
          {editableCount > 0 ? (
            <>
              {item('duplicate', labels.duplicate, `${MOD}+D`)}
              {item('delete', labels.delete, 'Del')}
              <ContextMenu.Separator className={separatorClassName} />
              {item('bringToFront', labels.bringToFront, `${MOD}+Shift+]`)}
              {item('bringForward', labels.bringForward, `${MOD}+]`)}
              {item('sendBackward', labels.sendBackward, `${MOD}+[`)}
              {item('sendToBack', labels.sendToBack, `${MOD}+Shift+[`)}
            </>
          ) : null}
          {editableCount > 1 ? (
            <>
              <ContextMenu.Separator className={separatorClassName} />
              <ContextMenu.Sub>
                <ContextMenu.SubTrigger className={itemClassName}>
                  <span>{labels.align}</span>
                  <ChevronRight size={14} />
                </ContextMenu.SubTrigger>
                <ContextMenu.Portal>
                  <ContextMenu.SubContent className={contentClassName} sideOffset={4}>
                    {item('alignLeft', labels.alignLeft)}
                    {item('alignCenterX', labels.alignCenterX)}
                    {item('alignRight', labels.alignRight)}
                    <ContextMenu.Separator className={separatorClassName} />
                    {item('alignTop', labels.alignTop)}
                    {item('alignCenterY', labels.alignCenterY)}
                    {item('alignBottom', labels.alignBottom)}
                    <ContextMenu.Separator className={separatorClassName} />
                    {item('distributeHorizontal', labels.distributeHorizontal, undefined, editableCount > 2)}
                    {item('distributeVertical', labels.distributeVertical, undefined, editableCount > 2)}
                  </ContextMenu.SubContent>
                </ContextMenu.Portal>
              </ContextMenu.Sub>
              {item('group', labels.group, `${MOD}+G`)}
            </>
          ) : null}
          {editableCount > 0 ? item('frameSelection', labels.frameSelection, 'Shift+F') : null}
          {editableCount > 0 && hasGroup ? item('ungroup', labels.ungroup, `${MOD}+Shift+G`) : null}
          {selectionCount > 0 ? (
            <>
              <ContextMenu.Separator className={separatorClassName} />
              {hasLocked ? item('unlock', labels.unlock, `${MOD}+Shift+L`) : item('lock', labels.lock, `${MOD}+Shift+L`)}
            </>
          ) : null}
          <ContextMenu.Separator className={separatorClassName} />
          {item('selectAll', labels.selectAll, `${MOD}+A`)}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
