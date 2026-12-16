import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, FileText, Link2, PanelsTopLeft, X } from 'lucide-react';
import type { ResourceLocation } from '../../../shared/resources';
import { Layer } from '@/components/DocumentDialog';
import { useResources } from './storage';
import type { Translate } from './ResourcePanel';

export function locationHref(location: ResourceLocation, resourceId: string) {
  return (
    (location.kind === 'board' ? '/boards/' : '/articles/') +
    encodeURIComponent(location.id) +
    '?reference=' +
    encodeURIComponent(resourceId)
  );
}

export function Locations({ id, host, t }: { id: string; host?: ResourceLocation; t: Translate }) {
  const [open, setOpen] = useState(false);
  const { scope, locations, local } = useResources(false);
  const query = useQuery({
    queryKey: ['resource-locations', scope, id],
    queryFn: () => locations(id),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const items = (query.isSuccess && !query.isFetching ? query.data : []).filter(
    (item) => host?.kind !== item.kind || host.id !== item.id,
  );
  if (host) items.unshift(host);
  const label = t('引用位置', 'Used in');
  const close = () => setOpen(false);
  return (
    <>
      <button
        className="res-locations"
        aria-label={label}
        title={label}
        onClick={() => {
          setOpen(true);
          void query.refetch();
        }}
      >
        <Link2 />
        <span>{label}</span>
        {query.isSuccess && !query.isFetching && ' · ' + items.length}
      </button>
      {open && (
        <Layer small label={label} close={close}>
          <header>
            <strong>{label}</strong>
            <button aria-label={t('关闭', 'Close')} onClick={close}>
              <X />
            </button>
          </header>
          <p>
            {local
              ? t('仅显示当前打开的文档。', 'Only the current local document is shown.')
              : t(
                  '保存会更新所有引用。仅列出你有权访问的文档，点击在新标签页定位。',
                  'Saving updates all references. Open accessible documents in a new tab.',
                )}
          </p>
          {query.isFetching && <p>{t('正在加载…', 'Loading…')}</p>}
          {query.isError && (
            <button role="alert" onClick={() => void query.refetch()}>
              {t('加载失败，重试', 'Unable to load. Retry')}
            </button>
          )}
          {query.isSuccess && !query.isFetching && !items.length && (
            <p>{t('暂无可见引用', 'No visible references')}</p>
          )}
          {items.map((item) => (
            <a
              className="res-location"
              key={item.kind + item.id}
              href={locationHref(item, id)}
              target="_blank"
              rel="noopener"
            >
              {item.kind === 'board' ? <PanelsTopLeft /> : <FileText />}
              <span>
                <strong>{item.title || t('未命名', 'Untitled')}</strong>
                <small>{item.kind === 'board' ? t('画布', 'Board') : t('文章', 'Article')}</small>
              </span>
              <ArrowUpRight />
            </a>
          ))}
        </Layer>
      )}
    </>
  );
}
