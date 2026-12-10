const fs = require('fs');
const path = require('path');
const { loadRepoEnv } = require('../../../scripts/load-dotenv.cjs');

const ACCOUNT_PRO_CLOUD_KEYS = [
  ['siteUrl', 'VERA_PRO_SITE_URL'],
  ['supabaseUrl', 'VERA_PRO_SUPABASE_URL'],
  ['supabaseAnonKey', 'VERA_PRO_SUPABASE_ANON_KEY'],
];
const PRO_CLOUD_KEYS = [
  ...ACCOUNT_PRO_CLOUD_KEYS,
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

function missingNamedKeys(config, fields) {
  return fields
    .filter(([field]) => !String(config[field] || '').trim())
    .map(([, name]) => name);
}

function missingProCloudKeys(config) {
  return missingNamedKeys(config, PRO_CLOUD_KEYS);
}

/** Account sign-in needs these. The relay URL is cloud agents only. */
function missingRequiredProCloudKeys(config) {
  return missingNamedKeys(config, ACCOUNT_PRO_CLOUD_KEYS);
}

function writeProCloud(options = {}) {
  const env = options.env || process.env;
  if (!options.env) {
    loadRepoEnv(env, options.repoRoot || path.join(__dirname, '..', '..', '..'));
  }
  const out = options.out || path.join(__dirname, '..', 'build', 'pro-cloud.json');
  const config = proCloudConfigFromEnv(env);
  const missingAccount = missingRequiredProCloudKeys(config);
  const missingRelay = !String(config.relayUrl || '').trim();
  if (!options.strict) {
    if (missingAccount.length) {
      console.warn(
        `VERA Pro account is not configured for this build (missing ${missingAccount.join(', ')}). `
        + 'Copy the repo-root .env onto this machine, or set those variables, before packaging.',
      );
    } else if (missingRelay) {
      console.warn(
        'VERA_PRO_RELAY_URL is not set. This build can sign in to the account. '
        + 'Cloud agents stay disconnected until that variable is set.',
      );
    }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(config, null, 2)}\n`);
  return out;
}

if (require.main === module) {
  const strict = process.argv.includes('--require');
  const out = writeProCloud({ strict });
  if (strict) {
    const missing = missingProCloudKeys(JSON.parse(fs.readFileSync(out, 'utf8')));
    if (missing.length) {
      console.error(`pro-cloud.json is missing ${missing.join(', ')}.`);
      process.exit(1);
    }
  }
}

module.exports = {
  writeProCloud,
  missingProCloudKeys,
  missingRequiredProCloudKeys,
  proCloudConfigFromEnv,
};
