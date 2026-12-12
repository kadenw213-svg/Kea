// Pipelines: every node type's run function (Kea 0.131). Importing this registers them all with runtime.ts; the types
// themselves are declared in ../specs.ts. A new node type adds a file here.
import './basic';
import './ai';
import './module';
import './flow';
import './data';
import './code';
import './subflow';
import './web';
import './triggers';
import './generate';
import './local';
import './remote';
import './compare';
import './task';
import './studio';
import './sheets';
import './work';
import './calendar';
import './files';
import './presets';
import './send';
import './approve';
import './doctemplate';
import './bizApp';
// (Kea 0.138: other apps, MCP servers, Convert, the failure and chat triggers.)
import './apps';
import './mcp';
import './convert';
import './chat';
import './integApp';
// (Organizations: Notify a person or role, the Organization event trigger, Checkpoints assigned to a person or role.)
import '../orgSpecs';
import './orgNotify';
import './orgEvent';
import './orgAssign';
// (Kea 0.137: Show on Home.)
import './home';
// (Kea 0.139: New email and Reply to the email.)
import './mail';
// (Kea 0.143: School: class work and class messages.)
import './school';
// (Kea 0.143: Follow my guidelines, Open in Kea and the product-video template.)
import '../guidelineSpecs';
import './guidelines';
import '../creatorSpecs';
import './openKea';
// (Kea 0.149: Direct a video.)
import '../directorSpecs';
import './director';
import './directorAsk';
import './directorCut';
// (Claude Code and Codex sessions, 2026-12-10: Ask Claude Code, shown only while that's turned on.)
import './claudeSession';
// (Project folders, 2026-12-11: Run a skill, the folder's notes.)
import './project';
// (Social media, 2026-12-11: Post to social media (through the post queue) and Social stats.)
import './social';
// ("Ask me on my phone", 2026-12-11: on the Checkpoint and every step that asks before it sends. Last, so every
// step type is registered first.)
import { addPhoneFields } from '../phoneApproval';
addPhoneFields();
