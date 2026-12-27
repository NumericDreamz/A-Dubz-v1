(function () {
  "use strict";

  console.log("[A-Dubz Backlog] build 2026-12-18_04 loaded");

  window.PortalWidgets = window.PortalWidgets || {};

  const STATUS_KEY = "backlog_status_map_v1";
  const SCOPE_KEY  = "adubz_backlog_scope_v1";

  const STATUS_ORDER = [
    { key: "awaiting_parts", label: "Attention Required" },
    { key: "in_progress",    label: "In Progress" },
    { key: "on_order",       label: "On Order" },
    { key: "contractor",     label: "Contractor" },
    { key: "scheduled",      label: "Kitted" },
    { key: "complete",       label: "Complete" },
    { key: "hold",           label: "HOLD" }
  ];

  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function normalizeText(raw) {
    return String(raw || "").trim().replace(/\s+/g, " ");
  }

  function safeLoad(key) {
    const store = (window.PortalApp && window.PortalApp.Storage) ? window.PortalApp.Storage : null;
    if (store && typeof store.load === "function") {
      const v = store.load(key);
      return (v && typeof v === "object") ? v : {};
    }
    try {
      const raw = localStorage.getItem(key);
      const obj = raw ? JSON.parse(raw) : {};
      return (obj && typeof obj === "object") ? obj : {};
    } catch {
      return {};
    }
  }

  function loadSavedScope() {
    try {
      const raw = String(localStorage.getItem(SCOPE_KEY) || "").trim();
      return (raw === "19") ? "19" : "200";
    } catch {
      return "200";
    }
  }

  function saveScope(scope) {
    try { localStorage.setItem(SCOPE_KEY, scope === "19" ? "19" : "200"); } catch (_) {}
  }

  function pickTask(item) {
    return (
      item?.task ??
      item?.Task ??
      item?.["Task ID"] ??
      item?.["TaskId"] ??
      item?.["Task Number"] ??
      item?.["Task #"] ??
      item?.id ??
      ""
    );
  }

  function pickDesc(item) {
    return (
      item?.description ??
      item?.Description ??
      item?.Desc ??
      item?.["Task Description"] ??
      ""
    );
  }

  function normalizeValue(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
  }

  function pickAutoStatus(item) {
    return String(item?.["Auto Status"] ?? item?.autoStatus ?? "").trim();
  }

  function resolveEffectiveStatus(item, taskKey, statusMap) {
    const manual = String(statusMap?.[taskKey] || "").trim();
    if (manual) return manual;
    return pickAutoStatus(item);
  }

  function pillFor(status) {
    if (status === "awaiting_parts") return { cls: "backlogStatus-awaiting_parts", text: "Attention Required" };
    if (status === "in_progress")    return { cls: "backlogStatus-in_progress",    text: "In Progress" };
    if (status === "on_order")       return { cls: "backlogStatus-on_order",       text: "On Order" };
    if (status === "contractor")     return { cls: "backlogStatus-contractor",     text: "Contractor" };
    if (status === "scheduled")      return { cls: "backlogStatus-scheduled",      text: "Kitted" };
    if (status === "complete")       return { cls: "backlogStatus-complete",       text: "Complete" };
    if (status === "hold")           return { cls: "backlogStatus-hold",           text: "HOLD" };
    return null;
  }

  function formatPromisedByHtml(rawVal) {
    const tokens = String(rawVal || "").split(",").map(s => s.trim()).filter(Boolean);
    if (!tokens.length) return "";
    return tokens.map(tok => {
      if (tok.toLowerCase() === "awaiting pbd") {
        return `<span class="bl-pbdMissing">Awaiting PBD</span>`;
      }
      const m = tok.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (m) {
        try {
          const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
          return esc(dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }));
        } catch (_) {}
      }
      if (/^\d{4}-\d{2}-\d{2}T/.test(tok)) {
        const ms = Date.parse(tok);
        if (Number.isFinite(ms)) {
          try {
            return esc(new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Chicago" }));
          } catch (_) {}
        }
      }
      return esc(tok);
    }).join(", ");
  }

  function formatTechNotesHtml(rawVal) {
    const s = String(rawVal || "").trim();
    if (!s || s[0] !== "[") return esc(s || "—");
    try {
      const notes = JSON.parse(s);
      if (!Array.isArray(notes) || !notes.length) return `<span style="opacity:.45">—</span>`;
      const ordered = notes.slice().sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
      return `
        <div class="blw-notesList">
          ${ordered.map(n => {
            const meta = [String(n?.date || "").trim(), String(n?.author || "").trim()].filter(Boolean).join(" • ");
            return `
              <div class="blw-noteItem">
                ${meta ? `<div class="blw-noteMeta">${esc(meta)}</div>` : ""}
                <div class="blw-noteText">${esc(String(n?.text || ""))}</div>
              </div>
            `;
          }).join("")}
        </div>
      `;
    } catch {
      return esc(s);
    }
  }

  function buildDetailsHtml(item, columns) {
    const raw = (item && typeof item === "object") ? item : {};
    const ignore = new Set([
      "task","description","Task","Description","Desc",
      "Task ID","TaskId","Task Number","Task #","id"
    ]);
    const ignoreLower = new Set([
      "backlog status",
      "auto status",
      "scope"
    ]);

    let keys = Array.isArray(columns) && columns.length
      ? columns.map(c => String(c || "").trim()).filter(Boolean)
      : Object.keys(raw);

    keys = keys.filter(k => !ignore.has(k) && !ignoreLower.has(String(k).toLowerCase()));

    if (!keys.length) return `<div class="backlogMsg">No additional fields.</div>`;

    let html = `<div class="backlogCard">`;
    for (const k of keys) {
      const val = normalizeValue(raw[k]);
      const kl = String(k).toLowerCase();
      const isPbd = kl === "promised by date";
      const isNotes = kl === "tech notes";
      if ((isPbd || isNotes) && !val.trim()) continue;

      const isEmpty = !val.trim();
      const renderedVal = isPbd
        ? formatPromisedByHtml(val)
        : isNotes
          ? formatTechNotesHtml(val)
          : esc(isEmpty ? "—" : val);
      html += `
        <div class="backlogField">
          <div class="backlogLabel" title="${esc(k)}">${esc(k)}</div>
          <div class="backlogValue ${isEmpty ? "is-empty" : ""}">${renderedVal}</div>
        </div>`;
    }
    html += `</div>`;
    return html;
  }

  function applyStatusToRow(rowEl, status) {
    rowEl.classList.remove("status-awaiting_parts","status-in_progress","status-on_order","status-contractor","status-scheduled","status-complete","status-hold");
    if (status) rowEl.classList.add("status-" + status);

    const slot = rowEl.querySelector(".backlogStatusSlot");
    if (!slot) return;

    const p = pillFor(status);
    slot.innerHTML = p ? `<div class="backlogStatusPill ${esc(p.cls)}">${esc(p.text)}</div>` : "";
  }

  function calcSummary(items, statusMap) {
    const counts = { awaiting_parts: 0, in_progress: 0, on_order: 0, contractor: 0, scheduled: 0, complete: 0, hold: 0 };

    items.forEach((item, idx) => {
      const taskRaw = String(pickTask(item) ?? "").trim();
      const taskKey = taskRaw || ("row_" + idx);
      const st = resolveEffectiveStatus(item, taskKey, statusMap);
      if (Object.prototype.hasOwnProperty.call(counts, st)) counts[st] += 1;
      else counts.hold += 1;
    });

    return { total: items.length, counts };
  }

  function renderIndicator(root, summary, state) {
    const donutHost = root.querySelector("#blwDonut");
    const totalEl = root.querySelector("#blwTotal");
    const legendHost = root.querySelector("#blwLegend");
    const countBadge = root.querySelector("#blwHeaderCount");
    const collapseBtn = root.querySelector("#blwCollapseBtn");

    const total = summary?.total || 0;
    if (totalEl) totalEl.textContent = String(total);
    if (countBadge) countBadge.textContent = String(total);
    if (collapseBtn) {
      collapseBtn.textContent = state.listOpen ? "Hide Items" : `Show Items (${total})`;
      collapseBtn.setAttribute("aria-expanded", state.listOpen ? "true" : "false");
    }

    if (!donutHost || !legendHost) return;

    const r = 46;
    const cx = 60, cy = 60;
    const sw = 10;
    const C = 2 * Math.PI * r;

    let svg = `
      <svg viewBox="0 0 120 120" aria-hidden="true">
        <circle class="seg-base" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke-width="${sw}" />
    `;

    if (total > 0) {
      let offset = 0;
      const segs = [
        { key: "awaiting_parts", cls: "seg-awaiting_parts" },
        { key: "in_progress",    cls: "seg-in_progress" },
        { key: "on_order",       cls: "seg-on_order" },
        { key: "contractor",     cls: "seg-contractor" },
        { key: "scheduled",      cls: "seg-scheduled" },
        { key: "complete",       cls: "seg-complete" },
        { key: "hold",           cls: "seg-unassigned" }
      ];

      for (const s of segs) {
        const n = summary.counts?.[s.key] || 0;
        if (!n) continue;

        const len = (n / total) * C;
        svg += `
          <circle
            class="${s.cls}"
            cx="${cx}" cy="${cy}" r="${r}"
            fill="none"
            stroke-width="${sw}"
            stroke-linecap="round"
            stroke-dasharray="${len} ${C - len}"
            stroke-dashoffset="${-offset}"
          />
        `;
        offset += len;
      }
    }

    svg += `</svg>`;

    const center = donutHost.querySelector(".blw-donutCenter");
    donutHost.innerHTML = svg + (center ? center.outerHTML : "");

    function pct(n) {
      if (!total) return "0%";
      return Math.round((n / total) * 100) + "%";
    }

    legendHost.innerHTML = STATUS_ORDER.map(s => {
      const n = summary.counts?.[s.key] || 0;
      const pctNum = total ? Math.round((n / total) * 100) : 0;
      if (pctNum === 0) return "";
      const dotCls =
        s.key === "awaiting_parts" ? "dot-awaiting_parts" :
        s.key === "in_progress" ? "dot-in_progress" :
        s.key === "on_order" ? "dot-on_order" :
        s.key === "contractor" ? "dot-contractor" :
        s.key === "scheduled" ? "dot-scheduled" :
        s.key === "complete" ? "dot-complete" :
        "dot-unassigned";
      const active = state.listOpen && state.statusFilter === s.key && state.hasStatusFilter;

      return `
        <button type="button"
                class="blw-legendRow is-clickable ${active ? "is-active" : ""}"
                data-blw-status="${esc(s.key)}"
                aria-pressed="${active ? "true" : "false"}">
          <div class="blw-dot ${dotCls}"></div>
          <div>${esc(s.label)}</div>
          <div class="blw-legendPct">${esc(String(n))} (${esc(pctNum + "%")})</div>
        </button>
      `;
    }).join("");
  }

  function renderList(root, items, columns, statusMap, state) {
    const wrap = root.querySelector("#blwListWrap");
    const slot = root.querySelector("#backlogList");
    if (!wrap || !slot) return;

    if (!state.listOpen) {
      wrap.classList.remove("is-open");
      slot.innerHTML = "";
      return;
    }

    wrap.classList.add("is-open");

    if (state.error && !items.length) {
      slot.innerHTML = `<div class="backlogMsg">${esc(state.error)}</div>`;
      return;
    }

    const KNOWN_KEYS = new Set(["awaiting_parts", "in_progress", "on_order", "contractor", "scheduled", "complete"]);
    const filtered = state.hasStatusFilter
      ? items.filter((item, idx) => {
          const taskRaw = String(pickTask(item) ?? "").trim();
          const taskKey = taskRaw || ("row_" + idx);
          const st = resolveEffectiveStatus(item, taskKey, statusMap);
          if (state.statusFilter === "hold") return st === "hold" || !KNOWN_KEYS.has(st);
          return st === state.statusFilter;
        })
      : items;

    if (!filtered.length) {
      const scopeLabel = state.scope === "19" ? "19 Backlog" : "200 Backlog";
      slot.innerHTML = `<div class="backlogMsg">No items in ${esc(scopeLabel)}${state.hasStatusFilter ? " for this status" : ""}.</div>`;
      return;
    }

    slot.innerHTML = "";

    filtered.forEach((item, idx) => {
      const taskRaw = normalizeText(pickTask(item));
      const desc = normalizeText(pickDesc(item));
      const taskKey = taskRaw || ("row_" + idx);
      const status = resolveEffectiveStatus(item, taskKey, statusMap);

      const row = document.createElement("div");
      row.className = "backlogRow";
      row.dataset.taskKey = taskKey;

      row.innerHTML = `
        <div class="backlogRowTop">
          <div class="backlogTask" title="${esc(taskRaw)}">${esc(taskRaw)}</div>
          <div class="backlogDesc" title="${esc(desc)}">${esc(desc)}</div>
          <div class="backlogStatusSlot"></div>
          <button class="backlogToggle" type="button" aria-expanded="false" aria-label="Expand backlog item">+</button>
        </div>
        <div class="backlogDetails">
          ${buildDetailsHtml(item, columns)}
        </div>
      `;

      slot.appendChild(row);
      applyStatusToRow(row, status);
    });
  }

  function updateScopeButtons(root, scope) {
    const btns = Array.from(root.querySelectorAll(".blw-scopeBtn[data-scope]"));
    btns.forEach(b => {
      const match = b.getAttribute("data-scope") === scope;
      b.classList.toggle("is-active", match);
      b.setAttribute("aria-selected", match ? "true" : "false");
    });
  }

  function buildShellHtml(scope) {
    return `
      <div class="blw-headBar">
        <div class="blw-headLeft">
          <div class="widgetTitle">Backlog</div>
          <span id="blwHeaderCount" class="ct-countBadge" aria-label="Backlog items">0</span>
        </div>

        <div class="blw-scopeToggle" role="tablist" aria-label="Backlog view">
          <button type="button"
                  class="blw-scopeBtn ${scope === "200" ? "is-active" : ""}"
                  data-scope="200"
                  role="tab"
                  aria-selected="${scope === "200" ? "true" : "false"}">200 Backlog</button>
          <button type="button"
                  class="blw-scopeBtn ${scope === "19" ? "is-active" : ""}"
                  data-scope="19"
                  role="tab"
                  aria-selected="${scope === "19" ? "true" : "false"}">19 Backlog</button>
        </div>

        <div class="blw-headActions">
          <button id="blwCollapseBtn" class="btn subtle" type="button" aria-expanded="false" aria-controls="blwListWrap">Show Items (0)</button>
          <button id="backlogRefreshBtn" class="btn subtle" type="button" aria-label="Refresh backlog">Refresh</button>
        </div>
      </div>

      <div class="blw-summaryRow">
        <button id="blwDonut" class="blw-donut blw-donutBtn" type="button" aria-label="Toggle backlog item list">
          <div class="blw-donutCenter">
            <div class="blw-totalLabel">TOTAL</div>
            <div class="blw-totalVal" id="blwTotal">0</div>
          </div>
        </button>
        <div class="blw-legend" id="blwLegend">
          <div class="blw-legendSub">Loading…</div>
        </div>
      </div>

      <div id="blwListWrap" class="blw-listWrap" aria-label="Backlog item list">
        <div id="backlogList" class="backlogList"></div>
      </div>
    `;
  }

  async function fetchBacklog(limit, forceSync = false) {
    if (window.PortalApp?.EFP?.getBacklog) {
      return await window.PortalApp.EFP.getBacklog({ limit, forceSync });
    }
    const url = (window.PORTALSTATE_WEBAPP_URL || "").trim();
    const token = (window.PORTALSTATE_TOKEN || "").trim();
    if (!url || !token) throw new Error("Backlog config missing.");
    const res = await fetch(`${url}?action=backlog&token=${encodeURIComponent(token)}&limit=${encodeURIComponent(String(limit || 200))}&_=${Date.now()}`);
    return await res.json();
  }

  window.PortalWidgets.Backlog = {
    init: async function (rootId, opts) {
      const root = (typeof rootId === "string") ? document.getElementById(rootId) : rootId;
      if (!root || root.dataset.backlogInited === "1") return;
      root.dataset.backlogInited = "1";

      const limit = opts?.limit || 200;
      const state = {
        scope: loadSavedScope(),
        items200: [],
        items19: [],
        columns: null,
        listOpen: false,
        hasStatusFilter: false,
        statusFilter: "",
        error: ""
      };

      root.innerHTML = buildShellHtml(state.scope);

      const refreshBtn = root.querySelector("#backlogRefreshBtn");
      const collapseBtn = root.querySelector("#blwCollapseBtn");
      const donutBtn = root.querySelector("#blwDonut");
      const listSlot = root.querySelector("#backlogList");

      function activeItems() {
        return state.scope === "19" ? state.items19 : state.items200;
      }

      function paint() {
        const items = activeItems();
        const statusMap = safeLoad(STATUS_KEY);
        updateScopeButtons(root, state.scope);
        renderIndicator(root, calcSummary(items, statusMap), state);
        renderList(root, items, state.columns, statusMap, state);
      }

      function setBusy(isBusy) {
        if (!refreshBtn) return;
        refreshBtn.disabled = !!isBusy;
        refreshBtn.textContent = isBusy ? "Loading…" : "Refresh";
      }

      async function loadAndRender(forceSync = false) {
        setBusy(true);
        try {
          const res = await fetchBacklog(limit, forceSync);
          if (!res || res.ok !== true) throw new Error(res?.error || "Bad backlog response");
          if (res.syncWarning) console.warn("[A-Dubz Backlog]", res.syncWarning);

          state.columns = Array.isArray(res.columns) ? res.columns : null;
          state.items200 = Array.isArray(res.items200) ? res.items200 : (Array.isArray(res.items) ? res.items : []);
          state.items19 = Array.isArray(res.items19) ? res.items19 : [];
          state.error = "";
        } catch (err) {
          console.error("[A-Dubz Backlog] load failed:", err);
          state.error = "Backlog unavailable.";
        } finally {
          setBusy(false);
          paint();
        }
      }

      root.addEventListener("click", (e) => {
        const scopeBtn = e.target.closest(".blw-scopeBtn[data-scope]");
        if (scopeBtn) {
          const next = scopeBtn.getAttribute("data-scope") === "19" ? "19" : "200";
          if (state.scope !== next) {
            state.scope = next;
            saveScope(next);
            paint();
          }
          return;
        }

        const legendBtn = e.target.closest(".blw-legendRow[data-blw-status]");
        if (legendBtn) {
          const stKey = String(legendBtn.getAttribute("data-blw-status") ?? "");
          if (state.listOpen && state.hasStatusFilter && state.statusFilter === stKey) {
            state.hasStatusFilter = false;
            state.statusFilter = "";
            state.listOpen = false;
          } else {
            state.hasStatusFilter = true;
            state.statusFilter = stKey;
            state.listOpen = true;
          }
          paint();
          return;
        }
      });

      if (collapseBtn) {
        collapseBtn.addEventListener("click", () => {
          state.listOpen = !state.listOpen;
          if (!state.listOpen) {
            state.hasStatusFilter = false;
            state.statusFilter = "";
          }
          paint();
        });
      }

      if (donutBtn) {
        donutBtn.addEventListener("click", () => {
          if (state.listOpen && state.hasStatusFilter) {
            state.hasStatusFilter = false;
            state.statusFilter = "";
          } else {
            state.listOpen = !state.listOpen;
          }
          paint();
        });
      }

      if (listSlot) {
        listSlot.addEventListener("click", (e) => {
          const btn = e.target.closest(".backlogToggle");
          if (!btn) return;
          const row = btn.closest(".backlogRow");
          if (!row) return;
          const isExpanded = row.classList.toggle("is-expanded");
          btn.textContent = isExpanded ? "-" : "+";
          btn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
        });
      }

      if (refreshBtn) {
        refreshBtn.addEventListener("click", () => loadAndRender(true));
      }

      await loadAndRender(false);

      if (!root.__blwPollTimer) {
        root.__blwPollTimer = setInterval(() => {
          if (!document.hidden) loadAndRender(false);
        }, 5 * 60 * 1000);
      }
    }
  };
})();
