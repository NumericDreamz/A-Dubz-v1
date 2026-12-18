(function () {
  "use strict";

  function $(id) { return document.getElementById(id); }

  function getEnv() {
    return (window.PortalApp && window.PortalApp.Env) ? window.PortalApp.Env : null;
  }

  function escapeHtml(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function applyEnvMarker(label) {
    const marker = $("atsEnvMarker");
    if (!marker) return;

    const text = (label || "").toString().trim();
    if (!text) {
      marker.innerHTML = "";
      marker.style.display = "none";
      return;
    }

    marker.style.display = "block";
    marker.innerHTML = `
      <div class="ats-env-marker__line"></div>
      <div class="ats-env-marker__label">${escapeHtml(text)}</div>
      <div class="ats-env-marker__line"></div>
    `;
  }

  function shortUrl(u) {
    try {
      const url = new URL(u);
      return url.host + url.pathname.replace(/\/+$/, "");
    } catch (_) {
      return (u || "").toString().slice(0, 60);
    }
  }

  function datasetLocalKeys(datasetKey) {
    return {
      master: `ats_portal_state_v1:${datasetKey}`,
      cache: `portal_state_cache_v1:${datasetKey}`,
      lastSync: `ats_portal_last_sync_date_v1:${datasetKey}`
    };
  }

  const THEME_KEY = "ats_portal_theme_mode_v1";

  function getThemeMode() {
    const v = (localStorage.getItem(THEME_KEY) || "").toString().trim().toLowerCase();
    return (v === "light" || v === "dark") ? v : "dark";
  }

  function applyTheme(mode) {
    const m = (mode === "light") ? "light" : "dark";
    try { localStorage.setItem(THEME_KEY, m); } catch (_) {}

    const api = window.PortalApp && window.PortalApp.Theme;
    if (api && typeof api.set === "function") {
      api.set(m);
    } else {
      document.documentElement.setAttribute("data-theme", m);
    }

    const label = $("themeLabel");
    if (label) label.textContent = (m === "dark") ? "Dark" : "Light";
  }

  function initThemeToggle() {
    const t = $("themeDark");
    if (!t) return;

    const mode = getThemeMode();
    t.checked = (mode === "dark");
    applyTheme(mode);

    t.addEventListener("change", () => {
      applyTheme(t.checked ? "dark" : "light");
    });
  }

  function hasClipboard() {
    return !!(navigator.clipboard && navigator.clipboard.writeText);
  }

  function mediaYesNo(q) {
    try { return window.matchMedia(q).matches ? "YES" : "no"; } catch (_) { return "n/a"; }
  }

  function orientationText() {
    try {
      const o = screen.orientation;
      if (o && o.type) return o.type + (typeof o.angle === "number" ? ` (${o.angle}°)` : "");
    } catch (_) {}
    try {
      return window.matchMedia("(orientation: portrait)").matches ? "portrait" : "landscape";
    } catch (_) {
      return "unknown";
    }
  }

  function buildDisplayMetricsText() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = document.documentElement.clientWidth;
    const ch = document.documentElement.clientHeight;
    const dpr = window.devicePixelRatio || 1;

    const sw = screen.width;
    const sh = screen.height;
    const aw = screen.availWidth;
    const ah = screen.availHeight;

    const vv = window.visualViewport;
    const vvText = vv
      ? `${Math.round(vv.width)}x${Math.round(vv.height)} (scale ${vv.scale})`
      : "n/a";

    const lines = [
      `viewport.inner        : ${vw} x ${vh}`,
      `document.client       : ${cw} x ${ch}`,
      `visualViewport        : ${vvText}`,
      `devicePixelRatio      : ${dpr}`,
      `screen                : ${sw} x ${sh} (avail ${aw} x ${ah})`,
      `orientation           : ${orientationText()}`,
      `breakpoints:`,
      `  max-width: 1120px   : ${mediaYesNo("(max-width: 1120px)")}`,
      `  max-width: 900px    : ${mediaYesNo("(max-width: 900px)")}`,
      `  max-width: 720px    : ${mediaYesNo("(max-width: 720px)")}`,
      `  max-width: 640px    : ${mediaYesNo("(max-width: 640px)")}`,
      `  max-width: 560px    : ${mediaYesNo("(max-width: 560px)")}`,
      `  pointer: coarse     : ${mediaYesNo("(pointer: coarse)")}`,
      `  hover: none         : ${mediaYesNo("(hover: none)")}`,
      `userAgent             : ${navigator.userAgent}`
    ];

    return lines.join("\n");
  }

  function initDisplayMetricsPanel() {
    const dump = $("displayMetrics");
    const copyBtn = $("copyMetrics");
    if (!dump) return;

    if (copyBtn) {
      copyBtn.style.display = hasClipboard() ? "inline-flex" : "none";
      copyBtn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(dump.textContent || "");
          copyBtn.textContent = "Copied";
          setTimeout(() => { copyBtn.textContent = "Copy Metrics"; }, 900);
        } catch (_) {}
      });
    }

    let raf = 0;
    const update = () => { dump.textContent = buildDisplayMetricsText(); };
    const schedule = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        update();
      });
    };

    update();
    window.addEventListener("resize", schedule, { passive: true });
    window.addEventListener("orientationchange", schedule, { passive: true });
  }

  async function clearDeviceCaches() {
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch (_) {}
    try {
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
      }
    } catch (_) {}
  }

  function renderTokenStatus(ts) {
    const el = $("efpTokenStatus");
    if (!el) return;
    if (!ts || !ts.hasToken) {
      el.textContent = "Token status: No Bearer token saved in Apps Script yet.";
      return;
    }
    if (ts.isExpired) {
      el.textContent = `Token status: EXPIRED (set ${ts.ageHours ?? "?"}h ago). Click Sign In Prompt or paste a fresh 24h token.`;
      return;
    }
    if (ts.missingTenant) {
      el.textContent = `Token status: Missing tenant/org claim (WO details & New Tasks return 0 rows). Click Sign In Prompt to update your bookmarklet and refresh.`;
      return;
    }
    el.textContent = `Token status: Active (age ${ts.ageHours ?? 0}h, ~${ts.expiresInHours ?? 24}h remaining).`;
  }

  function renderHealthList(modules) {
    const host = $("efpHealthList");
    if (!host) return;
    if (!Array.isArray(modules) || !modules.length) {
      host.innerHTML = `<div class="health-row"><span>Sync Health</span><span>No sync runs recorded yet.</span></div>`;
      return;
    }
    host.innerHTML = modules.map(m => `
      <div class="health-row">
        <div>
          <strong>${escapeHtml(m.module)}</strong> — ${escapeHtml(m.status)}
          <div style="opacity:.7; margin-top:2px;">${escapeHtml(m.message || "")}</div>
        </div>
        <div style="text-align:right; opacity:.75;">
          <div>Last run: ${escapeHtml(m.lastRunAt || "—")}</div>
          <div>Last ok: ${escapeHtml(m.lastSuccessAt || "—")}</div>
        </div>
      </div>
    `).join("");
  }

  async function refreshEfpPanel() {
    const efp = window.PortalApp && window.PortalApp.EFP;
    if (!efp) return;

    const msg = $("efpStatusMsg");
    try {
      const res = await efp.getSyncHealth();
      if (res && res.ok) {
        if (res.odataConfig) {
          if ($("efpBaseUrl")) $("efpBaseUrl").value = res.odataConfig.odataUrl || "https://api.ats.k8p.efactorypro.com/tasks/odata/tasks";
          if ($("efpFilter")) $("efpFilter").value = res.odataConfig.odataFilter || "";
          if ($("efpTop")) $("efpTop").value = String(res.odataConfig.odataTop || 100);
        }
        renderTokenStatus(res.tokenStatus);
        renderHealthList(res.modules);
      } else if (msg) {
        msg.textContent = res?.error || "Could not load sync status.";
      }
    } catch (err) {
      renderTokenStatus(null);
      if (msg) msg.textContent = err?.message || String(err);
    }
  }

  function initEfpSettings() {
    const efp = window.PortalApp && window.PortalApp.EFP;
    if (!efp || !$("efpBaseUrl")) return;

    const msg = $("efpStatusMsg");
    const probeOut = $("efpProbeOutput");

    function setBusy(btn, busy) {
      if (btn) btn.disabled = !!busy;
    }

    $("openEfpLoginBtn")?.addEventListener("click", () => {
      if (window.PortalApp?.AuthPrompt?.open) {
        window.PortalApp.AuthPrompt.open({
          reason: "Refresh your 24-hour eFactoryPro session via Microsoft SSO.",
          onSuccess: () => refreshEfpPanel()
        });
      }
    });

    $("saveEfpCfg")?.addEventListener("click", async () => {
      const btn = $("saveEfpCfg");
      setBusy(btn, true);
      if (msg) msg.textContent = "Saving configuration to Apps Script…";
      try {
        const res = await efp.saveRemoteConfig({
          odataUrl: $("efpBaseUrl").value.trim(),
          odataFilter: $("efpFilter").value.trim(),
          odataTop: Number($("efpTop").value || 100),
          bearerToken: $("efpToken").value.trim()
        });
        if (!res || res.ok !== true) throw new Error(res?.error || "Save failed");
        $("efpToken").value = "";
        renderTokenStatus(res.tokenStatus);
        if (msg) msg.textContent = "Saved OData configuration in Apps Script ScriptProperties.";
      } catch (err) {
        if (msg) msg.textContent = `Save failed: ${err?.message || err}`;
      } finally {
        setBusy(btn, false);
      }
    });

    $("testEfpCfg")?.addEventListener("click", async () => {
      const btn = $("testEfpCfg");
      setBusy(btn, true);
      if (msg) msg.textContent = "Probing eFactoryPro OData via Apps Script…";
      if (probeOut) probeOut.style.display = "none";
      try {
        const res = await efp.probeOData();
        if (!res || res.ok !== true) throw new Error(res?.error || "Probe failed");
        if (msg) msg.textContent = `Connected (HTTP ${res.httpStatus})! Sampled ${res.rowCount || 0} record(s), ${res.sampleKeys?.length || 0} fields.`;
        if (probeOut) {
          probeOut.style.display = "block";
          probeOut.textContent = JSON.stringify({
            requestUrl: res.requestUrl,
            keys: res.sampleKeys,
            sampleRecord: res.sampleRow
          }, null, 2);
        }
      } catch (err) {
        if (msg) msg.textContent = `Probe failed: ${err?.message || err}`;
      } finally {
        setBusy(btn, false);
      }
    });

    async function runManualSync(moduleName, btn) {
      setBusy(btn, true);
      if (msg) msg.textContent = `Running ${moduleName} sync…`;
      try {
        const res = await efp.syncModule(moduleName);
        renderTokenStatus(res?.tokenStatus);
        renderHealthList(res?.modules);
        const modRes = res?.results?.[moduleName];
        if (modRes && modRes.ok) {
          if (msg) msg.textContent = `${moduleName} synced ${modRes.recordCount} record(s).`;
        } else {
          if (msg) msg.textContent = `${moduleName} sync failed: ${modRes?.error || res?.error || "unknown error"}`;
        }
      } catch (err) {
        if (msg) msg.textContent = `${moduleName} sync failed: ${err?.message || err}`;
      } finally {
        setBusy(btn, false);
      }
    }

    $("syncStatusBtn")?.addEventListener("click", () => runManualSync("statusMonitor", $("syncStatusBtn")));

    $("clearEfpToken")?.addEventListener("click", async () => {
      if (!confirm("Clear the saved Bearer token from Apps Script?")) return;
      try {
        const res = await efp.clearRemoteToken();
        renderTokenStatus(res?.tokenStatus);
        if (msg) msg.textContent = "Cleared saved Bearer token.";
      } catch (err) {
        if (msg) msg.textContent = `Clear token failed: ${err?.message || err}`;
      }
    });

    refreshEfpPanel();
  }

  function init() {
    const env = getEnv();
    const cfg = (env && typeof env.getRemoteConfig === "function") ? env.getRemoteConfig() : {
      datasetKey: "adubz",
      label: "A-Dubz v1",
      dashboardId: window.PORTALSTATE_DASHBOARD_ID || "adubz-v1",
      webAppUrl: window.PORTALSTATE_WEBAPP_URL || "",
      buildChannel: "v1"
    };

    $("envBuild").textContent = cfg.buildChannel || "v1";
    $("envDataset").textContent = cfg.datasetKey || "adubz";
    $("envDashboardId").textContent = cfg.dashboardId || "adubz-v1";
    $("envUrl").textContent = shortUrl(cfg.webAppUrl || "");

    applyEnvMarker(cfg.label);
    initThemeToggle();
    initEfpSettings();
    initDisplayMetricsPanel();

    $("clearLocal")?.addEventListener("click", async () => {
      const keys = datasetLocalKeys(cfg.datasetKey || "adubz");
      const ok = confirm("Clear local cache for A-Dubz v1 on this device? This does NOT delete Google Sheet data.");
      if (!ok) return;

      try { localStorage.removeItem(keys.master); } catch (_) {}
      try { localStorage.removeItem(keys.cache); } catch (_) {}
      try { localStorage.removeItem(keys.lastSync); } catch (_) {}

      await clearDeviceCaches();
      const url = new URL(location.href);
      url.searchParams.set("v", Date.now().toString());
      location.replace(url.toString());
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
