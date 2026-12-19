import { useRef, useState } from 'react';
import type { Edits } from '@editor/shared';
import type { ImageSave } from '../../persistence';

export function useEditHistory(controller: ImageSave) {
  const stacks = useRef({ undo: [] as Edits[], redo: [] as Edits[], nudgeAt: -Infinity });
  const [, refresh] = useState(0);
  const state = stacks.current;

  /** `before` is the state undo returns to when the change was already shown step by step. */
  function commit(next: Edits, nudge = false, before = controller.asset.edits) {
    const key = JSON.stringify(next);
    if (key !== JSON.stringify(controller.asset.edits)) controller.change(next);
    if (key === JSON.stringify(before)) return;
    const now = performance.now();
    if (!nudge || now - state.nudgeAt > 300) {
      if (state.undo.length === 100) state.undo.shift();
      state.undo.push(before);
    }
    state.nudgeAt = nudge ? now : -Infinity;
    state.redo.length = 0;
    refresh((n) => n + 1);
  }

  function travel(direction: 'undo' | 'redo') {
    const value = state[direction].pop();
    if (!value) return;
    state[direction === 'undo' ? 'redo' : 'undo'].push(controller.asset.edits);
    state.nudgeAt = -Infinity;
    controller.change(value);
    refresh((n) => n + 1);
  }

  return {
    commit,
    travel,
    splitNudges: () => {
      state.nudgeAt = -Infinity;
    },
    undo: state.undo.length > 0,
    redo: state.redo.length > 0,
  };
}
