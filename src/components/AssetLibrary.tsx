import { SignedIn, SignedOut, SignInButton, SignUpButton, UserButton, useAuth } from '@clerk/clerk-react';
import { ArrowLeft, ImagePlus, Plus, RefreshCw, Sparkles, Trash2, Upload, WandSparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Messages } from '../i18n';
import type { AssetItem, Language } from '../types';

type AssetLibraryProps = {
  authEnabled: boolean;
  databaseEndpoint?: string;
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

function AssetLibraryContent({ databaseEndpoint, t }: Pick<AssetLibraryProps, 'databaseEndpoint' | 't'>) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { getToken } = useAuth();
  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [status, setStatus] = useState('');
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [loading, setLoading] = useState(false);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'upload' | 'generate'>('upload');
  const [dragActive, setDragActive] = useState(false);
  const endpoint = databaseEndpoint?.replace(/\/$/, '');

  const loadAssets = async () => {
    if (!endpoint) {
      setStatus(t.noDatabase);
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
      setAssets(data.assets ?? []);
      setStatus('');
    } catch {
      setStatus(t.assetsLoadFailed);
    } finally {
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

  return (
    <>
      <section className="board-home-section">
        <div className="board-home-section-header">
          <h2>{t.assets}</h2>
          <div className="board-home-actions left">
            <input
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
            <button type="button" className="primary-button" disabled={loading} onClick={() => setIsAddOpen(true)}>
              <Plus size={16} />
              {t.addAsset}
            </button>
            <button type="button" className="ghost-button" disabled={loading} onClick={loadAssets}>
              <RefreshCw size={16} />
              {t.refresh}
            </button>
          </div>
        </div>

        {status ? <p className="board-home-status">{status}</p> : null}

        <div className="asset-grid">
          {assets.length === 0 && !loading ? <div className="empty-state">{t.noAssets}</div> : null}
          {assets.map((asset) => (
            <article key={asset.assetId} className="asset-card">
              <div className="asset-preview">
                {asset.kind === 'image' ? (
                  <img src={asset.dataUrl} alt={asset.name} />
                ) : (
                  <video src={asset.dataUrl} controls preload="metadata" />
                )}
              </div>
              <div className="asset-card-body">
                <div>
                  <h3>{asset.name}</h3>
                  <p>
                    {asset.kind === 'image' ? t.imageAsset : t.videoAsset} · {new Date(asset.updatedAt).toLocaleString()}
                  </p>
                </div>
                <button type="button" className="icon-button" title={t.deleteAsset} aria-label={t.deleteAsset} disabled={loading} onClick={() => deleteAsset(asset.assetId)}>
                  <Trash2 size={16} />
                </button>
              </div>
              {asset.prompt ? <p className="asset-prompt">{asset.prompt}</p> : null}
            </article>
          ))}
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
              <button type="button" className="icon-button" title={t.close} aria-label={t.close} onClick={() => setIsAddOpen(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="segmented-tabs" role="tablist" aria-label={t.addAsset}>
              <button type="button" className={activeTab === 'upload' ? 'active' : ''} onClick={() => setActiveTab('upload')}>
                <Upload size={16} />
                {t.uploadAsset}
              </button>
              <button type="button" className={activeTab === 'generate' ? 'active' : ''} onClick={() => setActiveTab('generate')}>
                <Sparkles size={16} />
                {t.generateImage}
              </button>
            </div>

            {activeTab === 'upload' ? (
              <button
                type="button"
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
              </button>
            ) : (
              <div className="asset-generator in-modal">
                <textarea value={prompt} placeholder={t.promptPlaceholder} onChange={(event) => setPrompt(event.target.value)} />
                <div className="asset-generator-actions">
                  <select value={size} onChange={(event) => setSize(event.target.value)}>
                    <option value="1024x1024">1024 x 1024</option>
                    <option value="1024x1536">1024 x 1536</option>
                    <option value="1536x1024">1536 x 1024</option>
                  </select>
                  <button type="button" className="ghost-button" disabled={loading} onClick={optimizePrompt}>
                    <WandSparkles size={16} />
                    {t.optimizePrompt}
                  </button>
                  <button type="button" className="primary-button" disabled={loading} onClick={generateImage}>
                    <Sparkles size={16} />
                    {loading ? t.loading : t.generate}
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </>
  );
}

export function AssetLibrary({ authEnabled, databaseEndpoint, language, t, onBack, onLanguageChange }: AssetLibraryProps) {
  return (
    <main className="board-home">
      <header className="board-home-header">
        <div className="board-home-left">
          <button type="button" className="nav-button" title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
            <ArrowLeft size={16} />
            <span>{t.backToBoards}</span>
          </button>
          <div className="brand">
            <div className="mark" />
            <div>
              <h1 className="board-home-title">{t.assetLibrary}</h1>
              <p>{t.assetLibrarySubtitle}</p>
            </div>
          </div>
        </div>
        <div className="board-home-actions">
          <label className="language-select">
            <span>{t.language}</span>
            <select value={language} onChange={(event) => onLanguageChange(event.target.value as Language)}>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </label>
          {authEnabled ? <UserButton /> : null}
        </div>
      </header>

      {!authEnabled ? <section className="board-home-section"><p className="board-home-status">{t.authSetupRequired}</p></section> : null}

      {authEnabled ? (
        <>
          <SignedOut>
            <section className="board-home-section">
              <p className="board-home-status">{t.authSetupRequired}</p>
              <div className="board-home-actions left">
                <SignInButton mode="modal">
                  <button type="button" className="primary-button">
                    {t.signIn}
                  </button>
                </SignInButton>
                <SignUpButton mode="modal">
                  <button type="button" className="ghost-button">
                    {t.signUp}
                  </button>
                </SignUpButton>
              </div>
            </section>
          </SignedOut>
          <SignedIn>
            <AssetLibraryContent databaseEndpoint={databaseEndpoint} t={t} />
          </SignedIn>
        </>
      ) : null}
    </main>
  );
}
