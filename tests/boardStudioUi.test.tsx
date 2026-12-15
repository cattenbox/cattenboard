import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppContext, type AppContextValue } from '../src/AppContext';
import { messages } from '../src/i18n';
import { DeckEditor } from '../src/features/board/studio/DeckEditor';
import { MapEditor } from '../src/features/board/studio/MapEditor';
import { addPage } from '../src/features/board/studio/pages';
import { makeMap } from '../src/features/board/studio/topics';

const noop = () => {};
function render(readOnly: boolean, language: 'en' | 'zh' = 'zh') {
  const map = makeMap([], { text: 'Launch', items: [{ text: 'Plan' }] });
  const page = addPage(map.shapes, [{ text: 'Title' }], 0);
  const value = { shapes: page.shapes, language, t: messages[language], collabReadOnly: readOnly } as AppContextValue;
  return renderToStaticMarkup(
    <AppContext.Provider value={value}>
      <MapEditor
        root={map.id}
        focus={map.id}
        select={noop}
        folded={new Set()}
        fold={noop}
        bindKeys={{ current: null }}
      />
      <DeckEditor active={page.id} select={noop} editTopic={noop} preview={false} closePreview={noop} exit={noop} />
    </AppContext.Provider>,
  );
}
describe('Focused editing controls', () => {
  test('shows editable nodes, thumbnails and localized controls', () => {
    const zh = render(false);
    for (const label of ['Launch', 'Plan', 'Title', '删除分支', '同级上移', '复制为独立页', '移出演示', '编辑画框'])
      expect(zh).toContain(label);
    const en = render(false, 'en');
    expect(en).toContain('Move topic up');
    expect(en).toContain('Remove from deck');
  });
  test('read-only mode only exposes navigation and local folding', () => {
    const html = render(true);
    expect(html).toContain('Title');
    expect(html).toContain('折叠');
    for (const label of ['删除分支', '同级上移', '新建页', '移出演示', '编辑画框', '复制为独立页'])
      expect(html).not.toContain(label);
  });
});
