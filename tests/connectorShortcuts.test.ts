import {expect,test} from 'bun:test';
import {commandForKey} from '../src/features/board/canvasShortcuts';
const key=(key:string,options={})=>({key,metaKey:false,ctrlKey:false,shiftKey:false,altKey:false,...options});
  test('Cmd/Ctrl+Arrow creates linked nodes; Shift keeps the legacy nudge path', () => {
    expect(commandForKey(key('ArrowUp', { metaKey: true }))).toBe('addLinkedNodeUp');
    expect(commandForKey(key('ArrowDown', { ctrlKey: true }))).toBe('addLinkedNodeDown');
    expect(commandForKey(key('ArrowLeft', { metaKey: true }))).toBe('addLinkedNodeLeft');
    expect(commandForKey(key('ArrowRight', { ctrlKey: true }))).toBe('addLinkedNodeRight');
    expect(commandForKey(key('ArrowRight', { metaKey: true, shiftKey: true }))).toBeUndefined();
    expect(commandForKey(key('ArrowRight'))).toBeUndefined();
    expect(commandForKey(key('ArrowRight', { ctrlKey: true, altKey: true }))).toBeUndefined();
  });
