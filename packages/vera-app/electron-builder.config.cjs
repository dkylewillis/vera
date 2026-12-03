const { buildConfig } = require('./electron-builder-config.cjs');

// Package the pro-cloud.json already written by `npm run dist` or the release
// workflow. Regenerating it here drops VERA_PRO_* when this process does not
// have them, which is what the Windows installer step does.
module.exports = buildConfig(process.env);
