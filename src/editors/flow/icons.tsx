// The node types' icons (named in specs.ts). Only the icons in use are imported, not the whole set.
import { Blocks, Circle, Clock, FolderInput, FolderOutput, GitBranch, Globe, Hand, Merge, Play, Repeat, Sparkles, Split, Webhook, type LucideIcon } from 'lucide-react';
import { ArrowUpDown, CalendarClock, Code, CopyMinus, Filter, Group, ListEnd, LogIn, OctagonX, PencilLine, Sigma, Type, Ungroup, Workflow } from 'lucide-react';
import { categoryOf, specOf } from '../../lib/pipelines/specs';

const ICONS: Record<string, LucideIcon> = { Blocks, Clock, FolderInput, FolderOutput, GitBranch, Globe, Hand, Merge, Play, Repeat, Sparkles, Split, Webhook };
// The flow and data steps' icons (Kea 0.133).
Object.assign(ICONS, { ArrowUpDown, CalendarClock, Code, CopyMinus, Filter, Group, ListEnd, LogIn, OctagonX, PencilLine, Sigma, Type, Ungroup, Workflow });

/** Other modules (triggers, web steps) can add the icons their steps name. */
export function registerIcon(name: string, icon: LucideIcon) {
  ICONS[name] = icon;
}

export function NodeIcon({ type, size = 16 }: { type: string; size?: number }) {
  const spec = specOf(type);
  const Icon = (spec && ICONS[spec.icon]) || Circle;
  return <Icon size={size} />;
}

/** A node type's category colour (unknown types are grey). */
export const colorOf = (type: string) => (specOf(type) ? categoryOf(specOf(type)!.category).color : '#9aa0a6');
