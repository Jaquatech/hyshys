// The six highlight colours for matches, by colour index (hl-0 .. hl-5 in index.css).
// bg: the underline colour at 35% over the card colour #0d1424, opaque. White text on it is at least 8:1.
// underline: the colour of the line under each mark, which tells the labels apart.
// index.css repeats these values; src/lib/highlight-colors.test.ts keeps the two in sync.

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
