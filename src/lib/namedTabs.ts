// Tabs whose new file was named on purpose (after what it is for, or by the AI that made it): their first save
// suggests that name, not the file's first line (pipelines audit 2026-12-09: flashcards made as “Lecture 7
// Flashcards” were saved as “What is demand.docx”).
const named = new Set<string>();
export const namedOnPurpose = (tabId: string) => named.has(tabId);
export const markNamed = (tabId: string) => void named.add(tabId);
