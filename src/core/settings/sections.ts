// The Settings window’s sections, in the order Settings lists them: one file each in sections/. A new section is a new
// file there and a line here.
import { addSection } from './registry';
import { general } from './sections/general';
import { account } from './sections/account';
import { keacloud } from './sections/keacloud';
import { appearance } from './sections/appearance';
import { files } from './sections/files';
import { home } from './sections/home';
import { docs } from './sections/docs';
import { writing } from './sections/writing';
import { sheets } from './sections/sheets';
import { voice } from './sections/voice';
import { slides } from './sections/slides';
import { code } from './sections/code';
import { pipelines } from './sections/pipelines';
import { video } from './sections/video';
import { pdf } from './sections/pdf';
import { google } from './sections/google';
import { scholar } from './sections/scholar';
import { sites } from './sections/sites';
import { assistant } from './sections/assistant';
import { aimodels } from './sections/aimodels';
import { control } from './sections/control';
import { updates } from './sections/updates';
import { privacy } from './sections/privacy';
import { shortcuts } from './sections/shortcuts';
import { connections } from './sections/connections';
import { plus } from './sections/plus';
import { feedback } from './sections/feedback';
import { about } from './sections/about';

for (const s of [general, account, keacloud, appearance, files, home, docs, writing, sheets, voice, slides, code, pipelines, video, pdf, google, scholar, sites, assistant, aimodels, control, updates, privacy, shortcuts, connections, plus, feedback, about]) addSection(s);
