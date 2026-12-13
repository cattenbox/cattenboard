import type { Editor, JSONContent } from '@tiptap/core';
import type { ArticleCollaborationHandle } from '@/features/collaboration';

export function hydrateArticle(editor: Editor, content: JSONContent) {
  // preventUpdate controls change callbacks. ProseMirror history uses a separate transaction flag.
  editor.chain().setMeta('addToHistory', false).setContent(content, { emitUpdate: false }).run();
}

// A successful response may only cover the edits from when the request started.
export async function saveBeforeBoardNavigation(hasEdits: () => boolean, save: () => Promise<boolean>) {
  if (!hasEdits()) return true;
  return (await save()) && !hasEdits();
}

type ArticleChannel = Pick<ArticleCollaborationHandle,
  'doc' | 'synced' | 'isSynced' | 'hasUnsyncedEdits' | 'onSyncStateChange'
>;

export function observeArticleDocument(channel: ArticleChannel, handlers: {
  title: (value: string) => void;
  pending: (unsaved: boolean) => void;
  ready: () => void;
}) {
  let closed = false;
  const title = channel.doc.getText('title');
  const syncTitle = () => handlers.title(title.toString());
  syncTitle();
  title.observe(syncTitle);
  handlers.pending(channel.hasUnsyncedEdits());
  const stop = channel.onSyncStateChange(handlers.pending);
  if (channel.isSynced()) {
    handlers.ready();
  } else {
    void channel.synced.then(() => {
      if (closed) return;
      syncTitle();
      handlers.ready();
    });
  }
  return () => {
    closed = true;
    title.unobserve(syncTitle);
    stop();
  };
}
