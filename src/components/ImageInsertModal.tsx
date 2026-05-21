import { SignedIn, SignedOut, SignInButton, SignUpButton, useAuth } from '@clerk/clerk-react';
import { ImagePlus, RefreshCw, Sparkles, Upload, WandSparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Messages } from '../i18n';
import type { AssetItem } from '../types';

type ImageInsertModalProps = {
  authEnabled: boolean;
  databaseEndpoint?: string;
  t: Messages;
  onClose: () => void;
  onInsert: (src: string, name: string) => void;
};

type AuthenticatedImageTabsProps = Pick<ImageInsertModalProps, 'databaseEndpoint' | 't' | 'onInsert' | 'onClose'> & {
  activeTab: 'library' | 'upload' | 'generate';
  loading: boolean;
  prompt: string;
  size: string;
  setLoading: (loading: boolean) => void;
  setPrompt: (prompt: string) => void;
  setSize: (size: string) => void;
  setStatus: (status: string) => void;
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
    <div className="auth-required-panel">
      <p>{t.authSetupRequired}</p>
      {showAuthActions ? (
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
      ) : null}
    </div>
  );
}

function AuthenticatedImageTabs({
  activeTab,
  databaseEndpoint,
  loading,
  prompt,
  size,
  t,
  onClose,
  onInsert,
  setLoading,
  setPrompt,
  setSize,
  setStatus,
}: AuthenticatedImageTabsProps) {
  const { getToken } = useAuth();
  const [assets, setAssets] = useState<AssetItem[]>([]);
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
      setAssets((data.assets ?? []).filter((asset) => asset.kind === 'image'));
      setStatus('');
    } catch {
      setStatus(t.assetsLoadFailed);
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
      if (!data.asset) throw new Error('Missing generated asset');

      onInsert(data.asset.dataUrl, data.asset.name);
      setPrompt('');
      setStatus(t.generated);
      onClose();
    } catch {
      setStatus(t.generateFailed);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'library') {
      void loadAssets();
    }
  }, [activeTab]);

  if (activeTab === 'library') {
    return (
      <div className="insert-library-panel">
        <div className="asset-modal-toolbar">
          <span>{assets.length === 0 ? t.noImageAssets : `${assets.length} ${t.imageAsset}`}</span>
          <button type="button" className="ghost-button" disabled={loading} onClick={loadAssets}>
            <RefreshCw size={16} />
            {t.refresh}
          </button>
        </div>
        <div className="insert-asset-grid">
          {assets.length === 0 && !loading ? <div className="empty-state">{t.noImageAssets}</div> : null}
          {assets.map((asset) => (
            <button key={asset.assetId} type="button" className="insert-asset-card" onClick={() => {
              onInsert(asset.dataUrl, asset.name);
              onClose();
            }}>
              <img src={asset.dataUrl} alt={asset.name} />
              <span>{asset.name}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  if (activeTab === 'generate') {
    return (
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
    );
  }

  return null;
}

export function ImageInsertModal({ authEnabled, databaseEndpoint, t, onClose, onInsert }: ImageInsertModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<'library' | 'upload' | 'generate'>('library');
  const [dragActive, setDragActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [size, setSize] = useState('1024x1024');
  const [status, setStatus] = useState('');

  const uploadFiles = async (files: FileList | File[] | null) => {
    const file = Array.from(files ?? []).find((item) => item.type.startsWith('image/'));
    if (!file) {
      setStatus(t.unsupportedAsset);
      return;
    }

    setLoading(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      onInsert(dataUrl, file.name);
      onClose();
    } catch {
      setStatus(t.importFailed);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="asset-modal image-insert-modal" role="dialog" aria-modal="true" aria-labelledby="image-insert-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className="asset-modal-header">
          <div>
            <h2 id="image-insert-title">{t.insertImage}</h2>
            <p>{t.insertImageSubtitle}</p>
          </div>
          <button type="button" className="icon-button" title={t.close} aria-label={t.close} onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="segmented-tabs three" role="tablist" aria-label={t.insertImage}>
          <button type="button" className={activeTab === 'library' ? 'active' : ''} onClick={() => setActiveTab('library')}>
            <ImagePlus size={16} />
            {t.assetLibrary}
          </button>
          <button type="button" className={activeTab === 'upload' ? 'active' : ''} onClick={() => setActiveTab('upload')}>
            <Upload size={16} />
            {t.uploadAsset}
          </button>
          <button type="button" className={activeTab === 'generate' ? 'active' : ''} onClick={() => setActiveTab('generate')}>
            <Sparkles size={16} />
            {t.generateImage}
          </button>
        </div>

        <input
          ref={fileInputRef}
          className="file-input"
          type="file"
          accept="image/*"
          onChange={(event) => {
            void uploadFiles(event.target.files);
            event.target.value = '';
          }}
        />

        {activeTab === 'upload' ? (
          <button
            type="button"
            className={dragActive ? 'drop-zone active' : 'drop-zone'}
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
            <ImagePlus size={28} />
            <strong>{t.dropImageTitle}</strong>
            <span>{t.dropImageSubtitle}</span>
          </button>
        ) : authEnabled ? (
          <>
            <SignedOut>
              <AuthRequired t={t} />
            </SignedOut>
            <SignedIn>
              <AuthenticatedImageTabs
                activeTab={activeTab}
                databaseEndpoint={databaseEndpoint}
                loading={loading}
                prompt={prompt}
                size={size}
                t={t}
                onClose={onClose}
                onInsert={onInsert}
                setLoading={setLoading}
                setPrompt={setPrompt}
                setSize={setSize}
                setStatus={setStatus}
              />
            </SignedIn>
          </>
        ) : (
          <AuthRequired showAuthActions={false} t={t} />
        )}

        {status ? <p className="board-home-status">{status}</p> : null}
      </section>
    </div>
  );
}
