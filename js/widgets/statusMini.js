// js/widgets/statusMini.js — A-Dubz v1 (Down & Reduced ONLY; no green Completed section)
(function () {
  "use strict";

  console.log("[A-Dubz StatusMini] loaded");

  window.PortalWidgets = window.PortalWidgets || {};

  const DEFAULTS = { timeoutMs: 10000 };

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

  async function loadStatus(forceSync = false) {
    if (window.PortalApp?.EFP?.getStatusItems) {
      return await window.PortalApp.EFP.getStatusItems({ forceSync });
    }
    throw new Error("PortalApp.EFP.getStatusItems unavailable");
  }

  function pickAssetDesc(item) {
    return String(item?.assetDescription || "").trim();
  }

  function pickProblemDesc(item) {
    return String(
      item?.workOrderDescription ||
      item?.notes ||
      item?.subject ||
      ""
    ).trim();
  }

  function pickAssetId(item) {
    const assetId = String(item?.assetId || "").trim();
    const eqId = String(item?.equipmentId || "").trim();
    if (assetId) return assetId;
    if (eqId) return "EQ " + eqId;
    return "—";
  }

  function itemClass(item) {
    const st = String(item?.operationalStatus || "").trim();
    if (isDown(st)) return "smini-item is-down";
    if (isReduced(st)) return "smini-item is-reduced";
    return "smini-item";
  }

  function sortNewestFirst(a, b) {
    const at = parseDateMaybe(a?.escalatedAt) || parseDateMaybe(a?.emailReceivedAt);
    const bt = parseDateMaybe(b?.escalatedAt) || parseDateMaybe(b?.emailReceivedAt);
    return bt - at;
  }

  function renderCounts(root, items) {
    let down = 0;
    let reduced = 0;

    for (const it of items) {
      if (isDown(it?.operationalStatus)) down++;
      else if (isReduced(it?.operationalStatus)) reduced++;
    }

    const downEl = root.querySelector("#sminiDownCount");
    const redEl = root.querySelector("#sminiReducedCount");

    if (downEl) downEl.textContent = String(down);
    if (redEl) redEl.textContent = String(reduced);
  }

  function filterItems(items, cat) {
    if (cat === "down") {
      return items.filter(it => isDown(it?.operationalStatus)).sort(sortNewestFirst);
    }
    if (cat === "reduced") {
      return items.filter(it => isReduced(it?.operationalStatus)).sort(sortNewestFirst);
    }
    return [];
  }

  function anySelected(state) {
    return !!(state?.cats?.down || state?.cats?.reduced);
  }

  function renderList(root, items, state) {
    const wrap = root.querySelector("#sminiListWrap");
    const list = root.querySelector("#sminiList");
    if (!wrap || !list) return;

    if (!anySelected(state)) {
      wrap.classList.remove("is-open");
      list.innerHTML = "";
      return;
    }

    wrap.classList.add("is-open");

    const order = ["down", "reduced"];
    let html = "";

    for (const cat of order) {
      if (!state.cats[cat]) continue;

      const filtered = filterItems(items, cat);
      if (!filtered.length) {
        const label = cat === "down" ? "Down" : "Reduced";
        html += `<div class="smini-empty">No ${esc(label)} items.</div>`;
        continue;
      }

      for (let i = 0; i < filtered.length; i++) {
        const it = filtered[i];
        const wo = String(it?.workOrderNumber || "").trim() || "—";
        const assetId = pickAssetId(it);
        const assetDesc = pickAssetDesc(it) || "—";
        const problem = pickProblemDesc(it) || "—";

        const line1 = `WO ${wo} • ${assetId} • ${assetDesc}`;

        html += `
          <div class="${esc(itemClass(it))}">
            <div class="smini-line1" title="${esc(line1)}">
              <span class="smini-wo">WO ${esc(wo)}</span>
              <span class="smini-sep">•</span>
              <span class="smini-assetId">${esc(assetId)}</span>
              <span class="smini-sep">•</span>
              <span class="smini-assetDesc">${esc(assetDesc)}</span>
            </div>
            <div class="smini-line2" title="${esc(problem)}">${esc(problem)}</div>
          </div>`;
      }
    }

    list.innerHTML = html;
  }

  function setActive(root, state) {
    const btns = Array.from(root.querySelectorAll(".smini-badge[data-cat]"));
    btns.forEach(b => {
      const c = String(b.getAttribute("data-cat") || "");
      const is = !!state?.cats?.[c];
      b.classList.toggle("is-active", is);
      b.setAttribute("aria-pressed", is ? "true" : "false");
    });
  }

  function wire(root, state) {
    if (state.__wired) return;
    state.__wired = true;

    const refreshBtn = root.querySelector("#sminiRefresh");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => refresh(root, state, true));
    }

    root.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".smini-badge[data-cat]") : null;
      if (!btn) return;

      const cat = String(btn.getAttribute("data-cat") || "");
      if (!cat) return;

      state.cats[cat] = !state.cats[cat];
      setActive(root, state);
      renderList(root, state.items, state);
    });
  }

  async function refresh(root, state, forceSync = false) {
    const list = root.querySelector("#sminiList");
    if (list && anySelected(state)) list.innerHTML = `<div class="smini-empty">Loading…</div>`;

    try {
      const data = await loadStatus(forceSync);
      if (!data || data.ok !== true) {
        throw new Error(String(data?.error || "Status fetch failed"));
      }
      if (data.syncWarning) console.warn("[A-Dubz StatusMini]", data.syncWarning);

      const items = (Array.isArray(data.items) ? data.items : [])
        .filter(it => isDown(it?.operationalStatus) || isReduced(it?.operationalStatus));
      items.sort(sortNewestFirst);

      state.items = items;
      renderCounts(root, state.items);
      renderList(root, state.items, state);
    } catch (err) {
      if (anySelected(state)) {
        const wrap = root.querySelector("#sminiListWrap");
        const listEl = root.querySelector("#sminiList");
        if (wrap && listEl) {
          wrap.classList.add("is-open");
          listEl.innerHTML = `<div class="smini-empty">Status fetch failed: ${esc(err?.message || String(err))}</div>`;
        }
      }
      console.warn("[A-Dubz StatusMini] refresh failed:", err);
    }
  }

  function init(rootId) {
    const root = (typeof rootId === "string") ? document.getElementById(rootId) : rootId;
    if (!root) return;

    const state = { items: [], cats: { down: false, reduced: false }, __wired: false };
    wire(root, state);
    setActive(root, state);
    refresh(root, state, false);

    if (!root.__sminiPollTimer) {
      root.__sminiPollTimer = setInterval(() => {
        if (!document.hidden) refresh(root, state, false);
      }, 60 * 1000);
    }
  }

  window.PortalWidgets.StatusMini = { init };
})();
