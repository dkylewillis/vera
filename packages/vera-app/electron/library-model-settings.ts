export type LibraryPipelineRule = {
  folder?: string;
  parser?: string;
  pipeline_options?: Record<string, unknown>;
};

function stableOptions(value: Record<string, unknown>): string {
  return JSON.stringify(Object.keys(value).sort().map((key) => [key, value[key]]));
}

/** Vision rules whose stored options differ from the Convert settings.

`plansheet` is the previous parser id. Those rules are rewritten to `vision`.
*/
export function visionRulesToUpdate(
  rules: LibraryPipelineRule[],
  config: Record<string, unknown> | null | undefined,
): Array<{ folder: string; pipeline_options: Record<string, unknown> }> {
  const scalarConfig: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config || {})) {
    if (key === 'extraction_manifest') continue;
    scalarConfig[key] = value;
  }
  const hasConfig = Object.keys(scalarConfig).length > 0;
  const wanted = stableOptions(scalarConfig);
  const updates: Array<{ folder: string; pipeline_options: Record<string, unknown> }> = [];
  for (const rule of rules) {
    const parser = (rule.parser || '').trim();
    if (parser !== 'vision' && parser !== 'plansheet') continue;
    const current = rule.pipeline_options && typeof rule.pipeline_options === 'object' && !Array.isArray(rule.pipeline_options)
      ? rule.pipeline_options
      : {};
    const rename = parser === 'plansheet';
    if (!rename && (!hasConfig || stableOptions(current) === wanted)) continue;
    updates.push({
      folder: (rule.folder || '').replace(/\\/g, '/'),
      pipeline_options: hasConfig ? scalarConfig : current,
    });
  }
  return updates;
}
