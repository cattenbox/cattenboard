import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AGENT_SKILL_INSTALL_PATH,
  AgentSkillGuideCard,
  ApiTokenPolicyBadge,
  ApiTokensModalBody,
  buildAgentSkillGuide,
  buildCreateApiTokenPayload,
  buildMcpConfigJson,
  resolveMcpEndpointUrl,
} from '../src/components/ApiTokensModal';
import { messages } from '../src/i18n';
import type { ApiTokenSummary } from '../src/types';

function findReactElements(
  node: React.ReactNode,
  predicate: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<React.ReactElement<Record<string, unknown>>> = [],
): Array<React.ReactElement<Record<string, unknown>>> {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findReactElements(child, predicate, acc);
    return acc;
  }
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (predicate(el)) acc.push(el);
    if (typeof el.type === 'function') {
      const rendered = (el.type as (props: Record<string, unknown>) => React.ReactNode)(el.props);
      findReactElements(rendered, predicate, acc);
    } else if (el.props && 'children' in el.props) {
      findReactElements(el.props.children as React.ReactNode, predicate, acc);
    }
  }
  return acc;
}

const SAMPLE_TOKENS: ApiTokenSummary[] = [
  {
    tokenId: 'tok_draft_1',
    workspaceId: 'org_studio',
    name: 'Claude Code MCP',
    tokenPrefix: 'cbx_1a2b3c',
    allowDirectWrite: false,
    lastUsedAt: '2026-12-03T10:00:00.000Z',
    expiresAt: null,
    revokedAt: null,
    createdAt: '2026-12-01T08:00:00.000Z',
  },
  {
    tokenId: 'tok_direct_2',
    workspaceId: 'org_studio',
    name: 'Solo Codex CLI',
    tokenPrefix: 'cbx_9f8e7d',
    allowDirectWrite: true,
    lastUsedAt: null,
    expiresAt: null,
    revokedAt: null,
    createdAt: '2026-12-02T09:00:00.000Z',
  },
];

describe('ApiTokensModal helpers & Agent Skill guide (AC-20)', () => {
  test('resolveMcpEndpointUrl normalizes /api suffix, relative paths, and absolute endpoints', () => {
    expect(resolveMcpEndpointUrl('https://whiteboard.cattenbox.app/api')).toBe(
      'https://whiteboard.cattenbox.app/mcp',
    );
    expect(resolveMcpEndpointUrl('https://whiteboard.cattenbox.app/')).toBe(
      'https://whiteboard.cattenbox.app/mcp',
    );
    expect(resolveMcpEndpointUrl('http://localhost:8787')).toBe('http://localhost:8787/mcp');
    expect(resolveMcpEndpointUrl('/api')).toBe('http://localhost:5173/mcp');
    expect(resolveMcpEndpointUrl(undefined)).toBe('http://localhost:5173/mcp');
  });

  test('buildMcpConfigJson and buildAgentSkillGuide embed active MCP endpoint and full harness loop', () => {
    const mcpUrl = 'https://studio.cattenbox.app/mcp';
    const parsedMcp = JSON.parse(buildMcpConfigJson(mcpUrl, 'cbx_secret123')) as {
      mcpServers: { cattenbox: { url: string; headers: { Authorization: string } } };
    };
    expect(parsedMcp.mcpServers.cattenbox.url).toBe(mcpUrl);
    expect(parsedMcp.mcpServers.cattenbox.headers.Authorization).toBe('Bearer cbx_secret123');

    const guide = buildAgentSkillGuide(mcpUrl);
    expect(guide).toContain(mcpUrl);
    expect(guide).toContain(AGENT_SKILL_INSTALL_PATH);
    expect(guide).toContain('skills/cattenbox-whiteboard/SKILL.md');
    expect(guide).toContain('read_board');
    expect(guide).toContain('create_draft');
    expect(guide).toContain('update_draft');
    expect(guide).toContain('check_board_layout');
    expect(guide).toContain('render_board_preview');
    expect(guide).toContain('submit_draft');
    expect(guide).toContain('/boards/:boardId?draft=:draftId');
  });

  test('AgentSkillGuideCard renders 4-step Harness pill flow, copy button, and dark/light AA classes in EN & ZH', () => {
    const htmlEn = renderToStaticMarkup(
      React.createElement(AgentSkillGuideCard, {
        mcpUrl: 'https://studio.cattenbox.app/mcp',
        copied: false,
        t: messages.en,
        onCopy: () => {},
      }),
    );

    expect(htmlEn).toContain('data-slot="agent-skill-guide"');
    expect(htmlEn).toContain('data-slot="agent-skill-flow"');
    expect(htmlEn).toContain('data-testid="copy-agent-skill-button"');
    expect(htmlEn).toContain(messages.en.agentSkillGuideTitle.replace(/&/g, '&amp;'));
    expect(htmlEn).toContain(messages.en.agentSkillStepDraft);
    expect(htmlEn).toContain(messages.en.agentSkillStepLayoutCheck);
    expect(htmlEn).toContain(messages.en.agentSkillStepPngPreview);
    expect(htmlEn).toContain(messages.en.agentSkillStepVisualDiffMerge);
    expect(htmlEn).toContain(messages.en.copyAgentSkillGuide);
    expect(htmlEn).toContain(AGENT_SKILL_INSTALL_PATH);
    expect(htmlEn).toContain('bg-[#FAFAF9]/95');
    expect(htmlEn).toContain('dark:bg-slate-900/80');
    expect(htmlEn).toContain('dark:text-slate-100');

    const htmlZhCopied = renderToStaticMarkup(
      React.createElement(AgentSkillGuideCard, {
        mcpUrl: 'https://studio.cattenbox.app/mcp',
        copied: true,
        t: messages.zh,
        onCopy: () => {},
      }),
    );
    expect(htmlZhCopied).toContain(messages.zh.agentSkillGuideTitle);
    expect(htmlZhCopied).toContain(messages.zh.agentSkillStepDraft);
    expect(htmlZhCopied).toContain(messages.zh.agentSkillStepLayoutCheck);
    expect(htmlZhCopied).toContain(messages.zh.agentSkillStepPngPreview);
    expect(htmlZhCopied).toContain(messages.zh.agentSkillStepVisualDiffMerge);
    expect(htmlZhCopied).toContain(messages.zh.agentSkillCopied);
  });

  test('ApiTokensModalBody preserves token creation (allowDirectWrite), listing, revocation, and copies Agent Skill guide', () => {
    const mcpUrl = 'https://studio.cattenbox.app/mcp';
    const mcpSnippet = buildMcpConfigJson(mcpUrl, 'cbx_live_token');
    let copiedSkillText = '';
    let copiedMcp = false;
    let copiedRawToken = false;
    let submitted = false;
    let toggledDirectWrite: boolean | null = null;
    let revokedTokenId: string | null = null;

    const props = {
      isSignedIn: true,
      mcpUrl,
      mcpSnippet,
      name: 'Orca Agent',
      allowDirectWrite: false,
      creating: false,
      loading: false,
      revokingId: null,
      tokens: SAMPLE_TOKENS,
      createdRawToken: 'cbx_live_token',
      copiedKey: null as 'token' | 'mcp' | 'skill' | null,
      t: messages.en,
      onNameChange: () => {},
      onAllowDirectWriteChange: (next: boolean) => {
        toggledDirectWrite = next;
      },
      onCreateSubmit: (event: React.FormEvent) => {
        event.preventDefault();
        submitted = true;
      },
      onCopyRawToken: () => {
        copiedRawToken = true;
      },
      onCopyMcpConfig: () => {
        copiedMcp = true;
      },
      onCopyAgentSkill: () => {
        copiedSkillText = buildAgentSkillGuide(mcpUrl);
      },
      onRevokeToken: (tokenId: string) => {
        revokedTokenId = tokenId;
      },
    };

    const html = renderToStaticMarkup(React.createElement(ApiTokensModalBody, props));
    expect(html).toContain('data-slot="token-allow-direct-write-checkbox"');
    expect(html).toContain('data-slot="agent-skill-guide"');
    expect(html).toContain('data-testid="copy-agent-skill-button"');
    expect(html).toContain('cbx_live_token');
    expect(html).toContain('Claude Code MCP');
    expect(html).toContain('Solo Codex CLI');
    expect(html).toContain('data-policy="draft-protected"');
    expect(html).toContain('data-policy="direct-write"');

    // Interactive handler checks on the rendered element tree
    const tree = ApiTokensModalBody(props);
    const copySkillBtn = findReactElements(
      tree,
      (el) => el.props['data-testid'] === 'copy-agent-skill-button',
    )[0];
    expect(copySkillBtn).toBeDefined();
    (copySkillBtn.props.onClick as () => void)();
    expect(copiedSkillText).toContain(mcpUrl);
    expect(copiedSkillText).toContain('check_board_layout');
    expect(copiedSkillText).toContain('render_board_preview');
    expect(copiedSkillText).toContain('submit_draft');

    const checkbox = findReactElements(
      tree,
      (el) => el.props['data-slot'] === 'token-allow-direct-write-checkbox',
    )[0];
    expect(checkbox).toBeDefined();
    (checkbox.props.onChange as (e: { target: { checked: boolean } }) => void)({
      target: { checked: true },
    });
    expect(toggledDirectWrite).toBe(true);

    const form = findReactElements(tree, (el) => el.type === 'form')[0];
    expect(form).toBeDefined();
    (form.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: () => {},
    });
    expect(submitted).toBe(true);

    const revokeBtn = findReactElements(
      tree,
      (el) => el.props['data-testid'] === 'revoke-token-tok_draft_1',
    )[0];
    expect(revokeBtn).toBeDefined();
    (revokeBtn.props.onClick as () => void)();
    expect(revokedTokenId).toBe('tok_draft_1');

    // Copy raw token & MCP config buttons still wired
    const buttons = findReactElements(tree, (el) => el.type === 'button');
    for (const btn of buttons) {
      if (btn.props.onClick === props.onCopyRawToken) (btn.props.onClick as () => void)();
      if (btn.props.onClick === props.onCopyMcpConfig) (btn.props.onClick as () => void)();
    }
    expect(copiedRawToken).toBe(true);
    expect(copiedMcp).toBe(true);

    // Payload helper still preserves allowDirectWrite
    expect(
      buildCreateApiTokenPayload({
        name: '  Orca Agent  ',
        workspaceId: 'org_studio',
        allowDirectWrite: true,
      }),
    ).toEqual({
      name: 'Orca Agent',
      workspaceId: 'org_studio',
      allowDirectWrite: true,
    });

    // Signed-out state still shows auth notice cleanly
    const signedOutHtml = renderToStaticMarkup(
      React.createElement(ApiTokensModalBody, { ...props, isSignedIn: false }),
    );
    expect(signedOutHtml).toContain(messages.en.authSetupRequired);
    expect(signedOutHtml).not.toContain('data-slot="agent-skill-guide"');

    // Policy badges remain intact
    const badgeHtml = renderToStaticMarkup(
      React.createElement(ApiTokenPolicyBadge, { allowDirectWrite: false, t: messages.zh }),
    );
    expect(badgeHtml).toContain(messages.zh.tokenBadgeDraftProtected);
  });
});

describe('i18n EN/ZH parity (AC-20)', () => {
  function assertParity(enVal: unknown, zhVal: unknown, path: string): void {
    expect(typeof zhVal, `Type mismatch at ${path}`).toBe(typeof enVal);

    if (typeof enVal === 'string') {
      expect(enVal.trim().length, `Empty EN string at ${path}`).toBeGreaterThan(0);
      expect((zhVal as string).trim().length, `Empty ZH string at ${path}`).toBeGreaterThan(0);
      return;
    }

    if (typeof enVal === 'function') {
      expect((zhVal as Function).length, `Function arity mismatch at ${path}`).toBe(enVal.length);
      return;
    }

    if (Array.isArray(enVal)) {
      expect(Array.isArray(zhVal), `Expected array at ${path}`).toBe(true);
      expect((zhVal as unknown[]).length, `Array length mismatch at ${path}`).toBe(enVal.length);
      enVal.forEach((item, idx) => {
        assertParity(item, (zhVal as unknown[])[idx], `${path}[${idx}]`);
      });
      return;
    }

    if (enVal && typeof enVal === 'object') {
      const enObj = enVal as Record<string, unknown>;
      const zhObj = zhVal as Record<string, unknown>;
      const enKeys = Object.keys(enObj).sort();
      const zhKeys = Object.keys(zhObj).sort();
      expect(zhKeys, `Key mismatch at ${path}`).toEqual(enKeys);
      for (const key of enKeys) {
        assertParity(enObj[key], zhObj[key], `${path}.${key}`);
      }
    }
  }

  test('messages.en and messages.zh have 100% matching keys and non-empty translations', () => {
    assertParity(messages.en, messages.zh, 'messages');

    // Explicit check for Phase 3 Agent Skill keys
    const phase3Keys = [
      'agentSkillGuideTitle',
      'agentSkillGuideSubtitle',
      'agentSkillStepFlowLabel',
      'agentSkillStepDraft',
      'agentSkillStepLayoutCheck',
      'agentSkillStepPngPreview',
      'agentSkillStepVisualDiffMerge',
      'agentSkillPathLabel',
      'copyAgentSkillGuide',
      'agentSkillCopied',
      'agentSkillCompatibleClients',
    ] as const;

    for (const key of phase3Keys) {
      expect(messages.en[key].trim().length).toBeGreaterThan(0);
      expect(messages.zh[key].trim().length).toBeGreaterThan(0);
    }
  });
});

describe('Official skills/cattenbox-whiteboard/SKILL.md contract (AC-19)', () => {
  const skillPath = resolve(import.meta.dir, '../skills/cattenbox-whiteboard/SKILL.md');

  test('SKILL.md exists with valid YAML frontmatter, all 14 MCP tools, layout rules, and reviewUrl pattern', () => {
    expect(existsSync(skillPath)).toBe(true);
    const content = readFileSync(skillPath, 'utf-8');

    // Valid YAML frontmatter
    const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    expect(fmMatch).not.toBeNull();
    const frontmatter = fmMatch![1];
    expect(frontmatter).toMatch(/^name:\s*cattenbox-whiteboard\s*$/m);
    expect(frontmatter).toMatch(/^description:\s*.{20,}/m);

    // All 6 Phase 3 AI Harness tools
    const phase3Tools = [
      'create_draft',
      'update_draft',
      'list_drafts',
      'submit_draft',
      'check_board_layout',
      'render_board_preview',
    ];
    for (const tool of phase3Tools) {
      expect(content, `Missing Phase 3 tool ${tool} in SKILL.md`).toContain(`\`${tool}\``);
    }

    // All 8 existing workspace/board/article tools
    const existingTools = [
      'search_workspace',
      'list_boards',
      'read_board',
      'create_diagram_board',
      'append_shapes_to_board',
      'list_articles',
      'read_article',
      'upsert_article',
    ];
    for (const tool of existingTools) {
      expect(content, `Missing existing tool ${tool} in SKILL.md`).toContain(`\`${tool}\``);
    }

    // All 5 check_board_layout issue codes
    for (const code of [
      'node_overlap',
      'text_overflow',
      'frame_out_of_bounds',
      'dangling_connector',
      'extreme_aspect_ratio',
    ]) {
      expect(content, `Missing layout issue code ${code} in SKILL.md`).toContain(code);
    }

    // Canonical DraftStatus alignment (shared/collaboration.ts)
    expect(content).toContain('"status": "ready_for_review"');
    expect(content).not.toContain('"status": "pending_review"');
    expect(content).toContain('changes_requested');

    // Review URL deep-link pattern
    expect(content).toContain('/boards/:boardId?draft=:draftId');
    expect(content).toContain('reviewUrl');
  });
});
