(function () {
  "use strict";

  console.log("[ScheduledPMs] build 2026-12-26_01 loaded");

  const TEAM = ["Shelly Williams", "Maxwell Sepulvado", "Josh Lingle"];
  const TOGGLE_KEY = "adubz_sched_pm_techs_v1";
  const POLL_MS = 5 * 60 * 1000;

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

  function loadVisibility() {
    const defaults = {};
    TEAM.forEach((name) => { defaults[name] = true; });
    try {
      const parsed = JSON.parse(localStorage.getItem(TOGGLE_KEY) || "null");
      if (!parsed || typeof parsed !== "object") return defaults;
      TEAM.forEach((name) => {
        defaults[name] = parsed[name] !== false;
      });
      return defaults;
    } catch (_) {
      return defaults;
    }
  }

  function saveVisibility(vis) {
    try {
      localStorage.setItem(TOGGLE_KEY, JSON.stringify(vis));
    } catch (_) {}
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

  function formatDayHeading(ymd) {
    const m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return ymd;
    try {
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
      return dt.toLocaleDateString("en-US", {
        weekday: "long",
        month: "short",
        day: "numeric",
        timeZone: "UTC"
      });
    } catch (_) {
      return ymd;
    }
  }

  function formatShortDate(raw) {
    const s = String(raw || "").trim();
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return s || "—";
    try {
      const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
      return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    } catch (_) {
      return s;
    }
  }

  function render(state) {
    const daysEl = $("spmDays");
    const totalEl = $("spmTotalLabel");
    const weekEl = $("spmWeekRange");
    if (!daysEl) return;

    if (weekEl && state.weekStartYmd && state.weekEndYmd) {
      weekEl.textContent = `Shift Week: ${formatDayHeading(state.weekStartYmd)} – ${formatDayHeading(state.weekEndYmd)}`;
    }

    const items = Array.isArray(state.items) ? state.items : [];
    const vis = state.visibleTechs;

    // Count per tech across full shift week
    const counts = {};
    TEAM.forEach((n) => { counts[n] = 0; });
    items.forEach((it) => {
      const t = String(it?.Tech || "").trim();
      if (t in counts) counts[t] += 1;
    });

    // Update toggle buttons
    TEAM.forEach((name) => {
      const btn = document.querySelector(`button[data-tech="${CSS.escape(name)}"]`);
      const badge = document.querySelector(`[data-count-for="${CSS.escape(name)}"]`);
      if (badge) badge.textContent = String(counts[name] || 0);
      if (btn) {
        const shown = vis[name] !== false;
        btn.setAttribute("aria-pressed", shown ? "true" : "false");
        btn.classList.toggle("is-active", shown);
        btn.classList.toggle("is-hidden", !shown);
      }
    });

    if (state.error && !items.length) {
      daysEl.innerHTML = `<div class="spm-empty">${esc(state.error)}</div>`;
      if (totalEl) totalEl.textContent = "Unavailable";
      return;
    }

    const visibleItems = items.filter((it) => {
      const t = String(it?.Tech || "").trim();
      return vis[t] !== false;
    });

    if (totalEl) {
      totalEl.textContent = `${visibleItems.length} of ${items.length} shown`;
    }

    if (!items.length) {
      daysEl.innerHTML = `<div class="spm-empty">No PMs or PdMs scheduled for this shift week (Monday – Sunday).</div>`;
      return;
    }

    if (!visibleItems.length) {
      daysEl.innerHTML = `<div class="spm-empty">All technicians are currently hidden. Click a technician pill above to show their PMs.</div>`;
      return;
    }

    // Group strictly by Scheduled Date; only days with >= 1 visible item render
    const byDay = new Map();
    visibleItems.forEach((it) => {
      const ymd = String(it?.["Scheduled Date"] || "").trim().slice(0, 10);
      if (!ymd) return;
      if (!byDay.has(ymd)) byDay.set(ymd, []);
      byDay.get(ymd).push(it);
    });

    const sortedDays = Array.from(byDay.keys()).sort();
    const todayYmd = getTodayYmdChicago();

    daysEl.innerHTML = sortedDays.map((ymd) => {
      const dayItems = byDay.get(ymd) || [];
      if (!dayItems.length) return "";
      const isToday = ymd === todayYmd;

      const cardsHtml = dayItems.map((it) => {
        const taskNum = String(it?.["Task Number"] || "").trim() || "—";
        const taskType = String(it?.["Task Type"] || "PM").trim().toUpperCase();
        const asset = String(it?.["Asset Description"] || it?.Sublocation || "Asset").trim();
        const desc = String(it?.Description || "").trim();
        const tech = String(it?.Tech || "").trim();
        const subloc = String(it?.Sublocation || "").trim();
        const compDue = String(it?.["Compliance Finish"] || "").trim();
        const estMin = String(it?.["Est Minutes"] || "").trim();
        const subInfo = [
          subloc,
          compDue ? `Comp: ${formatShortDate(compDue)}` : "",
          estMin ? `${estMin}m` : ""
        ].filter(Boolean).join(" • ");

        return `
          <article class="spm-taskCard">
            <div class="spm-taskTop">
              <span class="spm-taskNum">#${esc(taskNum)}</span>
              <span class="spm-typePill">${esc(taskType)}</span>
            </div>
            <div class="spm-asset">${esc(asset)}</div>
            ${desc ? `<div class="spm-desc">${esc(desc)}</div>` : ""}
            <div class="spm-meta">
              <span class="spm-techPill">${esc(tech)}</span>
              ${subInfo ? `<span>${esc(subInfo)}</span>` : ""}
            </div>
          </article>
        `;
      }).join("");

      return `
        <section class="spm-dayCard ${isToday ? "is-today" : ""}" data-day="${esc(ymd)}">
          <div class="spm-dayHead">
            <div class="spm-dayTitle">
              <span>${esc(formatDayHeading(ymd))}</span>
              ${isToday ? `<span class="spm-todayTag">Today</span>` : ""}
            </div>
            <span class="spm-dayCount">${dayItems.length}</span>
          </div>
          <div class="spm-grid">${cardsHtml}</div>
        </section>
      `;
    }).join("");
  }

  async function boot() {
    const state = {
      items: [],
      weekStartYmd: "",
      weekEndYmd: "",
      visibleTechs: loadVisibility(),
      error: ""
    };

    const refreshBtn = $("spmRefreshBtn");
    const togglesWrap = $("spmTechToggles");

    function setBusy(busy) {
      if (!refreshBtn) return;
      refreshBtn.disabled = !!busy;
      refreshBtn.textContent = busy ? "Loading…" : "Refresh";
    }

    async function load(forceSync = false) {
      setBusy(true);
      try {
        const res = await window.PortalApp?.EFP?.getScheduledPms({ forceSync });
        if (!res || res.ok !== true) {
          throw new Error(res?.error || "Scheduled PMs unavailable.");
        }
        state.items = Array.isArray(res.items) ? res.items : [];
        state.weekStartYmd = String(res.weekStartYmd || "").trim();
        state.weekEndYmd = String(res.weekEndYmd || "").trim();
        state.error = "";
        render(state);
      } catch (err) {
        console.warn("[ScheduledPMs] load failed:", err);
        state.error = "Scheduled PMs unavailable.";
        render(state);
      } finally {
        setBusy(false);
      }
    }

    if (togglesWrap) {
      togglesWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-tech]");
        if (!btn) return;
        const tech = String(btn.getAttribute("data-tech") || "").trim();
        if (!tech || !(tech in state.visibleTechs)) return;
        state.visibleTechs[tech] = !state.visibleTechs[tech];
        saveVisibility(state.visibleTechs);
        render(state);
      });
    }

    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => load(true));
    }

    const store = window.PortalApp?.Storage;
    if (store && typeof store.init === "function") {
      try { await store.init(); } catch (_) {}
    }

    await load(false);

    setInterval(() => {
      if (!document.hidden) load(false);
    }, POLL_MS);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
