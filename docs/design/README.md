# Architecture Decision Records (ADRs) & Design Docs

This directory holds short, durable **Architecture Decision Records (ADRs)** and
design documents that explain *why* VERA is structured the way it is.

## ADR format

Keep ADRs short, focused, and easy to skim:

- **One decision per file**, numbered sequentially: `NNNN-short-title.md`
  (for example `0001-plugin-config-and-conversion-flow-naming.md`).
- **Never edit history away:** when a later decision replaces an earlier one,
  write a new ADR and update the older file's `Status` to
  `Superseded by NNNN`.
- **Add new ADRs to `mkdocs.yml`** under the `Developers → Design & ADRs` nav
  section and to the index below.

### Template

```markdown
# NNNN: Short decision title

- **Status:** Proposed | Accepted | Superseded by NNNN
- **Date:** YYYY-MM-DD

## Context

What problem or ambiguity forced a decision?

## Decision

What we chose to do, stated plainly with concrete names, paths, or boundaries.

## Consequences

What gets easier, what changes, and any follow-up or compatibility notes.
```

## Index

| File | Summary | Status |
|---|---|---|
| [0001-plugin-config-and-conversion-flow-naming.md](0001-plugin-config-and-conversion-flow-naming.md) | Standardize `plugin_config` vs. `user_manifest` and `conversion flow` vs. `ingest pipeline` | Accepted |
| [construction-docs-ingest.md](construction-docs-ingest.md) | Original design for construction-document plan-set ingest (shipped as `vera-ingest-vision`) | Reference |
