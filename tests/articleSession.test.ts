import { describe, expect, test } from 'bun:test';
import { Editor } from '@tiptap/core';
import { history, redo, undo, undoDepth } from '@tiptap/pm/history';
import { Awareness } from 'y-protocols/awareness';
import { createArticleExtensions } from '../src/features/articles/articleEditorSetup';
import * as Y from 'yjs';
import { hydrateArticle, observeArticleDocument, saveBeforeBoardNavigation } from '../src/features/articles/articleSession';
import { readGeneratedArticle } from '../src/features/articles/articleGeneration';

describe('article editor sessions', () => {
  test('undo and redo include edits and exclude the initial document load', () => {
    const editor = new Editor({
      element: null, extensions: createArticleExtensions('Write', null, undefined), content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });
    try {
      expect(editor.extensionManager.extensions.some(ext => ext.name === 'undoRedo')).toBe(true);
      editor.view.updateState(editor.state.reconfigure({ plugins: [history()] }));
      let updates = 0;
      editor.on('update', () => { updates++; });
      hydrateArticle(editor, {
        type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Saved' }] }],
      });
      expect(editor.state.doc.textContent).toBe('Saved');
      expect(updates).toBe(0);
      expect(undoDepth(editor.state)).toBe(0);
      editor.view.dispatch(editor.state.tr.insertText('!', 6));
      expect(undo(editor.state, tr => editor.view.dispatch(tr))).toBe(true);
      expect(editor.state.doc.textContent).toBe('Saved');
      expect(undo(editor.state)).toBe(false);
      expect(redo(editor.state, tr => editor.view.dispatch(tr))).toBe(true);
      expect(editor.state.doc.textContent).toBe('Saved!');
    } finally {
      editor.destroy();
    }
  });

  test('the collaborative editor delegates undo to Yjs and registers shared carets', () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const channel = {
      articleId: 'shared', doc, awareness, synced: Promise.resolve(), isSynced: () => true,
      hasUnsyncedEdits: () => false, onSyncStateChange: () => () => {}, unsubscribe: () => {},
    };
    const editor = new Editor({
      element: null, extensions: createArticleExtensions('Write', channel, undefined),
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    });
    try {
      const names = editor.extensionManager.extensions.map(ext => ext.name);
      expect(names).not.toContain('undoRedo');
      expect(names).toContain('collaboration');
      expect(names).toContain('collaborationCaret');
    } finally {
      editor.destroy();
      awareness.destroy();
      doc.destroy();
    }
  });

  test('board navigation saves only dirty articles and stays put on failure or a newer edit', async () => {
    let dirty = false;
    const hasEdits = () => dirty;
    expect(await saveBeforeBoardNavigation(hasEdits, async () => { throw Error('unexpected save'); })).toBe(true);
    dirty = true;
    expect(await saveBeforeBoardNavigation(hasEdits, async () => false)).toBe(false);
    expect(await saveBeforeBoardNavigation(hasEdits, async () => true)).toBe(false);
    expect(await saveBeforeBoardNavigation(hasEdits, async () => { dirty = false; return true; })).toBe(true);
  });

  test('a closed article cannot publish a late title, save acknowledgement or initial sync', async () => {
    const doc = new Y.Doc();
    const title = doc.getText('title');
    title.insert(0, 'A');
    let resolveSync!: () => void;
    const synced = new Promise<void>(resolve => { resolveSync = resolve; });
    const listeners = new Set<(dirty: boolean) => void>();
    const seen: Array<string | boolean> = [];
    const unsubscribe = observeArticleDocument({
      doc, synced, isSynced: () => false, hasUnsyncedEdits: () => true,
      onSyncStateChange: listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    }, {
      title: value => seen.push(value), pending: value => seen.push(value), ready: () => seen.push('ready'),
    });
    title.insert(1, 'B');
    listeners.forEach(listener => listener(false));
    expect(seen).toEqual(['A', true, 'AB', false]);
    unsubscribe();
    title.insert(2, 'C');
    expect(listeners.size).toBe(0);
    resolveSync();
    await synced;
    expect(seen).toEqual(['A', true, 'AB', false]);
    doc.destroy();
  });

  test('an already synced article exposes its initial title and outstanding writes immediately', () => {
    const doc = new Y.Doc();
    doc.getText('title').insert(0, 'Remote title');
    const seen: Array<string | boolean> = [];
    const unsubscribe = observeArticleDocument({
      doc, synced: Promise.resolve(), isSynced: () => true, hasUnsyncedEdits: () => true,
      onSyncStateChange: () => () => {},
    }, {
      title: value => seen.push(value), pending: value => seen.push(value), ready: () => seen.push('ready'),
    });
    expect(seen).toEqual(['Remote title', true, 'ready']);
    unsubscribe();
    doc.destroy();
  });
});

describe('article generation', () => {
  test('both JSON and a UTF-8 stream split inside a character return intact text', async () => {
    const chunks = new TextEncoder().encode('A你好');
    const response = new Response(new ReadableStream({
      start(c) { c.enqueue(chunks.slice(0, 2)); c.enqueue(chunks.slice(2)); c.close(); },
    }));
    const signal = new AbortController().signal;
    const updates: string[] = [];
    await readGeneratedArticle(response, signal, text => updates.push(text));
    expect(updates).toEqual(['A', 'A你好']);
    await readGeneratedArticle(Response.json({ text: 'last' }), signal, text => updates.push(text));
    expect(updates.at(-1)).toBe('last');
    await expect(readGeneratedArticle(Response.json({ text: '  ' }), signal, () => {})).rejects.toThrow();
  });

  test('closing an article while streaming stops insertion and cancels the reader', async () => {
    const controller = new AbortController();
    let cancelled = false;
    const response = new Response(new ReadableStream({
      start(stream) { stream.enqueue(new TextEncoder().encode('first')); },
      cancel() { cancelled = true; },
    }));
    const updates: string[] = [];
    await expect(readGeneratedArticle(response, controller.signal, text => {
      updates.push(text);
      controller.abort();
    })).rejects.toThrow();
    expect(updates).toEqual(['first']);
    expect(cancelled).toBe(true);
  });
});
