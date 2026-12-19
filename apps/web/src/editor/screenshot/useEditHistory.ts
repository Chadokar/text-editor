import { useRef, useState } from 'react';
import type { Edits } from '@editor/shared';
import type { ImageSave } from '../../persistence';

export function useEditHistory(controller: ImageSave, onChange: () => void) {
  const stacks = useRef({ undo: [] as Edits[], redo: [] as Edits[], nudgeAt: -Infinity });
  const [, refresh] = useState(0);
  const state = stacks.current;

  function commit(next: Edits, nudge = false) {
    const before = controller.asset.edits;
    if (JSON.stringify(next) === JSON.stringify(before)) return;
    const now = performance.now();
    if (!nudge || now - state.nudgeAt > 300) {
      if (state.undo.length === 100) state.undo.shift();
      state.undo.push(before);
    }
    state.nudgeAt = nudge ? now : -Infinity;
    state.redo.length = 0;
    controller.change(next);
    refresh((n) => n + 1);
    onChange();
  }

  function travel(direction: 'undo' | 'redo') {
    const value = state[direction].pop();
    if (!value) return;
    state[direction === 'undo' ? 'redo' : 'undo'].push(controller.asset.edits);
    state.nudgeAt = -Infinity;
    controller.change(value);
    refresh((n) => n + 1);
    onChange();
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
