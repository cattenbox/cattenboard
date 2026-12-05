import { SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { ArrowLeft, ImagePlus, Plus, RefreshCw, Sparkles, Trash2, Upload, WandSparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Dialog } from 'radix-ui';
import { useOptionalAppContext } from '@/AppContext';
import {
  buildAsyncAiHeaders,
  parseAiActionResponse,
} from '@/features/ai-jobs/aiJobApi';
import { ASSET_ACCEPT, validateFile } from '@/lib/fileValidation';
import { AuthPanel } from '@/components/AuthPanel';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { Textarea } from '@/components/ui/textarea';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import { readAiErrorMessage } from '@/lib/apiErrors';
import { showToast, type ToastKind } from '@/lib/notifications';
import {
  uploadDropzoneActiveClassName,
  uploadDropzoneButtonClassName,
  uploadDropzoneContentClassName,
  uploadDropzoneCopyClassName,
  uploadDropzoneIconClassName,
  uploadDropzoneIconFrameClassName,
  uploadDropzoneIdleClassName,
  uploadDropzoneSubtitleClassName,
  uploadDropzoneTitleClassName,
} from '@/features/assets/components/uploadDropzoneStyles';
import {
  assetCardBodyClassName,
  assetCardClassName,
  assetGridClassName,
  assetPreviewClassName,
  authActionsClassName,
  authPanelShellClassName,
  authConfigPanelClassName,
  brandClassName,
  brandMarkClassName,
  cardMetaClassName,
  cardTitleClassName,
  emptyGridClassName,
  eyebrowClassName,
  getRailButtonClassName,
  getRailNavClassName,
  gridPageClassName,
  headerActionsClassName,
  mainClassName,
  modalHeaderClassName,
  modalSubtitleClassName,
  modalTitleClassName,
  pageTitleClassName,
  railBrandClassName,
  sectionActionsClassName,
  sectionFillClassName,
  sectionHeaderClassName,
  sectionTitleClassName,
  sidebarClassName,
  sidebarContentClassName,
  statusTextClassName,
  subpageContentClassName,
  subpageHeaderClassName,
} from '@/features/home/components/homeStyles';
import { ResizableSidebarProvider } from '@/features/home/components/ResizableSidebar';
import type { Messages } from '@/i18n';
import type { AssetItem, Language } from '@/types';

type AssetLibraryProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  onBack: () => void;
  onLanguageChange: (language: Language) => void;
  onUsageLimitExceeded: () => void;
};

const dialogOverlayClassName = 'fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0';
const dialogContentClassName = 'fixed left-1/2 top-1/2 z-[110] grid max-h-[min(840px,calc(100vh-40px))] w-[min(720px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95';
const dialogContentWideClassName = 'fixed left-1/2 top-1/2 z-[110] grid max-h-[min(840px,calc(100vh-40px))] w-[min(920px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95';

function createAssetId() {
  if ('randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `asset-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function AssetCardSkeleton() {
  return (
    <>
      {Array.from({ length: 3 }).map((_, index) => (
        <article key={index} className={`${assetCardClassName} pointer-events-none`} aria-hidden="true">
          <Skeleton className={`${assetPreviewClassName} rounded-none`} />
          <div className={assetCardBodyClassName}>
            <Skeleton className="h-4 w-2/3 rounded-lg" />
            <Skeleton className="h-3 w-full rounded-lg" />
            <Skeleton className="h-3 w-1/2 rounded-lg" />
          </div>
        </article>
      ))}
    </>
  );
}

function AssetLibraryContent({ apiEndpoint, t, onUsageLimitExceeded }: Pick<AssetLibraryProps, 'apiEndpoint' | 't' | 'onUsageLimitExceeded'>) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { getToken } = useAuth();
  const appCtx = useOptionalAppContext();
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [status, setStatus] = useState('');
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [loading, setLoading] = useState(false);
  const [assetsLoading, setAssetsLoading] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<AssetItem | null>(null);
  const [activeTab, setActiveTab] = useState<'upload' | 'generate'>('upload');
  const [dragActive, setDragActive] = useState(false);
  const endpoint = apiEndpoint?.replace(/\/$/, '');

  const setRequestStatus = (message: string, kind?: ToastKind) => {
    setStatus(message);
    if (kind) showToast(message, kind);
  };

  const loadAssets = async ({ notifyResult = false }: { notifyResult?: boolean } = {}) => {
    if (!endpoint) {
      setRequestStatus(t.noDatabase, 'error');
      return;
    }

    setLoading(true);
    setAssetsLoading(true);
    setStatus(t.loading);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/assets`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to load assets');

      const data = (await response.json()) as { assets?: AssetItem[] };
      setAssets(data.assets ?? []);
      setStatus('');
      if (notifyResult) showToast(t.loaded, 'success');
    } catch {
      setRequestStatus(t.assetsLoadFailed, 'error');
    } finally {
      setAssetsLoading(false);
      setLoading(false);
    }
  };

  const saveAsset = async (asset: Omit<AssetItem, 'createdAt' | 'updatedAt'>) => {
    if (!endpoint) {
      setRequestStatus(t.noDatabase, 'error');
      return;
    }

    setLoading(true);
    setStatus(t.saving);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/assets`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ asset }),
      });
      if (!response.ok) throw new Error('Failed to save asset');

      const data = (await response.json()) as { asset?: AssetItem };
      if (data.asset) {
        setAssets((current) => [data.asset!, ...current]);
      } else {
        await loadAssets();
      }
      setRequestStatus(t.saved, 'success');
    } catch {
      setRequestStatus(t.assetSaveFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  const uploadFiles = async (files: FileList | File[] | null) => {
    const nextFiles = Array.from(files ?? []);
    if (nextFiles.length === 0) return;

    for (let i = 0; i < nextFiles.length; i++) {
      const file = nextFiles[i];
      const validation = validateFile(file, ['image', 'video']);
      if (!validation.isValid) {
        const errorKey = validation.errorKey;
        const errorMsg = errorKey ? (t as unknown as Record<string, string>)[errorKey] : undefined;
        setRequestStatus(errorMsg || t.unsupportedAsset, 'warning');
        continue;
      }

      const kind = file.type.toLowerCase().startsWith('video/') ? 'video' : 'image';

      try {
        if (nextFiles.length > 1) {
          setStatus(`${t.saving} (${i + 1}/${nextFiles.length})`);
        }
        const dataUrl = await readFileAsDataUrl(file);
        await saveAsset({
          assetId: createAssetId(),
          kind,
          name: file.name,
          mimeType: file.type,
          dataUrl,
        });
      } catch {
        setRequestStatus(t.importFailed, 'error');
      }
    }

    setIsAddOpen(false);
  };

  const deleteAsset = async (assetId: string) => {
    if (!endpoint) {
      setRequestStatus(t.noDatabase, 'error');
      return;
    }

    setLoading(true);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/assets/${encodeURIComponent(assetId)}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!response.ok) throw new Error('Failed to delete asset');

      setAssets((current) => current.filter((asset) => asset.assetId !== assetId));
      setRequestStatus(t.deleted, 'success');
    } catch {
      setRequestStatus(t.assetDeleteFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  const submitGenerateImage = async (trimmedPrompt: string, targetSize: string) => {
    if (!endpoint) {
      setRequestStatus(t.noDatabase, 'error');
      return;
    }

    setLoading(true);
    setStatus(t.generating);
    try {
      const token = await getToken();
      const headers = buildAsyncAiHeaders({ bearerToken: token });
      const response = await fetch(`${endpoint}/assets/generate-image`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: trimmedPrompt, size: targetSize }),
      });
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Failed to generate image', t, onUsageLimitExceeded);
        throw new Error(errMsg);
      }

      const parsed = await parseAiActionResponse<{ asset?: AssetItem }>(response);
      if (parsed.kind === 'async') {
        appCtx?.onEnqueueAiJob(parsed.job, {
          onRetry: () => void submitGenerateImage(trimmedPrompt, targetSize),
          retryDescriptor: {
            taskType: 'asset-generate-image',
            prompt: trimmedPrompt,
            size: targetSize,
          },
        });
        setPrompt('');
        setIsAddOpen(false);
        setRequestStatus(t.aiJobStepQueued, 'info');
        return;
      }

      const data = parsed.data;
      if (data.asset) {
        setAssets((current) => [data.asset!, ...current]);
      } else {
        await loadAssets();
      }
      setPrompt('');
      setIsAddOpen(false);
      setRequestStatus(t.generated, 'success');
    } catch (err) {
      setRequestStatus(err instanceof Error ? err.message : t.generateFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  const generateImage = async () => {
    if (!endpoint) {
      setRequestStatus(t.noDatabase, 'error');
      return;
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setRequestStatus(t.promptRequired, 'warning');
      return;
    }

    await submitGenerateImage(trimmedPrompt, size);
  };

  const optimizePrompt = async () => {
    if (!endpoint) {
      setRequestStatus(t.noDatabase, 'error');
      return;
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setRequestStatus(t.promptRequired, 'warning');
      return;
    }

    setLoading(true);
    setStatus(t.optimizingPrompt);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/assets/optimize-prompt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ prompt: trimmedPrompt }),
      });
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Failed to optimize prompt', t, onUsageLimitExceeded);
        throw new Error(errMsg);
      }

      const data = (await response.json()) as { prompt?: string };
      if (data.prompt) {
        setPrompt(data.prompt);
        setRequestStatus(t.promptOptimized, 'success');
      }
    } catch (err) {
      setRequestStatus(err instanceof Error ? err.message : t.promptOptimizeFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAssets();
  }, []);

  // Automatically refresh assets when an async image-generation job completes
  useEffect(() => {
    if (!appCtx?.subscribeAiJobSettled) return;
    return appCtx.subscribeAiJobSettled((job, meta) => {
      if (job.status !== 'completed' || job.taskType !== 'asset-generate-image') return;
      const generatedAsset = job.resultRef?.asset as AssetItem | undefined;
      if (generatedAsset?.assetId) {
        setAssets((current) =>
          current.some((item) => item.assetId === generatedAsset.assetId)
            ? current
            : [generatedAsset, ...current],
        );
      } else {
        void loadAssets();
      }
      if (!meta.isInitialDiscovery) {
        setRequestStatus(t.generated, 'success');
      }
    });
  }, [appCtx, t.generated]);

  const showAssetSkeletons = assetsLoading && assets.length === 0;
  const showEmptyState = assets.length === 0 && !loading && !showAssetSkeletons;

  return (
    <>
      <section className={sectionFillClassName}>
        <div className={sectionHeaderClassName}>
          <h2 className={sectionTitleClassName}>{t.assets}</h2>
          <div className={sectionActionsClassName}>
            <Input
              ref={fileInputRef}
              className="hidden"
              type="file"
              accept={ASSET_ACCEPT}
              multiple
              onChange={(event) => {
                void uploadFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <Button type="button" disabled={loading} onClick={() => setIsAddOpen(true)}>
              <Plus size={16} />
              {t.addAsset}
            </Button>
            <Button type="button" variant="outline" disabled={loading} onClick={() => void loadAssets({ notifyResult: true })}>
              <RefreshCw size={16} />
              {t.refresh}
            </Button>
          </div>
        </div>

        {status ? <p className={statusTextClassName}>{status}</p> : null}

        <div className={showEmptyState ? `${assetGridClassName} ${emptyGridClassName}` : assetGridClassName}>
          {showAssetSkeletons ? <AssetCardSkeleton /> : null}
          {showEmptyState ? <EmptyListState message={t.noAssets} /> : null}
          {!showAssetSkeletons ? assets.map((asset) => (
            <article key={asset.assetId} className={assetCardClassName}>
              <Button
                type="button"
                variant="ghost"
                className="grid h-auto min-h-0 w-full grid-rows-[auto_1fr] items-stretch justify-stretch p-0 text-left whitespace-normal"
                aria-label={asset.name}
                onClick={() => setPreviewAsset(asset)}
              >
                <div className={assetPreviewClassName}>
                  {asset.kind === 'image' ? (
                    <img className="block h-full w-full object-cover" src={asset.url || asset.dataUrl} alt={asset.name} />
                  ) : (
                    <video className="block h-full w-full object-cover" src={asset.url || asset.dataUrl} muted playsInline preload="metadata" />
                  )}
                </div>
                <div className={assetCardBodyClassName}>
                  <h3 className={cardTitleClassName}>{asset.name}</h3>
                  <p className={`${cardMetaClassName} flex items-center gap-2`}>
                    <span>{asset.kind === 'image' ? t.imageAsset : t.videoAsset}</span>
                    <span>{new Date(asset.updatedAt).toLocaleString()}</span>
                  </p>
                  {asset.prompt ? <p className={cardMetaClassName}>{asset.prompt}</p> : null}
                </div>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-2 top-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 focus-visible:opacity-100"
                title={t.deleteAsset}
                aria-label={t.deleteAsset}
                disabled={loading}
                onClick={(event) => {
                  event.stopPropagation();
                  void deleteAsset(asset.assetId);
                }}
              >
                <Trash2 size={16} />
              </Button>
            </article>
          )) : null}
        </div>
      </section>

      {/* Add asset dialog */}
      <Dialog.Root open={isAddOpen} onOpenChange={setIsAddOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className={dialogOverlayClassName} />
          <Dialog.Content className={dialogContentClassName}>
            <div className={modalHeaderClassName}>
              <div>
                <Dialog.Title className={modalTitleClassName}>{t.addAsset}</Dialog.Title>
                <Dialog.Description className={modalSubtitleClassName}>{t.addAssetSubtitle}</Dialog.Description>
              </div>
              <Dialog.Close asChild>
                <Button type="button" variant="ghost" size="icon" title={t.close} aria-label={t.close}>
                  <X size={16} />
                </Button>
              </Dialog.Close>
            </div>

            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1" role="tablist" aria-label={t.addAsset}>
              <Button type="button" role="tab" variant="ghost" aria-selected={activeTab === 'upload'} className={activeTab === 'upload' ? 'active' : ''} onClick={() => setActiveTab('upload')}>
                <Upload size={16} />
                {t.uploadAsset}
              </Button>
              <Button type="button" role="tab" variant="ghost" aria-selected={activeTab === 'generate'} className={activeTab === 'generate' ? 'active' : ''} onClick={() => setActiveTab('generate')}>
                <Sparkles size={16} />
                {t.generateImage}
              </Button>
            </div>

            {activeTab === 'upload' ? (
              <Button
                type="button"
                variant="ghost"
                className={`${uploadDropzoneButtonClassName} ${dragActive ? uploadDropzoneActiveClassName : uploadDropzoneIdleClassName}`}
                onClick={() => fileInputRef.current?.click()}
                onDragEnter={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={(event) => {
                  event.preventDefault();
                  setDragActive(false);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragActive(false);
                  void uploadFiles(event.dataTransfer.files);
                }}
              >
                <span className={uploadDropzoneContentClassName}>
                  <span className={uploadDropzoneIconFrameClassName} aria-hidden="true">
                    <ImagePlus className={uploadDropzoneIconClassName} />
                  </span>
                  <span className={uploadDropzoneCopyClassName}>
                    <strong className={uploadDropzoneTitleClassName}>{t.dropAssetTitle}</strong>
                    <span className={uploadDropzoneSubtitleClassName}>{t.dropAssetSubtitle}</span>
                    <span className="mt-1 text-[11px] text-slate-400">Max 10 MB per file</span>
                  </span>
                </span>
              </Button>
            ) : (
              <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <Textarea value={prompt} placeholder={t.promptPlaceholder} onChange={(event) => setPrompt(event.target.value)} />
                <div className="flex items-center gap-2">
                  <Select value={size} onValueChange={setSize}>
                    <SelectTrigger aria-label={t.generateImage}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1024x1024">1024 x 1024</SelectItem>
                      <SelectItem value="1024x1536">1024 x 1536</SelectItem>
                      <SelectItem value="1536x1024">1536 x 1024</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="outline" disabled={loading} onClick={optimizePrompt}>
                    <WandSparkles size={16} />
                    {t.optimizePrompt}
                  </Button>
                  <Button type="button" disabled={loading} onClick={generateImage}>
                    <Sparkles size={16} />
                    {loading ? t.loading : t.generate}
                  </Button>
                </div>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Preview dialog */}
      <Dialog.Root open={previewAsset !== null} onOpenChange={(open) => { if (!open) setPreviewAsset(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay className={dialogOverlayClassName} />
          <Dialog.Content className={dialogContentWideClassName}>
            {previewAsset ? (
              <>
                <div className={modalHeaderClassName}>
                  <div>
                    <Dialog.Title className={modalTitleClassName}>{previewAsset.name}</Dialog.Title>
                    <Dialog.Description className={modalSubtitleClassName}>
                      {previewAsset.kind === 'image' ? t.imageAsset : t.videoAsset} · {new Date(previewAsset.updatedAt).toLocaleString()}
                    </Dialog.Description>
                  </div>
                  <Dialog.Close asChild>
                    <Button type="button" variant="ghost" size="icon" title={t.close} aria-label={t.close}>
                      <X size={16} />
                    </Button>
                  </Dialog.Close>
                </div>
                <div className="grid max-h-[70vh] min-h-[360px] place-items-center overflow-hidden rounded-lg bg-slate-950">
                  {previewAsset.kind === 'image' ? (
                    <img className="block max-h-[70vh] w-full object-contain" src={previewAsset.url || previewAsset.dataUrl} alt={previewAsset.name} />
                  ) : (
                    <video className="block max-h-[70vh] w-full object-contain" src={previewAsset.url || previewAsset.dataUrl} controls playsInline preload="metadata" />
                  )}
                </div>
                {previewAsset.prompt ? <p className="text-xs text-slate-500">{previewAsset.prompt}</p> : null}
              </>
            ) : null}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}

export function AssetLibrary({ authEnabled, apiEndpoint, language, t, onBack, onLanguageChange, onUsageLimitExceeded }: AssetLibraryProps) {
  if (!authEnabled) {
    return (
      <main className={gridPageClassName}>
        <div className={authActionsClassName}>
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <section className={authConfigPanelClassName}>
          <p className={statusTextClassName}>{t.authSetupRequired}</p>
        </section>
      </main>
    );
  }

  return (
    <main className={gridPageClassName}>
      <SignedOut>
        <div className={authActionsClassName}>
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <div className={authPanelShellClassName}>
          <AuthPanel t={t} />
        </div>
      </SignedOut>
      <SignedIn>
        <ResizableSidebarProvider
          collapseLabel={t.collapseSidebar}
          expandLabel={t.expandSidebar}
        >
          {({ labelsVisible, toggleButton }) => (
            <>
              <Sidebar className={sidebarClassName} collapsible="none" aria-label={t.assetLibrary}>
                <SidebarContent className={sidebarContentClassName}>
                  <div className={railBrandClassName} aria-hidden="true">
                    <div className={brandMarkClassName} />
                  </div>
                  <SidebarMenu className={`${getRailNavClassName(labelsVisible)} mt-4`} aria-label={t.assetLibrary}>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" className={getRailButtonClassName(labelsVisible)} title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                        <ArrowLeft size={16} />
                        <span>{t.backToBoards}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarContent>
                <SidebarFooter className={sidebarContentClassName}>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      {toggleButton}
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarFooter>
              </Sidebar>

              <div className={mainClassName}>
                <header className={subpageHeaderClassName}>
                  <div className={brandClassName}>
                    <div>
                      <span className={eyebrowClassName}>{t.assets}</span>
                      <h1 className={pageTitleClassName}>{t.assetLibrary}</h1>
                      <p className={statusTextClassName}>{t.assetLibrarySubtitle}</p>
                    </div>
                  </div>
                  <div className={headerActionsClassName}>
                    <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                    <ThemeToggle t={t} />
                    <UserButton />
                  </div>
                </header>
                <div className={subpageContentClassName}>
                  <AssetLibraryContent apiEndpoint={apiEndpoint} t={t} onUsageLimitExceeded={onUsageLimitExceeded} />
                </div>
              </div>
            </>
          )}
        </ResizableSidebarProvider>
      </SignedIn>
    </main>
  );
}
