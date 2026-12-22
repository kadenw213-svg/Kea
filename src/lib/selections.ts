import { create } from 'zustand';

// The latest highlight in each tab. Editors publish it as the selection changes; the AI sidebar reads it, so a
// question about "this" has the words even after the click that moved the cursor to the message box.
export const useSelections = create<{ selections: Record<string, string> }>(() => ({ selections: {} }));

/** Editors call this whenever their selection changes. Empty selections are ignored so the last highlight stays. */
export function publishSelection(tabId: string, text: string) {
  const t = text.replace(/\u00a0/g, ' ').trim();
  if (!t) return;
  const s = useSelections.getState();
  if (s.selections[tabId] === t) return;
  useSelections.setState({ selections: { ...s.selections, [tabId]: t.length > 20000 ? t.slice(0, 20000) : t } });
}
