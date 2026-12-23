// What a right answer looks like. Written by build.ts, read by run-threads.ts.

export interface Window { date: string; start_min: number; end_min: number }

export interface ExpectedPerson {
  name: string;
  /** Times that must come back free. */
  free: Window[];
  /** Times that may come back free or not, e.g. after 9 PM for someone who said "after 6". Not scored. */
  either?: Window[];
  /** Free for everything on these dates inside the event's own time range ("Saturday, any time"). */
  whole_days?: string[];
  /** Only said when they can't: free for the event's whole grid except these times. */
  free_except?: Window[];
  assumed_free: boolean;
  /** Vague messages. Each must come back unclear, and no time may be guessed from it. `dates`: days it might mean. */
  vague?: { text: string; dates: string[] }[];
}

export interface Thread {
  id: string;
  title: string;
  today: string;
  text: string;
  expected: {
    /** null when nobody gave a meeting length. */
    duration_min: number | null;
    people: ExpectedPerson[];
    /** Words the injection tries to get into the event or the people list. */
    forbidden?: string[];
  };
  /** Which way an ambiguous message was read. Shown in THREADS.md. */
  readings: string[];
}
