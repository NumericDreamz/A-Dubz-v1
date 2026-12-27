(function () {
  "use strict";

  console.log("[A-Dubz Tracking] build 2026-12-20_01 loaded");

  window.PortalWidgets = window.PortalWidgets || {};

  const STATUS_KEY = "backlog_status_map_v1";
  const POLL_MS = 5 * 60 * 1000;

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

  function normalizeTaskNum(raw) {
    return String(raw || "").trim().replace(/^#/, "").trim();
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

  function isClosedStatusText(statusRaw) {
    const s = String(statusRaw || "").trim().toLowerCase().split("—")[0].trim().replace(/\s*-\s*/g, "-");
    if (!s) return false;
    return (
      s === "complete" ||
      s === "completed" ||
      s === "closed" ||
      s === "reviewed" ||
      s === "canceled" ||
      s === "cancelled" ||
      s === "canceled-reviewed" ||
      s === "cancelled-reviewed"
    );
  }

  function pickTask(item) {
    return (
      item?.["Task Number"] ??
      item?.task ??
      item?.Task ??
      item?.["Task ID"] ??
      item?.id ??
      ""
    );
  }

  function pickDesc(item) {
    return (
      item?.Description ??
      item?.description ??
      item?.Desc ??
      ""
    );
  }

  function resolveEffectiveStatus(item, taskKey, statusMap) {
    const manual = String(statusMap?.[taskKey] || "").trim();
    if (manual) return manual;
    const auto = String(item?.["Auto Status"] ?? item?.autoStatus ?? "").trim();
    if (auto) return auto;
    if (isClosedStatusText(item?.Status)) return "complete";
    return "awaiting_parts";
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

  function normalizeValue(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "object") return JSON.stringify(v);
    return String(v);
  }

  function buildDetailsHtml(item, columns) {
    const raw = (item && typeof item === "object") ? item : {};
    const ignore = new Set([
      "task", "description", "Task", "Description", "Desc",
      "Task ID", "TaskId", "Task Number", "Task #", "id"
    ]);
    const ignoreLower = new Set([
      "backlog status",
      "auto status",
      "task id"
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
    rowEl.classList.remove("status-awaiting_parts", "status-in_progress", "status-on_order", "status-contractor", "status-scheduled", "status-complete", "status-hold");
    if (status) rowEl.classList.add("status-" + status);

    const slot = rowEl.querySelector(".backlogStatusSlot");
    if (!slot) return;
    const p = pillFor(status);
    slot.innerHTML = p ? `<div class="backlogStatusPill ${esc(p.cls)}">${esc(p.text)}</div>` : "";
  }

  function calcSummary(items, statusMap) {
    let complete = 0;
    let open = 0;
    items.forEach((item, idx) => {
      const taskKey = String(pickTask(item) ?? "").trim() || ("row_" + idx);
      const st = resolveEffectiveStatus(item, taskKey, statusMap);
      if (st === "complete") complete += 1;
      else open += 1;
    });
    const total = items.length;
    const pct = total > 0 ? Math.round((complete / total) * 100) : 0;
    return { total, complete, open, pct };
  }

  function renderIndicator(root, summary, state) {
    const donutHost = root.querySelector("#trkDonut");
    const countBadge = root.querySelector("#trkHeaderCount");
    const collapseBtn = root.querySelector("#trkCollapseBtn");
    const statHost = root.querySelector("#trkStats");

    if (countBadge) countBadge.textContent = String(summary.total);
    if (collapseBtn) {
      collapseBtn.textContent = state.listOpen ? "Hide Items" : `Show Items (${summary.total})`;
      collapseBtn.setAttribute("aria-expanded", state.listOpen ? "true" : "false");
    }

    if (donutHost) {
      const r = 46;
      const cx = 60, cy = 60;
      const sw = 10;
      const C = 2 * Math.PI * r;
      const len = (summary.pct / 100) * C;

      const svg = `
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <circle class="seg-base" cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke-width="${sw}" />
          ${summary.pct > 0 ? `
            <circle
              class="trk-segComplete"
              cx="${cx}" cy="${cy}" r="${r}"
              fill="none"
              stroke-width="${sw}"
              stroke-linecap="round"
              stroke-dasharray="${len} ${C - len}"
            />
          ` : ""}
        </svg>
      `;

      const centerHtml = `
        <div class="blw-donutCenter trk-donutCenter">
          <div class="trk-pctVal" id="trkPctVal">${esc(summary.pct)}%</div>
          <div class="trk-countSub" id="trkCountSub">${esc(summary.complete)} / ${esc(summary.total)}</div>
        </div>
      `;
      donutHost.innerHTML = svg + centerHtml;
    }

    if (statHost) {
      const filters = [
        { key: "all", label: "Total Tracked", value: summary.total, dotCls: "trk-dotTotal" },
        { key: "complete", label: "Complete", value: summary.complete, dotCls: "dot-scheduled" },
        { key: "open", label: "Open", value: summary.open, dotCls: "dot-on_order" }
      ];
      statHost.innerHTML = filters.map(f => {
        const active = state.filter === f.key;
        return `
          <button type="button"
                  class="blw-legendRow is-clickable ${active ? "is-active" : ""}"
                  data-trk-filter="${esc(f.key)}"
                  aria-pressed="${active ? "true" : "false"}">
            <div class="blw-dot ${f.dotCls}"></div>
            <div>${esc(f.label)}</div>
            <div class="blw-legendPct">${esc(f.value)}</div>
          </button>
        `;
      }).join("");
    }
  }

  function renderList(root, items, columns, statusMap, state) {
    const wrap = root.querySelector("#trkListWrap");
    const slot = root.querySelector("#trkList");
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

    const filtered = items.filter((item, idx) => {
      if (state.filter === "all") return true;
      const taskKey = String(pickTask(item) ?? "").trim() || ("row_" + idx);
      const st = resolveEffectiveStatus(item, taskKey, statusMap);
      return state.filter === "complete" ? st === "complete" : st !== "complete";
    });

    if (!filtered.length) {
      slot.innerHTML = items.length
        ? `<div class="backlogMsg">No ${esc(state.filter)} tracked tasks.</div>`
        : `<div class="backlogMsg">No tasks tracked yet. Enter a task number above to start tracking.</div>`;
      return;
    }

    slot.innerHTML = "";

    filtered.forEach((item, idx) => {
      const taskRaw = normalizeText(pickTask(item));
      const desc = normalizeText(pickDesc(item));
      const taskKey = taskRaw || ("row_" + idx);
      const status = resolveEffectiveStatus(item, taskKey, statusMap);
      const isExpanded = Boolean(state.expanded.has(taskKey));

      const row = document.createElement("div");
      row.className = "backlogRow" + (isExpanded ? " is-expanded" : "");
      row.dataset.taskKey = taskKey;

      row.innerHTML = `
        <div class="backlogRowTop trk-rowTop">
          <div class="backlogTask" title="${esc(taskRaw)}">${esc(taskRaw)}</div>
          <div class="backlogDesc" title="${esc(desc)}">${esc(desc)}</div>
          <div class="backlogStatusSlot"></div>
          <button class="backlogToggle" type="button" aria-expanded="${isExpanded ? "true" : "false"}" aria-label="Expand task ${esc(taskRaw)}">${isExpanded ? "-" : "+"}</button>
          <button class="trk-removeBtn" type="button" data-trk-remove="${esc(taskRaw)}" aria-label="Remove task ${esc(taskRaw)}" title="Remove task ${esc(taskRaw)}">×</button>
        </div>
        <div class="backlogDetails">
          ${buildDetailsHtml(item, columns)}
        </div>
      `;

      slot.appendChild(row);
      applyStatusToRow(row, status);
    });
  }

  function buildShellHtml() {
    return `
      <div class="trk-headBar">
        <div class="blw-headLeft">
          <div class="widgetTitle">Tracking</div>
          <span id="trkHeaderCount" class="ct-countBadge" aria-label="Tracked tasks">0</span>
        </div>

        <form id="trkAddForm" class="trk-addForm" autocomplete="off">
          <input id="trkAddInput"
                 class="trk-input"
                 type="text"
                 inputmode="numeric"
                 placeholder="Task # (e.g. 7724140)"
                 aria-label="Task number to track" />
          <button id="trkAddBtn" class="btn trk-addBtn" type="submit">+ Add</button>
        </form>

        <div class="blw-headActions">
          <button id="trkCollapseBtn" class="btn subtle" type="button" aria-expanded="true" aria-controls="trkListWrap">Hide Items</button>
          <button id="trkRefreshBtn" class="btn subtle" type="button" aria-label="Refresh tracked tasks">Refresh</button>
        </div>
      </div>

      <div id="trkFeedback" class="trk-feedback" role="status" aria-live="polite"></div>

      <div class="trk-summaryRow">
        <button id="trkDonut" class="blw-donut blw-donutBtn trk-donutBtn" type="button" aria-label="Toggle tracked tasks list">
          <div class="blw-donutCenter trk-donutCenter">
            <div class="trk-pctVal" id="trkPctVal">0%</div>
            <div class="trk-countSub" id="trkCountSub">0 / 0</div>
          </div>
        </button>
        <div class="trk-stats" id="trkStats"></div>
      </div>

      <div id="trkListWrap" class="blw-listWrap is-open" aria-label="Tracked task list">
        <div id="trkList" class="backlogList"></div>
      </div>
    `;
  }

  async function apiGetTracking(forceSync = false) {
    if (window.PortalApp?.EFP?.getTracking) {
      return await window.PortalApp.EFP.getTracking({ forceSync });
    }
    const url = (window.PORTALSTATE_WEBAPP_URL || "").trim();
    const token = (window.PORTALSTATE_TOKEN || "").trim();
    if (!url || !token) throw new Error("Tracking config missing.");
    const res = await fetch(`${url}?action=tracking&token=${encodeURIComponent(token)}&_=${Date.now()}`);
    return await res.json();
  }

  async function apiAddTask(taskNum) {
    if (window.PortalApp?.EFP?.addTrackedTask) {
      return await window.PortalApp.EFP.addTrackedTask(taskNum);
    }
    throw new Error("PortalApp.EFP.addTrackedTask unavailable.");
  }

  async function apiRemoveTask(taskNum) {
    if (window.PortalApp?.EFP?.removeTrackedTask) {
      return await window.PortalApp.EFP.removeTrackedTask(taskNum);
    }
    throw new Error("PortalApp.EFP.removeTrackedTask unavailable.");
  }

  window.PortalWidgets.Tracking = {
    init: async function (rootId) {
      const root = (typeof rootId === "string") ? document.getElementById(rootId) : rootId;
      if (!root || root.dataset.trkInited === "1") return;
      root.dataset.trkInited = "1";

      const state = {
        items: [],
        columns: null,
        listOpen: true,
        filter: "all",
        expanded: new Set(),
        error: ""
      };

      root.innerHTML = buildShellHtml();

      const addForm = root.querySelector("#trkAddForm");
      const addInput = root.querySelector("#trkAddInput");
      const addBtn = root.querySelector("#trkAddBtn");
      const refreshBtn = root.querySelector("#trkRefreshBtn");
      const collapseBtn = root.querySelector("#trkCollapseBtn");
      const donutBtn = root.querySelector("#trkDonut");
      const feedbackEl = root.querySelector("#trkFeedback");
      const listSlot = root.querySelector("#trkList");

      let feedbackTimer = null;
      function setFeedback(msg, kind = "") {
        if (!feedbackEl) return;
        if (feedbackTimer) {
          clearTimeout(feedbackTimer);
          feedbackTimer = null;
        }
        feedbackEl.textContent = msg || "";
        feedbackEl.className = "trk-feedback" + (kind ? ` is-${kind}` : "");
        if (msg && kind !== "err") {
          feedbackTimer = setTimeout(() => {
            feedbackEl.textContent = "";
            feedbackEl.className = "trk-feedback";
          }, 4500);
        }
      }

      let confirmModal = null;
      let pendingRemove = null;

      function ensureConfirmModal() {
        if (confirmModal) return confirmModal;
        const backdrop = document.createElement("div");
        backdrop.id = "trkConfirmBackdrop";
        backdrop.className = "trk-modal-backdrop";
        backdrop.setAttribute("aria-hidden", "true");
        backdrop.innerHTML = `
          <div class="trk-modal" role="alertdialog" aria-modal="true" aria-labelledby="trkConfirmTitle" aria-describedby="trkConfirmDesc">
            <div class="trk-modal-title" id="trkConfirmTitle">Remove Tracked Task?</div>
            <div class="trk-modal-body" id="trkConfirmDesc"></div>
            <div class="trk-modal-err" id="trkConfirmErr"></div>
            <div class="trk-modal-actions">
              <button type="button" class="btn subtle trk-modal-cancel" id="trkConfirmCancel">Cancel</button>
              <button type="button" class="btn subtle trk-modal-confirm" id="trkConfirmOk">Remove</button>
            </div>
          </div>
        `;
        document.body.appendChild(backdrop);

        const cancelBtn = backdrop.querySelector("#trkConfirmCancel");
        const okBtn = backdrop.querySelector("#trkConfirmOk");
        const errEl = backdrop.querySelector("#trkConfirmErr");

        function closeConfirm() {
          backdrop.classList.remove("is-open");
          backdrop.setAttribute("aria-hidden", "true");
          if (errEl) errEl.textContent = "";
          if (okBtn) {
            okBtn.disabled = false;
            okBtn.textContent = "Remove";
          }
          if (cancelBtn) cancelBtn.disabled = false;
          const prevBtn = pendingRemove?.triggerBtn;
          pendingRemove = null;
          if (prevBtn && document.contains(prevBtn)) {
            try { prevBtn.focus(); } catch (_) {}
          }
        }

        cancelBtn.addEventListener("click", closeConfirm);
        backdrop.addEventListener("click", (ev) => {
          if (ev.target === backdrop && !okBtn.disabled) closeConfirm();
        });
        document.addEventListener("keydown", (ev) => {
          if (ev.key === "Escape" && backdrop.classList.contains("is-open") && !okBtn.disabled) {
            closeConfirm();
          }
        });

        okBtn.addEventListener("click", async () => {
          if (!pendingRemove) return;
          const num = pendingRemove.taskNum;
          okBtn.disabled = true;
          cancelBtn.disabled = true;
          okBtn.textContent = "Removing…";
          if (errEl) errEl.textContent = "";

          try {
            const res = await apiRemoveTask(num);
            if (!res || res.ok !== true) {
              if (errEl) errEl.textContent = res?.error || `Could not remove Task #${num}.`;
              okBtn.disabled = false;
              cancelBtn.disabled = false;
              okBtn.textContent = "Remove";
              return;
            }
            state.expanded.delete(num);
            state.columns = Array.isArray(res.columns) ? res.columns : state.columns;
            state.items = Array.isArray(res.items)
              ? res.items
              : state.items.filter(it => normalizeTaskNum(pickTask(it)).toLowerCase() !== num.toLowerCase());
            paint();
            closeConfirm();
            setFeedback(`Removed Task #${num}.`, "ok");
          } catch (err) {
            if (errEl) errEl.textContent = String(err?.message || err || "Remove failed.");
            okBtn.disabled = false;
            cancelBtn.disabled = false;
            okBtn.textContent = "Remove";
          }
        });

        confirmModal = {
          backdrop,
          bodyEl: backdrop.querySelector("#trkConfirmDesc"),
          errEl,
          cancelBtn,
          okBtn,
          close: closeConfirm
        };
        return confirmModal;
      }

      function openRemoveConfirm(taskNum, desc, triggerBtn) {
        const m = ensureConfirmModal();
        pendingRemove = { taskNum, triggerBtn };
        const cleanDesc = normalizeText(desc);
        m.bodyEl.textContent = cleanDesc
          ? `Remove Task #${taskNum} ("${cleanDesc}") from Tracking?`
          : `Remove Task #${taskNum} from Tracking?`;
        if (m.errEl) m.errEl.textContent = "";
        m.okBtn.disabled = false;
        m.cancelBtn.disabled = false;
        m.okBtn.textContent = "Remove";
        m.backdrop.classList.add("is-open");
        m.backdrop.setAttribute("aria-hidden", "false");
        setTimeout(() => {
          try { m.cancelBtn.focus(); } catch (_) {}
        }, 0);
      }

      function paint() {
        const statusMap = safeLoad(STATUS_KEY);
        renderIndicator(root, calcSummary(state.items, statusMap), state);
        renderList(root, state.items, state.columns, statusMap, state);
      }

      function setBusy(busy) {
        if (refreshBtn) {
          refreshBtn.disabled = !!busy;
          refreshBtn.textContent = busy ? "Loading…" : "Refresh";
        }
      }

      async function loadAndRender(forceSync = false) {
        setBusy(true);
        try {
          const res = await apiGetTracking(forceSync);
          if (!res || res.ok !== true) throw new Error(res?.error || "Bad tracking response");
          if (res.syncWarning) console.warn("[A-Dubz Tracking]", res.syncWarning);

          state.columns = Array.isArray(res.columns) ? res.columns : null;
          state.items = Array.isArray(res.items) ? res.items : [];
          state.error = "";
        } catch (err) {
          console.error("[A-Dubz Tracking] load failed:", err);
          state.error = "Tracking unavailable.";
        } finally {
          setBusy(false);
          paint();
        }
      }

      if (addForm && addInput && addBtn) {
        addForm.addEventListener("submit", async (e) => {
          e.preventDefault();
          const num = normalizeTaskNum(addInput.value);
          if (!num) {
            setFeedback("Enter a task number to track.", "err");
            addInput.focus();
            return;
          }

          addBtn.disabled = true;
          addBtn.textContent = "Adding…";
          setFeedback(`Looking up Task #${num} in eFactoryPro…`, "");

          try {
            const res = await apiAddTask(num);
            if (!res || res.ok !== true) {
              setFeedback(res?.error || `Could not add Task #${num}.`, "err");
              return;
            }
            state.columns = Array.isArray(res.columns) ? res.columns : state.columns;
            state.items = Array.isArray(res.items) ? res.items : state.items;
            state.error = "";
            state.listOpen = true;
            state.filter = "all";
            addInput.value = "";
            paint();
            if (res.duplicate) {
              setFeedback(`Task #${num} is already in Tracking.`, "warn");
            } else {
              setFeedback(`Added Task #${num} to Tracking.`, "ok");
            }
          } catch (err) {
            setFeedback(String(err?.message || err || "Failed to add task."), "err");
          } finally {
            addBtn.disabled = false;
            addBtn.textContent = "+ Add";
          }
        });
      }

      root.addEventListener("click", (e) => {
        const filterBtn = e.target.closest(".blw-legendRow[data-trk-filter]");
        if (filterBtn) {
          const next = String(filterBtn.getAttribute("data-trk-filter") || "all");
          state.filter = next;
          state.listOpen = true;
          paint();
          return;
        }
      });

      if (collapseBtn) {
        collapseBtn.addEventListener("click", () => {
          state.listOpen = !state.listOpen;
          paint();
        });
      }

      if (donutBtn) {
        donutBtn.addEventListener("click", () => {
          if (state.listOpen && state.filter !== "all") {
            state.filter = "all";
          } else {
            state.listOpen = !state.listOpen;
          }
          paint();
        });
      }

      if (listSlot) {
        listSlot.addEventListener("click", async (e) => {
          const removeBtn = e.target.closest(".trk-removeBtn[data-trk-remove]");
          if (removeBtn) {
            const num = normalizeTaskNum(removeBtn.getAttribute("data-trk-remove"));
            if (!num) return;
            const row = removeBtn.closest(".backlogRow");
            const desc = row ? (row.querySelector(".backlogDesc")?.textContent || "") : "";
            openRemoveConfirm(num, desc, removeBtn);
            return;
          }

          const toggleBtn = e.target.closest(".backlogToggle");
          if (!toggleBtn) return;
          const row = toggleBtn.closest(".backlogRow");
          if (!row) return;
          const key = row.dataset.taskKey || "";
          const isExpanded = row.classList.toggle("is-expanded");
          if (key) {
            if (isExpanded) state.expanded.add(key);
            else state.expanded.delete(key);
          }
          toggleBtn.textContent = isExpanded ? "-" : "+";
          toggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
        });
      }

      if (refreshBtn) {
        refreshBtn.addEventListener("click", () => loadAndRender(true));
      }

      await loadAndRender(false);

      if (!root.__trkPollTimer) {
        root.__trkPollTimer = setInterval(() => {
          if (!document.hidden) loadAndRender(false);
        }, POLL_MS);
      }
    }
  };
})();
