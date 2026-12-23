// window.api.dates: the feed of dated items every pack publishes into (electron/core/dates/index.cjs). The core has
// no calendar screen; School's calendar and the Personal agenda draw this feed.

/** One dated item. A publisher's own extra fields pass through untouched. */
export interface DatedItem {
  /** Unique within its source. */
  id: string;
  /** Who published it: 'school' | 'work' | 'personal' | a pack's id. */
  source: string;
  /** What it is, in the publisher's own words ('shift', 'cert', 'event', 'due', 'class'…). */
  kind: string;
  title: string;
  /** YYYY-MM-DD, its (first) day. */
  date: string;
  /** The last day, when it lasts several. */
  dateEnd?: string;
  /** HH:MM; none means all day. */
  start?: string;
  end?: string;
  /** The class, organization or calendar it belongs to. */
  group?: { id: string; label: string };
  location?: string | null;
  description?: string | null;
  links?: { label: string; url: string; kind?: string }[];
  [extra: string]: unknown;
}
export interface DatesQuery {
  from?: string;
  to?: string;
  /** Only these publishers. */
  source?: string | string[];
  /** Every publisher but these. */
  except?: string | string[];
}

/** This module’s part of window.api. */
export interface DatesPart {
  dates: {
    items(q?: DatesQuery): Promise<DatedItem[]>;
    sources(): Promise<string[]>;
    /** cb(source): that publisher's items changed. Returns a function that stops listening. */
    onChanged(cb: (source: string) => void): () => void;
  };
}
