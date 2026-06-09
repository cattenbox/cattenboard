import { PricingTable } from '@clerk/clerk-react';
import { X } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import {
  modalBackdropClassName,
  modalHeaderClassName,
  modalPanelClassName,
} from '@/features/home/components/homeStyles';
import type { Messages } from '@/i18n';

type BillingModalProps = {
  open: boolean;
  t: Messages;
  onClose: () => void;
};

export function BillingModal({ open, t, onClose }: BillingModalProps) {
  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div className={modalBackdropClassName} role="presentation" onMouseDown={onClose}>
      <section
        className={`${modalPanelClassName} relative w-[min(980px,calc(100vw-32px))] gap-5 overflow-hidden p-0`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="billing-modal-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="grid gap-5 p-5">
          <div className={modalHeaderClassName}>
            <div className="grid gap-1">
              <h2 className="m-0 text-xl font-black text-slate-950 dark:text-white" id="billing-modal-title">
                {t.pricingTitle}
              </h2>
              <p className="m-0 max-w-2xl text-sm leading-5 text-slate-500 dark:text-slate-400">
                {t.pricingSubtitle}
              </p>
            </div>
            <Button type="button" variant="ghost" size="icon" title={t.close} aria-label={t.close} onClick={onClose}>
              <X size={16} />
            </Button>
          </div>

          <PricingTable />
        </div>
      </section>
    </div>
  );
}
