(function () {
  "use strict";

  console.log("[A-Dubz Tier1TV] build 2026-12-28_04 loaded");

  const STATUS_KEY = "backlog_status_map_v1";
  const BRIEFING_KEY = "portal_tier1_briefing_v1";
  const LTI_STORE_KEY = "portal_lti_base_ymd_v1";
  const LTI_DEFAULT_BASE_YMD = "2025-08-27"; // 481 days as of 2026-12-21
  const POLL_MS = 60 * 1000;

  const DEPT_DEFS = [
    { key: "200",      label: "200",      match: "200"   },
    { key: "fab",      label: "FAB",      match: "FAB"   },
    { key: "prime",    label: "PRIME",    match: "PRIME" },
    { key: "hydro",    label: "HYDRO",    match: "HYDRO" },
    { key: "coatings", label: "COATINGS", match: "COAT"  }
  ];
  const VALID_DEPT_KEYS = new Set(DEPT_DEFS.map((d) => d.key));

  const BL_FLAG_DEFS = [
    { key: "awaiting_parts", label: "Attention Needed" },
    { key: "scheduled",      label: "Kitted" }
  ];
  const VALID_BL_KEYS = new Set(BL_FLAG_DEFS.map((f) => f.key));

  const PM_STATE_DEFS = [
    { key: "past_due",     label: "Past Due" },
    { key: "due_today",    label: "Due Today" },
    { key: "due_tomorrow", label: "Due Tomorrow" }
  ];
  const VALID_PM_KEYS = new Set(PM_STATE_DEFS.map((s) => s.key));

  // Matches WEBZ v3 backlogPage.js manual flag dropdown options verbatim
  const BACKLOG_STATUS_OPTIONS = [
    { value: "",               label: "Auto" },
    { value: "awaiting_parts", label: "Attention Required" },
    { value: "in_progress",    label: "In Progress" },
    { value: "on_order",       label: "On Order" },
    { value: "contractor",     label: "Contractor" },
    { value: "scheduled",      label: "Kitted" },
    { value: "complete",       label: "Complete" },
    { value: "hold",           label: "HOLD" }
  ];

  // Strictly per-tab in-memory state (NO localStorage persistence for multi-screen setups)
  const state = {
    selectedDepts: new Set(DEPT_DEFS.map((d) => d.key)),
    selectedBlFlags: new Set(["awaiting_parts", "scheduled"]),
    selectedPmStates: new Set(["past_due", "due_today"]),
    inDashboard: false,
    inPreview: false,
    pollTimer: null,
    statusItems: [],
    pastDueItems: [],
    newTaskItems: [],
    backlogItems: [],
    lastFilteredBacklog: [],
    lastFilteredPms: []
  };

  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function safeLoad(key) {
    const store = window.PortalApp?.Storage;
    if (store && typeof store.load === "function") {
      const v = store.load(key);
      return (v && typeof v === "object") ? v : {};
    }
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "{}");
      return (parsed && typeof parsed === "object") ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function applyUrlParamsIfAny() {
    try {
      const params = new URLSearchParams(window.location.search);
      const qDepts = String(params.get("depts") || "").trim().toLowerCase();
      if (qDepts) {
        const keys = qDepts.split(",").map((s) => s.trim()).filter((k) => VALID_DEPT_KEYS.has(k));
        if (keys.length) state.selectedDepts = new Set(keys);
      }
      const qBl = String(params.get("bl") || "").trim().toLowerCase();
      if (qBl) {
        if (qBl === "none") state.selectedBlFlags = new Set();
        else {
          const keys = qBl.split(",").map((s) => s.trim()).filter((k) => VALID_BL_KEYS.has(k));
          state.selectedBlFlags = new Set(keys);
        }
      }
      const qPm = String(params.get("pm") || "").trim().toLowerCase();
      if (qPm) {
        if (qPm === "none") state.selectedPmStates = new Set();
        else {
          const keys = qPm.split(",").map((s) => s.trim()).filter((k) => VALID_PM_KEYS.has(k));
          state.selectedPmStates = new Set(keys);
        }
      }
    } catch (_) {}
  }

  function activeDeptLabels() {
    return DEPT_DEFS.filter((d) => state.selectedDepts.has(d.key)).map((d) => d.label);
  }

  function matchesSelectedDepts(sublocationRaw) {
    const sub = String(sublocationRaw || "").trim().toUpperCase();
    if (!sub) return false;
    for (const d of DEPT_DEFS) {
      if (state.selectedDepts.has(d.key) && sub.includes(d.match)) {
        return true;
      }
    }
    return false;
  }

  function getTodayYmdChicago() {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Chicago",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(new Date());
    } catch (_) {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
  }

  function addDaysToYmd(ymd, days) {
    const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
    dt.setUTCDate(dt.getUTCDate() + days);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
  }

  function formatDueShort(ymdRaw) {
    const s = String(ymdRaw || "").trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) {
      try {
        const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
        return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
      } catch (_) {}
    }
    return s || "—";
  }

  function normalizeBacklogStatus(raw) {
    const s = String(raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!s) return "";
    if (s === "attention_required" || s === "attention_needed" || s === "awaiting_parts" || s === "awaiting") return "awaiting_parts";
    if (s === "scheduled" || s === "kitted") return "scheduled";
    if (s === "hold") return "hold";
    if (s === "on_order") return "on_order";
    if (s === "in_progress") return "in_progress";
    if (s === "contractor") return "contractor";
    if (s === "complete" || s === "completed") return "complete";
    return s;
  }

  function pillMeta(status) {
    if (status === "awaiting_parts") return { cls: "is-attn", text: "Attention Required" };
    if (status === "in_progress") return { cls: "is-progress", text: "In Progress" };
    if (status === "on_order") return { cls: "is-order", text: "On Order" };
    if (status === "contractor") return { cls: "is-contractor", text: "Contractor" };
    if (status === "scheduled") return { cls: "is-sched", text: "Kitted" };
    if (status === "complete") return { cls: "is-done", text: "Complete" };
    if (status === "hold") return { cls: "is-hold", text: "HOLD" };
    return { cls: "is-attn", text: "Attention Required" };
  }

  function setCount(id, val, mode) {
    const el = $(id);
    if (!el) return;
    el.textContent = String(val);
    el.classList.remove("is-alert", "is-ok");
    if (mode === "alert") el.classList.add("is-alert");
    if (mode === "ok") el.classList.add("is-ok");
  }

  function computeDaysSinceYmd(baseYmd) {
    const todayYmd = getTodayYmdChicago();
    const m1 = String(baseYmd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const m2 = String(todayYmd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m1 || !m2) return 0;
    const t1 = Date.UTC(Number(m1[1]), Number(m1[2]) - 1, Number(m1[3]), 12, 0, 0);
    const t2 = Date.UTC(Number(m2[1]), Number(m2[2]) - 1, Number(m2[3]), 12, 0, 0);
    return Math.max(0, Math.floor((t2 - t1) / 86400000));
  }

  function getLtiBaseYmd() {
    const raw = safeLoad(LTI_STORE_KEY);
    const saved = String(raw?.baseYmd || "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(saved) ? saved : LTI_DEFAULT_BASE_YMD;
  }

  function formatLongDateYmd(ymd) {
    const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(ymd || "");
    try {
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
      return dt.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
    } catch (_) {
      return ymd;
    }
  }

  function updateLtiCount() {
    const baseYmd = getLtiBaseYmd();
    const el = $("tvLtiDays");
    if (el) el.textContent = String(computeDaysSinceYmd(baseYmd));
    const sinceEl = $("tvLtiSince");
    if (sinceEl) sinceEl.textContent = `Since ${formatLongDateYmd(baseYmd)}`;
  }

  function updateClock() {
    updateLtiCount();
    const now = new Date();
    const tEl = $("tvClockTime");
    const dEl = $("tvClockDate");
    if (tEl) {
      tEl.textContent = now.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        timeZone: "America/Chicago"
      });
    }
    if (dEl) {
      dEl.textContent = now.toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        timeZone: "America/Chicago"
      });
    }
  }

  function formatBacklogTitle() {
    const labels = BL_FLAG_DEFS.filter((f) => state.selectedBlFlags.has(f.key)).map((f) => f.label);
    if (!labels.length) return "Backlog";
    return `Backlog — ${labels.join(" / ")}`;
  }

  function formatPmTitle() {
    const labels = PM_STATE_DEFS.filter((s) => state.selectedPmStates.has(s.key)).map((s) => s.label);
    if (!labels.length) return "PMs / PdMs";
    if (labels.length === 1) return `${labels[0]} PMs / PdMs`;
    if (labels.length === 2) return `${labels[0]} & ${labels[1]} PMs / PdMs`;
    return `${labels[0]}, ${labels[1]} & ${labels[2]} PMs / PdMs`;
  }

  function loadCommItems() {
    const raw = safeLoad(BRIEFING_KEY);
    return Array.isArray(raw?.items) ? raw.items : [];
  }

  function saveCommItems(items) {
    const payload = { items: Array.isArray(items) ? items : [] };
    const store = window.PortalApp?.Storage;
    if (store && typeof store.save === "function") {
      store.save(BRIEFING_KEY, payload);
    } else {
      try { localStorage.setItem(BRIEFING_KEY, JSON.stringify(payload)); } catch (_) {}
    }
  }

  function renderConfigComm() {
    const listEl = $("tvCommList");
    if (!listEl) return;
    const items = loadCommItems();

    if (!items.length) {
      listEl.innerHTML = `<div class="tv-commEmpty">No communication entries yet.</div>`;
      return;
    }

    listEl.innerHTML = items.map((it, idx) => {
      const id = String(it?.id || `idx_${idx}`);
      const text = String(it?.text || "").trim();
      const isOff = Boolean(it?.completed);
      return `
        <div class="tv-commRow ${isOff ? "is-off" : ""}" data-comm-id="${esc(id)}">
          <button type="button"
                  class="tv-commToggle ${isOff ? "is-off" : ""}"
                  data-comm-action="toggle"
                  aria-pressed="${isOff ? "false" : "true"}"
                  title="${isOff ? "Show on TV dashboards" : "Hide from TV dashboards"}">${isOff ? "Off" : "On"}</button>
          <span class="tv-commText">${esc(text)}</span>
          <button type="button"
                  class="tv-commDel"
                  data-comm-action="delete"
                  aria-label="Delete communication entry"
                  title="Delete entry">×</button>
        </div>
      `;
    }).join("");
  }

  function addCommItem(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return;
    const items = loadCommItems().slice();
    items.unshift({
      id: "comm_" + Date.now() + "_" + Math.floor(Math.random() * 1e4),
      text,
      completed: false,
      createdAt: Date.now()
    });
    saveCommItems(items);
    renderConfigComm();
    renderNotes();
  }

  function toggleCommItem(id) {
    const items = loadCommItems().map((it, idx) => {
      const curId = String(it?.id || `idx_${idx}`);
      if (curId !== id) return it;
      return { ...it, id: curId, completed: !Boolean(it?.completed) };
    });
    saveCommItems(items);
    renderConfigComm();
    renderNotes();
  }

  function deleteCommItem(id) {
    const items = loadCommItems().filter((it, idx) => {
      const curId = String(it?.id || `idx_${idx}`);
      return curId !== id;
    });
    saveCommItems(items);
    renderConfigComm();
    renderNotes();
  }

  function renderNotes() {
    const inner = $("tvNotesInner");
    if (!inner) return;
    const items = loadCommItems().filter((it) => !Boolean(it?.completed));
    setCount("tvNotesCount", items.length, items.length > 0 ? "" : "ok");

    if (!items.length) {
      inner.innerHTML = `<div class="tv-empty is-clear">No communication items.</div>`;
      return;
    }

    inner.innerHTML = items.map((it) => {
      const text = String(it?.text || "").trim();
      return `
        <div class="tv-noteRow">
          <span>${esc(text)}</span>
        </div>
      `;
    }).join("");
  }

  function renderStatusMonitor(items) {
    const inner = $("tvStatusInner");
    if (!inner) return;
    const list = (Array.isArray(items) ? items : []).filter((it) => {
      const subloc = String(it?.subLocation || it?.["Sub-Location"] || it?.sublocation || "").trim();
      const opLow = String(it?.operationalStatus || it?.["Operational Status"] || "").trim().toLowerCase();
      return matchesSelectedDepts(subloc) && (opLow === "down" || opLow === "reduced");
    });

    list.sort((a, b) => {
      const sa = String(a?.operationalStatus || a?.["Operational Status"] || "").toLowerCase();
      const sb = String(b?.operationalStatus || b?.["Operational Status"] || "").toLowerCase();
      return (sa === "down" ? 0 : 1) - (sb === "down" ? 0 : 1);
    });

    setCount("tvStatusCount", list.length, list.length > 0 ? "alert" : "ok");

    if (!list.length) {
      inner.innerHTML = `<div class="tv-empty is-clear">All Selected Assets Operational</div>`;
      return;
    }

    inner.innerHTML = list.map((it) => {
      const opLow = String(it?.operationalStatus || it?.["Operational Status"] || "").trim().toLowerCase();
      const isDown = opLow === "down";
      const asset = String(it?.assetDescription || it?.["Asset Description"] || it?.assetId || "Asset").trim();
      const issue = String(it?.workOrderDescription || it?.["WO Description"] || "").trim();
      return `
        <div class="tv-smCard ${isDown ? "is-down" : "is-reduced"}">
          <div class="tv-smTop">
            <span class="tv-smAsset">${esc(asset)}</span>
            <span class="tv-pill ${isDown ? "is-down" : "is-reduced"}">${isDown ? "DOWN" : "REDUCED"}</span>
          </div>
          ${issue ? `<div class="tv-smIssue">${esc(issue)}</div>` : ""}
        </div>
      `;
    }).join("");
  }

  function classifyPmDueState(it, todayYmd, tomorrowYmd) {
    const due = String(it?.["Compliance Finish"] || "").trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
      if (due < todayYmd) return "past_due";
      if (due === todayYmd) return "due_today";
      if (due === tomorrowYmd) return "due_tomorrow";
      return "";
    }
    const st = String(it?.["Due State"] || "").trim().toLowerCase();
    if (st === "past_due" || st === "due_today" || st === "due_tomorrow") return st;
    return "";
  }

  function saveManualStatus(taskNum, rawVal) {
    const key = String(taskNum || "").trim();
    if (!key) return;
    const val = String(rawVal || "").trim();
    const cur = safeLoad(STATUS_KEY);
    const next = (cur && typeof cur === "object") ? { ...cur } : {};
    if (!val) delete next[key];
    else next[key] = val;

    const store = window.PortalApp?.Storage;
    if (store && typeof store.save === "function") {
      store.save(STATUS_KEY, next);
    } else {
      try { localStorage.setItem(STATUS_KEY, JSON.stringify(next)); } catch (_) {}
    }
  }

  function filterBacklogItems(items, forPreview) {
    const statusMap = safeLoad(STATUS_KEY);

    const wanted = (Array.isArray(items) ? items : []).filter((it) => {
      const subloc = String(it?.Sublocation || it?.subLocation || it?.sublocation || "").trim();
      return matchesSelectedDepts(subloc);
    }).map((it) => {
      const taskNum = String(it?.["Task Number"] || it?.task || "").trim();
      const manualRaw = taskNum ? String(statusMap?.[taskNum] || "").trim() : "";
      const manual = normalizeBacklogStatus(manualRaw);
      const autoStatus = normalizeBacklogStatus(it?.["Auto Status"] || "");
      const eff = manual || autoStatus;
      return { item: it, taskNum, manual, autoStatus, eff };
    }).filter(({ manual, autoStatus }) => {
      if (forPreview) {
        // Manually overridden entries stay visible in Preview regardless of flag filter
        if (manual) return true;
        return state.selectedBlFlags.size > 0 && state.selectedBlFlags.has(autoStatus);
      }
      // TV Dashboard: hide manually overridden entries until returned to Auto
      if (manual) return false;
      return state.selectedBlFlags.size > 0 && state.selectedBlFlags.has(autoStatus);
    });

    wanted.sort((a, b) => {
      const ma = a.manual ? 1 : 0;
      const mb = b.manual ? 1 : 0;
      if (ma !== mb) return ma - mb;
      const ra = a.eff === "awaiting_parts" ? 0 : 1;
      const rb = b.eff === "awaiting_parts" ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return String(a.taskNum).localeCompare(String(b.taskNum), undefined, { numeric: true });
    });

    return wanted;
  }

  function filterPmItems(items) {
    if (state.selectedPmStates.size === 0) return [];
    const todayYmd = getTodayYmdChicago();
    const tomorrowYmd = addDaysToYmd(todayYmd, 1);

    const list = (Array.isArray(items) ? items : []).map((it) => {
      const subloc = String(it?.Sublocation || it?.subLocation || it?.sublocation || "").trim();
      const dueState = classifyPmDueState(it, todayYmd, tomorrowYmd);
      return { it, subloc, dueState };
    }).filter(({ subloc, dueState }) => {
      return matchesSelectedDepts(subloc) && dueState && state.selectedPmStates.has(dueState);
    });

    const rank = { past_due: 0, due_today: 1, due_tomorrow: 2 };
    list.sort((a, b) => {
      const ra = rank[a.dueState] ?? 9;
      const rb = rank[b.dueState] ?? 9;
      if (ra !== rb) return ra - rb;
      const da = String(a.it?.["Compliance Finish"] || "");
      const db = String(b.it?.["Compliance Finish"] || "");
      return da.localeCompare(db);
    });

    return list;
  }

  function xmlEsc(val) {
    return String(val ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&apos;");
  }

  function downloadXls(filename, sheetName, headers, rows) {
    const safeSheet = xmlEsc(String(sheetName || "Sheet1").replace(/[\\/*?:[\]]/g, " ").slice(0, 31));
    const headXml = headers.map((h) =>
      `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEsc(h)}</Data></Cell>`
    ).join("");
    const bodyXml = rows.map((row) =>
      `<Row>${row.map((v) =>
        `<Cell><Data ss:Type="String">${xmlEsc(v)}</Data></Cell>`
      ).join("")}</Row>`
    ).join("");

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<?mso-application progid="Excel.Sheet"?>` +
      `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"` +
      ` xmlns:o="urn:schemas-microsoft-com:office:office"` +
      ` xmlns:x="urn:schemas-microsoft-com:office:excel"` +
      ` xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">` +
      `<Styles>` +
      `<Style ss:ID="Default" ss:Name="Normal"><Font ss:Size="10" ss:FontName="Calibri"/></Style>` +
      `<Style ss:ID="hdr"><Font ss:Bold="1" ss:Size="10" ss:FontName="Calibri" ss:Color="#FFFFFF"/>` +
      `<Interior ss:Color="#1F2937" ss:Pattern="Solid"/></Style>` +
      `</Styles>` +
      `<Worksheet ss:Name="${safeSheet}">` +
      `<Table>` +
      `<Row>${headXml}</Row>` +
      bodyXml +
      `</Table>` +
      `<WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">` +
      `<FreezePanes/><FrozenNoSplit/><SplitHorizontal>1</SplitHorizontal><TopRowBottomPane>1</TopRowBottomPane>` +
      `</WorksheetOptions>` +
      `</Worksheet></Workbook>`;

    const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportBacklogXls() {
    const rows = state.lastFilteredBacklog;
    if (!rows.length) return;
    const todayYmd = getTodayYmdChicago();
    const headers = [
      "Task Number", "Status Flag", "Mode", "Description", "Asset Description",
      "Sublocation", "Promised By Date", "Task Type", "WO"
    ];
    const data = rows.map(({ item, taskNum, manual, eff }) => [
      taskNum,
      pillMeta(eff).text,
      manual ? "Manual (Hidden on TV)" : "Auto",
      item?.Description || item?.description || "",
      item?.["Asset Description"] || item?.assetDescription || "",
      item?.Sublocation || item?.subLocation || item?.sublocation || "",
      item?.["Promised By Date"] || "",
      item?.["Task Type"] || "",
      item?.WO || item?.wo || ""
    ]);
    downloadXls(`adubz-backlog-preview-${todayYmd}.xls`, "Backlog Preview", headers, data);
  }

  function exportPmXls() {
    const rows = state.lastFilteredPms;
    if (!rows.length) return;
    const todayYmd = getTodayYmdChicago();
    const headers = [
      "Task Number", "Due State", "Compliance Finish", "Assigned Tech",
      "Asset Description", "Sublocation", "Description", "Task Type", "WO", "Status"
    ];
    const data = rows.map(({ it, dueState }) => [
      it?.["Task Number"] || "",
      dueState === "past_due" ? "PAST DUE" : dueState === "due_today" ? "DUE TODAY" : "DUE TOMORROW",
      it?.["Compliance Finish"] || "",
      it?.["Assigned Tech"] || "Unassigned",
      it?.["Asset Description"] || "",
      it?.Sublocation || it?.subLocation || it?.sublocation || "",
      it?.Description || "",
      it?.["Task Type"] || "",
      it?.WO || "",
      it?.Status || ""
    ]);
    downloadXls(`adubz-pms-preview-${todayYmd}.xls`, "Due PMs Preview", headers, data);
  }

  function renderPreview() {
    const deptLabel = activeDeptLabels().join(" • ") || "No departments selected";
    const deptEl = $("tvPreviewDeptLabel");
    if (deptEl) deptEl.textContent = deptLabel;

    // Backlog Preview (includes manually overridden items so user can see & return them to Auto)
    const blTitleEl = $("tvPvBacklogTitle");
    if (blTitleEl) blTitleEl.textContent = formatBacklogTitle();
    const blRows = filterBacklogItems(state.backlogItems, true);
    state.lastFilteredBacklog = blRows;
    const blAttn = blRows.filter((w) => !w.manual && w.eff === "awaiting_parts").length;
    setCount("tvPvBacklogCount", blRows.length, blAttn > 0 ? "alert" : (blRows.length === 0 ? "ok" : ""));
    const blExportBtn = $("tvExportBacklogBtn");
    if (blExportBtn) blExportBtn.disabled = blRows.length === 0;

    const blBody = $("tvPvBacklogBody");
    if (blBody) {
      if (!blRows.length && state.selectedBlFlags.size === 0) {
        blBody.innerHTML = `<div class="tv-empty">No backlog flags selected.</div>`;
      } else if (!blRows.length) {
        blBody.innerHTML = `<div class="tv-empty is-clear">No Matching Backlog Items</div>`;
      } else {
        blBody.innerHTML = `
          <div class="tv-pvTableWrap">
            <table class="tv-pvTable">
              <thead>
                <tr>
                  <th>Task #</th>
                  <th>Flag</th>
                  <th>Description</th>
                  <th>Asset</th>
                  <th>Sublocation</th>
                  <th>Promised By</th>
                </tr>
              </thead>
              <tbody>
                ${blRows.map(({ item, taskNum, manual, autoStatus }) => {
                  const desc = String(item?.Description || item?.description || "").trim() || "—";
                  const asset = String(item?.["Asset Description"] || item?.assetDescription || "").trim() || "—";
                  const subloc = String(item?.Sublocation || item?.subLocation || item?.sublocation || "").trim() || "—";
                  const pbd = String(item?.["Promised By Date"] || "").trim() || "—";
                  const autoLabel = autoStatus ? `Auto (${pillMeta(autoStatus).text})` : "Auto";
                  const optionsHtml = BACKLOG_STATUS_OPTIONS.map((opt) => {
                    const text = opt.value === "" ? autoLabel : opt.label;
                    const sel = manual === opt.value ? "selected" : "";
                    return `<option value="${esc(opt.value)}" ${sel}>${esc(text)}</option>`;
                  }).join("");
                  return `
                    <tr class="${manual ? "is-manual" : ""}">
                      <td style="white-space:nowrap;font-weight:800;">#${esc(taskNum || "—")}</td>
                      <td style="white-space:nowrap;">
                        <div class="tv-pvSelectWrap">
                          <select class="tv-pvSelect ${manual ? "is-manual" : ""}" data-pv-task="${esc(taskNum)}" aria-label="Flag for task ${esc(taskNum)}">
                            ${optionsHtml}
                          </select>
                          ${manual ? `<span class="tv-pvManualTag">Hidden on TV</span>` : ""}
                        </div>
                      </td>
                      <td>${esc(desc)}</td>
                      <td>${esc(asset)}</td>
                      <td style="white-space:nowrap;">${esc(subloc)}</td>
                      <td style="white-space:nowrap;">${esc(pbd)}</td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        `;
      }
    }

    // PM / PdM Preview
    const pmTitleEl = $("tvPvPmTitle");
    if (pmTitleEl) pmTitleEl.textContent = formatPmTitle();
    const pmRows = filterPmItems(state.pastDueItems);
    state.lastFilteredPms = pmRows;
    const hasOverdue = pmRows.some((entry) => entry.dueState === "past_due");
    setCount("tvPvPmCount", pmRows.length, hasOverdue ? "alert" : (pmRows.length === 0 ? "ok" : ""));
    const pmExportBtn = $("tvExportPmBtn");
    if (pmExportBtn) pmExportBtn.disabled = pmRows.length === 0;

    const pmBody = $("tvPvPmBody");
    if (pmBody) {
      if (state.selectedPmStates.size === 0) {
        pmBody.innerHTML = `<div class="tv-empty">No PM / PdM filters selected.</div>`;
      } else if (!pmRows.length) {
        pmBody.innerHTML = `<div class="tv-empty is-clear">All Selected PMs &amp; PdMs Current</div>`;
      } else {
        pmBody.innerHTML = `
          <div class="tv-pvTableWrap">
            <table class="tv-pvTable">
              <thead>
                <tr>
                  <th>Task #</th>
                  <th>State</th>
                  <th>Due Date</th>
                  <th>Assigned Tech</th>
                  <th>Asset</th>
                  <th>Sublocation</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                ${pmRows.map(({ it, dueState }) => {
                  const rowCls =
                    dueState === "past_due" ? "is-overdue" :
                    dueState === "due_today" ? "is-due-today" :
                    "is-due-tomorrow";
                  const pillTxt =
                    dueState === "past_due" ? "PAST DUE" :
                    dueState === "due_today" ? "DUE TODAY" :
                    "DUE TOMORROW";
                  const taskNum = String(it?.["Task Number"] || "").trim() || "—";
                  const dueStr = formatDueShort(it?.["Compliance Finish"]);
                  const tech = String(it?.["Assigned Tech"] || "").trim() || "Unassigned";
                  const asset = String(it?.["Asset Description"] || "").trim() || "—";
                  const subloc = String(it?.Sublocation || it?.subLocation || it?.sublocation || "").trim() || "—";
                  const desc = String(it?.Description || "").trim() || "—";
                  return `
                    <tr class="${rowCls}">
                      <td style="white-space:nowrap;font-weight:800;">#${esc(taskNum)}</td>
                      <td style="white-space:nowrap;"><span class="tv-pill ${rowCls}">${pillTxt}</span></td>
                      <td style="white-space:nowrap;">${esc(dueStr)}</td>
                      <td style="white-space:nowrap;">${esc(tech)}</td>
                      <td>${esc(asset)}</td>
                      <td style="white-space:nowrap;">${esc(subloc)}</td>
                      <td>${esc(desc)}</td>
                    </tr>
                  `;
                }).join("")}
              </tbody>
            </table>
          </div>
        `;
      }
    }
  }

  function renderPastDue(items) {
    const titleEl = $("tvPmTitle");
    if (titleEl) titleEl.textContent = formatPmTitle();

    const inner = $("tvPmInner");
    if (!inner) return;

    if (state.selectedPmStates.size === 0) {
      setCount("tvPmCount", 0, "");
      inner.innerHTML = `<div class="tv-empty">No PM / PdM filters selected.</div>`;
      return;
    }

    const list = filterPmItems(items);
    state.lastFilteredPms = list;

    const hasOverdue = list.some((entry) => entry.dueState === "past_due");
    setCount("tvPmCount", list.length, hasOverdue ? "alert" : (list.length === 0 ? "ok" : ""));

    if (!list.length) {
      inner.innerHTML = `<div class="tv-empty is-clear">All Selected PMs &amp; PdMs Current</div>`;
      return;
    }

    inner.innerHTML = list.map(({ it, dueState }) => {
      const taskNum = String(it?.["Task Number"] || "").trim() || "—";
      const asset = String(it?.["Asset Description"] || "").trim() || String(it?.Sublocation || "").trim() || "Asset";
      const tech = String(it?.["Assigned Tech"] || "").trim() || "Unassigned";
      const dueStr = formatDueShort(it?.["Compliance Finish"]);

      const cardCls =
        dueState === "past_due" ? "is-overdue" :
        dueState === "due_today" ? "is-due-today" :
        "is-due-tomorrow";
      const pillCls = cardCls;
      const pillTxt =
        dueState === "past_due" ? "PAST DUE" :
        dueState === "due_today" ? "DUE TODAY" :
        "DUE TOMORROW";

      return `
        <div class="tv-pmCard ${cardCls}">
          <div class="tv-pmTop">
            <span class="tv-taskNum">#${esc(taskNum)}</span>
            <span class="tv-pill ${pillCls}">${pillTxt}</span>
          </div>
          <div class="tv-asset">${esc(asset)}</div>
          <div class="tv-pmMeta">
            <span class="tv-tech">${esc(tech)}</span>
            <span class="tv-due">${esc(dueStr)}</span>
          </div>
        </div>
      `;
    }).join("");
  }

  function renderNewTasks(items) {
    const inner = $("tvCurrentInner");
    if (!inner) return;
    const list = (Array.isArray(items) ? items : []).filter((it) => {
      const subloc = String(it?.Sublocation || it?.subLocation || it?.sublocation || "").trim();
      return matchesSelectedDepts(subloc);
    });
    const statusMap = safeLoad(STATUS_KEY);

    setCount("tvCurrentCount", list.length, list.length === 0 ? "ok" : "");

    if (!list.length) {
      inner.innerHTML = `<div class="tv-empty is-clear">No Active New Tasks</div>`;
      return;
    }

    inner.innerHTML = list.map((it) => {
      const taskNum = String(it?.["Task Number"] || "").trim() || "—";
      const asset = String(it?.["Asset Description"] || "").trim() || String(it?.Sublocation || "").trim() || "Asset";
      const opLow = String(it?.["Operating Status"] || "").trim().toLowerCase();
      const cardCls = opLow === "down" ? "is-down" : opLow === "reduced" ? "is-reduced" : "";
      const manual = taskNum !== "—" ? String(statusMap?.[taskNum] || "").trim() : "";
      const pill = pillMeta(normalizeBacklogStatus(manual || it?.["Auto Status"] || "awaiting_parts"));

      return `
        <div class="tv-ctCard ${cardCls}">
          <div class="tv-pmTop">
            <span class="tv-taskNum">#${esc(taskNum)}</span>
            <span class="tv-pill ${pill.cls}">${esc(pill.text)}</span>
          </div>
          <div class="tv-asset">${esc(asset)}</div>
        </div>
      `;
    }).join("");
  }

  function renderBacklog(items) {
    const titleEl = $("tvBacklogTitle");
    if (titleEl) titleEl.textContent = formatBacklogTitle();

    const inner = $("tvBacklogInner");
    if (!inner) return;

    if (state.selectedBlFlags.size === 0) {
      setCount("tvBacklogCount", 0, "");
      inner.innerHTML = `<div class="tv-empty">No backlog flags selected.</div>`;
      return;
    }

    const wanted = filterBacklogItems(items, false);
    if (!state.inPreview) state.lastFilteredBacklog = wanted;

    const attnCount = wanted.filter((w) => w.eff === "awaiting_parts").length;
    setCount("tvBacklogCount", wanted.length, attnCount > 0 ? "alert" : (wanted.length === 0 ? "ok" : ""));

    if (!wanted.length) {
      inner.innerHTML = `<div class="tv-empty is-clear">No Matching Backlog Items</div>`;
      return;
    }

    inner.innerHTML = wanted.map(({ item, taskNum, eff }) => {
      const desc = String(item?.Description || item?.description || "").trim() || "No description";
      const pill = pillMeta(eff);
      return `
        <div class="tv-blRow">
          <span class="tv-taskNum">#${esc(taskNum || "—")}</span>
          <span class="tv-blDesc">${esc(desc)}</span>
          <span class="tv-pill ${pill.cls}">${esc(pill.text)}</span>
        </div>
      `;
    }).join("");
  }

  function renderAllCached() {
    const label = activeDeptLabels().join(" • ");
    const deptEl = $("tvDeptLabel");
    if (deptEl) deptEl.textContent = label || "No departments selected";

    renderNotes();
    renderStatusMonitor(state.statusItems);
    renderPastDue(state.pastDueItems);
    renderNewTasks(state.newTaskItems);
    renderBacklog(state.backlogItems);
    renderPreview();
  }

  async function refreshAll() {
    const livePill = $("tvLivePill");
    const liveText = $("tvLiveText");
    const efp = window.PortalApp?.EFP;
    const store = window.PortalApp?.Storage;

    if (store && typeof store.init === "function") {
      try { await store.init(); } catch (_) {}
    }
    updateLtiCount();
    renderConfigComm();
    renderNotes();

    if (!efp) return;

    let anyError = false;
    let authProblem = false;

    const jobs = [
      efp.getStatusItems({ forceSync: false })
        .then((res) => {
          if (!res || res.ok !== true) throw new Error("status");
          state.statusItems = Array.isArray(res.items) ? res.items : [];
          renderStatusMonitor(state.statusItems);
        })
        .catch(() => { anyError = true; }),

      efp.getPastDue({ forceSync: false, limit: 500 })
        .then((res) => {
          if (!res || res.ok !== true) throw new Error("pastDue");
          state.pastDueItems = Array.isArray(res.items) ? res.items : [];
          renderPastDue(state.pastDueItems);
        })
        .catch(() => { anyError = true; }),

      efp.getNewTasks({ forceSync: false, limit: 200 })
        .then((res) => {
          if (!res || res.ok !== true) throw new Error("newTasks");
          state.newTaskItems = Array.isArray(res.items) ? res.items : [];
          renderNewTasks(state.newTaskItems);
        })
        .catch(() => { anyError = true; }),

      efp.getBacklog({ forceSync: false, limit: 500 })
        .then((res) => {
          if (!res || res.ok !== true) throw new Error("backlog");
          const list200 = Array.isArray(res.items200) ? res.items200 : [];
          const list19 = Array.isArray(res.items19) ? res.items19 : [];
          state.backlogItems = (list200.length || list19.length)
            ? list200.concat(list19)
            : (Array.isArray(res.items) ? res.items : []);
          renderBacklog(state.backlogItems);
        })
        .catch(() => { anyError = true; }),

      efp.getTokenStatus()
        .then((res) => {
          if (res?.ok && res?.tokenStatus && (!res.tokenStatus.hasToken || res.tokenStatus.isExpired || res.tokenStatus.missingTenant)) {
            authProblem = true;
          }
        })
        .catch(() => {})
    ];

    await Promise.allSettled(jobs);

    if (livePill && liveText) {
      if (authProblem) {
        livePill.classList.add("is-warn");
        liveText.textContent = "Session Refresh Needed";
      } else if (anyError) {
        livePill.classList.add("is-warn");
        liveText.textContent = "Partial Update";
      } else {
        livePill.classList.remove("is-warn");
        const ts = new Date().toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
          timeZone: "America/Chicago"
        });
        liveText.textContent = `Updated ${ts}`;
      }
    }

    renderPreview();
    const pvPill = $("tvPreviewLivePill");
    const pvText = $("tvPreviewLiveText");
    if (pvPill && pvText && livePill && liveText) {
      pvPill.classList.toggle("is-warn", livePill.classList.contains("is-warn"));
      pvText.textContent = liveText.textContent;
    }
  }

  function syncConfigUI() {
    document.querySelectorAll(".tv-toggleBtn[data-dept]").forEach((btn) => {
      const active = state.selectedDepts.has(btn.getAttribute("data-dept"));
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    document.querySelectorAll(".tv-toggleBtn[data-blflag]").forEach((btn) => {
      const active = state.selectedBlFlags.has(btn.getAttribute("data-blflag"));
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    document.querySelectorAll(".tv-toggleBtn[data-pmstate]").forEach((btn) => {
      const active = state.selectedPmStates.has(btn.getAttribute("data-pmstate"));
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    const noneSelected = state.selectedDepts.size === 0;
    const launchBtn = $("tvLaunchBtn");
    if (launchBtn) launchBtn.disabled = noneSelected;
    const previewBtn = $("tvPreviewBtn");
    if (previewBtn) previewBtn.disabled = noneSelected;
  }

  function showDashboard() {
    if (state.selectedDepts.size === 0) return;
    state.inDashboard = true;
    state.inPreview = false;

    const cfg = $("tvConfigScreen");
    const pv = $("tvPreviewScreen");
    const root = $("tvRoot");
    if (cfg) cfg.hidden = true;
    if (pv) pv.hidden = true;
    if (root) root.hidden = false;

    renderAllCached();
    refreshAll();

    if (!state.pollTimer) {
      state.pollTimer = setInterval(() => {
        if (!document.hidden && state.inDashboard) refreshAll();
      }, POLL_MS);
    }
  }

  function showPreview() {
    if (state.selectedDepts.size === 0) return;
    state.inDashboard = false;
    state.inPreview = true;

    const cfg = $("tvConfigScreen");
    const root = $("tvRoot");
    const pv = $("tvPreviewScreen");
    if (cfg) cfg.hidden = true;
    if (root) root.hidden = true;
    if (pv) {
      pv.hidden = false;
      pv.scrollTop = 0;
    }

    renderAllCached();
    refreshAll();
  }

  function showConfig() {
    state.inDashboard = false;
    state.inPreview = false;
    const cfg = $("tvConfigScreen");
    const root = $("tvRoot");
    const pv = $("tvPreviewScreen");
    if (root) root.hidden = true;
    if (pv) pv.hidden = true;
    if (cfg) cfg.hidden = false;
    syncConfigUI();
    renderConfigComm();
  }

  function wireControls() {
    const deptGroup = $("tvDeptToggles");
    if (deptGroup) {
      deptGroup.addEventListener("click", (e) => {
        const btn = e.target.closest(".tv-toggleBtn[data-dept]");
        if (!btn) return;
        const k = btn.getAttribute("data-dept");
        if (!VALID_DEPT_KEYS.has(k)) return;
        if (state.selectedDepts.has(k)) state.selectedDepts.delete(k);
        else state.selectedDepts.add(k);
        syncConfigUI();
      });
    }

    const blGroup = $("tvBacklogToggles");
    if (blGroup) {
      blGroup.addEventListener("click", (e) => {
        const btn = e.target.closest(".tv-toggleBtn[data-blflag]");
        if (!btn) return;
        const k = btn.getAttribute("data-blflag");
        if (!VALID_BL_KEYS.has(k)) return;
        if (state.selectedBlFlags.has(k)) state.selectedBlFlags.delete(k);
        else state.selectedBlFlags.add(k);
        syncConfigUI();
      });
    }

    const pmGroup = $("tvPmToggles");
    if (pmGroup) {
      pmGroup.addEventListener("click", (e) => {
        const btn = e.target.closest(".tv-toggleBtn[data-pmstate]");
        if (!btn) return;
        const k = btn.getAttribute("data-pmstate");
        if (!VALID_PM_KEYS.has(k)) return;
        if (state.selectedPmStates.has(k)) state.selectedPmStates.delete(k);
        else state.selectedPmStates.add(k);
        syncConfigUI();
      });
    }

    const selectAllBtn = $("tvSelectAllBtn");
    if (selectAllBtn) {
      selectAllBtn.addEventListener("click", () => {
        state.selectedDepts = new Set(DEPT_DEFS.map((d) => d.key));
        syncConfigUI();
      });
    }

    const clearAllBtn = $("tvClearAllBtn");
    if (clearAllBtn) {
      clearAllBtn.addEventListener("click", () => {
        state.selectedDepts.clear();
        syncConfigUI();
      });
    }

    const launchBtn = $("tvLaunchBtn");
    if (launchBtn) {
      launchBtn.addEventListener("click", () => showDashboard());
    }

    const previewBtn = $("tvPreviewBtn");
    if (previewBtn) {
      previewBtn.addEventListener("click", () => showPreview());
    }

    const previewBackBtn = $("tvPreviewBackBtn");
    if (previewBackBtn) {
      previewBackBtn.addEventListener("click", () => showConfig());
    }

    const exportBlBtn = $("tvExportBacklogBtn");
    if (exportBlBtn) {
      exportBlBtn.addEventListener("click", () => exportBacklogXls());
    }

    const exportPmBtn = $("tvExportPmBtn");
    if (exportPmBtn) {
      exportPmBtn.addEventListener("click", () => exportPmXls());
    }

    const pvBlBody = $("tvPvBacklogBody");
    if (pvBlBody) {
      pvBlBody.addEventListener("change", (e) => {
        const sel = e.target.closest("select.tv-pvSelect[data-pv-task]");
        if (!sel) return;
        const taskNum = sel.getAttribute("data-pv-task");
        saveManualStatus(taskNum, sel.value);
        renderPreview();
        renderBacklog(state.backlogItems);
      });
    }

    // Days Since Last Recordable Incident number serves as the Back button to configuration
    const ltiBtn = $("tvLtiDays");
    if (ltiBtn) {
      ltiBtn.addEventListener("click", () => showConfig());
    }

    // Persistent Communication module on Configuration page (synced via PortalStateKV)
    const commForm = $("tvCommForm");
    const commInput = $("tvCommInput");
    if (commForm && commInput) {
      commForm.addEventListener("submit", (e) => {
        e.preventDefault();
        addCommItem(commInput.value);
        commInput.value = "";
        commInput.focus();
      });
    }

    const commList = $("tvCommList");
    if (commList) {
      commList.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-comm-action]");
        if (!btn) return;
        const row = btn.closest("[data-comm-id]");
        if (!row) return;
        const id = row.getAttribute("data-comm-id");
        const act = btn.getAttribute("data-comm-action");
        if (act === "toggle") toggleCommItem(id);
        else if (act === "delete") deleteCommItem(id);
      });
    }
  }

  async function boot() {
    applyUrlParamsIfAny();
    updateClock();
    setInterval(updateClock, 1000);
    syncConfigUI();
    renderConfigComm();
    wireControls();

    const store = window.PortalApp?.Storage;
    if (store && typeof store.init === "function") {
      try {
        await store.init();
        renderConfigComm();
        renderNotes();
      } catch (_) {}
    }

    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("view") === "tv") {
        showDashboard();
      }
    } catch (_) {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
