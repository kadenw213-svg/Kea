// The Sheets editor's File / Edit / View / Insert / Format / Data / Tools menus, laid out where Google Sheets keeps
// each command so muscle memory finds it (the owner's rule, 2026-11-28). Every item here runs a command the editor
// already had (toolbar, context menu, dialogs or a shortcut); nothing in these menus is new behaviour.
import { renameTab } from '../../lib/renameFile';
import { useTabs } from '../../store';
import {
  Undo2,
  Redo2,
  Save,
  FileDown,
  Printer,
  Scissors,
  Copy,
  ClipboardPaste,
  Eraser,
  Trash2,
  Search,
  Grid3x3,
  Rows3,
  Columns3,
  Plus,
  BarChart3,
  TableProperties,
  Sigma,
  ListChecks,
  DollarSign,
  Percent,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  WrapText,
  TableCellsMerge,
  Paintbrush,
  ArrowDownAZ,
  ArrowUpAZ,
  Filter as FilterIcon,
  CopyMinus,
  Sparkles,
  BookOpen,
  MessageSquareText
} from 'lucide-react';
import { AppMenuBar, AppMenu, MenuItem, MenuSep, MenuTitle } from '../../components/AppMenuBar';
import { AssignmentMenuItem } from '../../components/assistant/AssignmentBar';
import { useAssistantOpen, setAssistantOpen } from '../../components/assistant/assistantStore';
import { useLookup, toggleLookup } from '../../components/lookup/lookupStore';
import { useSettings } from '../../lib/settings';
import { clamp } from '../../lib/util';
import { colName } from './formula';
import type { CellStyle, NumFmt } from './model';

type StylePatch = Partial<CellStyle> | ((s: CellStyle) => Partial<CellStyle>);

/** The number formats, in the toolbar's list and the Format menu. */
export const NUM_FORMATS: [NumFmt, string][] = [
  ['general', 'Automatic'],
  ['number', 'Number'],
  ['currency', 'Currency'],
  ['percent', 'Percent'],
  ['date', 'Date'],
  ['datetime', 'Date time'],
  ['text', 'Plain text']
];

/** The functions offered by Σ and Insert → Function. */
export const QUICK_FUNCTIONS = ['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN', 'IF', 'SUMIF', 'COUNTIF', 'VLOOKUP', 'XLOOKUP', 'INDEX', 'MATCH', 'ROUND', 'CONCAT', 'TEXT', 'TODAY', 'IFERROR'];

/** One more or one fewer decimal place. */
export const decimalsPatch = (d: number) => (st: CellStyle): Partial<CellStyle> => {
  const cur = st.dp ?? (st.fmt === 'percent' || st.fmt === 'general' || !st.fmt ? 0 : 2);
  return { dp: clamp(cur + d, 0, 10), fmt: st.fmt && st.fmt !== 'general' ? st.fmt : 'number' };
};

export interface SheetMenuProps {
  tabId: string;
  style: CellStyle;
  applyStyle(patch: StylePatch): void;
  // File
  onSave(saveAs: boolean): void;
  onExportCsv(): void;
  onExportPdf(): void;
  onPrint(): void;
  // Edit
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
  onCut(): void;
  onCopy(): void;
  onPaste(): void;
  onClearContents(): void;
  onClearAll(): void;
  deleteRowsLabel: string;
  deleteColsLabel: string;
  onDeleteRows(): void;
  onDeleteCols(): void;
  onFind(): void;
  // View
  showGrid: boolean;
  freeze: { rows: number; cols: number };
  onFreeze(f: { rows: number; cols: number }): void;
  cur: { r: number; c: number };
  // Insert
  rowWord: string;
  colWord: string;
  onRowsAbove(): void;
  onRowsBelow(): void;
  onColsLeft(): void;
  onColsRight(): void;
  onAddSheet(): void;
  onChart(): void;
  onPivot(): void;
  onSum(): void;
  onInsertFunction(name: string): void;
  onValidation(): void;
  // Format
  merged: boolean;
  onMerge(): void;
  canFitColumn: boolean;
  onFitColumn(): void;
  onCondFormat(): void;
  // Data
  onSort(desc: boolean): void;
  filterOn: boolean;
  onFilter(): void;
  onDedupe(): void;
  // Tools
  onAskAi(): void;
}

export function SheetMenuBar(p: SheetMenuProps) {
  const s = p.style;
  const fmt = s.fmt || 'general';
  const aiOn = useSettings((st) => st.values['assistant.enabled']) !== false;
  const aiOpen = useAssistantOpen();
  const lookupOpen = useLookup((st) => st.open);
  const I = (Icon: any) => <Icon size={15} />;
  const freezeRows = (c: () => void) => (
    <>
      <MenuTitle>Freeze rows</MenuTitle>
      {[0, 1, 2].map((n) => (
        <MenuItem key={`r${n}`} close={c} label={n === 0 ? 'No rows' : `${n} row${n > 1 ? 's' : ''}`} check={p.freeze.rows === n} onClick={() => p.onFreeze({ ...p.freeze, rows: n })} />
      ))}
      {p.cur.r > 1 && <MenuItem close={c} label={`Up to row ${p.cur.r}`} check={p.freeze.rows === p.cur.r} onClick={() => p.onFreeze({ ...p.freeze, rows: p.cur.r })} />}
    </>
  );
  const freezeCols = (c: () => void) => (
    <>
      <MenuTitle>Freeze columns</MenuTitle>
      {[0, 1, 2].map((n) => (
        <MenuItem key={`c${n}`} close={c} label={n === 0 ? 'No columns' : `${n} column${n > 1 ? 's' : ''}`} check={p.freeze.cols === n} onClick={() => p.onFreeze({ ...p.freeze, cols: n })} />
      ))}
      {p.cur.c > 1 && <MenuItem close={c} label={`Up to column ${colName(p.cur.c - 1)}`} check={p.freeze.cols === p.cur.c} onClick={() => p.onFreeze({ ...p.freeze, cols: p.cur.c })} />}
    </>
  );
  return (
    <AppMenuBar>
      <AppMenu label="File">
        {(c) => (
          <>
            <MenuItem close={c} icon={I(Save)} label="Save" kbd="Ctrl+S" onClick={() => p.onSave(false)} />
            <MenuItem close={c} label="Save as…" kbd="Ctrl+Shift+S" onClick={() => p.onSave(true)} />
            <MenuItem close={c} label="Rename…" onClick={() => void renameTab(useTabs.getState().activeId)} />
            <MenuSep />
            <MenuTitle>Download</MenuTitle>
            <MenuItem close={c} icon={I(FileDown)} label="This sheet as CSV (.csv)" onClick={p.onExportCsv} />
            <MenuItem close={c} icon={I(FileDown)} label="This sheet as PDF (.pdf)" onClick={p.onExportPdf} />
            <MenuSep />
            <MenuItem close={c} icon={I(Printer)} label="Print" kbd="Ctrl+P" onClick={p.onPrint} />
            <AssignmentMenuItem tabId={p.tabId} close={c} />
          </>
        )}
      </AppMenu>
      <AppMenu label="Edit">
        {(c) => (
          <>
            <MenuItem close={c} icon={I(Undo2)} label="Undo" kbd="Ctrl+Z" disabled={!p.canUndo} onClick={p.onUndo} />
            <MenuItem close={c} icon={I(Redo2)} label="Redo" kbd="Ctrl+Y" disabled={!p.canRedo} onClick={p.onRedo} />
            <MenuSep />
            <MenuItem close={c} icon={I(Scissors)} label="Cut" kbd="Ctrl+X" onClick={p.onCut} />
            <MenuItem close={c} icon={I(Copy)} label="Copy" kbd="Ctrl+C" onClick={p.onCopy} />
            <MenuItem close={c} icon={I(ClipboardPaste)} label="Paste" kbd="Ctrl+V" onClick={p.onPaste} />
            <MenuSep />
            <MenuItem close={c} icon={I(Eraser)} label="Clear contents" kbd="Del" onClick={p.onClearContents} />
            <MenuItem close={c} icon={I(Eraser)} label="Clear contents and formatting" onClick={p.onClearAll} />
            <MenuItem close={c} icon={I(Trash2)} label={p.deleteRowsLabel} onClick={p.onDeleteRows} />
            <MenuItem close={c} icon={I(Trash2)} label={p.deleteColsLabel} onClick={p.onDeleteCols} />
            <MenuSep />
            <MenuItem close={c} icon={I(Search)} label="Find and replace" kbd="Ctrl+F" onClick={p.onFind} />
          </>
        )}
      </AppMenu>
      <AppMenu label="View">
        {(c) => (
          <>
            <MenuItem close={c} icon={I(Grid3x3)} label="Show gridlines" check={p.showGrid} onClick={() => useSettings.getState().set({ 'sheet.gridlines': !p.showGrid })} />
            <MenuSep />
            {freezeRows(c)}
            <MenuSep />
            {freezeCols(c)}
          </>
        )}
      </AppMenu>
      <AppMenu label="Insert">
        {(c) => (
          <>
            <MenuItem close={c} icon={I(Rows3)} label={`${p.rowWord} above`} onClick={p.onRowsAbove} />
            <MenuItem close={c} icon={I(Rows3)} label={`${p.rowWord} below`} onClick={p.onRowsBelow} />
            <MenuItem close={c} icon={I(Columns3)} label={`${p.colWord} left`} onClick={p.onColsLeft} />
            <MenuItem close={c} icon={I(Columns3)} label={`${p.colWord} right`} onClick={p.onColsRight} />
            <MenuItem close={c} icon={I(Plus)} label="New sheet" onClick={p.onAddSheet} />
            <MenuSep />
            <MenuItem close={c} icon={I(BarChart3)} label="Chart" onClick={p.onChart} />
            <MenuItem close={c} icon={I(TableProperties)} label="Pivot table (summary)…" onClick={p.onPivot} />
            <MenuSep />
            <MenuItem close={c} icon={I(ListChecks)} label="Checkbox or dropdown…" onClick={p.onValidation} />
            <MenuSep />
            <MenuTitle>Function</MenuTitle>
            <MenuItem close={c} icon={I(Sigma)} label="AutoSum" onClick={p.onSum} />
            {QUICK_FUNCTIONS.map((f) => (
              <MenuItem key={f} close={c} label={f} onClick={() => p.onInsertFunction(f)} />
            ))}
          </>
        )}
      </AppMenu>
      <AppMenu label="Format">
        {(c) => (
          <>
            <MenuTitle>Number</MenuTitle>
            {NUM_FORMATS.map(([v, label]) => (
              <MenuItem
                key={v}
                close={c}
                icon={v === 'currency' ? I(DollarSign) : v === 'percent' ? I(Percent) : undefined}
                label={label}
                check={fmt === v}
                onClick={() => p.applyStyle({ fmt: v, dp: undefined, numFmt: undefined })}
              />
            ))}
            <MenuItem close={c} icon={<span className="tb-txt">.00</span>} label="Increase decimal places" onClick={() => p.applyStyle(decimalsPatch(1))} />
            <MenuItem close={c} icon={<span className="tb-txt">.0</span>} label="Decrease decimal places" onClick={() => p.applyStyle(decimalsPatch(-1))} />
            <MenuSep />
            <MenuTitle>Text</MenuTitle>
            <MenuItem close={c} icon={I(Bold)} label="Bold" kbd="Ctrl+B" check={!!s.b} onClick={() => p.applyStyle({ b: !s.b })} />
            <MenuItem close={c} icon={I(Italic)} label="Italic" kbd="Ctrl+I" check={!!s.i} onClick={() => p.applyStyle({ i: !s.i })} />
            <MenuItem close={c} icon={I(Underline)} label="Underline" kbd="Ctrl+U" check={!!s.u} onClick={() => p.applyStyle({ u: !s.u })} />
            <MenuItem close={c} icon={I(Strikethrough)} label="Strikethrough" check={!!s.s} onClick={() => p.applyStyle({ s: !s.s })} />
            <MenuSep />
            <MenuTitle>Alignment</MenuTitle>
            <MenuItem close={c} icon={I(AlignLeft)} label="Left" check={s.align === 'left'} onClick={() => p.applyStyle({ align: s.align === 'left' ? undefined : 'left' })} />
            <MenuItem close={c} icon={I(AlignCenter)} label="Center" check={s.align === 'center'} onClick={() => p.applyStyle({ align: s.align === 'center' ? undefined : 'center' })} />
            <MenuItem close={c} icon={I(AlignRight)} label="Right" check={s.align === 'right'} onClick={() => p.applyStyle({ align: s.align === 'right' ? undefined : 'right' })} />
            <MenuItem close={c} icon={I(WrapText)} label="Wrap text" check={!!s.wrap} onClick={() => p.applyStyle({ wrap: !s.wrap })} />
            <MenuSep />
            <MenuItem close={c} icon={I(TableCellsMerge)} label="Merge cells" check={p.merged} onClick={p.onMerge} />
            <MenuItem close={c} icon={I(Columns3)} label="Fit column to contents" disabled={!p.canFitColumn} onClick={p.onFitColumn} />
            <MenuSep />
            <MenuItem close={c} icon={I(Paintbrush)} label="Conditional formatting…" onClick={p.onCondFormat} />
          </>
        )}
      </AppMenu>
      <AppMenu label="Data">
        {(c) => (
          <>
            <MenuItem close={c} icon={I(ArrowDownAZ)} label="Sort A → Z by this column" onClick={() => p.onSort(false)} />
            <MenuItem close={c} icon={I(ArrowUpAZ)} label="Sort Z → A by this column" onClick={() => p.onSort(true)} />
            <MenuSep />
            <MenuItem close={c} icon={I(FilterIcon)} label={p.filterOn ? 'Remove filter' : 'Create a filter'} onClick={p.onFilter} />
            <MenuSep />
            <MenuItem close={c} icon={I(ListChecks)} label="Data validation (dropdowns, checkboxes)…" onClick={p.onValidation} />
            <MenuItem close={c} icon={I(CopyMinus)} label="Remove duplicate rows" onClick={p.onDedupe} />
          </>
        )}
      </AppMenu>
      <AppMenu label="Tools">
        {(c) => (
          <>
            {aiOn && <MenuItem close={c} icon={I(Sparkles)} label="Claude" kbd="Ctrl+Shift+J" check={aiOpen} onClick={() => setAssistantOpen(!aiOpen)} />}
            {aiOn && <MenuItem close={c} icon={I(MessageSquareText)} label="Ask Claude about the selected cells" kbd="Ctrl+Shift+A" onClick={p.onAskAi} />}
            <MenuItem close={c} icon={I(BookOpen)} label="Encyclopedia" kbd="Ctrl+J" check={lookupOpen} onClick={toggleLookup} />
          </>
        )}
      </AppMenu>
    </AppMenuBar>
  );
}
