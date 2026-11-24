import { useCallback, useEffect, useState } from 'react';
import { useAppAuth } from '@/lib/appAuth';

export type BillingStatus = {
  userId: string;
  isPremium: boolean;
  aiCount: number;
  aiLimit: number;
  extraCredits: number;
  hasCreemSubscription: boolean;
  updatedAt: string;
};

export function useBillingStatus(apiEndpoint?: string) {
  const { getToken, isSignedIn } = useAppAuth();
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const endpoint = apiEndpoint?.replace(/\/$/, '');

  const refresh = useCallback(async () => {
    if (!endpoint || !isSignedIn) return;

    setLoading(true);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/billing/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) return;

      const data = (await response.json()) as { status?: BillingStatus };
      if (data.status) setStatus(data.status);
    } catch {
      // Silently fail — billing status is non-critical
    } finally {
      setLoading(false);
    }
  }, [endpoint, getToken, isSignedIn]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { status, loading, refresh };
}
