import { dismissLoadingToast } from '@/lib/notifications';
import { useAppAuth } from '@/lib/appAuth';
import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { readAiErrorMessage } from '@/lib/apiErrors';
import { textToArticleBlocks } from './articleContent';
import { canApplyRewrite, mapRewriteRange } from './articleStats';
import type { ArticleEditorProps } from './types';
import { useDismiss } from './useDismiss';
import { resolveFocusedTopLevelBlockIndex, resolveTopLevelBlockAtIndex } from './components/ArticleBlockHandle';
import { articleRewritePreviewMaxHeight, articleRewritePreviewWidth } from './components/ArticleRewritePreview';
import { readGeneratedArticle } from './articleGeneration';

export function useArticleAssistant(
  editor: Editor | null,
  {
    apiEndpoint, language, onNotify, onUsageLimitExceeded, t, collabReadOnly,
    articleId, boardId, boardOwnerId, shareToken,
  }: ArticleEditorProps,
  isTouchWriting: boolean,
) {
  const { getToken } = useAppAuth();
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [optimizing, setOptimizing] = useState(false);
  const [generatingContent, setGeneratingContent] = useState(false);
  const [aiPromptOpen, setAiPromptOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState('');
  const [rewritePreview, setRewritePreview] = useState<{ original: string; text: string; x: number; y: number } | null>(null);
  // The range the pending AI rewrite targets, kept attached to its text across edits. Null when stale.
  const rewriteRangeRef = useRef<{ from: number; to: number } | null>(null);
  const rewritePreviewOpenRef = useRef(false);
  // Bumped whenever a pending rewrite must be abandoned (new request, article switch).
  const rewriteRequestRef = useRef(0);
  const aiPromptRef = useRef<HTMLDivElement>(null);
  useDismiss(aiPromptOpen && !generatingContent, () => setAiPromptOpen(false), aiPromptRef);
  const generationRef = useRef<AbortController | null>(null);

  const clearRewrite = () => {
    rewriteRangeRef.current = null;
    setRewritePreview(null);
  };

  useEffect(() => {
    clearRewrite();
    setGeneratingContent(false);
    setOptimizing(false);
    return () => {
      generationRef.current?.abort();
      generationRef.current = null;
      rewriteRequestRef.current += 1;
    };
  }, [articleId, boardId, boardOwnerId, shareToken, editor, collabReadOnly]);

  const generateContent = async () => {
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase, 'error');
      return;
    }

    const instruction = aiInstruction.trim();
    if (!instruction) {
      onNotify?.(t.aiInstructionRequired, 'warning');
      return;
    }

    if (collabReadOnly || generationRef.current) return;
    const request = new AbortController();
    generationRef.current = request;
    setGeneratingContent(true);
    onNotify?.(t.generatingContent, 'loading');
    try {
      const token = await getToken();
      request.signal.throwIfAborted();
      const response = await fetch(`${endpoint}/articles/generate-content`, {
        method: 'POST',
        signal: request.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          instruction,
          context: editor.getText(),
          language,
        }),
      });
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Failed to generate content', t, onUsageLimitExceeded);
        throw new Error(errMsg);
      }
      request.signal.throwIfAborted();
      const insertFrom = editor.state.selection.from;
      let renderedTo = insertFrom;

      await readGeneratedArticle(response, request.signal, generatedText => {
        editor
          .chain()
          .focus()
          .deleteRange({ from: insertFrom, to: renderedTo })
          .insertContent(textToArticleBlocks(generatedText))
          .run();
        renderedTo = editor.state.selection.from;
      });
      setAiInstruction('');
      setAiPromptOpen(false);
      onNotify?.(t.contentGenerated, 'success');
    } catch (err) {
      if (request.signal.aborted) dismissLoadingToast();
      else onNotify?.(err instanceof Error ? err.message : t.contentGenerateFailed, 'error');
    } finally {
      if (generationRef.current === request) {
        generationRef.current = null;
        setGeneratingContent(false);
      }
    }
  };

  const readRangeText = (from: number, to: number) => {
    if (!editor || to > editor.state.doc.content.size) return '';
    return editor.state.doc.textBetween(from, to, '\n');
  };

  const optimizeSelection = async (explicitRange?: { from: number; to: number }) => {
    if (collabReadOnly) return;
    if (!endpoint || !editor) {
      onNotify?.(t.noDatabase, 'error');
      return;
    }

    let from = explicitRange?.from ?? editor.state.selection.from;
    let to = explicitRange?.to ?? editor.state.selection.to;
    let selectedText = editor.state.doc.textBetween(from, to, '\n').trim();

    // In touch writing mode, allow rewriting the focused paragraph block with zero manual drag-selection
    if ((!selectedText || from === to) && !explicitRange && isTouchWriting) {
      const blockIdx = resolveFocusedTopLevelBlockIndex(editor);
      const blockRange = blockIdx >= 0 ? resolveTopLevelBlockAtIndex(editor, blockIdx) : null;
      if (blockRange && blockRange.nodeSize >= 2) {
        const blockFrom = blockRange.pos + 1;
        const blockTo = blockRange.pos + blockRange.nodeSize - 1;
        const blockText = editor.state.doc.textBetween(blockFrom, blockTo, '\n').trim();
        if (blockText) {
          from = blockFrom;
          to = blockTo;
          selectedText = blockText;
        }
      }
    }

    if (from >= to || !selectedText) {
      onNotify?.(t.noTextSelection, 'warning');
      return;
    }

    const requestId = ++rewriteRequestRef.current;
    rewriteRangeRef.current = { from, to };
    setRewritePreview(null);
    setOptimizing(true);
    onNotify?.(t.optimizingText, 'loading');
    try {
      const token = await getToken();
      if (requestId !== rewriteRequestRef.current || editor.isDestroyed) {
        dismissLoadingToast();
        return;
      }
      const response = await fetch(`${endpoint}/articles/optimize-selection`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          text: selectedText,
          language,
        }),
      });
      if (!response.ok) {
        const errMsg = await readAiErrorMessage(response, 'Failed to optimize selected text', t, onUsageLimitExceeded);
        throw new Error(errMsg);
      }

      const data = (await response.json()) as { text?: string };
      if (!data.text) throw new Error('Missing optimized text');

      // The article changed while the request was running: drop the result.
      if (requestId !== rewriteRequestRef.current) {
        dismissLoadingToast();
        return;
      }
      // The user may have edited the document while the request was running.
      const range = rewriteRangeRef.current;
      if (!range || !canApplyRewrite(readRangeText(range.from, range.to), selectedText)) throw new Error(t.rewriteSelectionChanged);
      const { from: rangeFrom, to: rangeTo } = range;

      const start = editor.view.coordsAtPos(rangeFrom);
      const end = editor.view.coordsAtPos(rangeTo);
      const margin = 12;
      const opensUp = end.bottom + 8 + articleRewritePreviewMaxHeight > window.innerHeight;
      setRewritePreview({
        original: selectedText,
        text: data.text,
        x: Math.min(Math.max(start.left, margin), window.innerWidth - articleRewritePreviewWidth - margin),
        y: opensUp ? Math.max(margin, start.top - articleRewritePreviewMaxHeight - 8) : end.bottom + 8,
      });
      onNotify?.(t.rewriteReady, 'success');
    } catch (err) {
      if (requestId !== rewriteRequestRef.current) dismissLoadingToast();
      else onNotify?.(err instanceof Error ? err.message : t.textOptimizeFailed, 'error');
    } finally {
      if (requestId === rewriteRequestRef.current) setOptimizing(false);
    }
  };

  const handleAiRewriteBlock = (blockIndex: number) => {
    if (!editor) return;
    const blockRange = resolveTopLevelBlockAtIndex(editor, blockIndex);
    if (!blockRange || blockRange.nodeSize < 2) return;
    void optimizeSelection({
      from: blockRange.pos + 1,
      to: blockRange.pos + blockRange.nodeSize - 1,
    });
  };

  const acceptRewrite = () => {
    if (!editor || !rewritePreview) return;

    const { original, text } = rewritePreview;
    const range = rewriteRangeRef.current;
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    if (!range || !canApplyRewrite(readRangeText(range.from, range.to), original)) {
      onNotify?.(t.rewriteSelectionChanged, 'warning');
      return;
    }
    editor.chain().focus().insertContentAt(range, text.includes('\n') ? textToArticleBlocks(text) : { type: 'text', text }).run();
    onNotify?.(t.textOptimized, 'success');
  };

  const insertRewriteBelow = () => {
    if (!editor || !rewritePreview) return;
    const { text } = rewritePreview;
    const range = rewriteRangeRef.current;
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    const insertPos = range ? Math.min(range.to + 1, editor.state.doc.content.size) : editor.state.doc.content.size;
    editor
      .chain()
      .focus()
      .insertContentAt(
        insertPos,
        text.includes('\n')
          ? textToArticleBlocks(text)
          : { type: 'paragraph', content: [{ type: 'text', text }] },
      )
      .run();
    onNotify?.(t.textOptimized, 'success');
  };

  const regenerateRewrite = () => {
    const range = rewriteRangeRef.current;
    if (!range) return;
    void optimizeSelection(range);
  };

  const discardRewrite = () => {
    rewriteRangeRef.current = null;
    setRewritePreview(null);
    editor?.commands.focus();
  };

  useEffect(() => {
    rewritePreviewOpenRef.current = rewritePreview !== null;
  }, [rewritePreview]);

  useEffect(() => {
    if (!editor) return;
    const followEdits = ({ transaction }: { transaction: { docChanged: boolean; mapping: { map: (pos: number, assoc?: number) => number } } }) => {
      const range = rewriteRangeRef.current;
      if (!range || !transaction.docChanged) return;
      rewriteRangeRef.current = mapRewriteRange(range, (pos, assoc) => transaction.mapping.map(pos, assoc));
    };
    editor.on('transaction', followEdits);
    return () => {
      editor.off('transaction', followEdits);
    };
  }, [editor]);

  return {
    optimizing, generatingContent, aiPromptOpen, setAiPromptOpen, aiInstruction, setAiInstruction,
    aiPromptRef, generateContent, optimizeSelection, handleAiRewriteBlock, rewritePreview,
    rewritePreviewOpenRef, clearRewrite, acceptRewrite, insertRewriteBelow, regenerateRewrite, discardRewrite,
  };
}
