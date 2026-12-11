import { describe, expect, it } from 'vitest';

import { visionRulesToUpdate } from './library-model-settings.js';

const config = {
  vlm_model: 'google/gemini-3-flash-preview',
  vlm_fallback_model: 'qwen/qwen2.5-vl-72b-instruct',
};

describe('visionRulesToUpdate', () => {
  it('rewrites plansheet rules and leaves vision rules saved on the library', () => {
    expect(visionRulesToUpdate([
      { folder: '', parser: 'plansheet', pipeline_options: {} },
      { folder: 'Specs', parser: 'pymupdf', pipeline_options: {} },
      { folder: 'Old', parser: 'plansheet', pipeline_options: { ...config } },
      { folder: 'Current', parser: 'vision', pipeline_options: { vlm_model: 'library-choice' } },
    ], config)).toEqual([
      { folder: '', pipeline_options: config },
      { folder: 'Old', pipeline_options: config },
    ]);
  });

  it('renames a plansheet rule when settings are empty', () => {
    expect(visionRulesToUpdate(
      [{ folder: '', parser: 'plansheet', pipeline_options: { vlm_model: 'kept' } }],
      {},
    )).toEqual([{ folder: '', pipeline_options: { vlm_model: 'kept' } }]);
  });

  it('leaves a vision rule alone when settings are empty', () => {
    expect(visionRulesToUpdate(
      [{ folder: '', parser: 'vision', pipeline_options: {} }],
      {},
    )).toEqual([]);
  });

  it('omits extraction_manifest when renaming a plansheet rule', () => {
    expect(visionRulesToUpdate(
      [{ folder: '', parser: 'plansheet', pipeline_options: {} }],
      { ...config, extraction_manifest: { id: 'construction', version: 1 } },
    )).toEqual([
      { folder: '', pipeline_options: config },
    ]);
  });
});
