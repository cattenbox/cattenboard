import { describe, expect, test } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { messages } from '../src/i18n';
import type { BoardVersionSummary } from '../src/types';
import {
  VersionChangeSummaryPills,
  VersionHistoryRow,
  VersionProvenanceBadge,
} from '../src/features/board/components/VersionHistoryDrawer';
import {
  ApiTokenPolicyBadge,
  buildCreateApiTokenPayload,
} from '../src/components/ApiTokensModal';

describe('VersionHistoryDrawer provenance badges, changeSummary pills & Compare Diff (AC-16)', () => {
  test('renders distinct human, ai_builtin, and mcp_agent provenance badges in EN and ZH', () => {
    const humanHtml = renderToStaticMarkup(
      React.createElement(VersionProvenanceBadge, {
        actorType: 'human',
        actorName: 'Alice',
        t: messages.en,
      }),
    );
    expect(humanHtml).toContain('data-actor-type="human"');
    expect(humanHtml).toContain('Human · Alice');

    const aiHtml = renderToStaticMarkup(
      React.createElement(VersionProvenanceBadge, {
        actorType: 'ai_builtin',
        actorName: 'OpenRouter',
        t: messages.en,
      }),
    );
    expect(aiHtml).toContain('data-actor-type="ai_builtin"');
    expect(aiHtml).toContain('AI · OpenRouter');

    const mcpHtml = renderToStaticMarkup(
      React.createElement(VersionProvenanceBadge, {
        actorType: 'mcp_agent',
        actorName: 'Codex CLI',
        t: messages.zh,
      }),
    );
    expect(mcpHtml).toContain('data-actor-type="mcp_agent"');
    expect(mcpHtml).toContain('MCP Agent · Codex CLI');
  });

  test('renders +N / ~M / -K changeSummary pills and Compare Diff button on version row', () => {
    const summaryHtml = renderToStaticMarkup(
      React.createElement(VersionChangeSummaryPills, {
        changeSummary: { added: 8, modified: 2, deleted: 1 },
      }),
    );
    expect(summaryHtml).toContain('+8');
    expect(summaryHtml).toContain('~2');
    expect(summaryHtml).toContain('-1');

    const versionItem: BoardVersionSummary = {
      versionId: 'ver_mcp_9',
      boardId: 'board_1',
      revision: 9,
      label: 'Merged Draft: Microservices Diagram',
      shapeCount: 14,
      actorType: 'mcp_agent',
      actorName: 'Claude Code',
      changeSummary: { added: 6, modified: 1, deleted: 0 },
      sourceDraftId: 'drf_abc',
      createdAt: '2026-12-02T12:00:00.000Z',
    };

    const rowEn = renderToStaticMarkup(
      React.createElement(VersionHistoryRow, {
        item: versionItem,
        isSelected: false,
        readOnly: false,
        restoring: false,
        comparing: false,
        t: messages.en,
        onSelect: () => {},
        onCompareDiff: () => {},
        onRestore: () => {},
      }),
    );
    expect(rowEn).toContain('data-slot="version-history-row"');
    expect(rowEn).toContain('Merged Draft: Microservices Diagram');
    expect(rowEn).toContain('MCP Agent · Claude Code');
    expect(rowEn).toContain('+6');
    expect(rowEn).toContain('~1');
    expect(rowEn).toContain('data-slot="version-compare-diff-button"');
    expect(rowEn).toContain('Compare Diff');
    expect(rowEn).toContain('Restore');

    // Read-only viewer can still Compare Diff, but Restore button is omitted
    const rowReadOnlyZh = renderToStaticMarkup(
      React.createElement(VersionHistoryRow, {
        item: versionItem,
        isSelected: true,
        readOnly: true,
        restoring: false,
        comparing: false,
        t: messages.zh,
        onSelect: () => {},
        onCompareDiff: () => {},
      }),
    );
    expect(rowReadOnlyZh).toContain('对比差异');
    expect(rowReadOnlyZh).not.toContain(messages.zh.restoreVersion);
  });
});

describe('ApiTokensModal allowDirectWrite flag & policy badges (AC-13)', () => {
  test('buildCreateApiTokenPayload passes explicit boolean allowDirectWrite (default false) to POST /api-tokens', () => {
    const defaultPayload = buildCreateApiTokenPayload({
      name: '  Cursor MCP  ',
      workspaceId: 'org_123',
      allowDirectWrite: false,
    });
    expect(defaultPayload).toEqual({
      name: 'Cursor MCP',
      workspaceId: 'org_123',
      allowDirectWrite: false,
    });

    const soloDirectPayload = buildCreateApiTokenPayload({
      name: '',
      workspaceId: 'default',
      allowDirectWrite: true,
    });
    expect(soloDirectPayload).toEqual({
      name: 'MCP Client',
      workspaceId: 'default',
      allowDirectWrite: true,
    });
  });

  test('ApiTokenPolicyBadge renders Draft Protected vs Direct Write (Solo) in EN and ZH', () => {
    const protectedEn = renderToStaticMarkup(
      React.createElement(ApiTokenPolicyBadge, {
        allowDirectWrite: false,
        t: messages.en,
      }),
    );
    expect(protectedEn).toContain('data-policy="draft-protected"');
    expect(protectedEn).toContain('Draft Protected');

    const directEn = renderToStaticMarkup(
      React.createElement(ApiTokenPolicyBadge, {
        allowDirectWrite: true,
        t: messages.en,
      }),
    );
    expect(directEn).toContain('data-policy="direct-write"');
    expect(directEn).toContain('Direct Write (Solo)');

    const protectedZh = renderToStaticMarkup(
      React.createElement(ApiTokenPolicyBadge, {
        allowDirectWrite: undefined,
        t: messages.zh,
      }),
    );
    expect(protectedZh).toContain('草稿保护');

    const directZh = renderToStaticMarkup(
      React.createElement(ApiTokenPolicyBadge, {
        allowDirectWrite: true,
        t: messages.zh,
      }),
    );
    expect(directZh).toContain('单人直写');
  });
});
