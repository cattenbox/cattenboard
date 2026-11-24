import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Messages } from '@/i18n';
import { normalizeLinkUrl } from '../articleLink';
import { type DismissReason, useDismiss } from '../useDismiss';

export const articleLinkPopoverWidth = 320;

type ArticleLinkPopoverProps = {
  initialUrl: string;
  hasLink: boolean;
  x: number;
  y: number;
  t: Messages;
  onApply: (href: string) => void;
  onRemove: () => void;
  onClose: (reason?: DismissReason) => void;
};

export function ArticleLinkPopover({ initialUrl, hasLink, x, y, t, onApply, onRemove, onClose }: ArticleLinkPopoverProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [value, setValue] = useState(initialUrl);
  const [invalid, setInvalid] = useState(false);

  useDismiss(true, onClose, formRef);

  return (
    <form
      ref={formRef}
      role="dialog"
      aria-label={t.setLink}
      className="fixed z-[140] grid gap-2 rounded-lg border border-slate-200 bg-white p-2 shadow-xl"
      style={{ left: x, top: y, width: articleLinkPopoverWidth }}
      onSubmit={(event) => {
        event.preventDefault();
        const result = normalizeLinkUrl(value);
        if (result.kind === 'invalid') {
          setInvalid(true);
          return;
        }
        if (result.kind === 'remove') {
          onRemove();
          return;
        }
        onApply(result.href);
      }}
    >
      <Input
        autoFocus
        value={value}
        placeholder={t.linkPrompt}
        aria-label={t.linkPrompt}
        aria-invalid={invalid}
        onChange={(event) => {
          setValue(event.target.value);
          setInvalid(false);
        }}
      />
      {invalid ? (
        <p className="px-1 text-xs text-red-600" role="alert">
          {t.linkInvalid}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {hasLink ? (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            {t.removeLink}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={() => onClose()}>
          {t.cancel}
        </Button>
        <Button type="submit" size="sm">
          {t.linkApply}
        </Button>
      </div>
    </form>
  );
}
