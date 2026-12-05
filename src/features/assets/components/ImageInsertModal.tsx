import { SignedIn, SignedOut, SignInButton, SignUpButton, useAuth } from '@clerk/clerk-react';
import { ImagePlus, RefreshCw, Sparkles, Upload, WandSparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AiJobPublicSummary } from '../../../../shared/aiJobs';
import { useOptionalAppContext } from '@/AppContext';
import {
  buildAsyncAiHeaders,
  parseAiActionResponse,
} from '@/features/ai-jobs/aiJobApi';
import type { PendingImageInsertTarget } from '@/features/ai-jobs/aiJobClientHelpers';
import { IMAGE_ACCEPT, validateFile } from '@/lib/fileValidation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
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
  cardShellClassName,
  modalBackdropClassName,
  modalHeaderClassName,
  modalPanelClassName,
  modalSubtitleClassName,
  modalTitleClassName,
  statusTextClassName,
} from '@/features/home/components/homeStyles';
import type { Messages } from '@/i18n';
import type { AssetItem } from '@/types';

type ImageInsertModalProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  t: Messages;
  onClose: () => void;
  onInsert: (src: string, name: string) => void;
  /** Batch-aware board insertion; callers without it (articles) keep their original single-image path. */
  onInsertFiles?: (files: File[]) => void;
  /** Originating surface target so async image generation only auto-inserts into the exact originating canvas or article. */
  insertTarget?: PendingImageInsertTarget;
  /** Called when `POST /assets/generate-image` returns `202 Accepted` so the caller can auto-insert on completion. */
  onAsyncImageJobAccepted?: (job: AiJobPublicSummary) => void;
  onUsageLimitExceeded: () => void;
};

type AuthenticatedImageTabsProps = Pick<
  ImageInsertModalProps,
  'apiEndpoint' | 't' | 'onInsert' | 'onClose' | 'insertTarget' | 'onAsyncImageJobAccepted'
> & {
  activeTab: 'library' | 'upload' | 'generate';
  loading: boolean;
  prompt: string;
  size: string;
  setLoading: (loading: boolean) => void;
  setPrompt: (prompt: string) => void;
  setSize: (size: string) => void;
  setStatus: (status: string, kind?: ToastKind) => void;
  onUsageLimitExceeded: () => void;
};

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function AuthRequired({ showAuthActions = true, t }: { showAuthActions?: boolean; t: Messages }) {
  return (
    <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
      <p>{t.authSetupRequired}</p>
      {showAuthActions ? (
        <div className="flex items-center justify-start gap-2">
          <SignInButton mode="modal">
            <Button type="button">
              {t.signIn}
            </Button>
          </SignInButton>
          <SignUpButton mode="modal">
            <Button type="button" variant="outline">
              {t.signUp}
            </Button>
          </SignUpButton>
        </div>
      ) : null}
    </div>
  );
}

function AuthenticatedImageTabs({
  activeTab,
  apiEndpoint,
  loading,
  prompt,
  size,
  t,
  onClose,
  onInsert,
  insertTarget,
  onAsyncImageJobAccepted,
  setLoading,
  setPrompt,
  setSize,
  setStatus,
  onUsageLimitExceeded,
}: AuthenticatedImageTabsProps) {
  const { getToken } = useAuth();
  const appCtx = useOptionalAppContext();
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const endpoint = apiEndpoint?.replace(/\/$/, '');

  const loadAssets = async ({ notifyResult = false }: { notifyResult?: boolean } = {}) => {
    if (!endpoint) {
      setStatus(t.noDatabase, 'error');
      return;
    }

    setLoading(true);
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
      setAssets((data.assets ?? []).filter((asset) => asset.kind === 'image'));
      setStatus('');
      if (notifyResult) showToast(t.loaded, 'success');
    } catch {
      setStatus(t.assetsLoadFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  const optimizePrompt = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase, 'error');
      return;
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setStatus(t.promptRequired, 'warning');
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
        setStatus(t.promptOptimized, 'success');
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : t.promptOptimizeFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  const submitGenerateImage = async (trimmedPrompt: string, targetSize: string) => {
    if (!endpoint) {
      setStatus(t.noDatabase, 'error');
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
        if (insertTarget) {
          appCtx?.onRegisterPendingImageInsertTarget(parsed.job.jobId, insertTarget);
        }
        onAsyncImageJobAccepted?.(parsed.job);
        appCtx?.onEnqueueAiJob(parsed.job, {
          retryDescriptor: {
            taskType: 'asset-generate-image',
            prompt: trimmedPrompt,
            size: targetSize,
            ...(insertTarget ? { insertTarget } : {}),
          },
        });
        setPrompt('');
        setStatus(t.aiJobStepQueued, 'info');
        onClose();
        return;
      }

      const data = parsed.data;
      if (!data.asset) throw new Error('Missing generated asset');

      onInsert(data.asset.url || data.asset.dataUrl, data.asset.name);
      setPrompt('');
      setStatus(t.generated, 'success');
      onClose();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : t.generateFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  const generateImage = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase, 'error');
      return;
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setStatus(t.promptRequired, 'warning');
      return;
    }

    await submitGenerateImage(trimmedPrompt, size);
  };

  useEffect(() => {
    if (activeTab === 'library') {
      void loadAssets();
    }
  }, [activeTab]);

  if (activeTab === 'library') {
    return (
      <div className="grid gap-3">
        <div className="flex items-center gap-2">
          <span>{assets.length === 0 ? t.noImageAssets : `${assets.length} ${t.imageAsset}`}</span>
          <Button type="button" variant="outline" disabled={loading} onClick={() => void loadAssets({ notifyResult: true })}>
            <RefreshCw size={16} />
            {t.refresh}
          </Button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
          {assets.length === 0 && !loading ? <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">{t.noImageAssets}</div> : null}
          {assets.map((asset) => (
            <Button key={asset.assetId} type="button" variant="ghost" className={`${cardShellClassName} grid h-auto gap-2 p-2 text-left whitespace-normal`} onClick={() => {
              onInsert(asset.url || asset.dataUrl, asset.name);
              onClose();
            }}>
              <img className="aspect-video w-full rounded-lg object-cover" src={asset.url || asset.dataUrl} alt={asset.name} />
              <span>{asset.name}</span>
            </Button>
          ))}
        </div>
      </div>
    );
  }

  if (activeTab === 'generate') {
    return (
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
    );
  }

  return null;
}

export function ImageInsertModal({ authEnabled, apiEndpoint, t, onClose, onInsert, onInsertFiles, insertTarget, onAsyncImageJobAccepted, onUsageLimitExceeded }: ImageInsertModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<'library' | 'upload' | 'generate'>('library');
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [status, setStatus] = useState('');

  const setRequestStatus = (message: string, kind?: ToastKind) => {
    setStatus(message);
    if (kind) showToast(message, kind);
  };

  const uploadFiles = async (files: FileList | File[] | null) => {
    const selected = Array.from(files ?? []);
    if (selected.length === 0) return;

    if (onInsertFiles) {
      // App owns validation, compression, upload and fallback toasts; the modal
      // can close once its files are handed off.
      onInsertFiles(selected);
      onClose();
      return;
    }

    // ArticleEditor inserts inline article images, explicitly out of board-file scope.
    const file = selected[0];
    const validation = validateFile(file, ['image']);
    if (!validation.isValid) {
      const errorKey = validation.errorKey;
      const errorMsg = errorKey ? (t as unknown as Record<string, string>)[errorKey] : undefined;
      setRequestStatus(errorMsg || t.unsupportedAsset, 'warning');
      return;
    }
    setLoading(true);
    try {
      onInsert(await readFileAsDataUrl(file), file.name);
      showToast(t.imported, 'success');
      onClose();
    } catch {
      setRequestStatus(t.importFailed, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={modalBackdropClassName} role="presentation" onMouseDown={onClose}>
      <section className={modalPanelClassName} role="dialog" aria-modal="true" aria-labelledby="image-insert-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className={modalHeaderClassName}>
          <div>
            <h2 className={modalTitleClassName} id="image-insert-title">{t.insertImage}</h2>
            <p className={modalSubtitleClassName}>{t.insertImageSubtitle}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" title={t.close} aria-label={t.close} onClick={onClose}>
            <X size={16} />
          </Button>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1" role="tablist" aria-label={t.insertImage}>
          <Button type="button" variant="ghost" className={activeTab === 'library' ? 'active' : ''} onClick={() => setActiveTab('library')}>
            <ImagePlus size={16} />
            {t.assetLibrary}
          </Button>
          <Button type="button" variant="ghost" className={activeTab === 'upload' ? 'active' : ''} onClick={() => setActiveTab('upload')}>
            <Upload size={16} />
            {t.uploadAsset}
          </Button>
          <Button type="button" variant="ghost" className={activeTab === 'generate' ? 'active' : ''} onClick={() => setActiveTab('generate')}>
            <Sparkles size={16} />
            {t.generateImage}
          </Button>
        </div>

        <Input
          ref={fileInputRef}
          className="hidden"
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          onChange={(event) => {
            void uploadFiles(event.target.files);
            event.target.value = '';
          }}
        />

        {activeTab === 'upload' ? (
          <Button
            type="button"
            variant="ghost"
            className={`${uploadDropzoneButtonClassName} ${dragActive ? uploadDropzoneActiveClassName : uploadDropzoneIdleClassName}`}
            disabled={loading}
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
                <strong className={uploadDropzoneTitleClassName}>{t.dropImageTitle}</strong>
                <span className={uploadDropzoneSubtitleClassName}>{t.dropImageSubtitle}</span>
              </span>
            </span>
          </Button>
        ) : authEnabled ? (
          <>
            <SignedOut>
              <AuthRequired t={t} />
            </SignedOut>
            <SignedIn>
              <AuthenticatedImageTabs
                activeTab={activeTab}
                apiEndpoint={apiEndpoint}
                loading={loading}
                prompt={prompt}
                size={size}
                t={t}
                onClose={onClose}
                onInsert={onInsert}
                insertTarget={insertTarget}
                onAsyncImageJobAccepted={onAsyncImageJobAccepted}
                setLoading={setLoading}
              setPrompt={setPrompt}
              setSize={setSize}
              setStatus={setRequestStatus}
              onUsageLimitExceeded={onUsageLimitExceeded}
            />
            </SignedIn>
          </>
        ) : (
          <AuthRequired showAuthActions={false} t={t} />
        )}

        {status ? <p className={statusTextClassName}>{status}</p> : null}
      </section>
    </div>
  );
}
