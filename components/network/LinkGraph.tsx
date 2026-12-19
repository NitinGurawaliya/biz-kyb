import Link from 'next/link';
import type { Decision, NetworkLink } from '@/lib/types';

const FILL: Record<Decision, string> = { REJECT: '#dc2626', REFER: '#f59e0b', APPROVE: '#16a34a' };
const W = 560;
const H = 340;
const R = 120;

const trunc = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

/** Small SVG graph: this application in the middle, linked applications around it. */
export function LinkGraph({ centerLabel, links }: { centerLabel: string; links: NetworkLink[] }) {
  if (links.length === 0) return <p className="text-sm text-slate-400">No linked applications</p>;

  // Group links per other application so one node can carry several edge labels.
  const nodes = new Map<string, { id: string; name: string; decision?: Decision | null; shared: string[] }>();
  for (const l of links) {
    const n = nodes.get(l.otherApplicationId) ?? { id: l.otherApplicationId, name: l.otherName ?? l.otherApplicationId, decision: l.otherDecision, shared: [] };
    n.shared.push(`${l.sharedType}: ${l.sharedValue}`);
    nodes.set(l.otherApplicationId, n);
  }
  const list = [...nodes.values()];
  const cx = W / 2;
  const cy = H / 2;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-xl" role="img" aria-label="Linked applications graph">
      {list.map((n, i) => {
        const a = (2 * Math.PI * i) / list.length - Math.PI / 2;
        const x = cx + R * 1.5 * Math.cos(a);
        const y = cy + R * Math.sin(a);
        const label = trunc(n.shared.join(', '), 34);
        return (
          <g key={n.id}>
            <line x1={cx} y1={cy} x2={x} y2={y} stroke="#94a3b8" strokeWidth={1.5} />
            <text x={(cx + x) / 2} y={(cy + y) / 2 - 4} textAnchor="middle" className="fill-slate-600" fontSize={10}>
              {label}
            </text>
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r={30} fill="#4f46e5" />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize={11} fill="#fff">{trunc(centerLabel, 12)}</text>
      {list.map((n, i) => {
        const a = (2 * Math.PI * i) / list.length - Math.PI / 2;
        const x = cx + R * 1.5 * Math.cos(a);
        const y = cy + R * Math.sin(a);
        return (
          <Link key={n.id} href={`/cases/${n.id}`}>
            <g className="cursor-pointer">
              <circle cx={x} cy={y} r={24} fill={n.decision ? FILL[n.decision] : '#94a3b8'} />
              <text x={x} y={y + 4} textAnchor="middle" fontSize={10} fill="#fff">{trunc(n.name, 9)}</text>
              <title>{`${n.name}${n.decision ? ` (${n.decision})` : ''}`}</title>
            </g>
          </Link>
        );
      })}
    </svg>
  );
}
