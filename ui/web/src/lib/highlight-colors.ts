// The six highlight colours for matches, by colour index (see labelColors in lib/tester.ts, which picks the index).
// bg: the underline colour at 35% over the card colour #0d1424, opaque. White text on it is at least 4.5:1
// (src/lib/highlight-colors.test.ts checks this).
// underline: the colour of the line under each mark, which tells the labels apart.
// This list is the only source of these colours: highlight spans get them inline through highlightStyle.

import type { CSSProperties } from "react";

export interface HighlightColor {
  bg: string;
  underline: string;
}

export const HIGHLIGHT_COLORS: HighlightColor[] = [
  { bg: "#1e5a4c", underline: "#3ddc97" }, // aurora green
  { bg: "#195262", underline: "#2ec4d6" }, // teal
  { bg: "#39386e", underline: "#8b7cf6" }, // violet
  { bg: "#5e4e2f", underline: "#f5b942" }, // amber
  { bg: "#5d2a37", underline: "#f2545b" }, // red
  { bg: "#2a476f", underline: "#60a5fa" }, // blue
];

export const HIGHLIGHT_TEXT = "#ffffff";

// Inline style for a highlight span of colour index `colorIndex` (wraps around the list).
export function highlightStyle(colorIndex: number): CSSProperties {
  const color = HIGHLIGHT_COLORS[colorIndex % HIGHLIGHT_COLORS.length];
  return {
    backgroundColor: color.bg,
    color: HIGHLIGHT_TEXT,
    textDecoration: `underline 2px ${color.underline}`,
    textUnderlineOffset: "3px",
  };
}
