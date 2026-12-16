import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { MindMapEditor } from '../src/features/resources/MindMapEditor';
import { SlideEditor } from '../src/features/resources/SlideEditor';
import { newMap, addTopic } from '../src/features/resources/mindmap';
import { newSlides } from '../src/features/resources/slides';

const noop = () => {};
const zh = (a: string) => a;
const en = (_: string, b: string) => b;
function render(readOnly: boolean, t = zh) {
  const initial = newMap('Plan');
  const map = addTopic(initial, initial.nodes[0].id, 'Idea');
  const deck = newSlides('Launch');
  deck.pages[0].notes = 'secret';
  return {
    map: renderToStaticMarkup(<MindMapEditor value={map} change={noop} t={t} readOnly={readOnly} />),
    deck: renderToStaticMarkup(<SlideEditor value={deck} change={noop} t={t} readOnly={readOnly} />),
  };
}
test('each editor exposes only its own tools and localized controls', () => {
  const result = render(false);
  for (const label of ['Plan', 'Idea', '子主题', '同级上移', '删除分支', '折叠']) {
    expect(result.map).toContain(label);
    expect(result.deck).not.toContain(label);
  }
  for (const label of ['Launch', '复制为独立页', '跳过本页', '演讲备注', '版式', '从当前页播放']) {
    expect(result.deck).toContain(label);
    expect(result.map).not.toContain(label);
  }
  expect(render(false, en).map).toContain('Move topic up');
  expect(render(false, en).deck).toContain('Skip slide');
});
test('readers can fold and present but cannot edit or see speaker notes in the UI', () => {
  const { map, deck } = render(true);
  expect(map).toContain('折叠');
  expect(deck).toContain('从当前页播放');
  for (const label of ['删除分支', '复制为独立页', '新建页', 'secret', '跳过本页'])
    expect(map + deck).not.toContain(label);
});

test('the slide stage edits the body and keeps speaker notes outside of the page', () => {
  const { deck } = render(false);
  const stage = deck.slice(deck.indexOf('class="res-stage"'), deck.indexOf('</section>'));
  expect(stage).toContain('aria-label="标题"');
  expect(stage).toContain('aria-label="正文"');
  expect(stage).not.toContain('secret');
  expect(deck).toContain('secret');
  expect(deck).toContain('从头播放');
});
