// When the person is building something in a sidebar chat (2026-12-11): a pipeline, a project, a whole business. The
// sidebar then runs on the AI chosen for building (Settings → Pipelines → Which AI does what → Building pipelines, and
// the "Builds with" chip in the sidebar's header), for that turn and the rest of that conversation.
export const BUILD_INTENT = /\b(set ?up|build|make|create|automate|start)\b[^.?!\n]{0,80}\b(business|project|pipelines?|automations?|workflows?|social media|channel|shop|store|bookings?|invoic\w*)\b|\b(project_build|project_setup_social)\b/i;
export const isBuildRequest = (text: string) => BUILD_INTENT.test(String(text || ''));
