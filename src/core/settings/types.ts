// What a setting and a section of Settings are (registry.ts keeps the sections; sections/ declares them).
export type FieldType = 'toggle' | 'select' | 'number' | 'range' | 'text' | 'color' | 'folder' | 'image';

export interface Field {
  key: string;
  label: string;
  type: FieldType;
  default: any;
  help?: string;
  advanced?: boolean;
  options?: { value: any; label: string }[];
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  /** Needs an app restart to take effect. */
  restart?: boolean;
  /** Only shown when this returns true. */
  when?: (v: Record<string, any>) => boolean;
  /** A heading shown above this field (the start of a group of related settings). */
  group?: string;
}

export interface Section {
  id: string;
  label: string;
  icon: string;
  blurb?: string;
  fields: Field[];
}
