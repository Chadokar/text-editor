import { useState, type KeyboardEvent } from 'react';
import { clamp } from '@editor/shared';
import { Popover } from '../ui/Popover';

const columns = 8,
  rows = 6;

function Grid({ onPick }: { onPick: (rows: number, columns: number) => void }) {
  const [size, setSize] = useState({ row: 3, column: 3 });
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const [x, y] = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key] ?? [0, 0];
    if (!x && !y) return;
    event.preventDefault();
    const row = clamp(size.row + y, 1, rows),
      column = clamp(size.column + x, 1, columns);
    const cells = event.currentTarget.querySelectorAll('button');
    cells[(row - 1) * columns + column - 1].focus({ preventScroll: true });
  }
  return (
    <div className="table-picker">
      <div className="table-cells" role="group" aria-label="Table size" onKeyDown={move}>
        {Array.from({ length: rows * columns }, (_, i) => {
          const row = Math.floor(i / columns) + 1,
            column = (i % columns) + 1;
          const current = row === size.row && column === size.column;
          return (
            <button
              key={i}
              type="button"
              aria-label={`${column} columns, ${row} rows`}
              tabIndex={current ? 0 : -1}
              data-autofocus={current || undefined}
              className={row <= size.row && column <= size.column ? 'on' : ''}
              onPointerEnter={() => setSize({ row, column })}
              onFocus={() => setSize({ row, column })}
              onClick={() => onPick(row, column)}
            />
          );
        })}
      </div>
      <p aria-hidden="true">
        {size.column} columns × {size.row} rows
      </p>
    </div>
  );
}

export function TablePicker({ onPick }: { onPick: (rows: number, columns: number) => void }) {
  return (
    <Popover label="Insert table" icon="table">
      {(close) => (
        <Grid
          onPick={(row, column) => {
            close();
            onPick(row, column);
          }}
        />
      )}
    </Popover>
  );
}
