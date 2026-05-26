import { toast } from 'sonner';

export type ToastKind = 'success' | 'error' | 'info' | 'warning' | 'loading';

export function showToast(message: string, kind: ToastKind = 'info') {
  if (!message) return;

  if (kind === 'success') {
    toast.success(message);
    return;
  }

  if (kind === 'error') {
    toast.error(message);
    return;
  }

  if (kind === 'warning') {
    toast.warning(message);
    return;
  }

  if (kind === 'loading') {
    toast.loading(message, { duration: 1800 });
    return;
  }

  toast(message);
}
