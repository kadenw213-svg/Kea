// A chat's own page: the home of Kea (docs/contracts/stage5.md). The tab with id 'home' is the new-chat page, always
// there; every other chat opens as a tab of kind 'chat'. The page registers as an "editor" with workspace tools, so
// every way of running the AI gives it the same reach: the project's files and memory, Kea's editors, the packs'
// tools and the person's connections (lib/fileTools.ts).
import { useEffect } from 'react';
import { editorRegistry, useTabs, type Tab } from '../../store';
import { takeHandoff } from '../../lib/fileTools';
import { setting } from '../settings';
import { useSpaces } from '../../lib/spaces';
import { Logo } from '../../components/Logo';
import { PackHomeCards, PackSlot } from '../packs/PackSlot';
import { useAssistant, chatOf, moveChat, setAssistantOpen } from './store';
import { projectName, projectOf, refreshChats, spaceDirOf as folderOf } from './keep';
import { Chat } from './Chat';
import { Briefing } from './Briefing';

/**
 * Hand the conversation to the file the AI made or opened: when a turn that made or opened a file ends, the chat
 * moves beside that file, whole (what was said, what the AI was told, its session), and goes on there as that
 * document's chat. A turn that only answered stays here. Off with Settings → AI → "Move the chat beside the file
 * the AI makes".
 */
function handOff(chatId: string) {
  if (setting('home.handoff') === false) return;
  const file = takeHandoff(chatId);
  if (!file) return;
  const t = useTabs.getState();
  const chatTab = t.tabs.find((x) => x.id === chatId);
  const fileTab = t.tabs.find((x) => x.id === file);
  if (!chatTab || !fileTab) return;
  const watching = t.activeId === chatId || t.activeId === file;
  const folder = chatTab.folder || folderOf(projectOf(chatId));
  if (folder && !fileTab.folder) t.updateTab(file, { folder });
  moveChat(chatId, file);
  if (t.split) t.closeSplit();
  if (chatId !== 'home') t.closeTab(chatId);
  setAssistantOpen(true, file);
  if (watching) useTabs.getState().setActive(file);
  void refreshChats();
}

function Empty({ tab }: { tab: Tab }) {
  const project = useAssistant((s) => s.chats[tab.id]?.project) ?? tab.project ?? '';
  const space = useSpaces((s) => s.spaces.find((x) => x.name.toLowerCase() === project.toLowerCase()));
  const only = project ? space?.builtin || '' : undefined;
  return (
    <div className="chat-welcome" data-testid="chat-welcome">
      <Logo size={36} />
      <h1>{project ? `What’s next in ${projectName(project)}?` : 'What are we working on?'}</h1>
      {/* (Home's briefing: what's due, what ran in the background, what waits. Nothing when there is nothing.) */}
      {!project && tab.id === 'home' && <Briefing />}
      {/* (The packs' own quiet cards: what to study next, the next shift. Home shows every pack's; a pack's workspace
          only its own; a workspace of the person's none, so School never shows in Work.) */}
      <div className="chat-cards">
        <PackHomeCards slot="study" only={only} />
        <PackHomeCards slot="upnext" only={only} />
        <PackSlot name="chat.empty" tabId={tab.id} project={project} />
      </div>
    </div>
  );
}

export function ChatPage({ tab }: { tab: Tab }) {
  // When a turn ends (busy goes off), hand the chat to the file the AI worked on, if it worked on one.
  useEffect(() => {
    const id = tab.id;
    let was = chatOf(id).busy;
    return useAssistant.subscribe((s) => {
      const busy = !!s.chats[id]?.busy;
      if (was && !busy) setTimeout(() => handOff(id), 50);
      was = busy;
    });
  }, [tab.id]);
  useEffect(() => {
    const id = tab.id;
    editorRegistry.set(id, {
      save: async () => true,
      ai: {
        noun: 'chat',
        workspace: true,
        getDocument: async () => ({ full: '', sections: [] }),
        context() {
          const project = projectOf(id);
          const folder = useTabs.getState().tabs.find((x) => x.id === id)?.folder || folderOf(project);
          const where = project ? `the project "${projectName(project)}"${folder ? ` (its folder: ${folder})` : ''}` : 'Home (no project)';
          return `[A chat in Kea, in ${where}. ${folder ? 'Use list_project_files and read_project_file for its files before answering questions about them. ' : ''}Make or change files with Kea's modules: kea_modules, create_file, open_file, then find_tools and use_tool with the file’s id, and save_file: the file opens beside this chat and the person watches. To message people, find their addresses (the files, search_contacts) and use draft_message: the person approves before anything is sent.]`;
        }
      }
    });
    return () => {
      editorRegistry.delete(id);
    };
  }, [tab.id]);
  return <Chat tabId={tab.id} variant="page" empty={<Empty tab={tab} />} />;
}
