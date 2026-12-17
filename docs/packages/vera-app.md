# vera-app

`vera-app` is the VERA desktop product: an Electron and React interface backed
by a local Python sidecar. It composes `vera-doc` for retrieval,
`vera-ingest` / `vera-ingest-pymupdf` for PDF conversion (Markdown ingest is
bundled in `vera-ingest`), `vera-embed-openai` for hosted OpenAI embeddings, and `vera-lab` for Layout
report; it does not use the CLI as its backend.
`vera-ingest-docling` is an optional CLI extra, not bundled in the installer.

See the [product overview](../desktop-app-overview.md) for the intended
workflow and audience.

The Python package root intentionally exports no public API. Sidecar, LLM
provider, mode, and cancellation modules are implementation details and are
therefore documented in the architecture guide rather than generated as public
API reference.

## Install the Windows app

Download `VERA.Setup.<version>.exe` from the
[latest GitHub Release](https://github.com/dkylewillis/vera/releases/latest).

## First workflow

1. Right-click a library or folder in Explorer and choose **Convert** to convert
   its new PDFs and Markdown files right away with your saved settings, or choose
   **Convert with options…** to open the Convert view first. Expand
   **Advanced** for schema-driven settings from
   `describe_ingest_pipelines` / `PipelineConfigForm`. Convert lists PyMuPDF
   and the bundled Markdown pipeline. Convert embedding presets are
   **Standard — Local semantic (MiniLM)** (desktop default),
   **Fast — offline lexical (hashing)**, and OpenAI `text-embedding-3-*`.
   Converting into a library reuses that library's embedding model. MiniLM is ONNX Runtime under the same
   `sentence-transformers/all-MiniLM-L6-v2` identity, and the installer
   vendors a VERA-exported, SHA256-pinned graph. Save `OPENAI_API_KEY` under
   **File > Settings → Embeddings**. Archives converted with OpenAI are not
   portable for semantic search. Right-click a `.vera`
   archive and choose **Reconvert…** to replace it with a different ingest
   pipeline or embedding model. Right-click a converted document and choose
   **Layout report** to write a vera-lab HTML file into the folder from
   **Settings → Layout lab**. The sidecar includes vera-lab. The report keeps
   the archive's own folders so two files with the same name stay apart.
   Reconvert writes to the clicked archive even
   when its name differs from the source file.
2. Use **File > Open Folder...** to activate a document library.
   **File > Open...** and a Windows shell open of a `.vera` are standalone
   (`preserveLibrary: false`) and clear the saved active library.
3. Open **Search** for fully local hybrid retrieval.
4. To use **Chat**, sign in to **VERA Pro** under **File > Settings → Account**
   or configure your own provider under **File > Settings → AI providers**.
   With no provider, Chat offers **Use VERA Pro** and **Add your own provider**.
   Settings opens on **Overview**, has a **Search settings** box, and saves
   changes as you make them. Saving a provider key or connecting a local
   server loads its model list automatically.
5. Optional: save a Hugging Face token under **File > Settings → Hugging
   Face** (or set `HF_TOKEN`) for Hub model downloads used by some converters
   and embedders. **File > Open convert log...** (or Convert **Advanced → Open convert log** /
   **Settings → Diagnostics**) opens `userData/logs/sidecar.log` for timed
   convert steps. **Include prerelease updates** there offers prerelease builds,
   and a check shows download progress.
6. Optional: **File > Settings → Agent access** shares library folders with
   local agents through one loopback MCP service (`mcp-service` / `mcp-connect`).
   Adding the first folder turns access on. **Where does your AI run?** opens
   on **In the cloud**. There, **Allow cloud agents** needs an Agent Access
   subscription, also starts local sharing, and publishes a connector URL for
   cloud assistants. They sign in with the VERA account. **On this computer**
   asks for **Claude Desktop**, **Cursor**, **VS Code**, or **Other** and shows
   that app's snippet. **Advanced** keeps the HTTP and stdio snippets, and
   **Reset connection key** replaces the token. Each folder can have a short
   name so a prompt can pass `library` instead of a path. The desktop must stay open. Several signed-in computers
   can stay connected. **Manage computers** appears when more than one has
   connected. **Automatic** keeps using the current computer, and **Use this
   computer** pins this one. The status bar names the computer cloud agents are
   using.
7. Select a citation in an answer to inspect the highlighted source passage.
   The PDF viewer uses Mozilla-style dark chrome with a page thumbnail rail,
   rotate counterclockwise, download, and print. Citation highlights stay
   aligned after rotate because they turn with the page.
   Chat answers render GitHub-flavored Markdown and LaTeX (KaTeX).

Search and conversion do not require a model-provider account unless you
choose a hosted embedder such as OpenAI. A Chat provider is only required
for generated chat responses.

Source-run and packaged conversions use one sidecar interpreter with PyMuPDF,
hashing, ONNX MiniLM, and OpenAI embeddings. Extra ingest and embedding
plugins are pip packages in that
same environment (`python -m pip install` or `python -m pip install -e
<clone>`). See
[Creating an ingest pipeline plugin](../creating-an-ingest-pipeline.md),
[Creating an embedding provider](../creating-an-embedding-provider.md), and
[Desktop app architecture](../desktop-app-architecture.md).

## Documentation

- [Run and package the desktop app](../desktop-app-getting-started.md).
- [Desktop app architecture](../desktop-app-architecture.md) — Electron,
  renderer, sidecar protocol, and process boundaries.
- [Document libraries](../document-libraries.md) — index behavior shared with
  the desktop app.
- [Search documents](../searching.md).
- [General troubleshooting](../troubleshooting.md).

## Developer entry point

```bash
npm run app:install
npm run app:dev
```

The supported packaged target is currently Windows. Use the CLI
`--pipeline-option` flags (or Convert-view pipeline settings) for
provider-owned chunking and OCR controls. Packaged and `app:dev` Convert both
report `pymupdf`, plus hashing and MiniLM embedders. `app:dev` vendors MiniLM
into `packages/vera-app/build/minilm` before launch; packaged
builds vendor a VERA-exported ONNX graph. The sidecar does not import Torch.
Docling is not listed;
use `vera[docling]` from the CLI.
