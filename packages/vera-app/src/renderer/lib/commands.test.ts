import { describe, expect, it } from 'vitest';

import type { ChatCommand } from '../types';
import { matchCommands, slashTokenAt } from './commands';

function command(id: string, description = ''): ChatCommand {
  return { id, name: id, description, mode: '', bindings: {}, template: '', path: '' };
}

describe('slash commands', () => {
  const commands = [command('details', 'Details only'), command('draft')];

  it('matches a slash token at the caret, including after other text', () => {
    expect(slashTokenAt('/de', 3)?.query).toBe('de');
    expect(slashTokenAt('/', 1)?.query).toBe('');
    expect(slashTokenAt('/what is', 1)?.query).toBe('');
    expect(slashTokenAt('/details what', '/details what'.length)).toBeNull();
    expect(slashTokenAt('what /de now', 'what /de'.length)?.query).toBe('de');
    expect(slashTokenAt('what /de now', 'what '.length)).toBeNull();
    expect(slashTokenAt('http://x', 'http://x'.length)).toBeNull();
    expect(matchCommands('/de', commands).map((item) => item.id)).toEqual(['details']);
    expect(matchCommands('ask /', commands, 'ask /'.length)).toHaveLength(2);
    expect(matchCommands('/what is', commands, 1)).toHaveLength(2);
    expect(matchCommands('details', commands)).toEqual([]);
    expect(matchCommands('ask /details now', commands, 'ask /details now'.length)).toEqual([]);
  });
});