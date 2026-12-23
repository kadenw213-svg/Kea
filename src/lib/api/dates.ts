// window.api.dates: the feed of dated items every pack that is on provides (electron/core/dates/index.cjs,
// docs/contracts/stage4.md section 6). The core has no calendar screen; School's calendar and the Personal agenda draw
// this feed.

/** One dated item. A provider's own extra fields pass through untouched. */
export interface DatedItem {
  /** Unique within its pack. */
  id: string;
  /** Who gave it: 'school' | 'work' | 'personal' | another pack's id (or one of the core's own sources). */
  pack: string;
  /** 'due' | 'class' | 'exam' | 'shift' | 'event' | … */
  kind: string;
  title: string;
  /** An ISO date ('2026-12-23': all day) or date-time. */
  start: string;
  /** All day: the last day, included. Timed: when it ends. */
  end?: string;
  allDay: boolean;
  /** YYYY-MM-DD, its first day on this PC's clock. */
  date: string;
  /** Its last day, when it lasts more than one. */
  dateEnd?: string;
  /** A class, an organization. */
  group?: string;
  done?: boolean;
  /** What opens it in Kea. */
  open?: { place?: string; args?: any };
  [extra: string]: unknown;
}
export interface DatesQuery {
  /** YYYY-MM-DD, both included. */
  from?: string;
  to?: string;
  /** Only these packs. */
  pack?: string | string[];
  /** Every pack but these. */
  except?: string | string[];
}

/** This module’s part of window.api. */
export interface DatesPart {
  dates: {
    items(q?: DatesQuery): Promise<DatedItem[]>;
    sources(): Promise<string[]>;
    /** cb(pack): that pack's items changed ('' : any of them). Returns a function that stops listening. */
    onChanged(cb: (pack: string) => void): () => void;
  };
}
