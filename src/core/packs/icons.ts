// The icons a pack's manifest can name for its workspace and its places (a short list, so the app doesn't carry every
// icon there is). A name that isn't here shows the plain workspace icon.
import { Bell, Briefcase, CalendarDays, Folder, GraduationCap, Layers, Workflow, Clock, Users, BookOpen, Heart, Star, type LucideIcon } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = { Bell, Briefcase, CalendarDays, Folder, GraduationCap, Layers, Workflow, Clock, Users, BookOpen, Heart, Star };
export const packIcon = (name: string | undefined): LucideIcon => (name && ICONS[name]) || Folder;
