/** The visitor's own name, kept on this device so it's asked once and carried to every event. */
const NAME_KEY = "find-a-time:name";

export const savedName = (): string => { try { return localStorage.getItem(NAME_KEY)?.trim() ?? ""; } catch { return ""; } };
export const rememberName = (name: string): void => { try { localStorage.setItem(NAME_KEY, name); } catch { /* private mode: ask each time */ } };
export const forgetName = (): void => { try { localStorage.removeItem(NAME_KEY); } catch { /* nothing kept */ } };
