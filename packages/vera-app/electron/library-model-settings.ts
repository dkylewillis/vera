export type LibraryPipelineRule = {
  folder?: string;
  parser?: string;
  pipeline_options?: Record<string, unknown>;
};

/** Rename leftover `plansheet` rules to `vision`.

Library inputs now belong to the folder rule. A vision rule is left as the
library saved it. A plansheet rule is rewritten once, taking the saved Convert
settings when those settings have values.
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
  const updates: Array<{ folder: string; pipeline_options: Record<string, unknown> }> = [];
  for (const rule of rules) {
    const parser = (rule.parser || '').trim();
    if (parser !== 'plansheet') continue;
    const current = rule.pipeline_options && typeof rule.pipeline_options === 'object' && !Array.isArray(rule.pipeline_options)
      ? rule.pipeline_options
      : {};
    updates.push({
      folder: (rule.folder || '').replace(/\\/g, '/'),
      pipeline_options: hasConfig ? scalarConfig : current,
    });
  }
  return updates;
}
