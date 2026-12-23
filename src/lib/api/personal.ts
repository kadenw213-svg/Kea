// Personal events on the Kea calendar.
/** A personal event on the Kea calendar. `remind`: minutes before (for all-day events, before 9:00 that day). */
export interface PersonalEvent {
  id: string;
  title: string;
  date: string;
  /** The last day of a time that lasts several days (each repeat lasts as long). */
  dateEnd?: string;
  allDay: boolean;
  start?: string;
  end?: string;
  /** 'dates': on the chosen `dates` only. */
  repeat: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'years' | 'dates';
  every?: number;
  /** Weekly on these weekdays (0 Sunday … 6 Saturday); none means the event's own weekday. */
  days?: number[];
  /** Every date of a 'dates' event, earliest first (the first is `date`). */
  dates?: string[];
  until?: string;
  remind: number[];
  notes?: string;
  location?: string;
}

/** This module’s part of window.api. */
export interface PersonalPart {
  /** Personal events on the Kea calendar: birthdays, appointments, bills, recertifications (packs/personal/main/personalEvents.cjs). */
  personal: {
    list(): Promise<PersonalEvent[]>;
    save(e: Partial<PersonalEvent>): Promise<PersonalEvent>;
    remove(id: string): Promise<boolean>;
  };
}
