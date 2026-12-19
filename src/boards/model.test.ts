import { describe, expect, it } from 'vitest';
import {
  COLUMN_GAP,
  COLUMN_WIDTH,
  IMAGE_WIDTH,
  SIZE_WIDTHS,
  MAX_ZOOM,
  MIN_ZOOM,
  PADDING,
  ROW_GAP,
  clampView,
  coverFrame,
  layoutBoard,
  pickSource,
  pickTimeframe,
  resolutionFor,
  zoomAt,
  type Category,
  type Frame,
  type Position,
} from './model';

const frame = (w: number, h: number): Frame => ({ thumb: 't', full: 'f', w, h });
const pos = (id: string, frames: Position['frames']): Position => ({ id, categoryId: 'c', frames });

describe('timeframes', () => {
  it('opens on 15M, else the first there is', () => {
    expect(pickTimeframe(pos('a', { '5m': frame(1, 1), '15m': frame(1, 1) }))).toBe('15m');
    expect(pickTimeframe(pos('a', { '1h': frame(1, 1), '5m': frame(1, 1) }))).toBe('5m');
    expect(pickTimeframe(pos('a', {}))).toBeNull();
  });

  it('keeps the asked-for timeframe when the trade has it', () => {
    const p = pos('a', { '5m': frame(1, 1), '15m': frame(1, 1) });
    expect(pickTimeframe(p, '5m')).toBe('5m');
    expect(pickTimeframe(p, '1h')).toBe('15m');
  });

  it('covers the canvas with 15M first', () => {
    const fifteen = frame(2, 1);
    expect(coverFrame(pos('a', { '5m': frame(1, 1), '15m': fifteen }))).toBe(fifteen);
  });
});

describe('layoutBoard', () => {
  const board: Category[] = [
    { id: 'A', name: 'A', positions: [pos('a1', { '15m': frame(1290, 860) }), pos('a2', { '15m': frame(1600, 900) })] },
    { id: 'B', name: 'B', positions: [pos('b1', {}), pos('b2', { '5m': frame(1000, 1000) })] },
  ];
  const layout = layoutBoard(board);

  it('puts columns at fixed, evenly spaced x', () => {
    expect(layout.columns.map((c) => c.x)).toEqual([PADDING, PADDING + COLUMN_WIDTH + COLUMN_GAP]);
  });

  it('keeps each screenshot’s own ratio at the column width', () => {
    const [a1, a2] = layout.items;
    expect(a1!.w).toBe(COLUMN_WIDTH);
    expect(a1!.h).toBe(Math.round((COLUMN_WIDTH * 860) / 1290));
    expect(a2!.y).toBe(a1!.y + a1!.h + ROW_GAP);
    expect(a2!.h).toBe(Math.round((COLUMN_WIDTH * 900) / 1600));
  });

  it('skips positions with no screenshot and numbers by place in the column', () => {
    expect(layout.items.map((i) => i.position.id)).toEqual(['a1', 'a2', 'b2']);
    expect(layout.items[2]!.number).toBe(2);
  });
});

describe('view', () => {
  it('zooms around the pointer', () => {
    const v = zoomAt({ x: 100, y: 50, z: 1 }, 2, 300, 250);
    // The world point under (300, 250) was (200, 200); it still is.
    expect((300 - v.x) / v.z).toBeCloseTo(200);
    expect((250 - v.y) / v.z).toBeCloseTo(200);
  });

  it('clamps zoom', () => {
    expect(zoomAt({ x: 0, y: 0, z: 1 }, 100, 0, 0).z).toBe(MAX_ZOOM);
    expect(zoomAt({ x: 0, y: 0, z: 1 }, 0.001, 0, 0).z).toBe(MIN_ZOOM);
  });

  it('never lets the board leave the screen entirely', () => {
    const far = clampView({ x: -1e6, y: 1e6, z: 1 }, 1000, 800, 5000, 4000);
    expect(far.x + 5000).toBeGreaterThan(0);
    expect(far.y).toBeLessThan(800);
  });
});

describe('canvas copies', () => {
  const frame: Frame = {
    thumb: 'thumb',
    full: 'full',
    w: 3362,
    h: 1990,
    thumbWidth: 1000,
    sizes: SIZE_WIDTHS.map((w) => ({ w, url: `w${w}` })),
  };

  it('has a copy for 100% on 1×, 1.25×, 1.5× and 2× screens, and 3× for zooming', () => {
    expect(SIZE_WIDTHS).toEqual([IMAGE_WIDTH, 473, 567, 756, 1134]);
    expect(resolutionFor(1, 1)).toBe(IMAGE_WIDTH);
    expect(resolutionFor(1, 1.25)).toBe(473);
    expect(resolutionFor(1, 1.5)).toBe(567);
    expect(resolutionFor(1, 2)).toBe(756);
    expect(resolutionFor(0.5, 1)).toBe(IMAGE_WIDTH);
    expect(resolutionFor(2.5, 1)).toBe(1134);
    expect(resolutionFor(2.5, 2)).toBe(Infinity);
  });

  it('draws from the copy that fits exactly, else the next wider, else the original', () => {
    expect(pickSource(frame, IMAGE_WIDTH)).toBe(`w${IMAGE_WIDTH}`);
    expect(pickSource(frame, 756)).toBe('w756');
    expect(pickSource(frame, Infinity)).toBe('full');
  });

  it("takes TradingView's copy of the original when there is one, and still our small copies", () => {
    const linked: Frame = { ...frame, remote: 'tv' };
    expect(pickSource(linked, Infinity)).toBe('tv');
    expect(pickSource(linked, IMAGE_WIDTH)).toBe(`w${IMAGE_WIDTH}`);
  });

  it('keeps a copy already downloaded when it is wide enough, instead of fetching a narrower one', () => {
    expect(pickSource(frame, IMAGE_WIDTH, new Set(['w756']))).toBe('w756');
    expect(pickSource(frame, 756, new Set(['w567']))).toBe('w756');
    expect(pickSource(frame, IMAGE_WIDTH, new Set(['w567', 'w1134']))).toBe('w567');
    expect(pickSource(frame, IMAGE_WIDTH, new Set())).toBe(`w${IMAGE_WIDTH}`);
  });

  it('takes a reused copy as the thumbnail at its own width (rows saved since 2026-11-23)', () => {
    const now: Frame = { ...frame, thumb: `w${IMAGE_WIDTH}`, thumbWidth: IMAGE_WIDTH };
    expect(pickSource(now, 756)).toBe('w756');
    expect(pickSource(now, IMAGE_WIDTH)).toBe(`w${IMAGE_WIDTH}`);
  });

  it('uses the old 1000 px copy, then the original, for pictures saved before the copies', () => {
    const old: Frame = { thumb: 'thumb', full: 'full', w: 3362, h: 1990, thumbWidth: 1000 };
    expect(pickSource(old, 756)).toBe('thumb');
    expect(pickSource(old, 1134)).toBe('full');
    const demo: Frame = { thumb: 'same', full: 'same', w: 1200, h: 700 };
    expect(pickSource(demo, IMAGE_WIDTH)).toBe('same');
  });
});
