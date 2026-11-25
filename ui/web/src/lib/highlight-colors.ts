// The six highlight colours for matches, by colour index (see labelColors in lib/tester.ts, which picks the index).
// bg: the underline colour at 35% over the app background #0e1024 (--ink), opaque. White text on it is at least 4.5:1
// (src/lib/highlight-colors.test.ts checks this).
// underline: the colour of the line under each mark, which tells the labels apart.
// This list is the only source of these colours: highlight spans get them inline through highlightStyle.

import type { CSSProperties } from "react";

export interface HighlightColor {
  bg: string;
  underline: string;
}

export const HIGHLIGHT_COLORS: HighlightColor[] = [
  { bg: "#4a4571", underline: "#b9a8ff" }, // lilac (--hush)
  { bg: "#355071", underline: "#7cc8ff" }, // sky
  { bg: "#365a5c", underline: "#7fe3c4" }, // mint (--safe)
  { bg: "#624f3d", underline: "#ffc46b" }, // amber (--warn)
  { bg: "#624260", underline: "#ff9fd0" }, // pink
  { bg: "#623547", underline: "#ff7a88" }, // coral (--raw)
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
