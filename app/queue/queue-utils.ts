export const QUEUE_FILTERS = ['ALL', 'REFER', 'REJECT', 'APPROVE'] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number];

export function parseFilter(v: string | string[] | undefined): QueueFilter {
  const s = (Array.isArray(v) ? v[0] : v)?.toUpperCase();
  return (QUEUE_FILTERS as readonly string[]).includes(s ?? '') ? (s as QueueFilter) : 'ALL';
}
