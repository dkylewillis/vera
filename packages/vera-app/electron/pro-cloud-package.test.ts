import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { missingProCloudKeys, missingRequiredProCloudKeys, writeProCloud } = require(join(appRoot, 'scripts', 'write-pro-cloud.cjs')) as {
  missingProCloudKeys: (config: Record<string, string>) => string[];
  missingRequiredProCloudKeys: (config: Record<string, string>) => string[];
  writeProCloud: (options?: { env?: NodeJS.ProcessEnv; out?: string }) => string;
};

describe('packaged VERA Pro config', () => {
  it('names each missing account variable', () => {
    expect(missingProCloudKeys({
      siteUrl: 'https://veradoc.si',
      supabaseUrl: '',
      supabaseAnonKey: 'anon',
      relayUrl: '  ',
    })).toEqual(['VERA_PRO_SUPABASE_URL', 'VERA_PRO_RELAY_URL']);
    expect(missingRequiredProCloudKeys({
      siteUrl: 'https://veradoc.si',
      supabaseUrl: 'https://project.supabase.co',
      supabaseAnonKey: 'anon',
      relayUrl: '',
    })).toEqual([]);
    expect(missingProCloudKeys({
      siteUrl: 'https://veradoc.si',
      supabaseUrl: 'https://project.supabase.co',
      supabaseAnonKey: 'anon',
      relayUrl: '',
    })).toEqual(['VERA_PRO_RELAY_URL']);
  });

  it('writes the account variables into pro-cloud.json', () => {
    const out = join(mkdtempSync(join(tmpdir(), 'vera-pro-cloud-')), 'pro-cloud.json');
    writeProCloud({
      env: {
        VERA_PRO_SITE_URL: 'https://veradoc.si',
        VERA_PRO_SUPABASE_URL: 'https://project.supabase.co',
        VERA_PRO_SUPABASE_ANON_KEY: 'anon-key',
        VERA_PRO_RELAY_URL: 'https://relay.example',
      },
      out,
    });
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual({
      siteUrl: 'https://veradoc.si',
      supabaseUrl: 'https://project.supabase.co',
      supabaseAnonKey: 'anon-key',
      relayUrl: 'https://relay.example',
    });
  });

  it('leaves an existing pro-cloud.json alone when the installer config loads', () => {
    const out = join(appRoot, 'build', 'pro-cloud.json');
    const hadFile = existsSync(out);
    const previous = hadFile ? readFileSync(out, 'utf8') : '';
    mkdirSync(dirname(out), { recursive: true });
    const sentinel = `${JSON.stringify({ siteUrl: 'https://keep.example', supabaseUrl: '', supabaseAnonKey: '', relayUrl: '' }, null, 2)}\n`;
    writeFileSync(out, sentinel);
    try {
      require(join(appRoot, 'electron-builder.config.cjs'));
      expect(readFileSync(out, 'utf8')).toBe(sentinel);
    } finally {
      if (hadFile) writeFileSync(out, previous);
      else rmSync(out, { force: true });
    }
  });
});
