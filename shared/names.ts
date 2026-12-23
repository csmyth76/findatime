// Names on an event: telling people apart, and keeping phone numbers off the page.

const plain = (s: string): string =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();

/** Edits to turn one into the other, counting two swapped letters as one. */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const row = d[i]!, up = d[i - 1]!;
      row[j] = Math.min(up[j]! + 1, row[j - 1]! + 1, up[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[a.length]![b.length]!;
}

/** Same person, ignoring case, accents and punctuation. */
export const sameName = (a: string, b: string): boolean => plain(a) !== "" && plain(a) === plain(b);

/** Different, but close enough that it may be the same person: "Chris S" and "Chris", "Jon" and "John". */
export function closeName(a: string, b: string): boolean {
  const x = plain(a), y = plain(b);
  if (!x || !y || x === y) return false;
  if (x.split(" ")[0] === y.split(" ")[0]) return true;
  if (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x))) return true;
  // Short names differ by one letter all the time (Sam, Pam), so only longer ones count.
  const longest = Math.max(x.length, y.length);
  return editDistance(x, y) <= (longest >= 6 ? 2 : longest >= 4 ? 1 : 0);
}

/** A name that is really a phone number, as a chat shows people who aren't in your contacts. */
export const isPhoneNumber = (name: string): boolean =>
  /^[\d\s+().-]+$/.test(name.trim()) && (name.match(/\d/g) ?? []).length >= 7;

/** What the event page shows instead of a phone number: only that person will recognize it. */
export const hidePhoneNumber = (name: string): string =>
  isPhoneNumber(name) ? `Someone (…${(name.match(/\d/g) ?? []).slice(-4).join("")})` : name;
