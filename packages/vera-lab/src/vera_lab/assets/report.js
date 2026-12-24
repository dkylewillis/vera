(() => {
  const data = window.__VERA_LAB__;
  if (!data) return;

  const params = new URLSearchParams(window.location.search);
  if (params.get("embedded") === "1") document.body.classList.add("is-embedded");
  const theme = params.get("theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;

  const state = {
    runIndex: 0,
    activeView: "pages",
    previousView: null,
    selected: null,
    inspectingSelection: false,
    pagesOutlineOpen: false,
    viewerScrollTop: 0,
    pendingPage: null,
    visiblePage: null,
    blockTypeFilter: "all",
    blockQuery: "",
    chunkQuery: "",
    figureQuery: "",
    issueSeverityFilter: "all",
    soloTables: false,
    tablesCache: new WeakMap(),
  };

  const body = document.body;
  const BLOCK_TYPES = ["paragraph", "heading", "table", "caption", "image", "other"];
  body.classList.add(...BLOCK_TYPES.map((type) => `show-${type}`));

  function currentRun() {
    return data.runs[state.runIndex];
  }

  function regionStyle(bbox, pageWidth, pageHeight) {
    if (!bbox || bbox.length !== 4 || !pageWidth || !pageHeight) return null;
    const [x0, y0, x1, y1] = bbox;
    return {
      left: `${(x0 / pageWidth) * 100}%`,
      top: `${(y0 / pageHeight) * 100}%`,
      width: `${((x1 - x0) / pageWidth) * 100}%`,
      height: `${((y1 - y0) / pageHeight) * 100}%`,
    };
  }

  function pageDims(pageNumber, run) {
    const page = run.document.pages.find((item) => item.page_number === pageNumber);
    return {
      width: page?.width || null,
      height: page?.height || null,
    };
  }

  function formatValue(key, value) {
    if (value === null || value === undefined || value === "") return "";
    if (key.endsWith("_bytes") && typeof value === "number") return formatBytes(value);
    if (Array.isArray(value)) return value.map((item) => formatValue("", item)).filter(Boolean).join(", ");
    if (typeof value === "object") {
      return Object.entries(value).map(([name, item]) => `${name}: ${formatValue(name, item)}`).join("; ");
    }
    return String(value);
  }

  function formatBytes(size) {
    if (!Number.isFinite(size)) return String(size);
    if (size < 1024) return `${size} B`;
    const units = ["KB", "MB", "GB"];
    let value = size / 1024;
    let unit = units[0];
    for (let index = 0; index < units.length; index += 1) {
      unit = units[index];
      if (value < 1024 || index === units.length - 1) break;
      value /= 1024;
    }
    return `${value >= 10 ? value.toFixed(0) : value.toFixed(1)} ${unit}`;
  }

  function pageSizeLabel(width, height) {
    if (!width || !height) return "";
    const inches = `${(width / 72).toFixed(1)} × ${(height / 72).toFixed(1)} in`;
    return `${Math.round(width)} × ${Math.round(height)} pt · ${inches}`;
  }

  function ocrPages(run) {
    const diagnostics = run.document.diagnostics || {};
    const pages = diagnostics.ocr_pages || diagnostics.ocr_drawn_text_pages || [];
    return new Set((Array.isArray(pages) ? pages : []).map((page) => Number(page)));
  }

  function scrollToPage(pageNumber) {
    window.requestAnimationFrame(() => {
      const pages = document.getElementById("pages");
      const card = document.getElementById(`page-${pageNumber}`);
      if (!pages || !card) return;
      const top = card.getBoundingClientRect().top - pages.getBoundingClientRect().top + pages.scrollTop;
      pages.scrollTo({ top: Math.max(0, top - 8), behavior: "smooth" });
    });
  }

  function cssEscape(value) {
    const text = String(value);
    return typeof CSS !== "undefined" && CSS.escape ? CSS.escape(text) : text.replace(/"/g, "");
  }

  function select(kind, id) {
    state.selected = { kind, id };
    state.inspectingSelection = true;
    applyLayout();
    renderStage();
    highlightSelection();
    const detail = document.getElementById("selection-detail");
    if (detail) detail.scrollTop = 0;
  }

  function highlightSelection() {
    document.querySelectorAll(".overlay.selected, .overlay.related, .record-card.selected, .figure-card.selected, .table-card.selected").forEach((element) => {
      element.classList.remove("selected", "related");
    });
    if (!state.selected) return;
    const { kind, id } = state.selected;
    const escaped = cssEscape(id);
    document.querySelectorAll(`[data-kind="${kind}"][data-id="${escaped}"]`).forEach((element) => {
      element.classList.add("selected");
    });
    const related = chunksForTarget(currentRun(), kind, id);
    const linked = new Set();
    for (const chunk of related) {
      for (const blockId of chunk.block_ids || []) linked.add(blockId);
      for (const region of chunk.regions || []) {
        if (region.block_id) linked.add(region.block_id);
      }
    }
    if (kind === "block") linked.delete(id);
    for (const blockId of linked) {
      document.querySelectorAll(`.overlay.block[data-id="${cssEscape(blockId)}"]`).forEach((element) => {
        element.classList.add(kind === "block" ? "related" : "selected");
      });
    }
  }

  function boxArea(bbox) {
    if (!bbox || bbox.length !== 4) return 0;
    return Math.max(0, bbox[2] - bbox[0]) * Math.max(0, bbox[3] - bbox[1]);
  }

  function centerInside(bbox, regionBbox) {
    if (!bbox || !regionBbox || bbox.length !== 4 || regionBbox.length !== 4) return false;
    const cx = (bbox[0] + bbox[2]) / 2;
    const cy = (bbox[1] + bbox[3]) / 2;
    const [x0, y0, x1, y1] = regionBbox;
    return cx >= Math.min(x0, x1) && cx <= Math.max(x0, x1) && cy >= Math.min(y0, y1) && cy <= Math.max(y0, y1);
  }

  function chunkOwnsBlock(chunk, blockId) {
    if ((chunk.block_ids || []).includes(blockId)) return true;
    return (chunk.regions || []).some((region) => region.block_id === blockId);
  }

  function chunksForTarget(run, kind, id) {
    if (kind === "chunk") {
      const chunk = run.document.chunks.find((item) => item.chunk_id === id);
      return chunk ? [chunk] : [];
    }
    const source = kind === "figure" ? run.document.figures : run.document.blocks;
    const block = source.find((item) => item.block_id === id);
    if (!block) return [];
    const direct = run.document.chunks.filter((chunk) => chunkOwnsBlock(chunk, block.block_id));
    if (direct.length) return direct;
    const geometric = run.document.chunks.filter((chunk) => (chunk.regions || []).some((region) => (
      region.page_number === block.page_number && centerInside(block.bbox, region.bbox)
    )));
    geometric.sort((left, right) => {
      const leftArea = Math.min(...(left.regions || []).map((region) => boxArea(region.bbox)));
      const rightArea = Math.min(...(right.regions || []).map((region) => boxArea(region.bbox)));
      return leftArea - rightArea;
    });
    return geometric.length ? [geometric[0]] : [];
  }

  function blocksForChunk(run, chunk) {
    const ids = new Set(chunk.block_ids || []);
    for (const region of chunk.regions || []) {
      if (region.block_id) ids.add(region.block_id);
    }
    const linked = run.document.blocks.filter((block) => ids.has(block.block_id));
    const extras = run.document.blocks.filter((block) => {
      if (ids.has(block.block_id)) return false;
      const region = (chunk.regions || []).find((item) => (
        item.page_number === block.page_number && centerInside(block.bbox, item.bbox)
      ));
      if (!region) return false;
      return boxArea(block.bbox) <= boxArea(region.bbox) * 1.25;
    });
    return [...linked, ...extras];
  }

  function keyClass(origin) {
    return origin === "pipeline" ? "key-pipeline" : "key-default";
  }

  function isPlainObject(value) {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  function isLongList(value) {
    return Array.isArray(value)
      && value.length > 0
      && value.every((item) => typeof item === "string")
      && (value.length > 4 || value.some((item) => item.length > 80));
  }

  function isStructured(value) {
    return isPlainObject(value)
      || isLongList(value)
      || (Array.isArray(value) && value.some((item) => isPlainObject(item)));
  }

  function keyText(term, key) {
    const parts = String(key).split("_");
    parts.forEach((part, index) => {
      if (index) term.append("_");
      term.append(document.createTextNode(part));
      if (index < parts.length - 1) term.append(document.createElement("wbr"));
    });
  }

  function appendStructured(parent, key, value, origin) {
    if (isPlainObject(value)) {
      const entries = Object.entries(value).sort((left, right) => left[0].localeCompare(right[0]));
      appendStore(parent, key, {
        nested: true,
        rows: entries,
        origin,
        nameClass: keyClass(origin),
      });
      return;
    }
    const block = document.createElement("div");
    block.className = "field-block";
    const head = document.createElement("div");
    head.className = "field-head";
    const term = document.createElement("span");
    term.className = keyClass(origin);
    keyText(term, key);
    const count = document.createElement("span");
    count.className = "value-count";
    count.textContent = String(value.length);
    head.append(term, count);
    block.appendChild(head);
    if (isLongList(value)) {
      const items = document.createElement("ul");
      items.className = "value-list";
      for (const item of value) {
        const row = document.createElement("li");
        row.textContent = item;
        items.appendChild(row);
      }
      block.appendChild(items);
    } else {
      const columns = [];
      for (const item of value) {
        if (!isPlainObject(item)) continue;
        for (const name of Object.keys(item)) {
          if (!columns.includes(name)) columns.push(name);
        }
      }
      columns.sort((left, right) => left.localeCompare(right));
      const scroll = document.createElement("div");
      scroll.className = "value-scroll";
      const table = document.createElement("table");
      const headRow = document.createElement("tr");
      for (const name of columns) {
        const cell = document.createElement("th");
        cell.className = keyClass(origin);
        keyText(cell, name);
        headRow.appendChild(cell);
      }
      const thead = document.createElement("thead");
      thead.appendChild(headRow);
      const tbody = document.createElement("tbody");
      for (const item of value) {
        const row = document.createElement("tr");
        for (const name of columns) {
          const cell = document.createElement("td");
          const itemValue = isPlainObject(item) ? item[name] : "";
          cell.textContent = itemValue == null ? "" : formatValue(name, itemValue);
          row.appendChild(cell);
        }
        tbody.appendChild(row);
      }
      table.append(thead, tbody);
      scroll.appendChild(table);
      block.appendChild(scroll);
    }
    parent.appendChild(block);
  }

  function embedBadge(embedded) {
    const badge = document.createElement("span");
    badge.className = embedded ? "embed-badge embedded" : "embed-badge not-embedded";
    badge.dataset.embedded = embedded ? "true" : "false";
    badge.title = embedded
      ? "Embedded into vectors for semantic search"
      : "Stored as filterable metadata only (not embedded into vectors)";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "embed-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = embedded
      ? '<circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.4 10.4 14 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>'
      : '<path d="M2.5 3.5h11l-4.2 5v4l-2.6-1.3V8.5z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/>';
    const label = document.createElement("span");
    label.textContent = embedded ? "Embedded" : "Not embedded";
    badge.append(svg, label);
    return badge;
  }

  function appendKeys(parent, rows, originFor = () => "default", embedFor = null) {
    if (!rows.length) return;
    const scalars = rows.filter(([, value]) => !isStructured(value));
    const structured = rows.filter(([, value]) => isStructured(value));
    if (scalars.length) {
      const list = document.createElement("dl");
      list.className = "facts";
      for (const [key, value] of scalars) {
        const term = document.createElement("dt");
        term.className = keyClass(originFor(key));
        keyText(term, key);
        const embedded = embedFor ? embedFor(key) : undefined;
        if (typeof embedded === "boolean") term.append(embedBadge(embedded));
        const definition = document.createElement("dd");
        definition.textContent = formatValue(key, value);
        list.append(term, definition);
      }
      parent.appendChild(list);
    }
    for (const [key, value] of structured) appendStructured(parent, key, value, originFor(key));
  }

  function appendStore(parent, name, { rows = [], names = [], nested = false, origin = "default", nameClass = "", embedFor = null } = {}) {
    const originFor = typeof origin === "function" ? origin : () => origin;
    const block = document.createElement("section");
    block.className = nested ? "store nested" : "store";
    const title = document.createElement(nested ? "h4" : "h3");
    title.className = nameClass ? `store-name ${nameClass}` : "store-name";
    keyText(title, name);
    block.appendChild(title);
    if (names.length) {
      const list = document.createElement("ul");
      list.className = "columns";
      for (const column of names) {
        const item = document.createElement("li");
        item.textContent = column;
        item.className = keyClass(originFor(column));
        list.appendChild(item);
      }
      block.appendChild(list);
    }
    if (rows.length) appendKeys(block, rows, originFor, embedFor);
    parent.appendChild(block);
    return block;
  }

  function storedKeys(chunk) {
    const metadata = {
      page_start: chunk.page_start,
      page_end: chunk.page_end,
      heading_path: chunk.heading_path,
      token_count: chunk.token_count,
      ...(chunk.metadata || {}),
    };
    return Object.entries(metadata)
      .filter(([, value]) => value !== undefined && value !== null)
      .sort((left, right) => left[0].localeCompare(right[0]));
  }

  function findModelNode(nodes, targetId) {
    for (const node of nodes || []) {
      if (node.id === targetId) return node;
      const found = findModelNode(node.children, targetId);
      if (found) return found;
    }
    return null;
  }

  function viewerBlocksFieldNames(schema) {
    const node = findModelNode(schema?.model?.nodes, "viewer_blocks");
    if (node && Array.isArray(node.fields) && node.fields.length) {
      return node.fields.map((field) => field.name);
    }
    return ["block_id", "page_number", "block_type", "text", "bbox", "heading_level", "sort_order"];
  }

  function storedBlockRows(run, block) {
    return viewerBlocksFieldNames(run.document.schema)
      .filter((name) => name !== "text")
      .map((name) => [name, block[name]])
      .filter(([, value]) => value !== undefined && value !== null && value !== "");
  }

  function appendViewerBlock(element, run, block) {
    const linked = appendStore(element, "viewer_blocks", {
      nested: true,
      rows: storedBlockRows(run, block),
      origin: "default",
    });
    if (block.text) {
      const label = document.createElement("div");
      label.className = "field-head";
      const term = document.createElement("span");
      term.className = "key-default";
      term.textContent = "text";
      label.appendChild(term);
      const text = document.createElement("pre");
      text.className = "body";
      text.textContent = block.text;
      linked.append(label, text);
    }
    const figure = run.document.figures.find((item) => item.block_id === block.block_id);
    if (figure && figure.data_url) {
      const image = document.createElement("img");
      image.src = figure.data_url;
      image.alt = figure.filename || figure.block_id;
      image.style.maxWidth = "100%";
      image.style.marginTop = "0.35rem";
      linked.appendChild(image);
    }
    return linked;
  }

  function appendRegionLink(parent, region) {
    const group = document.createElement("div");
    group.className = "region-link";
    appendKeys(group, [
      ["block_id", region.block_id],
      ["page_number", region.page_number],
      ["bbox", region.bbox],
      ["page_width", region.page_width],
      ["page_height", region.page_height],
    ].filter(([, value]) => value !== undefined && value !== null && value !== ""), () => "default");
    parent.appendChild(group);
  }

  function appendChunkRecord(element, run, chunk) {
    const schema = run.document.schema || {};
    const base = new Set(schema.base_chunk_keys || []);
    const embedFlags = schema.embed_flags || {};
    const record = appendStore(element, "chunks", {
      rows: [["chunk_id", chunk.chunk_id]],
      origin: "default",
    });
    const metadata = appendStore(record, "metadata_json", {
      nested: true,
      rows: storedKeys(chunk),
      origin: (key) => (base.has(key) ? "default" : "pipeline"),
      embedFor: (key) => (Object.prototype.hasOwnProperty.call(embedFlags, key) ? embedFlags[key] : undefined),
    });
    const regions = chunk.regions || [];
    if (regions.length) {
      const regionStore = appendStore(metadata, "regions", {
        nested: true,
        origin: "default",
        nameClass: "key-default",
      });
      const count = document.createElement("span");
      count.className = "value-count";
      count.textContent = String(regions.length);
      regionStore.querySelector(".store-name")?.append(count);
      for (const region of regions) appendRegionLink(regionStore, region);
      const seen = new Set();
      for (const region of regions) {
        if (!region.block_id || seen.has(region.block_id)) continue;
        seen.add(region.block_id);
        const block = run.document.blocks.find((item) => item.block_id === region.block_id);
        if (block) appendViewerBlock(record, run, block);
      }
      return;
    }
    const bodyText = document.createElement("pre");
    bodyText.className = "body";
    bodyText.textContent = chunk.text || "(empty)";
    element.appendChild(bodyText);
  }

  function appendFacts(parent, rows) {
    const list = document.createElement("dl");
    list.className = parent.classList.contains("detail") ? "kv" : "facts";
    for (const [label, value] of rows) {
      const shown = formatValue("", value);
      if (!shown) continue;
      const term = document.createElement("dt");
      term.textContent = label;
      const definition = document.createElement("dd");
      definition.textContent = shown;
      list.appendChild(term);
      list.appendChild(definition);
    }
    if (!list.childElementCount) return;
    parent.appendChild(list);
  }

  function renderDetail(element) {
    if (!element) return;
    element.classList.add("detail");
    const run = currentRun();
    element.replaceChildren();
    if (!state.selected) {
      element.textContent = "Click a region on the sheet. Its metadata_json opens here.";
      return;
    }
    const { kind, id } = state.selected;
    const records = chunksForTarget(run, kind, id);
    if (kind === "chunk" && !records.length) {
      element.textContent = "Chunk not found.";
      return;
    }
    for (const chunk of records) appendChunkRecord(element, run, chunk);
    if (kind === "block") {
      const block = run.document.blocks.find((item) => item.block_id === id);
      if (!block) {
        if (!records.length) element.textContent = "Block not found.";
        return;
      }
      const alreadyShown = records.some((chunk) => (chunk.regions || []).some((region) => region.block_id === id));
      if (!alreadyShown) appendViewerBlock(element, run, block);
      return;
    }
    if (kind === "figure") {
      const figure = run.document.figures.find((item) => item.block_id === id);
      if (!figure) {
        if (!records.length) element.textContent = "Figure not found.";
        return;
      }
      const alreadyShown = records.some((chunk) => blocksForChunk(run, chunk).some((item) => item.block_id === id));
      if (!alreadyShown) {
        appendFacts(element, [
          ["Figure", figure.block_id],
          ["Page", figure.page_number],
          ["Caption", figure.caption],
          ["File", figure.filename],
          ["Type", figure.mime_type],
        ]);
        if (figure.data_url) {
          const image = document.createElement("img");
          image.src = figure.data_url;
          image.alt = figure.filename || figure.block_id;
          image.style.maxWidth = "100%";
          image.style.marginTop = "0.5rem";
          element.appendChild(image);
        }
      }
    }
  }

  function renderPages() {
    const run = currentRun();
    const root = document.getElementById("pages");
    root.replaceChildren();
    const ocr = ocrPages(run);
    if (data.pages_omitted) {
      const note = document.createElement("p");
      note.className = "omitted";
      note.textContent = data.pages_omitted_message || "Some pages were omitted from this report.";
      root.appendChild(note);
    }
    for (const pageNumber of data.selected_pages) {
      const rendered = run.rendered_pages[String(pageNumber)] || run.rendered_pages[pageNumber];
      if (!rendered) continue;
      const card = document.createElement("article");
      card.className = "page-card";
      card.id = `page-${pageNumber}`;
      const title = document.createElement("h2");
      const sheet = sheetOnPage(run, pageNumber);
      const sheetMeta = sheet?.metadata || {};
      const sheetName = sheetMeta.cd_sheet_number || sheetMeta.record_label || "";
      const sheetTitle = sheetMeta.cd_sheet_title || "";
      title.textContent = [`Page ${pageNumber}`, sheetName, sheetTitle].filter(Boolean).join(" · ");
      const dims = pageDims(pageNumber, run);
      const size = pageSizeLabel(dims.width, dims.height);
      if (size || ocr.has(Number(pageNumber))) {
        const meta = document.createElement("span");
        meta.className = "page-meta";
        meta.textContent = [size, ocr.has(Number(pageNumber)) ? "OCR" : ""].filter(Boolean).join(" · ");
        title.appendChild(meta);
      }
      card.appendChild(title);
      const surface = document.createElement("div");
      surface.className = "page-surface";
      const image = document.createElement("img");
      image.src = rendered.data_url;
      image.alt = `Page ${pageNumber}`;
      surface.appendChild(image);
      const pageWidth = dims.width;
      const pageHeight = dims.height;

      for (const block of run.document.blocks.filter((item) => item.page_number === pageNumber)) {
        const style = regionStyle(block.bbox, pageWidth, pageHeight);
        if (!style) continue;
        const box = document.createElement("button");
        box.type = "button";
        const typeClass = ["heading", "paragraph", "table", "caption", "image"].includes(block.block_type)
          ? block.block_type
          : "other";
        box.className = `overlay block ${typeClass}`;
        box.dataset.kind = "block";
        box.dataset.id = block.block_id;
        Object.assign(box.style, style);
        const owner = run.document.chunks.find((chunk) => (
          (chunk.block_ids || []).includes(block.block_id)
          || (chunk.regions || []).some((region) => region.block_id === block.block_id)
        ));
        const metadata = owner?.metadata || {};
        box.title = [
          block.block_type,
          block.block_id,
          metadata.record_type,
          metadata.record_label || metadata.cd_detail_title,
        ].filter(Boolean).join(" · ");
        box.addEventListener("click", () => select("block", block.block_id));
        surface.appendChild(box);
      }

      card.appendChild(surface);
      root.appendChild(card);
    }
    watchPages();
  }

  function watchPages() {
    const root = document.getElementById("pages");
    if (!root || typeof IntersectionObserver === "undefined") return;
    if (state.pageObserver) state.pageObserver.disconnect();
    const observer = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((left, right) => right.intersectionRatio - left.intersectionRatio)[0];
      if (!visible) return;
      const pageNumber = Number(visible.target.id.replace("page-", ""));
      if (!pageNumber || pageNumber === state.visiblePage) return;
      state.visiblePage = pageNumber;
      syncPager();
    }, { root, threshold: [0, 0.15, 0.5] });
    root.querySelectorAll(".page-card").forEach((card) => observer.observe(card));
    state.pageObserver = observer;
  }

  function sheetOnPage(run, pageNumber) {
    return run.document.chunks.find((chunk) => {
      const metadata = chunk.metadata || {};
      return metadata.record_type === "sheet"
        && pageNumber >= chunk.page_start
        && pageNumber <= chunk.page_end;
    });
  }

  function pageCaption(run, pageNumber) {
    const sheet = sheetOnPage(run, pageNumber);
    const metadata = sheet?.metadata || {};
    return [metadata.cd_sheet_number || metadata.record_label, metadata.cd_sheet_title]
      .filter(Boolean)
      .join(" · ");
  }

  function syncPager() {
    const pages = data.selected_pages || [];
    const pageNumber = state.visiblePage || pages[0];
    const index = pages.indexOf(pageNumber);
    const field = document.querySelector(".pager-input");
    if (field && document.activeElement !== field) field.value = pageNumber ? String(pageNumber) : "";
    const sheet = document.getElementById("pager-sheet");
    if (sheet) sheet.textContent = pageNumber ? pageCaption(currentRun(), pageNumber) : "";
    const prev = document.querySelector(".pager-step[data-dir='-1']");
    const next = document.querySelector(".pager-step[data-dir='1']");
    if (prev) prev.disabled = index <= 0;
    if (next) next.disabled = index < 0 || index >= pages.length - 1;
  }

  function renderPager() {
    const root = document.getElementById("pager");
    if (!root) return;
    root.replaceChildren();
    const pages = data.selected_pages || [];
    if (!pages.length) return;
    if (!state.visiblePage) state.visiblePage = pages[0];
    const prev = document.createElement("button");
    prev.type = "button";
    prev.className = "pager-step";
    prev.dataset.dir = "-1";
    prev.setAttribute("aria-label", "Previous page");
    prev.textContent = "‹";
    const field = document.createElement("input");
    field.type = "number";
    field.className = "pager-input";
    field.min = String(pages[0]);
    field.max = String(pages[pages.length - 1]);
    field.value = String(state.visiblePage);
    field.setAttribute("aria-label", "Page");
    const of = document.createElement("span");
    of.textContent = `of ${pages[pages.length - 1]}`;
    const next = document.createElement("button");
    next.type = "button";
    next.className = "pager-step";
    next.dataset.dir = "1";
    next.setAttribute("aria-label", "Next page");
    next.textContent = "›";
    const sheet = document.createElement("span");
    sheet.className = "pager-sheet";
    sheet.id = "pager-sheet";
    root.append(prev, field, of, next, sheet);
    const go = (pageNumber) => {
      if (!pages.includes(pageNumber)) {
        field.value = String(state.visiblePage || pages[0]);
        return;
      }
      scrollToPage(pageNumber);
    };
    prev.addEventListener("click", () => {
      const index = pages.indexOf(state.visiblePage || pages[0]);
      if (index > 0) go(pages[index - 1]);
    });
    next.addEventListener("click", () => {
      const index = pages.indexOf(state.visiblePage || pages[0]);
      if (index >= 0 && index < pages.length - 1) go(pages[index + 1]);
    });
    field.addEventListener("change", () => go(Number(field.value)));
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        go(Number(field.value));
      }
    });
    syncPager();
  }

  const ICONS = {
    pages: '<path d="M4 1.5h5.5L13 5v9.5H4z" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M9.5 1.5V5H13" fill="none" stroke="currentColor" stroke-width="1.2"/>',
    blocks: '<rect x="2" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="9" y="2" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="2" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="9" y="9" width="5" height="5" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/>',
    chunks: '<path d="M3 4h10M3 8h10M3 12h7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
    figures: '<rect x="2" y="3" width="12" height="10" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="6" cy="7" r="1.2" fill="currentColor"/><path d="M3.5 11.5 6.5 8.5 8.5 10.5 11 7.5 12.5 11.5" fill="none" stroke="currentColor" stroke-width="1.2"/>',
    tables: '<rect x="2" y="3" width="12" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M2 6.5h12M6.5 6.5V13M10.5 6.5V13" stroke="currentColor" stroke-width="1.2"/>',
    metadata: '<circle cx="6" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8.1 8H14" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>',
    schema: '<circle cx="4" cy="4" r="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="12" cy="5" r="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><circle cx="8" cy="12" r="1.5" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M5.3 4.8 10.6 5.3M5.1 5.3 7.1 10.7M11 6.4 8.8 10.6" stroke="currentColor" stroke-width="1.1"/>',
    issues: '<path d="M8 2.2 14 13.2H2z" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M8 6.2v3.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><circle cx="8" cy="11.1" r="0.7" fill="currentColor"/>',
    compare: '<rect x="2" y="3" width="5" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="9" y="3" width="5" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1.2"/>',
  };

  const VIEWS = [
    { id: "pages", tier: "data", label: "Pages", layout: "viewer", backing: "attachments / viewer_pages", schemaNode: "attachments", schemaNest: "viewer_pages", count: (run) => run.stats.page_count, visible: () => true },
    { id: "blocks", tier: "data", label: "Blocks", layout: "split", backing: "attachments / viewer_blocks", schemaNode: "attachments", schemaNest: "viewer_blocks", count: (run) => run.stats.block_count, visible: () => true },
    { id: "chunks", tier: "data", label: "Chunks", layout: "split", backing: "chunks · chunks.metadata_json", schemaNode: "chunks", schemaNest: "metadata_json", count: (run) => run.stats.chunk_count, visible: () => true },
    { id: "figures", tier: "data", label: "Figures", layout: "split", backing: 'attachments + chunk_attachments (role="figure")', schemaNode: "attachments", count: (run) => run.stats.figure_count, visible: () => true },
    { id: "tables", tier: "data", label: "Tables", layout: "split", isFilter: true, backing: 'viewer_blocks (block_type="table") · filtered view', schemaNode: "attachments", schemaNest: "viewer_blocks", count: (run) => extractTables(run).length, visible: () => true },
    { id: "metadata", tier: "archive", label: "Metadata", layout: "full", backing: "vera_metadata · archive_metadata", schemaNode: "vera_metadata", schemaNest: "archive_metadata", count: (run) => metadataKeyCount(run), visible: () => true },
    { id: "schema", tier: "archive", label: "Schema", layout: "full", backing: "SQLite archive schema (vera-spec v0.2)", count: (run) => ((run.document.schema || {}).model?.nodes || []).length || Object.keys((run.document.schema || {}).tables || {}).length || 6, visible: () => true },
    { id: "issues", tier: "archive", label: "Issues", layout: "full", backing: "Lint diagnostics (vera_lab.lint)", count: (run) => run.issues.length, visible: () => true },
    { id: "compare", tier: "archive", label: "Compare", layout: "full", backing: "Cross-run aggregate stats", count: () => data.runs.length, visible: () => data.runs.length >= 2 },
  ];

  function iconSvg(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "nav-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = ICONS[name] || ICONS.pages;
    return svg;
  }

  function viewById(id) {
    return VIEWS.find((view) => view.id === id) || VIEWS[0];
  }

  function viewCount(view, run) {
    return view.count(run, data);
  }

  function metadataKeyCount(run) {
    const schema = run.document.schema || {};
    return Object.keys(schema.format_keys || {}).length
      + Object.keys(schema.convert_keys || {}).length
      + Object.keys(schema.caller_keys || {}).length
      + (schema.base_chunk_keys || []).length
      + ((schema.pipeline || {}).keys || []).length;
  }

  function blockTypeClass(blockType) {
    return ["heading", "paragraph", "table", "caption", "image"].includes(blockType) ? blockType : "other";
  }

  function splitPipeRow(line) {
    let text = line.trim();
    if (text.startsWith("|")) text = text.slice(1);
    if (text.endsWith("|")) text = text.slice(0, -1);
    return text.split("|").map((cell) => cell.trim());
  }

  function isSeparatorRow(line) {
    const cells = splitPipeRow(line);
    return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
  }

  function findMarkdownTable(text) {
    const lines = String(text || "").split(/\r?\n/);
    for (let index = 0; index < lines.length - 2; index += 1) {
      const header = lines[index].trim();
      const separator = lines[index + 1].trim();
      const dataRow = lines[index + 2].trim();
      if (!header.includes("|") || !dataRow.includes("|") || !isSeparatorRow(separator)) continue;
      const headerCells = splitPipeRow(header);
      if (headerCells.length < 2) continue;
      const rows = [headerCells];
      for (let cursor = index + 2; cursor < lines.length; cursor += 1) {
        const line = lines[cursor].trim();
        if (!line.includes("|")) break;
        const cells = splitPipeRow(line);
        if (cells.length < 2) break;
        rows.push(cells);
      }
      if (rows.length >= 2) return rows;
    }
    return null;
  }

  function extractTables(run) {
    const cached = state.tablesCache.get(run);
    if (cached) return cached;
    const items = [];
    const tableBlockIds = new Set();
    for (const block of run.document.blocks) {
      if (block.block_type !== "table") continue;
      tableBlockIds.add(block.block_id);
      items.push({ origin: "block", block, chunk: null, rows: findMarkdownTable(block.text) });
    }
    for (const chunk of run.document.chunks) {
      const ownsTable = (chunk.block_ids || []).some((id) => tableBlockIds.has(id))
        || (chunk.regions || []).some((region) => tableBlockIds.has(region.block_id));
      if (ownsTable) continue;
      const rows = findMarkdownTable(chunk.text);
      if (!rows) continue;
      items.push({ origin: "markdown", block: null, chunk, rows });
    }
    state.tablesCache.set(run, items);
    return items;
  }

  function viewerVisible(layout) {
    return layout === "viewer" || layout === "split";
  }

  function effectiveLayout() {
    const view = viewById(state.activeView);
    if (view.id === "pages") return state.inspectingSelection || state.pagesOutlineOpen ? "split" : "viewer";
    return view.layout;
  }

  function rememberScroll() {
    const workspace = document.getElementById("workspace");
    const pages = document.getElementById("pages");
    if (!workspace || !pages || !viewerVisible(workspace.dataset.layout)) return;
    state.viewerScrollTop = pages.scrollTop;
  }

  function updateNavActive() {
    document.querySelectorAll(".nav-item").forEach((button) => {
      const active = button.dataset.view === state.activeView;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  }

  function applyLayout() {
    const workspace = document.getElementById("workspace");
    if (!workspace) return;
    const next = effectiveLayout();
    const prev = workspace.dataset.layout || "viewer";
    workspace.dataset.layout = next;
    const outline = document.getElementById("outline-toggle");
    if (outline) {
      outline.hidden = state.activeView !== "pages" || next === "full";
      outline.classList.toggle("active", state.pagesOutlineOpen);
      outline.setAttribute("aria-pressed", state.pagesOutlineOpen ? "true" : "false");
    }
    const layers = document.getElementById("layer-controls");
    if (layers) layers.hidden = next === "full";
    document.body.classList.toggle("solo-tables", Boolean(state.soloTables) && state.activeView === "tables");
    const pending = state.pendingPage;
    state.pendingPage = null;
    if (!viewerVisible(prev) && viewerVisible(next) && !pending) {
      const top = state.viewerScrollTop;
      window.requestAnimationFrame(() => {
        const pages = document.getElementById("pages");
        if (pages) pages.scrollTop = top;
      });
    }
    updateNavActive();
  }

  function setActiveView(viewId) {
    if (viewId === state.activeView) {
      if (state.inspectingSelection) closeSelection(false);
      return;
    }
    state.inspectingSelection = false;
    if (viewId !== "pages") state.pagesOutlineOpen = false;
    rememberScroll();
    state.activeView = viewId;
    applyLayout();
    renderStage();
    highlightSelection();
  }

  function closeSelection(clear) {
    state.inspectingSelection = false;
    if (clear) {
      state.selected = null;
      if (state.activeView === "pages") state.pagesOutlineOpen = false;
    }
    applyLayout();
    renderStage();
    highlightSelection();
  }

  function jumpToSpatialTarget(kind, id, pageNumber) {
    const current = viewById(state.activeView);
    if (current.layout === "full") {
      const next = kind === "chunk" ? "chunks" : kind === "figure" ? "figures" : "blocks";
      rememberScroll();
      state.activeView = next;
      state.pagesOutlineOpen = false;
    }
    if (pageNumber) state.pendingPage = pageNumber;
    select(kind, id);
    if (pageNumber) scrollToPage(pageNumber);
  }

  function jumpFromIssue(issue) {
    const run = currentRun();
    if (issue.subject_id) {
      const block = run.document.blocks.find((item) => item.block_id === issue.subject_id);
      if (block) {
        jumpToSpatialTarget("block", block.block_id, issue.page_number || block.page_number);
        return;
      }
      const chunk = run.document.chunks.find((item) => item.chunk_id === issue.subject_id);
      if (chunk) {
        jumpToSpatialTarget("chunk", chunk.chunk_id, issue.page_number || chunk.page_start);
        return;
      }
      const figure = run.document.figures.find((item) => item.block_id === issue.subject_id);
      if (figure) {
        jumpToSpatialTarget("figure", figure.block_id, issue.page_number || figure.page_number);
        return;
      }
    }
    if (issue.page_number) {
      rememberScroll();
      state.activeView = "pages";
      state.inspectingSelection = false;
      state.pagesOutlineOpen = false;
      state.pendingPage = issue.page_number;
      applyLayout();
      renderStage();
      scrollToPage(issue.page_number);
    }
  }

  function jumpToSchemaNode(tableId, nestId) {
    if (state.activeView !== "schema") state.previousView = state.activeView;
    state.inspectingSelection = false;
    state.pagesOutlineOpen = false;
    rememberScroll();
    state.activeView = "schema";
    applyLayout();
    renderStage();
    const root = document.getElementById("schema-map");
    const table = root?.querySelector(`.map-box[data-schema-node="${cssEscape(tableId)}"]`);
    let target = table;
    if (table) table.open = true;
    if (table && nestId) {
      const nest = table.querySelector(`[data-schema-node="${cssEscape(nestId)}"]`);
      if (nest) {
        nest.open = true;
        target = nest;
      }
    }
    if (!target) return;
    const hood = target.closest(".storage-hood");
    if (hood) hood.open = true;
    target.classList.add("schema-highlight");
    target.scrollIntoView({ block: "nearest" });
    window.setTimeout(() => target.classList.remove("schema-highlight"), 1600);
  }

  function renderNav() {
    const root = document.getElementById("nav-items");
    if (!root) return;
    root.replaceChildren();
    const run = currentRun();
    for (const tier of ["data", "archive"]) {
      const views = VIEWS.filter((view) => view.tier === tier && view.visible());
      if (!views.length) continue;
      if (tier === "archive") {
        const divider = document.createElement("span");
        divider.className = "nav-divider";
        divider.setAttribute("aria-hidden", "true");
        root.append(divider);
      }
      const group = document.createElement("div");
      group.className = "nav-group";
      for (const view of views) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "nav-item";
        if (view.isFilter) button.classList.add("is-filter");
        button.dataset.view = view.id;
        const count = viewCount(view, run);
        if (!count) button.classList.add("is-empty");
        const label = document.createElement("span");
        label.className = "nav-label";
        label.textContent = view.label;
        const badge = document.createElement("span");
        badge.className = "nav-badge";
        if (view.id === "issues") {
          if (run.issues.some((issue) => issue.severity === "error")) badge.classList.add("error");
          else if (run.issues.length) badge.classList.add("warn");
        }
        badge.textContent = String(count);
        button.append(iconSvg(view.id), label, badge);
        button.addEventListener("click", () => setActiveView(view.id));
        group.append(button);
      }
      root.append(group);
    }
    updateNavActive();
  }

  function renderViewHeader(container, view, run) {
    if (!container) return;
    container.replaceChildren();
    container.className = "view-header";
    const heading = document.createElement("div");
    heading.className = "view-heading";
    const line = document.createElement("div");
    line.className = "view-title-line";
    const title = document.createElement("h2");
    title.textContent = view.label;
    const count = document.createElement("span");
    count.className = "view-count";
    count.textContent = String(viewCount(view, run));
    line.append(title, count);
    const subtitle = document.createElement("div");
    subtitle.className = "view-subtitle";
    subtitle.append(document.createTextNode(view.backing));
    if (view.isFilter) {
      const pill = document.createElement("span");
      pill.className = "filter-pill";
      pill.textContent = "filtered view";
      subtitle.append(pill);
    }
    heading.append(line, subtitle);
    const actions = document.createElement("div");
    actions.className = "view-actions";
    if (view.id === "schema" && state.previousView) {
      const back = document.createElement("button");
      back.type = "button";
      back.className = "text-btn";
      back.textContent = `← ${viewById(state.previousView).label}`;
      back.addEventListener("click", () => {
        const target = state.previousView;
        state.previousView = null;
        setActiveView(target);
      });
      actions.append(back);
    }
    if (view.schemaNode) {
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "schema-jump-btn";
      jump.textContent = "View in Schema →";
      jump.addEventListener("click", () => jumpToSchemaNode(view.schemaNode, view.schemaNest));
      actions.append(jump);
    }
    container.append(heading, actions);
  }

  function selectionSchemaTarget() {
    const kind = state.selected?.kind;
    if (kind === "chunk") return { node: "chunks", nest: "metadata_json" };
    if (kind === "block" || kind === "figure") return { node: "attachments", nest: "viewer_blocks" };
    return null;
  }

  function selectionTitle() {
    const selected = state.selected;
    if (!selected) return "Selection";
    const run = currentRun();
    if (selected.kind === "block") {
      const block = run.document.blocks.find((item) => item.block_id === selected.id);
      return block ? `${block.block_type} · ${block.block_id}` : selected.id;
    }
    if (selected.kind === "figure") {
      const figure = run.document.figures.find((item) => item.block_id === selected.id);
      return figure?.caption || figure?.filename || selected.id;
    }
    return selected.id;
  }

  function renderSelectionBar(container) {
    container.replaceChildren();
    container.className = "selection-bar";
    const title = document.createElement("h2");
    title.textContent = selectionTitle();
    const actions = document.createElement("div");
    actions.className = "selection-actions";
    const back = document.createElement("button");
    back.type = "button";
    back.className = "text-btn";
    const view = viewById(state.activeView);
    back.textContent = state.activeView === "pages" && !state.pagesOutlineOpen ? "Close" : `← ${view.label}`;
    back.addEventListener("click", () => closeSelection(false));
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "text-btn";
    clear.textContent = "Clear";
    clear.addEventListener("click", () => closeSelection(true));
    actions.append(back, clear);
    const target = selectionSchemaTarget();
    if (target) {
      const jump = document.createElement("button");
      jump.type = "button";
      jump.className = "schema-jump-btn";
      jump.textContent = "View in Schema →";
      jump.addEventListener("click", () => jumpToSchemaNode(target.node, target.nest));
      actions.append(jump);
    }
    container.append(title, actions);
  }

  function searchInput(placeholder, value, onInput) {
    const input = document.createElement("input");
    input.className = "index-filter";
    input.type = "search";
    input.placeholder = placeholder;
    input.value = value;
    input.addEventListener("input", () => onInput(input.value));
    return input;
  }

  function hideEmptyGroups(root) {
    root.querySelectorAll(".index-group").forEach((group) => {
      const cards = [...group.querySelectorAll(".record-card, .figure-card, .table-card")];
      group.hidden = cards.length > 0 && cards.every((card) => card.hidden);
    });
  }

  function filterRecords(root, query) {
    const needle = query.trim().toLowerCase();
    root.querySelectorAll(".record-card, .figure-card, .table-card").forEach((card) => {
      const queryMatch = !needle || (card.dataset.search || "").includes(needle);
      const typeMatch = !card.dataset.type || state.blockTypeFilter === "all" || card.dataset.type === state.blockTypeFilter;
      card.hidden = !queryMatch || !typeMatch;
    });
    hideEmptyGroups(root);
  }

  function renderPagesOutline(root, run) {
    const ocr = ocrPages(run);
    if (!data.selected_pages.length) {
      const empty = document.createElement("p");
      empty.className = "empty-view";
      empty.textContent = "No pages were rasterized for this report.";
      root.append(empty);
      return;
    }
    const list = document.createElement("div");
    list.className = "list";
    for (const pageNumber of data.selected_pages) {
      const dims = pageDims(pageNumber, run);
      const blocks = run.document.blocks.filter((block) => block.page_number === pageNumber).length;
      const chunks = run.document.chunks.filter((chunk) => pageNumber >= chunk.page_start && pageNumber <= chunk.page_end).length;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "record-card";
      const title = document.createElement("div");
      title.textContent = [`Page ${pageNumber}`, pageCaption(run, pageNumber)].filter(Boolean).join(" · ");
      const meta = document.createElement("div");
      meta.className = "meta-line";
      meta.textContent = [
        pageSizeLabel(dims.width, dims.height),
        ocr.has(Number(pageNumber)) ? "OCR" : "",
        `${blocks} blocks`,
        `${chunks} chunks`,
      ].filter(Boolean).join(" · ");
      button.append(title, meta);
      button.addEventListener("click", () => scrollToPage(pageNumber));
      list.append(button);
    }
    root.append(list);
  }

  function renderBlocksView(root, run) {
    const counts = { all: run.document.blocks.length };
    for (const block of run.document.blocks) {
      const type = blockTypeClass(block.block_type);
      counts[type] = (counts[type] || 0) + 1;
    }
    const chips = document.createElement("div");
    chips.className = "chip-row";
    for (const type of ["all", "paragraph", "heading", "table", "caption", "image", "other"]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `chip-btn${state.blockTypeFilter === type ? " active" : ""}`;
      button.textContent = `${type} ${counts[type] || 0}`;
      button.addEventListener("click", () => {
        state.blockTypeFilter = type;
        root.replaceChildren();
        renderBlocksView(root, run);
      });
      chips.append(button);
    }
    const list = document.createElement("div");
    list.className = "list";
    const byPage = new Map();
    for (const block of run.document.blocks) {
      if (!byPage.has(block.page_number)) byPage.set(block.page_number, []);
      byPage.get(block.page_number).push(block);
    }
    for (const [pageNumber, blocks] of byPage) {
      const group = document.createElement("section");
      group.className = "index-group";
      const label = document.createElement("h4");
      label.className = "index-label";
      label.textContent = `Page ${pageNumber}`;
      group.append(label);
      for (const block of blocks) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "record-card";
        button.dataset.kind = "block";
        button.dataset.id = block.block_id;
        button.dataset.type = blockTypeClass(block.block_type);
        button.dataset.search = [block.block_id, block.block_type, block.text].filter(Boolean).join(" ").toLowerCase();
        const title = document.createElement("div");
        title.textContent = `${block.block_type} · ${block.block_id}`;
        const meta = document.createElement("div");
        meta.className = "meta-line";
        meta.textContent = (block.text || "").replace(/\s+/g, " ").slice(0, 90);
        button.append(title, meta);
        if (!block.bbox) {
          const missing = document.createElement("div");
          missing.className = "no-bbox";
          missing.textContent = "no bbox";
          button.append(missing);
        }
        button.addEventListener("click", () => jumpToSpatialTarget("block", block.block_id, block.page_number));
        group.append(button);
      }
      list.append(group);
    }
    root.append(
      chips,
      searchInput("Filter blocks", state.blockQuery, (value) => {
        state.blockQuery = value;
        filterRecords(root, value);
      }),
      list,
    );
    filterRecords(root, state.blockQuery);
  }

  function chunkSearchText(chunk) {
    const metadata = chunk.metadata || {};
    return [
      chunk.chunk_id,
      metadata.record_type,
      metadata.record_label,
      metadata.cd_detail_title,
      metadata.cd_sheet_number,
      metadata.cd_sheet_title,
      metadata.cd_description,
    ].filter(Boolean).join(" ").toLowerCase();
  }

  function renderChunksView(root, run) {
    const groups = new Map();
    for (const chunk of run.document.chunks) {
      const recordType = chunk.metadata?.record_type || "chunk";
      if (!groups.has(recordType)) groups.set(recordType, []);
      groups.get(recordType).push(chunk);
    }
    const ordered = [...groups.entries()].sort((left, right) => right[1].length - left[1].length);
    const list = document.createElement("div");
    for (const [recordType, chunks] of ordered) {
      const group = document.createElement("section");
      group.className = "index-group";
      const summary = document.createElement("h4");
      summary.className = "index-label";
      summary.textContent = recordType;
      const count = document.createElement("span");
      count.textContent = String(chunks.length);
      summary.appendChild(count);
      group.appendChild(summary);
      for (const chunk of chunks) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "record-card";
        button.dataset.kind = "chunk";
        button.dataset.id = chunk.chunk_id;
        button.dataset.search = chunkSearchText(chunk);
        const metadata = chunk.metadata || {};
        const title = document.createElement("div");
        title.textContent = [
          metadata.cd_sheet_number,
          metadata.record_label || metadata.cd_detail_title || chunk.chunk_id,
        ].filter(Boolean).join(" · ");
        const meta = document.createElement("div");
        meta.className = "meta-line";
        const pages = chunk.page_start === chunk.page_end
          ? `p. ${chunk.page_start}`
          : `p. ${chunk.page_start}–${chunk.page_end}`;
        meta.textContent = `${pages} · ${chunk.token_count} tokens`;
        button.append(title, meta);
        button.addEventListener("click", () => jumpToSpatialTarget("chunk", chunk.chunk_id, chunk.page_start));
        group.appendChild(button);
      }
      list.appendChild(group);
    }
    root.append(
      searchInput("Filter records", state.chunkQuery, (value) => {
        state.chunkQuery = value;
        filterRecords(root, value);
      }),
      list,
    );
    filterRecords(root, state.chunkQuery);
  }

  function renderFiguresView(root, run) {
    if (!run.document.figures.length) {
      const empty = document.createElement("p");
      empty.className = "empty-view";
      empty.textContent = "This archive has no stored figures.";
      root.append(empty);
      return;
    }
    const grid = document.createElement("div");
    grid.className = "figure-grid";
    for (const figure of run.document.figures) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "figure-card";
      card.dataset.kind = "figure";
      card.dataset.id = figure.block_id;
      card.dataset.search = [figure.block_id, figure.caption, figure.filename, figure.mime_type].filter(Boolean).join(" ").toLowerCase();
      const title = document.createElement("div");
      title.textContent = figure.caption || figure.filename || figure.block_id;
      const meta = document.createElement("div");
      meta.className = "meta-line";
      meta.textContent = [`p. ${figure.page_number}`, figure.mime_type].filter(Boolean).join(" · ");
      card.append(title, meta);
      if (figure.data_url) {
        const image = document.createElement("img");
        image.src = figure.data_url;
        image.alt = figure.filename || figure.block_id;
        card.append(image);
      }
      card.addEventListener("click", () => jumpToSpatialTarget("figure", figure.block_id, figure.page_number));
      grid.append(card);
    }
    root.append(
      searchInput("Filter figures", state.figureQuery, (value) => {
        state.figureQuery = value;
        filterRecords(root, value);
      }),
      grid,
    );
    filterRecords(root, state.figureQuery);
  }

  function renderTablePreview(parent, rows, fallback) {
    if (!rows) {
      const pre = document.createElement("pre");
      pre.className = "body";
      pre.textContent = fallback || "";
      parent.append(pre);
      return;
    }
    const table = document.createElement("table");
    table.className = "md-preview";
    const head = document.createElement("tr");
    for (const cell of rows[0]) {
      const th = document.createElement("th");
      th.textContent = cell;
      head.append(th);
    }
    table.append(head);
    for (const row of rows.slice(1, 5)) {
      const tr = document.createElement("tr");
      for (const cell of row) {
        const td = document.createElement("td");
        td.textContent = cell;
        tr.append(td);
      }
      table.append(tr);
    }
    parent.append(table);
  }

  function renderTablesView(root, run) {
    const items = extractTables(run);
    const callout = document.createElement("p");
    callout.className = "callout";
    callout.textContent = "Filtered from viewer_blocks (block_type=\"table\") and markdown tables in chunks.text — not a separate SQLite table.";
    const solo = document.createElement("button");
    solo.type = "button";
    solo.className = `chip-btn${state.soloTables ? " active" : ""}`;
    solo.textContent = "Solo table overlays";
    solo.addEventListener("click", () => {
      state.soloTables = !state.soloTables;
      document.body.classList.toggle("solo-tables", state.soloTables && state.activeView === "tables");
      solo.classList.toggle("active", state.soloTables);
    });
    root.append(callout, solo);
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "empty-view";
      empty.textContent = "No table blocks or markdown tables were extracted.";
      root.append(empty);
      return;
    }
    const list = document.createElement("div");
    list.className = "list";
    for (const item of items) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "table-card";
      const block = item.block;
      const chunk = item.chunk;
      const pageNumber = block ? block.page_number : chunk.page_start;
      const id = block ? block.block_id : chunk.chunk_id;
      const kind = block ? "block" : "chunk";
      card.dataset.kind = kind;
      card.dataset.id = id;
      card.dataset.search = [id, block?.text, chunk?.text, item.origin].filter(Boolean).join(" ").toLowerCase();
      const title = document.createElement("div");
      title.textContent = block ? `Table · ${block.block_id}` : `Markdown table · ${chunk.chunk_id}`;
      const meta = document.createElement("div");
      meta.className = "meta-line";
      meta.textContent = `p. ${pageNumber} · ${item.origin === "block" ? "viewer_blocks" : "chunks.text markdown"}`;
      card.append(title, meta);
      renderTablePreview(card, item.rows, block?.text || chunk?.text);
      card.addEventListener("click", () => jumpToSpatialTarget(kind, id, pageNumber));
      list.append(card);
    }
    root.append(list);
  }

  function renderInspector() {
    const header = document.getElementById("inspector-header");
    const body = document.getElementById("inspector-body");
    const detail = document.getElementById("selection-detail");
    const view = viewById(state.activeView);
    const run = currentRun();
    if (state.inspectingSelection && state.selected) {
      renderSelectionBar(header);
      body.hidden = true;
      detail.hidden = false;
      renderDetail(detail);
      return;
    }
    renderViewHeader(header, view, run);
    detail.hidden = true;
    detail.replaceChildren();
    body.hidden = false;
    body.replaceChildren();
    if (view.id === "pages") renderPagesOutline(body, run);
    else if (view.id === "blocks") renderBlocksView(body, run);
    else if (view.id === "chunks") renderChunksView(body, run);
    else if (view.id === "figures") renderFiguresView(body, run);
    else if (view.id === "tables") renderTablesView(body, run);
  }

  function renderFull() {
    const view = viewById(state.activeView);
    const run = currentRun();
    renderViewHeader(document.getElementById("full-header"), view, run);
    document.querySelectorAll("[data-full]").forEach((panel) => {
      panel.hidden = panel.dataset.full !== view.id;
    });
    if (view.id === "metadata") {
      renderArchive();
      renderStats();
      renderMetadataStats();
    } else if (view.id === "schema") renderMap();
    else if (view.id === "issues") renderIssues();
    else if (view.id === "compare") renderCompare();
  }

  function renderStage() {
    if (effectiveLayout() === "full") renderFull();
    else if (effectiveLayout() === "split") renderInspector();
  }

  function renderIssues() {
    const run = currentRun();
    const filters = document.getElementById("issue-filters");
    const root = document.getElementById("issues");
    if (!root || !filters) return;
    filters.replaceChildren();
    const chips = document.createElement("div");
    chips.className = "chip-row issue-tools";
    for (const [id, label] of [["all", "All"], ["error", "Errors"], ["warning", "Warnings"]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `chip-btn${state.issueSeverityFilter === id ? " active" : ""}`;
      button.textContent = label;
      button.addEventListener("click", () => {
        state.issueSeverityFilter = id;
        renderIssues();
      });
      chips.append(button);
    }
    filters.append(chips);
    root.replaceChildren();
    const issues = run.issues.filter((issue) => (
      state.issueSeverityFilter === "all" || issue.severity === state.issueSeverityFilter
    ));
    if (!run.issues.length) {
      const empty = document.createElement("p");
      empty.className = "empty-view";
      empty.textContent = "No layout issues detected.";
      root.append(empty);
      return;
    }
    if (!issues.length) {
      const empty = document.createElement("p");
      empty.className = "empty-view";
      empty.textContent = "No issues match this filter.";
      root.append(empty);
      return;
    }
    for (const issue of issues) {
      const row = document.createElement("div");
      row.className = `issue ${issue.severity}`;
      const text = document.createElement("div");
      text.textContent = `[${issue.code}] ${issue.message}`;
      row.append(text);
      if (issue.subject_id || issue.page_number) {
        const jump = document.createElement("button");
        jump.type = "button";
        jump.className = "text-btn";
        jump.textContent = "Show on page";
        jump.addEventListener("click", () => jumpFromIssue(issue));
        row.append(jump);
      }
      root.append(row);
    }
  }

  function renderStats() {
    const run = currentRun();
    const root = document.getElementById("counts");
    if (!root) return;
    const stats = run.stats;
    root.replaceChildren();
    root.textContent = [
      `${stats.page_count} pages`,
      `${stats.block_count} blocks`,
      `${stats.chunk_count} chunks`,
      `${stats.figure_count} figures`,
    ].join(" · ");
  }

  function renderMetadataStats() {
    const root = document.getElementById("metadata-stats");
    if (!root) return;
    const stats = currentRun().stats;
    root.replaceChildren();
    const entries = Object.entries(stats.blocks_by_type || {});
    if (entries.length) {
      const total = entries.reduce((sum, [, count]) => sum + count, 0) || 1;
      const bar = document.createElement("div");
      bar.className = "type-bar";
      const legend = document.createElement("div");
      legend.className = "legend";
      for (const [type, count] of entries) {
        const known = ["heading", "paragraph", "table", "caption", "image"].includes(type);
        const color = known ? `var(--${type})` : "var(--muted)";
        const span = document.createElement("span");
        span.style.width = `${(count / total) * 100}%`;
        span.style.background = color;
        bar.append(span);
        const item = document.createElement("span");
        const swatchMark = document.createElement("i");
        swatchMark.style.background = color;
        item.append(swatchMark, document.createTextNode(`${type} ${count}`));
        legend.append(item);
      }
      root.append(bar, legend);
    }
    const histogram = (stats.token_count && stats.token_count.histogram) || [];
    if (!histogram.length) return;
    const max = Math.max(...histogram.map((bucket) => bucket.count));
    const plot = document.createElement("div");
    plot.className = "histogram";
    for (const bucket of histogram) {
      const bar = document.createElement("div");
      bar.className = "bar";
      bar.style.height = `${max ? (bucket.count / max) * 100 : 0}%`;
      bar.title = `${bucket.start}–${bucket.end}: ${bucket.count}`;
      plot.append(bar);
    }
    root.append(plot);
  }

  function swatch(origin) {
    const mark = document.createElement("i");
    mark.className = keyClass(origin);
    return mark;
  }

  function pipelineKeyValue(item) {
    const parts = [String(item.chunks)];
    if (item.values) {
      parts.push(Object.entries(item.values).map(([name, count]) => `${name} ${count}`).join(", "));
    } else if (item.record_types && item.record_types.length) {
      parts.push(item.record_types.join(", "));
    }
    return parts.join(" · ");
  }

  function mapDisclosure(className, title, titleClass, nodeId, { open = false, count = null } = {}) {
    const box = document.createElement("details");
    box.className = className;
    if (nodeId) box.dataset.schemaNode = nodeId;
    if (open) box.open = true;
    const summary = document.createElement("summary");
    summary.className = titleClass;
    summary.append(document.createTextNode(title));
    if (count !== null && count !== undefined) {
      const badge = document.createElement("span");
      badge.className = "map-count";
      badge.textContent = String(count);
      summary.append(badge);
    }
    box.appendChild(summary);
    return box;
  }

  function mapEdge(label) {
    const edge = document.createElement("p");
    edge.className = "map-edge";
    edge.textContent = label;
    return edge;
  }

  function nodeCount(node, run) {
    if (node.count !== undefined && node.count !== null) return node.count;
    if (node.count_key && run && run.stats && run.stats[node.count_key] != null) {
      return run.stats[node.count_key];
    }
    return null;
  }

  function locationSummary(field) {
    const location = isPlainObject(field.location) ? field.location : null;
    if (!location) return "";
    const parts = [];
    if (location.page_number != null) parts.push("p. " + location.page_number);
    if (location.bbox != null) parts.push("bbox " + formatValue("bbox", location.bbox));
    if (location.page_width != null && location.page_height != null) {
      parts.push(String(location.page_width) + " × " + String(location.page_height));
    }
    if (location.block_id) parts.push(String(location.block_id));
    return parts.join(" · ");
  }

  function appendLocation(parent, field) {
    const text = locationSummary(field);
    if (!text) return;
    const line = document.createElement("span");
    line.className = "field-location";
    line.textContent = text;
    parent.append(line);
  }

  function renderFieldList(parent, fields) {
    if (!fields || !fields.length) return;
    const list = document.createElement("ul");
    list.className = "map-cols";
    for (const field of fields) {
      const item = document.createElement("li");
      item.className = keyClass(field.origin);
      const name = document.createElement("span");
      name.className = "field-name";
      name.textContent = field.name;
      item.append(name);
      if (field.type) {
        const type = document.createElement("span");
        type.className = "field-type";
        type.textContent = field.type;
        item.append(type);
      }
      if (typeof field.embed === "boolean") {
        item.append(embedBadge(field.embed));
      }
      appendLocation(item, field);
      list.appendChild(item);
    }
    parent.appendChild(list);
  }

  function renderMetadataMapCards(parent, items) {
    const grid = document.createElement("div");
    grid.className = "mm-cards";
    for (const item of items) {
      if (!isPlainObject(item) || !item.name) continue;
      const card = document.createElement("div");
      card.className = "mm-card";
      const head = document.createElement("div");
      head.className = "mm-card-head";
      const title = document.createElement("strong");
      title.className = "mm-card-title";
      title.textContent = String(item.title || item.name);
      head.append(title);
      const kind = item.kind || item.type;
      if (kind) {
        const kindSpan = document.createElement("span");
        kindSpan.className = "field-type";
        kindSpan.textContent = String(kind);
        head.append(kindSpan);
      }
      if (item.scope) {
        const scopeSpan = document.createElement("span");
        scopeSpan.className = "mm-card-scope";
        scopeSpan.textContent = String(item.scope);
        head.append(scopeSpan);
      }
      head.append(embedBadge(item.embed === true));
      card.append(head);
      if (item.title && item.title !== item.name) {
        const keyName = document.createElement("div");
        keyName.className = "mm-card-key";
        keyName.textContent = String(item.name);
        card.append(keyName);
      }
      if (item.hint) {
        const hint = document.createElement("p");
        hint.className = "mm-card-hint";
        hint.textContent = String(item.hint);
        card.append(hint);
      }
      const located = locationSummary(item);
      if (located) {
        const line = document.createElement("p");
        line.className = "field-location";
        line.textContent = located;
        card.append(line);
      }
      if (Array.isArray(item.values) && item.values.length) {
        const values = document.createElement("div");
        values.className = "mm-card-values";
        for (const entry of item.values) {
          const pill = document.createElement("span");
          pill.className = "mm-value-pill";
          pill.textContent = String(entry);
          values.append(pill);
        }
        card.append(values);
      }
      grid.append(card);
    }
    parent.appendChild(grid);
  }

  function renderMetadataTable(parent, fields, items) {
    const columns = (fields || []).map((field) => field.name);
    if (!columns.length) return;
    const originByName = new Map((fields || []).map((field) => [field.name, field.origin]));
    const scroll = document.createElement("div");
    scroll.className = "value-scroll map-table-wrap";
    const table = document.createElement("table");
    const headRow = document.createElement("tr");
    for (const name of columns) {
      const cell = document.createElement("th");
      cell.className = keyClass(originByName.get(name) || "default");
      keyText(cell, name);
      headRow.appendChild(cell);
    }
    const thead = document.createElement("thead");
    thead.appendChild(headRow);
    const tbody = document.createElement("tbody");
    for (const item of items) {
      const row = document.createElement("tr");
      for (const name of columns) {
        const cell = document.createElement("td");
        const itemValue = isPlainObject(item) ? item[name] : "";
        cell.textContent = itemValue == null ? "" : formatValue(name, itemValue);
        row.appendChild(cell);
      }
      tbody.appendChild(row);
    }
    table.append(thead, tbody);
    scroll.appendChild(table);
    parent.appendChild(scroll);
  }

  function renderMetadataFacts(parent, fields, { pipeline = false } = {}) {
    if (!fields || !fields.length) return;
    const inlineFields = [];
    const listFields = [];
    for (const field of fields) {
      if (!pipeline && field.present !== false && isLongList(field.value)) {
        listFields.push(field);
      } else {
        inlineFields.push(field);
      }
    }
    if (inlineFields.length) {
      const list = document.createElement("dl");
      list.className = "facts map-facts";
      for (const field of inlineFields) {
        const term = document.createElement("dt");
        term.className = keyClass(field.origin);
        keyText(term, field.name);
        if (field.type) {
          const type = document.createElement("span");
          type.className = "field-type";
          type.textContent = field.type;
          term.append(type);
        }
        if (typeof field.embed === "boolean") {
          term.append(embedBadge(field.embed));
        }
        const definition = document.createElement("dd");
        if (pipeline) {
          definition.textContent = pipelineKeyValue(field);
        } else if (field.present === false) {
          definition.className = "value-absent";
          definition.textContent = "—";
          definition.title = "Not stored in this run";
        } else {
          definition.textContent = formatValue(field.name, field.value);
        }
        appendLocation(definition, field);
        list.append(term, definition);
      }
      parent.appendChild(list);
    }
    for (const field of listFields) {
      appendStructured(parent, field.name, field.value, field.origin);
    }
  }

  function renderModelNode(node, mode, run, nested) {
    const className = nested
      ? (node.origin === "pipeline" ? "map-nest pipeline" : "map-nest")
      : "map-box";
    const titleClass = nested ? keyClass(node.origin) : "map-title";
    const count = mode === "metadata" && node.cardinality === "many"
      ? nodeCount(node, run)
      : null;
    const box = mapDisclosure(className, node.name, titleClass, node.id, {
      open: mode === "metadata",
      count,
    });

    const fields = node.fields || [];
    if (mode === "schema") {
      renderFieldList(box, fields);
    } else if (node.card_kind === "user_manifest_fields" && Array.isArray(node.items)) {
      renderMetadataMapCards(box, node.items);
    } else if (node.kind === "array" && Array.isArray(node.items)) {
      renderMetadataTable(box, fields, node.items);
    } else if (node.kind === "pipeline") {
      renderMetadataFacts(box, fields, { pipeline: true });
    } else if (node.cardinality === "single") {
      renderMetadataFacts(box, fields);
    } else {
      renderFieldList(box, fields);
    }

    for (const child of node.children || []) {
      box.appendChild(renderModelNode(child, mode, run, true));
    }
    if (node.note) {
      const note = document.createElement("p");
      note.className = "map-note";
      note.textContent = node.note;
      box.appendChild(note);
    }
    return box;
  }

  function renderModelMap(nodes, edges, mode, run) {
    const map = document.createElement("figure");
    map.className = mode === "metadata" ? "schema-map metadata-view" : "schema-map";
    for (const node of nodes) {
      map.appendChild(renderModelNode(node, mode, run, false));
      for (const edge of edges) {
        if (edge.after === node.id) map.appendChild(mapEdge(edge.label));
      }
    }
    return map;
  }

  function renderSection(section, mode, run) {
    const body = document.createElement("div");
    body.className = "model-section-body";
    if (section.subtitle) {
      const subtitle = document.createElement("p");
      subtitle.className = "model-section-subtitle";
      subtitle.textContent = section.subtitle;
      body.appendChild(subtitle);
    }
    body.appendChild(renderModelMap(section.nodes || [], section.edges || [], mode, run));
    if (section.collapsed_by_default) {
      const hood = document.createElement("details");
      hood.className = "storage-hood";
      const summary = document.createElement("summary");
      summary.className = "model-section-head";
      summary.textContent = section.title;
      hood.append(summary, body);
      return hood;
    }
    const block = document.createElement("section");
    block.className = "model-section";
    block.dataset.section = section.id;
    const heading = document.createElement("h3");
    heading.className = "model-section-head";
    heading.textContent = section.title;
    block.append(heading, body);
    return block;
  }

  function renderModel(parent, model, mode, run) {
    const sections = model && model.sections;
    if (sections && sections.length) {
      for (const section of sections) parent.appendChild(renderSection(section, mode, run));
      return;
    }
    const nodes = (model && model.nodes) || [];
    const edges = (model && model.edges) || [];
    parent.appendChild(renderModelMap(nodes, edges, mode, run));
  }

  function renderModelView(rootId, mode) {
    const root = document.getElementById(rootId);
    if (!root) return;
    root.replaceChildren();
    const run = currentRun();
    const schema = run.document.schema || {};
    const legend = document.createElement("p");
    legend.className = "key-legend";
    legend.append(swatch("default"), document.createTextNode(" default "), swatch("pipeline"), document.createTextNode(" pipeline"));
    root.appendChild(legend);
    if (schema.model) renderModel(root, schema.model, mode, run);
  }

  function renderArchive() {
    renderModelView("archive", "metadata");
  }

  function compareValue(run, key) {
    if (key === "issues") return run.issues.length;
    if (key === "table_count") {
      const stats = run.stats || {};
      if (stats.table_block_count != null) return stats.table_block_count;
      return (stats.blocks_by_type || {}).table || 0;
    }
    if (key === "blocks_by_type") {
      return Object.entries(run.stats.blocks_by_type || {}).map(([name, count]) => `${name} ${count}`).join(", ");
    }
    return run.stats[key];
  }

  function renderCompare() {
    const root = document.getElementById("compare");
    if (!root) return;
    root.replaceChildren();
    if (data.runs.length < 2) return;
    const keys = ["page_count", "block_count", "chunk_count", "figure_count", "table_count", "blocks_by_type", "issues"];
    const table = document.createElement("table");
    table.className = "compare-table";
    const head = document.createElement("tr");
    const metric = document.createElement("th");
    metric.textContent = "Metric";
    head.append(metric);
    for (const run of data.runs) {
      const cell = document.createElement("th");
      cell.textContent = run.label;
      head.append(cell);
    }
    const thead = document.createElement("thead");
    thead.append(head);
    const tbody = document.createElement("tbody");
    for (const key of keys) {
      const row = document.createElement("tr");
      const label = document.createElement("td");
      label.textContent = key;
      row.append(label);
      for (const run of data.runs) {
        const cell = document.createElement("td");
        cell.textContent = String(compareValue(run, key) ?? "");
        row.append(cell);
      }
      tbody.append(row);
    }
    table.append(thead, tbody);
    root.append(table);
  }

  function renderHeader() {
    const run = currentRun();
    const archive = run.document.archive || {};
    const name = archive.source_file_name || archive.title || run.label;
    document.getElementById("title").textContent = name;
    const model = archive.default_embedding_model || archive.embedding_model || "";
    document.getElementById("subtitle").textContent = [
      run.document.source_path,
      [run.document.parser_name, run.document.parser_version].filter(Boolean).join(" "),
      model,
    ].filter(Boolean).join(" · ");
    const switcher = document.getElementById("parser-switch");
    if (!switcher) return;
    switcher.replaceChildren();
    if (data.runs.length < 2) return;
    data.runs.forEach((item, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.label;
      if (index === state.runIndex) button.classList.add("active");
      button.addEventListener("click", () => {
        state.runIndex = index;
        state.selected = null;
        state.inspectingSelection = false;
        state.visiblePage = null;
        state.viewerScrollTop = 0;
        renderAll();
      });
      switcher.appendChild(button);
    });
  }

  function renderMap() {
    renderModelView("schema-map", "schema");
  }

  function renderAll() {
    renderHeader();
    renderNav();
    renderPager();
    renderPages();
    applyLayout();
    renderStage();
    highlightSelection();
  }

  const outlineToggle = document.getElementById("outline-toggle");
  if (outlineToggle) {
    outlineToggle.addEventListener("click", () => {
      state.pagesOutlineOpen = !state.pagesOutlineOpen;
      if (state.pagesOutlineOpen) state.inspectingSelection = false;
      if (state.activeView !== "pages") state.activeView = "pages";
      applyLayout();
      renderStage();
      highlightSelection();
    });
  }
  document.getElementById("metadata-expand")?.addEventListener("click", () => {
    document.querySelectorAll("#archive details").forEach((node) => { node.open = true; });
  });
  document.getElementById("metadata-collapse")?.addEventListener("click", () => {
    document.querySelectorAll("#archive details").forEach((node) => { node.open = false; });
  });
  document.getElementById("schema-expand")?.addEventListener("click", () => {
    document.querySelectorAll("#schema-map details").forEach((node) => { node.open = true; });
  });
  document.getElementById("schema-collapse")?.addEventListener("click", () => {
    document.querySelectorAll("#schema-map details").forEach((node) => { node.open = false; });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.inspectingSelection) closeSelection(false);
  });

  document.querySelectorAll("[data-layer]").forEach((input) => {
    input.addEventListener("change", () => {
      const layer = input.getAttribute("data-layer");
      body.classList.toggle(`show-${layer}`, input.checked);
    });
  });

  renderAll();
})();
