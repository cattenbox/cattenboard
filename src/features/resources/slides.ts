import type { Slide, SlideDeck } from '../../../shared/resources';

export function blankSlide(title = '', body = '', layout: Slide['layout'] = 'bullets'): Slide {
  return { id: crypto.randomUUID(), title, body, notes: '', layout, hidden: false };
}
export function newSlides(title: string): SlideDeck {
  return { kind: 'slides', title, theme: 'ink', pages: [blankSlide(title, '', 'cover')] };
}
export function copySlide(deck: SlideDeck, index: number): SlideDeck {
  const pages = deck.pages.slice();
  pages.splice(index + 1, 0, { ...pages[index], id: crypto.randomUUID() });
  return { ...deck, pages };
}
export function moveSlide(deck: SlideDeck, from: number, to: number): SlideDeck {
  if (from === to || !deck.pages[from] || !deck.pages[to]) return deck;
  const pages = deck.pages.slice();
  pages.splice(to, 0, ...pages.splice(from, 1));
  return { ...deck, pages };
}
