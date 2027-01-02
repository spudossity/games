// Rows, columns, boxes and peers, derived once per Shape.
import { DEFAULT_SHAPE, type Shape } from "./types";

export interface Units {
  readonly shape: Shape;
  readonly rows: readonly (readonly number[])[];
  readonly cols: readonly (readonly number[])[];
  readonly boxes: readonly (readonly number[])[];
  /** Rows, then columns, then boxes. */
  readonly all: readonly (readonly number[])[];
  /** Cells sharing a row, column or box with each cell (excluding the cell). */
  readonly peers: readonly (readonly number[])[];
  readonly rowOf: (i: number) => number;
  readonly colOf: (i: number) => number;
  readonly boxOf: (i: number) => number;
}

const cache = new Map<string, Units>();

export function unitsFor(shape: Shape = DEFAULT_SHAPE): Units {
  const key = `${shape.size}:${shape.boxRows}x${shape.boxCols}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { size, boxRows, boxCols } = shape;
  const boxesAcross = size / boxCols;
  const rowOf = (i: number) => Math.floor(i / size);
  const colOf = (i: number) => i % size;
  const boxOf = (i: number) => Math.floor(rowOf(i) / boxRows) * boxesAcross + Math.floor(colOf(i) / boxCols);
  const rows: number[][] = Array.from({ length: size }, () => []);
  const cols: number[][] = Array.from({ length: size }, () => []);
  const boxes: number[][] = Array.from({ length: size }, () => []);
  for (let i = 0; i < size * size; i++) {
    rows[rowOf(i)]!.push(i);
    cols[colOf(i)]!.push(i);
    boxes[boxOf(i)]!.push(i);
  }
  const peers = Array.from({ length: size * size }, (_, i) => {
    const set = new Set<number>([...rows[rowOf(i)]!, ...cols[colOf(i)]!, ...boxes[boxOf(i)]!]);
    set.delete(i);
    return [...set]; // row, column, box order; the logical solver's step order depends on it
  });
  const units: Units = { shape, rows, cols, boxes, all: [...rows, ...cols, ...boxes], peers, rowOf, colOf, boxOf };
  cache.set(key, units);
  return units;
}
