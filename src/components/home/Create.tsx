// Home's "New" row (2026-12-03 redesign): Document, Spreadsheet, Slides, Pipeline and Templates up front; PDF tools, the other
// editors, Open a file, new cloud files (a group per connected service: Google Drive, Microsoft 365, Dropbox; Kea 0.159/0.160) and "New AI folder" under More.
import { usePackEditor } from '../../core/packs/registry';
import { ChevronDown, Clapperboard, Combine, FileCode2, FileText, FileType2, FolderOpen, FolderPlus, ImagePlus, Images, LayoutTemplate, MoreHorizontal, Presentation, Sheet, Users, Workflow } from 'lucide-react';
import { newFile, openPaths, openWithDialog } from '../../lib/open';
import { api } from '../../lib/api';
import { mergePdfs, imagesToPdf } from '../../lib/pdfTools';
import { toast, useTabs } from '../../store';
import { MenuButton } from '../Popover';
import { newAiFolder } from './NewProject';
import { SharedFoldersDialog, useSharedFolders } from './SharedFolders';
import { CloudNewItems } from './NewCloudFile';
import { useWorkspace } from '../../lib/spaces';

async function merge() {
  const picked = await api.openDialog({ title: 'Choose PDFs to combine', multi: true, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (!picked.length) return;
  if (picked.length < 2) return toast('Choose two or more PDFs to combine (hold Ctrl to pick several).');
  try {
    const bytes = await mergePdfs(picked.map((f) => f.data));
    useTabs.getState().addTab({ kind: 'pdf', name: 'Combined.pdf', path: null, data: bytes });
    toast(`Combined ${picked.length} PDFs. Reorder pages in the sidebar, then save.`, 'success');
  } catch (e: any) {
    toast(`Couldn't combine: ${e.message}`, 'error');
  }
}
async function imgToPdf() {
  const picked = await api.openDialog({ title: 'Choose images', multi: true, filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }] });
  if (!picked.length) return;
  try {
    useTabs.getState().addTab({ kind: 'pdf', name: 'Images.pdf', path: null, data: await imagesToPdf(picked) });
  } catch (e: any) {
    toast(`Couldn't convert: ${e.message}`, 'error');
  }
}
async function openPdf() {
  const picked = await api.openDialog({ title: 'Open PDF', multi: true, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (picked.length) openPaths(picked.map((f) => f.path));
}

export function CreateBar({ tools, onTemplates }: { tools: boolean; onTemplates: () => void }) {
  // (New pipeline: only while the pack with the pipeline editor is on.)
  const pipelinesOn = !!usePackEditor('flow');
  // (No pipelines in School or Work: Kea 0.192.)
  const simple = ['school', 'work'].includes(useWorkspace().kind);
  return (
    <div className="create-bar" role="toolbar" aria-label="New">
      <button className="create-btn" onClick={() => newFile('doc')}>
        <span className="create-ic doc">
          <FileText size={17} />
        </span>
        Document
      </button>
      <button className="create-btn" onClick={() => newFile('sheet')}>
        <span className="create-ic sheet">
          <Sheet size={17} />
        </span>
        Spreadsheet
      </button>
      <button className="create-btn" onClick={() => newFile('slides')}>
        <span className="create-ic slides">
          <Presentation size={17} />
        </span>
        Slides
      </button>
      {!simple && pipelinesOn && (
        <button className="create-btn" onClick={() => newFile('flow')} title="A pipeline: steps that run for you (answer emails, make reports, sort files)">
          <span className="create-ic flow">
            <Workflow size={17} />
          </span>
          Pipeline
        </button>
      )}
      <button className="create-btn" onClick={onTemplates}>
        <span className="create-ic tpl">
          <LayoutTemplate size={17} />
        </span>
        Templates
      </button>
      <MenuButton
        button={() => (
          <button className="create-btn quiet" aria-label="More things to make">
            <MoreHorizontal size={17} />
            More
            <ChevronDown size={14} className="muted" />
          </button>
        )}
      >
        {(close) => (
          <>
            <button className="menu-item" onClick={() => (close(), openPdf())}>
              <FileType2 size={16} /> Edit a PDF
            </button>
            {tools && (
              <>
                <button className="menu-item" onClick={() => (close(), merge())}>
                  <Combine size={16} /> Combine PDFs
                </button>
                <button className="menu-item" onClick={() => (close(), imgToPdf())}>
                  <Images size={16} /> Images to PDF
                </button>
              </>
            )}
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => (close(), newFile('code'))}>
              <FileCode2 size={16} /> Text file
            </button>
            <button className="menu-item" onClick={() => (close(), newFile('image'))}>
              <ImagePlus size={16} /> Image
            </button>
            <button className="menu-item" onClick={() => (close(), newFile('video'))}>
              <Clapperboard size={16} /> Video
            </button>
            {tools && (
              <button className="menu-item" onClick={() => (close(), openWithDialog())}>
                <FolderOpen size={16} /> Open a file…
              </button>
            )}
            <div className="menu-sep" />
            <CloudNewItems close={close} />
            <div className="menu-sep" />
            <button className="menu-item" onClick={() => (close(), newAiFolder())}>
              <FolderPlus size={16} /> New AI folder…
            </button>
            <button className="menu-item" onClick={() => (close(), useSharedFolders.setState({ open: true }))}>
              <Users size={16} /> Shared work folders…
            </button>
          </>
        )}
      </MenuButton>
      <SharedFoldersDialog />
    </div>
  );
}
