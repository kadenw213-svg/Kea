// The node types' icons (named in specs.ts). Only the icons in use are imported, not the whole set.
import { Blocks, Bot, Circle, Clock, FolderInput, FolderOutput, GitBranch, Globe, Hand, Merge, MessagesSquare, MonitorPlay, Network, Play, Repeat, Rss, Search, Sparkles, Split, TrendingUp, Webhook, type LucideIcon } from 'lucide-react';
import { categoryOf, specOf } from '../../lib/pipelines/specs';
import { TRIGGER_ICONS } from './triggerIcons';

const ICONS: Record<string, LucideIcon> = { Blocks, Bot, Clock, FolderInput, FolderOutput, GitBranch, Globe, Hand, Merge, MessagesSquare, MonitorPlay, Network, Play, Repeat, Rss, Search, Sparkles, Split, TrendingUp, Webhook };

// (Trigger steps' icons: Kea 0.133.)
Object.assign(ICONS, TRIGGER_ICONS);

export function NodeIcon({ type, size = 16 }: { type: string; size?: number }) {
  const spec = specOf(type);
  const Icon = (spec && ICONS[spec.icon]) || Circle;
  return <Icon size={size} />;
}

/** A node type's category colour (unknown types are grey). */
export const colorOf = (type: string) => (specOf(type) ? categoryOf(specOf(type)!.category).color : '#9aa0a6');
