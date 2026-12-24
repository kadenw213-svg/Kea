// When a note was last changed, in words. The vault keeps a note's day ("2026-12-24"), not its minute: a day is said
// as a day ("today", "3 days ago"), never as hours.
import { timeAgo } from '../../lib/util';

export function ago(iso: string): string {
  if (!iso) return '';
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!day) return timeAgo(new Date(iso).getTime());
  const then = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  const now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - then.getTime()) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(then.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
