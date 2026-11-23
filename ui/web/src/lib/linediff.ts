// A simple line-based diff: lines that are not part of the longest common subsequence are "changed".
// No diff library; the result is one list per side, each line flagged, so both views can tint rows.

export interface DiffLine {
  text: string;
  changed: boolean;
}

export interface LineDiff {
  left: DiffLine[];
  right: DiffLine[];
}

// Above this many LCS cells the middle part is marked as changed instead of computed (keeps memory bounded).
const MAX_CELLS = 4_000_000;

export function lineDiff(left: string, right: string): LineDiff {
  const a = left.split("\n");
  const b = right.split("\n");
  const changedA = new Array<boolean>(a.length).fill(false);
  const changedB = new Array<boolean>(b.length).fill(false);

  // Common prefix and suffix are unchanged; only the middle needs the LCS table.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tailA = a.length;
  let tailB = b.length;
  while (tailA > head && tailB > head && a[tailA - 1] === b[tailB - 1]) {
    tailA--;
    tailB--;
  }

  const n = tailA - head;
  const m = tailB - head;
  if (n * m > MAX_CELLS) {
    changedA.fill(true, head, tailA);
    changedB.fill(true, head, tailB);
  } else {
    // lcs[i][j] = length of the LCS of a[head+i..] and b[head+j..], stored row by row.
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] =
          a[head + i] === b[head + j]
            ? lcs[(i + 1) * w + j + 1] + 1
            : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[head + i] === b[head + j]) {
        i++;
        j++;
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) {
        changedA[head + i] = true;
        i++;
      } else {
        changedB[head + j] = true;
        j++;
      }
    }
    changedA.fill(true, head + i, tailA);
    changedB.fill(true, head + j, tailB);
  }

  return {
    left: a.map((text, k) => ({ text, changed: changedA[k] })),
    right: b.map((text, k) => ({ text, changed: changedB[k] })),
  };
}
