const fs = require('fs');
const path = require('path');
const { loadRepoEnv } = require('../../../scripts/load-dotenv.cjs');

const REQUIRED_PRO_CLOUD_KEYS = [
  ['siteUrl', 'VERA_PRO_SITE_URL'],
  ['supabaseUrl', 'VERA_PRO_SUPABASE_URL'],
  ['supabaseAnonKey', 'VERA_PRO_SUPABASE_ANON_KEY'],
  ['relayUrl', 'VERA_PRO_RELAY_URL'],
];

function proCloudConfigFromEnv(env) {
  return {
    siteUrl: env.VERA_PRO_SITE_URL || '',
    supabaseUrl: env.VERA_PRO_SUPABASE_URL || '',
    supabaseAnonKey: env.VERA_PRO_SUPABASE_ANON_KEY || '',
    relayUrl: env.VERA_PRO_RELAY_URL || '',
  };
}

function missingProCloudKeys(config) {
  return REQUIRED_PRO_CLOUD_KEYS
    .filter(([field]) => !String(config[field] || '').trim())
    .map(([, name]) => name);
}

function writeProCloud(options = {}) {
  const env = options.env || process.env;
  if (!options.env) {
    loadRepoEnv(env, options.repoRoot || path.join(__dirname, '..', '..', '..'));
  }
  const out = options.out || path.join(__dirname, '..', 'build', 'pro-cloud.json');
  const config = proCloudConfigFromEnv(env);
  const missing = missingProCloudKeys(config);
  if (missing.length) {
    console.warn(
      `VERA Pro account is not configured for this build (missing ${missing.join(', ')}). `
      + 'Copy the repo-root .env onto this machine, or set those variables, before packaging.',
    );
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`);
  return out;
}

if (require.main === module) {
  const out = writeProCloud();
  if (process.argv.includes('--require')) {
    const missing = missingProCloudKeys(JSON.parse(fs.readFileSync(out, 'utf8')));
    if (missing.length) {
      console.error(`pro-cloud.json is missing ${missing.join(', ')}.`);
      process.exit(1);
    }
  }
}

module.exports = { writeProCloud, missingProCloudKeys, proCloudConfigFromEnv };
