import { sparklinePoints, totalHits } from "@/lib/rule-hits";
import { cn } from "@/lib/utils";

const WIDTH = 64;
const HEIGHT = 22;

// A 12-bucket line of a rule's hits in the last 24 h. Pure SVG in the "hush" token colour; the label gives the total
// for screen readers. A rule without hits shows a flat dim line.
export function Sparkline({ series, className }: { series: readonly number[] | undefined; className?: string }) {
  const total = totalHits(series);
  return (
    <svg
      role="img"
      aria-label={`${total} ${total === 1 ? "hit" : "hits"} in 24 hours`}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      width={WIDTH}
      height={HEIGHT}
      className={cn("shrink-0 text-hush", total === 0 && "opacity-40", className)}
    >
      <polyline
        points={sparklinePoints(series ?? [], WIDTH, HEIGHT)}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
