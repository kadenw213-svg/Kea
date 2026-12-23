// Real sources: finding and checking articles and books, citations, openly licensed pictures, the school library.
export interface VerifiedSource {
  kind: string;
  title: string;
  authors: string[];
  container: string;
  publisher: string;
  year: string;
  doi?: string;
  isbn?: string;
  url: string;
  /** Which registry confirmed the record (Crossref, Open Library, or the page itself). */
  verifiedBy: string;
  /** The link was opened and it leads to the source. */
  linkChecked: boolean;
}

/** This module’s part of window.api. */
export interface SourcesPart {
  citeLookup(query: string): Promise<any>;
  /** A real, openly licensed picture for a lesson, with its credit (electron/core/vault/figures.cjs), or null. */
  figures: { find(search: string): Promise<{ image: string; title: string; credit: string; page: string } | null> };
  /** The school library in its own window (electron/core/vault/library.cjs). open() rejects with what to do when no address is set. */
  library: { open(): Promise<{ ok: boolean }>; has(): Promise<boolean> };
  /** Real sources only (electron/core/vault/sources.cjs): search finds articles and books a registry confirms; verify checks one DOI, ISBN or link. */
  sources: {
    search(query: string): Promise<VerifiedSource[]>;
    verify(input: string): Promise<VerifiedSource | null>;
  };
}
