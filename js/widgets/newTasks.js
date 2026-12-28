(function () {
  "use strict";

  console.log("[NewTasks] build 2026-12-18_02 loaded");

  window.PortalWidgets = window.PortalWidgets || {};

  const STATUS_KEY = "backlog_status_map_v1";
  const POLL_MS = 60 * 1000;

  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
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

  function pillFor(status) {
    if (status === "awaiting_parts") return { cls: "backlogStatus-awaiting_parts", text: "Attention Required" };
    if (status === "in_progress")    return { cls: "backlogStatus-in_progress",    text: "In Progress" };
    if (status === "on_order")       return { cls: "backlogStatus-on_order",       text: "On Order" };
    if (status === "contractor")     return { cls: "backlogStatus-contractor",     text: "Contractor" };
    if (status === "scheduled")      return { cls: "backlogStatus-scheduled",      text: "Kitted" };
    if (status === "complete")       return { cls: "backlogStatus-complete",       text: "Complete" };
    if (status === "hold")           return { cls: "backlogStatus-hold",           text: "HOLD" };
    return { cls: "backlogStatus-awaiting_parts", text: "Attention Required" };
  }

  function parseJsonArray(raw) {
    const s = String(raw || "").trim();
    if (!s || s[0] !== "[") return [];
    try {
      const arr = JSON.parse(s);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function formatDateTime(iso) {
    const ms = Date.parse(String(iso || "").trim());
    if (!Number.isFinite(ms)) return "—";
    try {
      return new Date(ms).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Chicago"
      });
    } catch {
      return String(iso || "");
    }
  }

  function formatPbdCell(part) {
    const raw = String(part?.promisedByDate || "").trim();
    const requested = Number(part?.requested || 0) || 0;
    const allocated = Number(part?.allocated || 0) || 0;
    if (!raw) {
      if (allocated < requested) {
        return `<span class="ct-pbdMissing">Awaiting PBD</span>`;
      }
      return `<span class="ct-muted">Allocated</span>`;
    }
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      try {
        const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        return esc(dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }));
      } catch (_) {}
    }
    return esc(raw);
  }

  function resolveFlag(item, statusMap) {
    const taskNum = String(item?.["Task Number"] || "").trim();
    const manual = taskNum ? String(statusMap?.[taskNum] || "").trim() : "";
    const auto = String(item?.["Auto Status"] || "").trim();
    return pillFor(manual || auto || "awaiting_parts");
  }

  function tileStateClass(opStatusRaw) {
    const st = String(opStatusRaw || "").trim().toLowerCase();
    if (st === "down") return "is-down";
    if (st === "reduced") return "is-reduced";
    return "";
  }

  function buildNotesHtml(notesRaw) {
    const notes = parseJsonArray(notesRaw);
    if (!notes.length) {
      return `<div class="ct-emptyDetail">No technician notes logged yet.</div>`;
    }
    const ordered = notes.slice().sort((a, b) => (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0));
    return `
      <div class="ct-notesList">
        ${ordered.map(n => {
          const author = String(n?.author || "").trim();
          const date = String(n?.date || "").trim();
          const meta = [date, author].filter(Boolean).join(" • ");
          return `
            <div class="ct-noteItem">
              ${meta ? `<div class="ct-noteMeta">${esc(meta)}</div>` : ""}
              <div class="ct-noteText">${esc(String(n?.text || ""))}</div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function buildPartsHtml(partsRaw) {
    const parts = parseJsonArray(partsRaw);
    if (!parts.length) {
      return `<div class="ct-emptyDetail">No parts ordered for this task.</div>`;
    }
    return `
      <div class="ct-partsList">
        ${parts.map(p => {
          const desc = String(p?.description || "").trim() || "Part";
          const mfgPart = String(p?.mfgPartNumber || "").trim();
          const mfg = String(p?.manufacturer || "").trim();
          const reqQty = Number(p?.requested || 0) || 0;
          const allocQty = Number(p?.allocated || 0) || 0;
          const subLine = [mfgPart, mfg].filter(Boolean).join(" • ");
          return `
            <div class="ct-partRow">
              <div class="ct-partMain">
                <div class="ct-partDesc">${esc(desc)}</div>
                ${subLine ? `<div class="ct-partSub">${esc(subLine)}</div>` : ""}
              </div>
              <div class="ct-partMeta">
                <span class="ct-partQty">Alloc ${esc(allocQty)} / ${esc(reqQty)}</span>
                <span class="ct-partPbd">PBD: ${formatPbdCell(p)}</span>
              </div>
            </div>
          `;
        }).join("")}
      </div>
    `;
  }

  function buildTileHtml(item, statusMap, isExpanded) {
    const taskNum = String(item?.["Task Number"] || "").trim() || "—";
    const woNum = String(item?.WO || "").trim();
    const assetDesc = String(item?.["Asset Description"] || "").trim() || String(item?.Sublocation || "").trim() || "Asset";
    const assetId = String(item?.["Asset ID"] || "").trim();
    const subloc = String(item?.Sublocation || "").trim();
    const desc = String(item?.Description || "").trim() || "No description provided.";
    const taskType = String(item?.["Task Type"] || "").trim();
    const requestor = String(item?.Requestor || "").trim();
    const efpStatus = String(item?.Status || "").trim();
    const opStatus = String(item?.["Operating Status"] || "").trim();
    const createdStr = formatDateTime(item?.Created);

    const flag = resolveFlag(item, statusMap);
    const stateCls = tileStateClass(opStatus);
    const opTag = stateCls === "is-down" ? `<span class="ct-opTag is-down">DOWN</span>`
                : stateCls === "is-reduced" ? `<span class="ct-opTag is-reduced">REDUCED</span>`
                : "";

    if (!isExpanded) {
      return `
        <button type="button"
                class="ct-tile ${esc(stateCls)}"
                data-task="${esc(taskNum)}"
                aria-expanded="false"
                title="Task ${esc(taskNum)} — ${esc(assetDesc)}">
          <div class="ct-tileTop">
            <span class="ct-taskNum">#${esc(taskNum)}</span>
            ${opTag}
          </div>
          <div class="ct-assetDesc">${esc(assetDesc)}</div>
          <div class="ct-tileFoot">
            <span class="backlogStatusPill ${esc(flag.cls)}">${esc(flag.text)}</span>
          </div>
        </button>
      `;
    }

    const metaParts = [
      woNum ? `WO ${woNum}` : "",
      assetId ? `Asset ${assetId}` : "",
      subloc,
      taskType,
      requestor ? `Req: ${requestor}` : "",
      createdStr !== "—" ? `Created ${createdStr}` : "",
      efpStatus
    ].filter(Boolean);

    return `
      <div class="ct-tile is-expanded ${esc(stateCls)}" data-task="${esc(taskNum)}">
        <div class="ct-expHead" role="button" tabindex="0" data-nt-collapse="1" aria-expanded="true">
          <div class="ct-expTitleWrap">
            <div class="ct-expTitleLine">
              <span class="ct-taskNum">#${esc(taskNum)}</span>
              ${opTag}
              <span class="ct-expAsset">${esc(assetDesc)}</span>
            </div>
            <div class="ct-expMeta">${esc(metaParts.join(" • "))}</div>
          </div>
          <div class="ct-expRight">
            <span class="backlogStatusPill ${esc(flag.cls)}">${esc(flag.text)}</span>
            <button type="button" class="ct-closeBtn" data-nt-collapse="1" aria-label="Collapse task ${esc(taskNum)}">×</button>
          </div>
        </div>

        <div class="ct-expandedBody">
          <div class="ct-section">
            <div class="ct-sectionLabel">Description</div>
            <div class="ct-descText">${esc(desc)}</div>
          </div>

          <div class="ct-section">
            <div class="ct-sectionLabel">Notes</div>
            ${buildNotesHtml(item?.["Tech Notes"])}
          </div>

          <div class="ct-section">
            <div class="ct-sectionLabel">Ordered Parts</div>
            ${buildPartsHtml(item?.Parts)}
          </div>
        </div>
      </div>
    `;
  }

  function render(root, state) {
    const grid = root.querySelector("#ntGrid");
    const countEl = root.querySelector("#ntCount");
    if (!grid) return;

    const items = (Array.isArray(state.items) ? state.items : []).filter(it => {
      const subloc = String(it?.Sublocation || it?.subLocation || it?.sublocation || "").trim().toUpperCase();
      return !subloc.includes("200");
    });
    if (countEl) countEl.textContent = String(items.length);

    if (state.error && !items.length) {
      grid.innerHTML = `<div class="ct-empty">${esc(state.error)}</div>`;
      return;
    }

    if (!items.length) {
      grid.innerHTML = `<div class="ct-empty">No active non-200 tasks created since 6:00 AM.</div>`;
      return;
    }

    const statusMap = safeLoad(STATUS_KEY);
    grid.innerHTML = items.map(it => {
      const taskNum = String(it?.["Task Number"] || "").trim();
      const expanded = Boolean(state.expandedTask && taskNum && state.expandedTask === taskNum);
      return buildTileHtml(it, statusMap, expanded);
    }).join("");
  }

  async function loadNewTasks(forceSync = false) {
    if (window.PortalApp?.EFP?.getNewTasks) {
      return await window.PortalApp.EFP.getNewTasks({ forceSync, limit: 100 });
    }
    const url = (window.PORTALSTATE_WEBAPP_URL || "").trim();
    const token = (window.PORTALSTATE_TOKEN || "").trim();
    if (!url || !token) throw new Error("Missing Web App config.");
    const res = await fetch(`${url}?action=new_tasks&token=${encodeURIComponent(token)}&limit=100&_=${Date.now()}`);
    return await res.json();
  }

  function ensureShell(hostEl) {
    if (hostEl.id === "newTasksWidget" || hostEl.querySelector("#ntGrid")) {
      return hostEl;
    }
    hostEl.innerHTML = `
      <section id="newTasksWidget" class="widget newTasksWidget" aria-label="New Tasks">
        <div class="ct-head">
          <div class="ct-headLeft">
            <div class="ct-headTitle">New Tasks</div>
            <span id="ntCount" class="ct-countBadge" aria-label="Active new tasks">0</span>
          </div>
          <button id="ntRefreshBtn" class="btn subtle" type="button">Refresh</button>
        </div>
        <div id="ntGrid" class="ct-grid">
          <div class="ct-empty">Loading new tasks…</div>
        </div>
      </section>
    `;
    return hostEl.querySelector("#newTasksWidget") || hostEl;
  }

  function init(rootId) {
    const host = (typeof rootId === "string") ? document.getElementById(rootId) : rootId;
    if (!host || host.dataset.ntInited === "1") return;
    host.dataset.ntInited = "1";

    const root = ensureShell(host);

    const state = {
      items: [],
      expandedTask: "",
      error: ""
    };

    const refreshBtn = root.querySelector("#ntRefreshBtn");
    const grid = root.querySelector("#ntGrid");

    function setBusy(busy) {
      if (!refreshBtn) return;
      refreshBtn.disabled = !!busy;
      refreshBtn.textContent = busy ? "Loading…" : "Refresh";
    }

    async function refresh(forceSync = false) {
      setBusy(true);
      try {
        const res = await loadNewTasks(forceSync);
        if (!res || res.ok !== true) {
          throw new Error(String(res?.error || "New Tasks fetch failed"));
        }
        if (res.syncWarning) console.warn("[NewTasks]", res.syncWarning);

        state.items = Array.isArray(res.items) ? res.items : [];
        state.error = "";
        if (state.expandedTask && !state.items.some(it => String(it?.["Task Number"] || "").trim() === state.expandedTask)) {
          state.expandedTask = "";
        }
        render(root, state);
      } catch (err) {
        console.warn("[NewTasks] refresh failed:", err);
        state.error = "New Tasks unavailable.";
        render(root, state);
      } finally {
        setBusy(false);
      }
    }

    if (grid) {
      grid.addEventListener("click", (e) => {
        const collapseBtn = e.target.closest("[data-nt-collapse]");
        if (collapseBtn) {
          state.expandedTask = "";
          render(root, state);
          return;
        }
        const tileBtn = e.target.closest("button.ct-tile[data-task]");
        if (!tileBtn) return;
        const taskNum = String(tileBtn.getAttribute("data-task") || "").trim();
        state.expandedTask = (state.expandedTask === taskNum) ? "" : taskNum;
        render(root, state);
      });

      grid.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        const collapseHead = e.target.closest(".ct-expHead[data-nt-collapse]");
        if (!collapseHead || e.target.closest("button")) return;
        e.preventDefault();
        state.expandedTask = "";
        render(root, state);
      });
    }

    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => refresh(true));
    }

    refresh(false);

    if (!root.__ntPollTimer) {
      root.__ntPollTimer = setInterval(() => {
        if (!document.hidden) refresh(false);
      }, POLL_MS);
    }
  }

  window.PortalWidgets.NewTasks = { init };
})();
