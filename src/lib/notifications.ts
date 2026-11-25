import { toast } from 'sonner';

export type ToastKind = 'success' | 'error' | 'info' | 'warning' | 'loading';

let activeLoadingToastId: string | number | undefined;

export function dismissLoadingToast() {
  if (activeLoadingToastId === undefined) return;
  toast.dismiss(activeLoadingToastId);
  activeLoadingToastId = undefined;
}

export function showToast(message: string, kind: ToastKind = 'info') {
  if (!message) return;

  // Dismiss any lingering loading toast before showing a new result
  if (kind !== 'loading' && activeLoadingToastId !== undefined) {
    toast.dismiss(activeLoadingToastId);
    activeLoadingToastId = undefined;
  }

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
    activeLoadingToastId = toast.loading(message);
    return;
  }

  toast(message);
}
