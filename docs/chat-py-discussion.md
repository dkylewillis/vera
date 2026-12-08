# Vera backlog

Improvements noticed while tracing the app, in the order they came up. Add to this list as more of the flow gets traced.

- Remove the instructions field and the `_instructions` function from `chat.py`. Completed.

  The answer request had an `instructions` field that got pasted after the mode text under the heading "Additional response instructions." It only appeared when that field was non-empty and not a copy of the mode body. The chat UI, Electron, and the CLI never set it. The only caller was a sidecar test ("Respond as a compliance checklist."). The MCP server's own instructions string is unrelated and stays. The system text is now just the mode body, or the default grounded-assistant text when the mode body is empty.

- Attachments instructions. Kept. The system message uses a short note only; file bodies stay in the user message.

  Files the user adds to a chat message. `chat.py` reads three fields, not one list. `file_attachments` are documents already converted to `.vera` files: small ones are pasted into the user message, larger ones stay searchable through `search_attachments`, and those passages are cited as `[A#]`. `attachments` are images on this message, sent as image parts beside the question. `image_attachments` are images the model can open later with `view_figure`. If the model cannot see images, those parts are dropped and the text says they were omitted.

- Make write markdown a first-class tool, registered alongside the others like filter, and drop the special system-message prompt about reports. Done. The tool description includes "Otherwise answer in the chat." and the tool is offered only when a drafts directory is configured.

  `write_markdown` is already in the tool list, but the system message also always says: if the user asks for a report, document, or file, call `write_markdown` and keep the chat reply short. That extra nudge should go. Claude Code, Cursor, and Cline register a general Write tool and put "when to use this" in the tool description, not in a standing "if they ask for a report, call this" sentence. Vera should follow that pattern. Aider is the odd one out: it has no tools and parses file writes out of the reply.

- Give the agent a metadata map of each file in scope, including each field's hint, library name, available documents, and key document-level metadata, as readable context in the system message rather than as a binding. Done for storage and for a first rendering. Plugins emit the map at ingest into `archive_metadata.metadata_map`. Chat re-reads that row on every answer, including a retry, and can backfill archives that predate the row. When `answer()` builds the system message, it emits each distinct map once and lists the files that share it. Each archive keeps its own full copy. Dedup is only in that rendering step, not in storage.

  The map is the point: field names, types, nesting such as document, sheet, and region, which fields are searchable or filterable, and the per-field hint. Hint is the natural-language instruction on each plansheet field card, stored as the key `hint` in `vera-ingest-plansheet` `manifest.py` and labeled "What to look for" in the form. It tells the model what to do with that field. Library name, the documents in scope, and the key document-level values sit on that map. Append it in `answer()` the same way as the attachments note and the bindings lines. Not a locked tool argument. Not implemented.

- Bindings. Traced, no change asked.

  Locked tool arguments. They are not a field on the answer request. They come from the mode file and, if the user typed a slash command, from that command file. A frontmatter line like `search.where` becomes a fixed argument. The command wins when both set the same one. The system message tells the model the locked value. When the tool runs, that value overwrites whatever the model sent, and the locked field is hidden from the tool schema. Citations that do not match a bound filter are dropped.

- Regroup metadata so document fields, sheet fields, and regions nest under each other. Includes the parent-to-document rename and keeping archive metadata once per file. Done for plansheet chunk metadata: document fields live under `document`, sheet fields under `sheet`, and region geometry stays on `regions`. Filters walk dotted keys and still match flat keys on older archives.

  A `.vera` file is one SQLite database. The schema creates six structures, and convert writes them. There is no document, sheet, or region table, so plansheet copies set-wide fields (development type, lot size, and the rest) onto every chunk, copies sheet fields onto that sheet's chunks, and leaves region fields on the region. The proposal is to nest those instead: document fields under a `document` object, sheet fields under a `sheet` object, regions left in `regions`.   The plansheet level was already renamed from `parent` to `document` (the citation group key `parent` is a different thing). Facts about the file itself stay once, in `archive_metadata`: source name and hash, parser, page count, attachment ids, and page disagreements as `document_discrepancies`.

## Proposed system message

Top to bottom. The extra-instructions block is removed.

```
system message
+------------------------------------------------------------------+
| 1. Mode text                                          always     |
|    ask.md, research.md, or summarize.md                          |
+------------------------------------------------------------------+
| 2. Attachments instructions                 if files are attached|
|    Short instruction only: use the attached text, call           |
|    search_attachments for searchable files, view_figure for      |
|    images, cite [A#] like [C#].                                  |
|    The file body is in the user message, not here.               |
+------------------------------------------------------------------+
| 3. Bindings lines                        if an argument is locked|
|    From the mode file or a slash command.                        |
|    States the locked value. Not the library context.             |
+------------------------------------------------------------------+
| 4. Metadata map                          when a scope is open    |
|    Field names, types, document/sheet/region nesting, which      |
|    fields are searchable or filterable, and each field's hint    |
|    ("What to look for"). Includes library name, available        |
|    documents, and key document-level metadata.                   |
|    Each distinct map is printed once, with the files that share  |
|    it. Per-file values stay per file. The stored map on each     |
|    archive is unchanged. Readable text, not a binding.           |
+------------------------------------------------------------------+
```

`write_markdown` is not in this stack. It is a first-class tool in the tool list. When-to-use guidance stays on the tool description. There is no standing line in the system message about calling it for a report, document, or file.
