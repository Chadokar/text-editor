import type { KeyboardEvent } from 'react';
import { tools } from './ImageToolbar';
import type { Tool } from './interaction';

export function imageKeys(
  event: KeyboardEvent<HTMLDivElement>,
  actions: {
    escape: () => void;
    choose: (next: Tool) => void;
    travel: (direction: 'undo' | 'redo') => void;
    duplicate: () => void;
    remove: () => void;
    zoom: (direction: number) => void;
    fit: () => void;
    insert?: () => void;
    nudge?: (dx: number, dy: number, repeat: boolean) => void;
  },
) {
  event.stopPropagation();
  if (event.defaultPrevented || event.nativeEvent.isComposing) return;
  const key = event.key.toLowerCase();
  if (key === 'escape') {
    event.preventDefault();
    actions.escape();
    return;
  }
  if ((event.target as Element).matches('input,textarea,select')) return;
  const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
  const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
  const tool = plain && !event.shiftKey && tools.find((item) => item[2].toLowerCase() === key);
  if (tool) actions.choose(tool[0]);
  else if (mod && key === 'z') actions.travel(event.shiftKey ? 'redo' : 'undo');
  else if (mod && key === 'y') actions.travel('redo');
  else if (mod && key === 'd') actions.duplicate();
  else if (plain && (key === 'delete' || key === 'backspace')) actions.remove();
  else if (plain && (key === '+' || key === '=' || key === '-')) actions.zoom(key === '-' ? -1 : 1);
  else if (plain && key === '0') actions.fit();
  else if (plain && key === 'enter' && actions.insert) actions.insert();
  else if (plain && key.startsWith('arrow') && actions.nudge) {
    const amount = event.shiftKey ? 10 : 1;
    const dx = key === 'arrowleft' ? -amount : key === 'arrowright' ? amount : 0;
    const dy = key === 'arrowup' ? -amount : key === 'arrowdown' ? amount : 0;
    actions.nudge(dx, dy, event.repeat);
  } else return;
  event.preventDefault();
}
