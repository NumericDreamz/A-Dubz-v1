// js/statusPage.js — A-Dubz v1 Status Monitor (Down & Reduced ONLY)
(function () {
  "use strict";

  console.log("[A-Dubz StatusPage] loaded");

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function isDown(st) {
    return String(st || "").trim().toLowerCase() === "down";
  }

  function isReduced(st) {
    return String(st || "").trim().toLowerCase() === "reduced";
  }

  function parseDateMaybe(v) {
    const s = String(v || "").trim();
    if (!s) return 0;
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : 0;
  }

  function prettyTime(ts) {
    try {
      return new Date(ts).toLocaleString("en-US", { timeZone: "America/Chicago" });
    } catch (_) {
      return "";
    }
  }

  function formatCstMinute(isoString) {
    const ms = parseDateMaybe(isoString);
    if (!ms) return "";

    try {
      const fmt = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Chicago",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false
      });

      const parts = fmt.formatToParts(new Date(ms));
      const get = (type) => parts.find(p => p.type === type)?.value || "";
      const y = get("year");
      const m = get("month");
      const d = get("day");
      const hh = get("hour");
      const mm = get("minute");
      if (y && m && d && hh && mm) return `${y}-${m}-${d} ${hh}:${mm}`;
      return "";
    } catch (_) {
      return "";
    }
  }

  async function loadStatus(forceSync = false) {
    if (window.PortalApp?.EFP?.getStatusItems) {
      return await window.PortalApp.EFP.getStatusItems({ forceSync });
    }
    throw new Error("PortalApp.EFP.getStatusItems unavailable");
  }

  function field(label, value) {
    const v = String(value ?? "").trim();
    const shown = v ? esc(v) : `<span style="opacity:.45">—</span>`;
    return `
      <div class="sm-field">
        <div class="sm-label">${esc(label)}</div>
        <div class="sm-value">${shown}</div>
      </div>`;
  }

  function pickAssetLine(item) {
    const assetId = String(item?.assetId || "").trim();
    const eqId = String(item?.equipmentId || "").trim();
    const left = assetId ? assetId : (eqId ? `EQ ${eqId}` : "Unknown Asset");
    const assetDesc = String(item?.assetDescription || "").trim();
    const subLoc = String(item?.subLocation || "").trim();

    const parts = [left];
    if (assetDesc) parts.push(assetDesc);
    if (subLoc) parts.push(subLoc);
    return parts.join("; ");
  }

  function pillHtml(item) {
    const st = String(item?.operationalStatus || "").trim();
    if (isDown(st)) return `<div class="sm-pill down" title="Down"><span class="sm-dot"></span>Down</div>`;
    if (isReduced(st)) return `<div class="sm-pill reduced" title="Reduced"><span class="sm-dot"></span>Reduced</div>`;
    return `<div class="sm-pill open" title="Open"><span class="sm-dot"></span>Open</div>`;
  }

  function rowClass(item) {
    const st = String(item?.operationalStatus || "").trim();
    if (isDown(st)) return "sm-row is-down";
    if (isReduced(st)) return "sm-row is-reduced";
    return "sm-row";
  }

  function buildDetails(item) {
    const parts = [
      field("Work Order #", item?.workOrderNumber),
      field("Operational Status", item?.operationalStatus),
      field("WO Status", item?.workOrderStatus),
      field("WO Description", item?.workOrderDescription),
      field("Asset Id", item?.assetId),
      field("Equipment ID", item?.equipmentId),
      field("Asset Description", item?.assetDescription),
      field("Criticality", item?.equipmentCriticality),
      field("Priority", item?.workOrderPriority),
      field("WO Type", item?.workOrderType),
      field("Task Template", item?.taskTemplate),
      field("Site", item?.site),
      field("Sub-location", item?.subLocation),
      field("Bldg Location", item?.bldgLocation),
      field("Work Order Date/Time", item?.workOrderDateTime),
      field("Escalated At", item?.escalatedAt),
      field("Assigned Technician", item?.assignedTechnician),
      field("Notes", item?.notes)
    ];
    return `<div class="sm-card">${parts.join("")}</div>`;
  }

  function render(data) {
    const list = $("smList");
    if (!list) return;

    if (!data || data.ok !== true) {
      const err = esc(data?.error || "Unknown error");
      list.innerHTML = `<div class="sm-empty">Status fetch failed: ${err}</div>`;
      return;
    }

    const items = (Array.isArray(data.items) ? data.items : [])
      .filter(it => isDown(it?.operationalStatus) || isReduced(it?.operationalStatus));

    items.sort((a, b) => {
      const aDown = isDown(a?.operationalStatus) ? 1 : 0;
      const bDown = isDown(b?.operationalStatus) ? 1 : 0;
      if (aDown !== bDown) return bDown - aDown;
      const at = parseDateMaybe(a?.escalatedAt) || parseDateMaybe(a?.emailReceivedAt);
      const bt = parseDateMaybe(b?.escalatedAt) || parseDateMaybe(b?.emailReceivedAt);
      return bt - at;
    });

    let downCount = 0;
    let reducedCount = 0;
    for (const it of items) {
      if (isDown(it?.operationalStatus)) downCount++;
      else if (isReduced(it?.operationalStatus)) reducedCount++;
    }

    const downEl = $("smDownCount");
    const redEl = $("smReducedCount");
    if (downEl) downEl.textContent = String(downCount);
    if (redEl) redEl.textContent = String(reducedCount);

    const updatedEl = $("smUpdated");
    if (updatedEl) updatedEl.textContent = "Last update: " + prettyTime(Date.now());

    if (!items.length) {
      list.innerHTML = `<div class="sm-empty">No Down or Reduced equipment right now.</div>`;
      return;
    }

    let html = "";
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const wo = String(it?.workOrderNumber || "").trim() || ("row_" + i);
      const problem = String(it?.workOrderDescription || "").trim();
      const woText = String(it?.workOrderNumber || "").trim();
      const stampRaw = String(it?.escalatedAt || it?.emailReceivedAt || "").trim();
      const stamp = formatCstMinute(stampRaw) || "";

      html += `
        <div class="${rowClass(it)}" data-wo="${esc(wo)}">
          <div class="sm-rowTop">
            <div class="sm-rowMain">
              <div class="sm-asset" title="${esc(pickAssetLine(it))}">${esc(pickAssetLine(it))}</div>
              <div class="sm-wo">WO: ${esc(woText || "—")}${stamp ? `  <span style="opacity:0.55; padding:0 6px;">•</span>  ${esc(stamp)}` : ""}</div>
              <div class="sm-desc" title="${esc(problem)}">${esc(problem || "—")}</div>
            </div>
            <div class="sm-right">
              ${pillHtml(it)}
              <button class="sm-toggle" type="button" data-action="toggle" aria-label="Toggle details">+</button>
            </div>
          </div>
          <div class="sm-details">${buildDetails(it)}</div>
        </div>`;
    }

    list.innerHTML = html;
  }

  async function refresh(forceSync = false) {
    const list = $("smList");
    if (list && (forceSync || !list.querySelector(".sm-row"))) {
      list.textContent = "Loading status…";
    }

    try {
      const data = await loadStatus(forceSync);
      if (data?.syncWarning) console.warn("[A-Dubz StatusPage]", data.syncWarning);
      render(data);
    } catch (err) {
      render({ ok: false, error: String(err && err.message ? err.message : err) });
    }
  }

  function wire() {
    const list = $("smList");
    const btn = $("smRefresh");
    if (btn) btn.addEventListener("click", () => refresh(true));

    if (list && !list.__smWired) {
      list.__smWired = true;
      list.addEventListener("click", (e) => {
        const toggleBtn = e.target && e.target.closest ? e.target.closest("[data-action='toggle']") : null;
        if (!toggleBtn) return;
        const row = toggleBtn.closest(".sm-row");
        if (!row) return;
        const details = row.querySelector(".sm-details");
        if (!details) return;
        const open = details.style.display === "block";
        details.style.display = open ? "none" : "block";
        toggleBtn.textContent = open ? "+" : "−";
      });
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    wire();
    refresh(false);
    setInterval(() => {
      if (!document.hidden) refresh(false);
    }, 60 * 1000);
  });
})();
