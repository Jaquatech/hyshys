import { useEffect, useId, useRef, useState } from "react";
import { HIGHLIGHT_COLORS } from "@/lib/highlight-colors";
import { type FlowNode, dotsPerSecond, flowLabel } from "@/lib/overview";

const W = 1200;
const H = 330;
const SHIELD = { x: 600, y: 165 };
const LEFT_EDGE = 210;
const RIGHT_EDGE = 976;
const LEG_SECONDS = { out: 1.3, hushed: 1.3, back: 1.6 };
const DOT_SECONDS = LEG_SECONDS.out + LEG_SECONDS.hushed + LEG_SECONDS.back;
const MAX_LIVE_DOTS = 40;
const NAME_MAX = 22;

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// True while the user asks for reduced motion (follows changes of the setting).
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(media.matches);
    media.addEventListener?.("change", onChange);
    return () => media.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

// True while the tab is visible.
function useTabVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || !document.hidden);
  useEffect(() => {
    const onChange = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

const spreadY = (index: number, count: number) => (count <= 1 ? SHIELD.y : 45 + (index * 240) / (count - 1));
const clientPath = (y: number) => `M${LEFT_EDGE} ${y} C 380 ${y}, 430 ${SHIELD.y}, 542 ${SHIELD.y}`;
const upstreamPath = (y: number) => `M658 ${SHIELD.y} C 770 ${SHIELD.y}, 820 ${y}, ${RIGHT_EDGE} ${y}`;
const clip = (text: string) => (text.length > NAME_MAX ? `${text.slice(0, NAME_MAX - 1)}…` : text);

// Picks an index with probability proportional to the node's requests.
function pickWeighted(nodes: readonly FlowNode[]): number {
  const total = nodes.reduce((s, n) => s + n.requests, 0);
  if (total <= 0) return 0;
  let r = Math.random() * total;
  for (let i = 0; i < nodes.length; i++) {
    r -= nodes[i].requests;
    if (r < 0) return i;
  }
  return nodes.length - 1;
}

interface Dot {
  id: number;
  client: number;
  upstream: number;
  born: number;
}

interface FlowMapProps {
  clients: FlowNode[];
  upstreams: FlowNode[];
  // Requests in the window and the window's length: they set how fast the dots come.
  total: number;
  hours: number;
  // Enabled rules, shown under the shield when known.
  ruleCount?: number;
  // Time HysHys added per request (p50, ms). Shown only when the API provides it.
  proxyMs?: number | null;
}

// The live flow: clients on the left, the shield, upstreams on the right. A dot is a request: coral before the shield
// (real values), lilac after it (hushed), mint on the way back (restored). Pure SVG. The dots stop while the tab is
// hidden, with reduced motion, and when the component unmounts; then no timer runs at all.
export function FlowMap({ clients, upstreams, total, hours, ruleCount, proxyMs }: FlowMapProps) {
  const uid = useId().replace(/:/g, "");
  const reduced = useReducedMotion();
  const visible = useTabVisible();
  const [dots, setDots] = useState<Dot[]>([]);
  const nextId = useRef(0);
  const rate = dotsPerSecond(total, hours);
  const animate = !reduced && visible && rate > 0 && clients.length > 0 && upstreams.length > 0;

  useEffect(() => {
    if (!animate) {
      setDots([]);
      return;
    }
    const timer = setInterval(() => {
      const now = Date.now();
      setDots((prev) => {
        const live = prev.filter((d) => now - d.born < DOT_SECONDS * 1000).slice(-(MAX_LIVE_DOTS - 1));
        return [
          ...live,
          { id: nextId.current++, client: pickWeighted(clients), upstream: pickWeighted(upstreams), born: now },
        ];
      });
    }, 1000 / rate);
    return () => clearInterval(timer);
  }, [animate, rate, clients, upstreams]);

  const shieldSub = [
    ruleCount === undefined ? null : `${ruleCount} rules`,
    proxyMs === undefined || proxyMs === null ? null : `+${proxyMs.toFixed(1)} ms per request`,
  ]
    .filter((part) => part !== null)
    .join(" · ");

  const a = `hh-a-${uid}`;
  const b = `hh-b-${uid}`;
  const c = `hh-c-${uid}`;
  const pa = (LEG_SECONDS.out / DOT_SECONDS) * 100;
  const pb = pa + (LEG_SECONDS.hushed / DOT_SECONDS) * 100;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={flowLabel(clients, upstreams, total)}
      className="block h-[330px] w-full"
    >
      <defs>
        <radialGradient id={`glow-${uid}`}>
          <stop offset="0" className="[stop-color:var(--hush-deep)]" stopOpacity={0.55} />
          <stop offset="1" className="[stop-color:var(--hush-deep)]" stopOpacity={0} />
        </radialGradient>
        <style>{`
          .${a},.${b},.${c}{offset-rotate:0deg;animation-duration:${DOT_SECONDS}s;animation-timing-function:linear;animation-fill-mode:both}
          @keyframes ${a}{0%{offset-distance:0%;opacity:1}${pa - 0.1}%{offset-distance:100%;opacity:1}${pa}%,100%{opacity:0}}
          @keyframes ${b}{0%,${pa - 0.1}%{opacity:0;offset-distance:0%}${pa}%{opacity:1;offset-distance:0%}${pb - 0.1}%{offset-distance:100%;opacity:1}${pb}%,100%{opacity:0}}
          @keyframes ${c}{0%,${pb - 0.1}%{opacity:0;offset-distance:100%}${pb}%{opacity:1;offset-distance:100%}99%{offset-distance:2%;opacity:1}100%{offset-distance:0%;opacity:0}}
        `}</style>
      </defs>

      <g fill="none" strokeWidth={1.6}>
        {clients.map((n, i) => (
          <path key={n.key} d={clientPath(spreadY(i, clients.length))} className="stroke-raw/30" />
        ))}
        {upstreams.map((n, i) => (
          <path key={n.key} d={upstreamPath(spreadY(i, upstreams.length))} className="stroke-hush/35" />
        ))}
      </g>

      <circle cx={SHIELD.x} cy={SHIELD.y} r={120} fill={`url(#glow-${uid})`} />
      <g transform={`translate(${SHIELD.x} ${SHIELD.y})`}>
        <circle r={58} className="fill-ink-2 stroke-hush/50" />
        <circle r={70} fill="none" className="stroke-hush/15" strokeDasharray="3 6" />
        <g className="fill-hush">
          <rect x={-22} y={-16} width={44} height={6} rx={3} opacity={0.95} />
          <rect x={-22} y={-4} width={30} height={6} rx={3} opacity={0.7} />
          <rect x={-22} y={8} width={38} height={6} rx={3} opacity={0.45} />
        </g>
        <text y={88} textAnchor="middle" fontSize={13} fontWeight={600} className="fill-[var(--text)]">
          HysHys
        </text>
        {shieldSub !== "" && (
          <text y={104} textAnchor="middle" fontSize={11.5} className="fill-text-3">
            {shieldSub}
          </text>
        )}
      </g>

      {clients.map((n, i) => (
        <g key={n.key} transform={`translate(70 ${spreadY(i, clients.length)})`}>
          {n.name.length > NAME_MAX && <title>{n.name}</title>}
          <rect x={-50} y={-22} width={190} height={44} rx={13} className="fill-ink-2 stroke-line-2" />
          <rect x={-38} y={-10} width={20} height={20} rx={6} fill={n.others ? undefined : HIGHLIGHT_COLORS[i % 6].underline} className={n.others ? "fill-text-3" : undefined} />
          <text x={-8} y={-2} fontSize={13} className="fill-[var(--text)]">
            {clip(n.name)}
          </text>
          <text x={-8} y={14} fontSize={11.5} className="fill-text-3">
            {n.sub}
          </text>
        </g>
      ))}

      {upstreams.map((n, i) => (
        <g key={n.key} transform={`translate(990 ${spreadY(i, upstreams.length)})`}>
          {n.name.length > NAME_MAX && <title>{n.name}</title>}
          <rect x={-14} y={-22} width={200} height={44} rx={13} className="fill-ink-2 stroke-line-2" />
          <text x={2} y={-2} fontSize={13} className="fill-[var(--text)]">
            {clip(n.name)}
          </text>
          <text x={2} y={14} fontSize={11.5} className="fill-text-3">
            {clip(n.sub)}
          </text>
        </g>
      ))}

      <g aria-hidden="true">
        {dots.map((d) => {
          const cy = spreadY(d.client, clients.length);
          const uy = spreadY(d.upstream, upstreams.length);
          const out = clientPath(cy);
          const hushed = upstreamPath(uy);
          return (
            <g key={d.id}>
              <circle r={4.2} className={`fill-raw ${a}`} style={{ offsetPath: `path("${out}")` }} />
              <circle r={4.2} className={`fill-hush ${b}`} style={{ offsetPath: `path("${hushed}")` }} />
              <circle r={3} className={`fill-safe ${c}`} style={{ offsetPath: `path("${out}")` }} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}
