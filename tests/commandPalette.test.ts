import { describe, expect, test } from 'bun:test';
import { filterPaletteCommands, type PaletteCommandItem } from '../src/components/CommandPalette';

const COMMANDS: PaletteCommandItem[] = [
  { id: 'present', label: 'Start presentation', keywords: ['slides', 'frames'], onSelect: () => {} },
  { id: 'split-article', label: 'Toggle article split view', keywords: ['doc', 'drawer'], onSelect: () => {} },
  { id: 'tokens', label: 'Manage API & MCP tokens', keywords: ['claude', 'cursor', 'mcp'], onSelect: () => {} },
];

describe('filterPaletteCommands', () => {
  test('returns all commands when query is empty', () => {
    expect(filterPaletteCommands(COMMANDS, '')).toHaveLength(3);
  });

  test('matches multi-term queries across label and keywords', () => {
    expect(filterPaletteCommands(COMMANDS, 'mcp cursor').map((c) => c.id)).toEqual(['tokens']);
    expect(filterPaletteCommands(COMMANDS, 'slides').map((c) => c.id)).toEqual(['present']);
  });
});
