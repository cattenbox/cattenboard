import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Messages } from '@/i18n';
import { normalizeLinkUrl } from '../articleLink';
import { type DismissReason, useDismiss } from '../useDismiss';
import { computeKeyboardAvoidingCardStyle } from './ArticleTouchKeyboardBar';

export const articleLinkPopoverWidth = 320;

type ArticleLinkPopoverProps = {
  initialUrl: string;
  hasLink: boolean;
  x: number;
  y: number;
  keyboardAvoiding?: boolean;
  t: Messages;
  onApply: (href: string) => void;
  onRemove: () => void;
  onClose: (reason?: DismissReason) => void;
};

export function ArticleLinkPopover({
  initialUrl,
  hasLink,
  x,
  y,
  keyboardAvoiding = false,
  t,
  onApply,
  onRemove,
  onClose,
}: ArticleLinkPopoverProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [value, setValue] = useState(initialUrl);
  const [invalid, setInvalid] = useState(false);

  useDismiss(true, onClose, formRef);

  const popoverStyle = computeKeyboardAvoidingCardStyle(keyboardAvoiding, {
    x,
    y,
    width: articleLinkPopoverWidth,
    maxHeight: 200,
  });

  return (
    <form
      ref={formRef}
      role="dialog"
      aria-label={t.setLink}
      data-slot="article-link-popover"
      data-keyboard-avoiding={keyboardAvoiding ? 'true' : 'false'}
      className="fixed z-[120] grid gap-2 rounded-xl border border-[color:var(--line-strong)] bg-[color:var(--surface)] p-3 shadow-xl"
      style={popoverStyle}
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
        className={keyboardAvoiding ? 'h-11 text-base' : undefined}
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
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={keyboardAvoiding ? 'min-h-11 min-w-11' : undefined}
            onClick={onRemove}
          >
            {t.removeLink}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={keyboardAvoiding ? 'min-h-11 min-w-11' : undefined}
          onClick={() => onClose()}
        >
          {t.cancel}
        </Button>
        <Button
          type="submit"
          size="sm"
          className={keyboardAvoiding ? 'min-h-11 min-w-11' : undefined}
        >
          {t.linkApply}
        </Button>
      </div>
    </form>
  );
}
