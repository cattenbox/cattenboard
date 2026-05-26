import { SignedIn, SignedOut, UserButton, useAuth } from '@clerk/clerk-react';
import { ArrowLeft, ImagePlus, Images, Plus, RefreshCw, Sparkles, Trash2, Upload, WandSparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AuthPanel } from '@/components/AuthPanel';
import { EmptyListState } from '@/components/EmptyListState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from '@/components/ui/sidebar';
import { Textarea } from '@/components/ui/textarea';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import type { Messages } from '@/i18n';
import type { AssetItem, Language } from '@/types';

type AssetLibraryProps = {
  authEnabled: boolean;
  apiEndpoint?: string;
  language: Language;
  t: Messages;
  onBack: () => void;
  onLanguageChange: (language: Language) => void;
};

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
        <article key={index} className="asset-card skeleton-card asset-card-skeleton" aria-hidden="true">
          <div className="asset-preview asset-preview-skeleton" />
          <div className="asset-card-body">
            <span className="skeleton-line title" />
            <span className="skeleton-line" />
            <span className="skeleton-line" />
          </div>
        </article>
      ))}
    </>
  );
}

function AssetLibraryContent({ apiEndpoint, t }: Pick<AssetLibraryProps, 'apiEndpoint' | 't'>) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { getToken } = useAuth();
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

  const loadAssets = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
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
    } catch {
      setStatus(t.assetsLoadFailed);
    } finally {
      setAssetsLoading(false);
      setLoading(false);
    }
  };

  const saveAsset = async (asset: Omit<AssetItem, 'createdAt' | 'updatedAt'>) => {
    if (!endpoint) {
      setStatus(t.noDatabase);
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

      setStatus(t.saved);
      await loadAssets();
    } catch {
      setStatus(t.assetSaveFailed);
    } finally {
      setLoading(false);
    }
  };

  const uploadFiles = async (files: FileList | File[] | null) => {
    const nextFiles = Array.from(files ?? []);
    if (nextFiles.length === 0) return;

    for (const file of nextFiles) {
      const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : undefined;
      if (!kind) {
        setStatus(t.unsupportedAsset);
        continue;
      }

      const dataUrl = await readFileAsDataUrl(file);
      await saveAsset({
        assetId: createAssetId(),
        kind,
        name: file.name,
        mimeType: file.type,
        dataUrl,
      });
    }

    setIsAddOpen(false);
  };

  const deleteAsset = async (assetId: string) => {
    if (!endpoint) return;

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
      setStatus(t.deleted);
    } catch {
      setStatus(t.assetDeleteFailed);
    } finally {
      setLoading(false);
    }
  };

  const generateImage = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
      return;
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setStatus(t.promptRequired);
      return;
    }

    setLoading(true);
    setStatus(t.generating);
    try {
      const token = await getToken();
      const response = await fetch(`${endpoint}/assets/generate-image`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ prompt: trimmedPrompt, size }),
      });
      if (!response.ok) throw new Error('Failed to generate image');

      const data = (await response.json()) as { asset?: AssetItem };
      if (data.asset) {
        setAssets((current) => [data.asset!, ...current]);
      } else {
        await loadAssets();
      }
      setPrompt('');
      setIsAddOpen(false);
      setStatus(t.generated);
    } catch {
      setStatus(t.generateFailed);
    } finally {
      setLoading(false);
    }
  };

  const optimizePrompt = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
      return;
    }

    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) {
      setStatus(t.promptRequired);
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
      if (!response.ok) throw new Error('Failed to optimize prompt');

      const data = (await response.json()) as { prompt?: string };
      if (data.prompt) {
        setPrompt(data.prompt);
        setStatus(t.promptOptimized);
      }
    } catch {
      setStatus(t.promptOptimizeFailed);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAssets();
  }, []);

  useEffect(() => {
    if (!isAddOpen && !previewAsset) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;

      if (previewAsset) {
        setPreviewAsset(null);
        return;
      }

      setIsAddOpen(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAddOpen, previewAsset]);

  const showAssetSkeletons = assetsLoading && assets.length === 0;
  const showEmptyState = assets.length === 0 && !loading && !showAssetSkeletons;

  return (
    <>
      <section className="board-home-section asset-library-section">
        <div className="board-home-section-header">
          <h2>{t.assets}</h2>
          <div className="board-home-actions">
            <Input
              ref={fileInputRef}
              className="file-input"
              type="file"
              accept="image/*,video/*"
              multiple
              onChange={(event) => {
                void uploadFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <Button type="button" className="primary-button" disabled={loading} onClick={() => setIsAddOpen(true)}>
              <Plus size={16} />
              {t.addAsset}
            </Button>
            <Button type="button" variant="outline" className="ghost-button" disabled={loading} onClick={loadAssets}>
              <RefreshCw size={16} />
              {t.refresh}
            </Button>
          </div>
        </div>

        {status ? <p className="board-home-status">{status}</p> : null}

        <div className={showEmptyState ? 'asset-grid is-empty' : 'asset-grid'}>
          {showAssetSkeletons ? <AssetCardSkeleton /> : null}
          {showEmptyState ? <EmptyListState message={t.noAssets} /> : null}
          {!showAssetSkeletons ? assets.map((asset) => (
            <article key={asset.assetId} className="asset-card">
              <Button
                type="button"
                variant="ghost"
                className="asset-card-open"
                aria-label={asset.name}
                onPointerUp={(event) => {
                  if (event.button !== 0) return;
                  setPreviewAsset(asset);
                }}
                onClick={() => setPreviewAsset(asset)}
              >
                <div className="asset-preview">
                  {asset.kind === 'image' ? (
                    <img src={asset.dataUrl} alt={asset.name} />
                  ) : (
                    <video src={asset.dataUrl} muted playsInline preload="metadata" />
                  )}
                </div>
                <div className="asset-card-body">
                  <h3>{asset.name}</h3>
                  <p>
                    <span>{asset.kind === 'image' ? t.imageAsset : t.videoAsset}</span>
                    <span>{new Date(asset.updatedAt).toLocaleString()}</span>
                  </p>
                  {asset.prompt ? <p className="asset-prompt">{asset.prompt}</p> : null}
                </div>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="icon-button asset-delete-button"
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
              <Button
                type="button"
                variant="outline"
                className="ghost-button asset-delete-inline"
                disabled={loading}
                onClick={(event) => {
                  event.stopPropagation();
                  void deleteAsset(asset.assetId);
                }}
              >
                <Trash2 size={16} />
                {t.deleteAsset}
              </Button>
            </article>
          )) : null}
        </div>
      </section>

      {isAddOpen ? (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setIsAddOpen(false)}>
          <section className="asset-modal" role="dialog" aria-modal="true" aria-labelledby="asset-modal-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="asset-modal-header">
              <div>
                <h2 id="asset-modal-title">{t.addAsset}</h2>
                <p>{t.addAssetSubtitle}</p>
              </div>
              <Button type="button" variant="ghost" size="icon" className="icon-button" title={t.close} aria-label={t.close} onClick={() => setIsAddOpen(false)}>
                <X size={16} />
              </Button>
            </div>

            <div className="segmented-tabs" role="tablist" aria-label={t.addAsset}>
              <Button type="button" variant="ghost" className={activeTab === 'upload' ? 'active' : ''} onClick={() => setActiveTab('upload')}>
                <Upload size={16} />
                {t.uploadAsset}
              </Button>
              <Button type="button" variant="ghost" className={activeTab === 'generate' ? 'active' : ''} onClick={() => setActiveTab('generate')}>
                <Sparkles size={16} />
                {t.generateImage}
              </Button>
            </div>

            {activeTab === 'upload' ? (
              <Button
                type="button"
                variant="ghost"
                className={dragActive ? 'drop-zone active' : 'drop-zone'}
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
                <ImagePlus size={28} />
                <strong>{t.dropAssetTitle}</strong>
                <span>{t.dropAssetSubtitle}</span>
              </Button>
            ) : (
              <div className="asset-generator in-modal">
                <Textarea value={prompt} placeholder={t.promptPlaceholder} onChange={(event) => setPrompt(event.target.value)} />
                <div className="asset-generator-actions">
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
                  <Button type="button" variant="outline" className="ghost-button" disabled={loading} onClick={optimizePrompt}>
                    <WandSparkles size={16} />
                    {t.optimizePrompt}
                  </Button>
                  <Button type="button" className="primary-button" disabled={loading} onClick={generateImage}>
                    <Sparkles size={16} />
                    {loading ? t.loading : t.generate}
                  </Button>
                </div>
              </div>
            )}
          </section>
        </div>
      ) : null}

      {previewAsset ? (
        <div className="modal-backdrop asset-preview-backdrop" role="presentation" onMouseDown={() => setPreviewAsset(null)}>
          <section className="asset-modal asset-preview-modal" role="dialog" aria-modal="true" aria-labelledby="asset-preview-title" onMouseDown={(event) => event.stopPropagation()}>
            <div className="asset-modal-header">
              <div>
                <h2 id="asset-preview-title">{previewAsset.name}</h2>
                <p>
                  {previewAsset.kind === 'image' ? t.imageAsset : t.videoAsset} · {new Date(previewAsset.updatedAt).toLocaleString()}
                </p>
              </div>
              <Button type="button" variant="ghost" size="icon" className="icon-button" title={t.close} aria-label={t.close} onClick={() => setPreviewAsset(null)}>
                <X size={16} />
              </Button>
            </div>
            <div className="asset-preview-stage">
              {previewAsset.kind === 'image' ? (
                <img src={previewAsset.dataUrl} alt={previewAsset.name} />
              ) : (
                <video src={previewAsset.dataUrl} controls playsInline preload="metadata" />
              )}
            </div>
            {previewAsset.prompt ? <p className="asset-preview-prompt">{previewAsset.prompt}</p> : null}
          </section>
        </div>
      ) : null}
    </>
  );
}

export function AssetLibrary({ authEnabled, apiEndpoint, language, t, onBack, onLanguageChange }: AssetLibraryProps) {
  if (!authEnabled) {
    return (
      <main className="board-home board-home-dashboard asset-library-page">
        <div className="auth-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <section className="auth-config-panel">
          <p className="board-home-status">{t.authSetupRequired}</p>
        </section>
      </main>
    );
  }

  return (
    <main className="board-home board-home-dashboard asset-library-page">
      <SignedOut>
        <div className="auth-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <AuthPanel t={t} />
      </SignedOut>
      <SignedIn>
        <SidebarProvider className="home-app-shell subpage-app-shell asset-app-shell">
          <Sidebar className="home-sidebar asset-sidebar" collapsible="none" aria-label={t.assetLibrary}>
            <SidebarContent>
              <div className="home-rail-brand" aria-hidden="true">
                <div className="mark" />
              </div>
              <SidebarMenu className="home-rail-nav" aria-label={t.assetLibrary}>
                <SidebarMenuItem>
                  <SidebarMenuButton type="button" title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                    <ArrowLeft size={16} />
                    <span>{t.backToBoards}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton type="button" isActive className="active" title={t.assetLibrary} aria-label={t.assetLibrary}>
                    <Images size={16} />
                    <span>{t.assetLibrary}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarContent>
          </Sidebar>

          <div className="home-main subpage-main asset-main">
            <header className="board-home-header subpage-main-header asset-main-header">
              <div className="brand">
                <div>
                  <span className="home-eyebrow">{t.assets}</span>
                  <h1 className="board-home-title">{t.assetLibrary}</h1>
                  <p>{t.assetLibrarySubtitle}</p>
                </div>
              </div>
              <div className="board-home-actions">
                <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                <ThemeToggle t={t} />
                <UserButton />
              </div>
            </header>
            <div className="home-content subpage-content asset-home-content">
              <AssetLibraryContent apiEndpoint={apiEndpoint} t={t} />
            </div>
          </div>
        </SidebarProvider>
      </SignedIn>
    </main>
  );
}
