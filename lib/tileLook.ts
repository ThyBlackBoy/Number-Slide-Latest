import type { CSSProperties } from 'react';

// One tile palette for the whole app: the warm terracotta system in globals.css.
// Keep this in sync with the .tile-* classes so the board, profile history and
// any preview render the same material.
const TILE_COLORS: Record<number, { bg: string; fg: string }> = {
  2: { bg: '#F5EDE3', fg: '#3D3026' },
  4: { bg: '#EDE1D1', fg: '#3D3026' },
  8: { bg: '#C4763E', fg: '#FFFFFF' },
  16: { bg: '#D98A4A', fg: '#FFFFFF' },
  32: { bg: '#C43E3E', fg: '#FFFFFF' },
  64: { bg: '#B03030', fg: '#FFFFFF' },
  128: { bg: '#D4A843', fg: '#2D231B' },
  256: { bg: '#E8C06E', fg: '#2D231B' },
  512: { bg: '#E8B84E', fg: '#2D231B' },
  1024: { bg: '#D4A03A', fg: '#2D231B' },
  2048: { bg: '#C09030', fg: '#2D231B' },
  4096: { bg: '#D4A843', fg: '#2D231B' },
  8192: { bg: '#B8C0C8', fg: '#2D231B' },
  16384: { bg: '#CD7F32', fg: '#FFFFFF' },
};

export function tileLook(value: number | null): CSSProperties {
  if (!value) return { backgroundColor: 'var(--tile-empty, #CDC1B4)', color: 'transparent' };
  const look = TILE_COLORS[value] ?? { bg: '#2D231B', fg: '#E8C06E' };
  return { backgroundColor: look.bg, color: look.fg };
}
