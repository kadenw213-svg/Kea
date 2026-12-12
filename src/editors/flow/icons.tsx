// The node types' icons (named in specs.ts). Only the icons in use are imported, not the whole set.
import { Blocks, Bot, Circle, Clock, FolderInput, FolderOutput, GitBranch, Globe, Hand, Merge, MessagesSquare, MonitorPlay, Network, Play, Repeat, Rss, Search, Sparkles, Split, TrendingUp, Webhook, type LucideIcon } from 'lucide-react';
import { ArrowUpDown, CalendarClock, Code, CopyMinus, Filter, Group, ListEnd, LogIn, OctagonX, PencilLine, Sigma, Type, Ungroup, Workflow } from 'lucide-react';
import { categoryOf, specOf } from '../../lib/pipelines/specs';
import { TRIGGER_ICONS } from './triggerIcons';
import { STUDIO_ICONS } from './studioIcons';
import { BIZ_ICONS } from './bizIcons';
import { APPS_ICONS } from './appsIcons';
import { INTEG_ICONS } from './integIcons';
import { DIRECTOR_ICONS } from './directorIcons';
import { AudioWaveform, Clapperboard, Film, ImagePlus, Mic, Music, UserRound } from 'lucide-react';
import { AudioLines, Cpu, ScanText } from 'lucide-react';
import { BellRing, Building2 } from 'lucide-react';
import { MailOpen, Reply } from 'lucide-react';
import { CalendarCheck, GraduationCap, LogOut, Mail, MailPlus, Megaphone } from 'lucide-react';
import { AppWindow, ScrollText, TerminalSquare } from 'lucide-react';
import { Captions, FastForward, Maximize2, PersonStanding, Scissors, Speech, Wand2 } from 'lucide-react';
import { BarChart3, NotebookPen, Send } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = { Blocks, Bot, Clock, FolderInput, FolderOutput, GitBranch, Globe, Hand, Merge, MessagesSquare, MonitorPlay, Network, Play, Repeat, Rss, Search, Sparkles, Split, TrendingUp, Webhook };

// (Trigger steps' icons: Kea 0.133.)
Object.assign(ICONS, TRIGGER_ICONS);
// The flow and data steps' icons (Kea 0.135).
Object.assign(ICONS, { ArrowUpDown, CalendarClock, Code, CopyMinus, Filter, Group, ListEnd, LogIn, OctagonX, PencilLine, Sigma, Type, Ungroup, Workflow });
// The Generate steps' icons (Kea 0.136).
Object.assign(ICONS, { AudioWaveform, Clapperboard, Film, ImagePlus, Mic, Music, UserRound });
// (The finishing Generate steps: Kea 0.148.)
Object.assign(ICONS, { Speech, Maximize2, FastForward, Scissors, Wand2, PersonStanding, Captions });
// The "On this PC" steps' icons (Kea 0.137).
Object.assign(ICONS, { AudioLines, Cpu, ScanText });
// (Follow my guidelines and Open in Kea: Kea 0.143.)
Object.assign(ICONS, { AppWindow, ScrollText });
// (Ask Claude Code: part of Claude Code and Codex sessions, 2026-12-10.)
Object.assign(ICONS, { TerminalSquare });
// (Post to social media and Social stats, 2026-12-11.)
Object.assign(ICONS, { BarChart3, Send });
// (Project folders: the folder's notes. 2026-12-11.)
Object.assign(ICONS, { NotebookPen });
// (Organization steps: Kea 0.138.)
Object.assign(ICONS, { BellRing, Building2 });

// (Compare, Do a task: record, Tell me and the template cards: Kea P8–P9.)
Object.assign(ICONS, STUDIO_ICONS);
// (The business steps, Kea apps, Work and the AI presets: Kea 0.137, biz1 and biz2.)
Object.assign(ICONS, BIZ_ICONS, APPS_ICONS);
// (Other apps, MCP servers, Convert, the failure and chat triggers: Kea 0.138.)
Object.assign(ICONS, INTEG_ICONS);
// (New email and Reply to the email: Kea 0.139.)
Object.assign(ICONS, { MailOpen, Reply });
// (Give back, the school steps and their template cards: Kea 0.143.)
Object.assign(ICONS, { LogOut, Mail, MailPlus, CalendarCheck, Megaphone, GraduationCap });
// (Direct a video: Kea 0.149.)
Object.assign(ICONS, DIRECTOR_ICONS);

/** An icon by its lucide name (template cards). */
export const IconNamed = ({ name, size = 16 }: { name?: string; size?: number }) => {
  const Icon = (name && ICONS[name]) || Circle;
  return <Icon size={size} />;
};


export function NodeIcon({ type, size = 16 }: { type: string; size?: number }) {
  const spec = specOf(type);
  const Icon = (spec && ICONS[spec.icon]) || Circle;
  return <Icon size={size} />;
}

/** A node type's category colour (unknown types are grey). */
export const colorOf = (type: string) => (specOf(type) ? categoryOf(specOf(type)!.category).color : '#9aa0a6');
