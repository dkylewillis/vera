import type { ChatCommand } from '../types';

export type SlashToken = {
  /** Index of the `/`. */
  start: number;
  /** Caret index. Characters after this stay in the message. */
  end: number;
  query: string;
};

/**
 * The `/id` being typed at the caret. The slash can follow other text; it
 * only has to start a word. Letters after the caret are not part of the query.
 */
export function slashTokenAt(text: string, caret: number): SlashToken | null {
  if (!text) return null;
  const index = Math.max(0, Math.min(caret, text.length));
  let slash = index - 1;
  while (slash >= 0 && /[a-z0-9-]/i.test(text[slash])) slash -= 1;
  if (slash < 0 || text[slash] !== '/') return null;
  if (slash > 0 && !/\s/.test(text[slash - 1])) return null;
  return { start: slash, end: index, query: text.slice(slash + 1, index).toLowerCase() };
}

/** Commands whose id starts with the id the user is typing after `/`. */
export function matchCommands(text: string, commands: ChatCommand[], caret = text.length): ChatCommand[] {
  const token = slashTokenAt(text, caret);
  if (!token) return [];
  return commands.filter((command) => command.id.startsWith(token.query));
}
