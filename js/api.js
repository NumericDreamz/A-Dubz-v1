// js/api.js — A-Dubz v1 Apps Script + eFactoryPro Sync Client
(function () {
  "use strict";

  console.log("[A-Dubz] api.js v1 loaded");

  const DEFAULTS = { timeoutMs: 12000 };

  function getRemoteCfg() {
    try {
      const env = window.PortalApp && window.PortalApp.Env;
      if (env && typeof env.getRemoteConfig === "function") {
        const c = env.getRemoteConfig();
        return {
          webAppUrl: String(c?.webAppUrl || "").trim(),
          token: String(c?.token || "").trim(),
          dashboardId: String(c?.dashboardId || "adubz-v1").trim()
        };
      }
    } catch (_) {}
    return {
      webAppUrl: String(window.PORTALSTATE_WEBAPP_URL || "").trim(),
      token: String(window.PORTALSTATE_TOKEN || "").trim(),
      dashboardId: String(window.PORTALSTATE_DASHBOARD_ID || "adubz-v1").trim()
    };
  }

  function ensureConfigured() {
    const c = getRemoteCfg();
    if (!c.webAppUrl || !c.token || c.webAppUrl.includes("REPLACE_WITH_")) {
      throw new Error("A-Dubz Web App URL/token not configured yet in js/config.js.");
    }
    return c;
  }

  function jsonpCall(action, extraParams, timeoutMs = DEFAULTS.timeoutMs) {
    return new Promise((resolve, reject) => {
      let c;
      try {
        c = ensureConfigured();
      } catch (err) {
        return reject(err);
      }

      const cbName = "__adubz_api_cb_" + Date.now() + "_" + Math.floor(Math.random() * 1e6);
      const script = document.createElement("script");
      let done = false;

      function cleanup() {
        if (script.parentNode) script.parentNode.removeChild(script);
        try { delete window[cbName]; } catch (_) { window[cbName] = undefined; }
      }

      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error("Apps Script JSONP timeout"));
      }, timeoutMs);

      window[cbName] = (data) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        cleanup();
        resolve(data);
      };

      const url = new URL(c.webAppUrl);
      url.searchParams.set("action", action);
      url.searchParams.set("token", c.token);
      url.searchParams.set("_", String(Date.now()));
      url.searchParams.set("callback", cbName);

      if (extraParams && typeof extraParams === "object") {
        for (const [k, v] of Object.entries(extraParams)) {
          if (v !== undefined && v !== null && v !== "") {
            url.searchParams.set(k, String(v));
          }
        }
      }

      script.src = url.toString();
      script.onerror = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error("Apps Script network error"));
      };

      document.body.appendChild(script);
    });
  }

  async function postAction(action, payloadObj) {
    const c = ensureConfigured();
    const body =
      `action=${encodeURIComponent(action)}` +
      `&dashboardId=${encodeURIComponent(c.dashboardId)}` +
      `&token=${encodeURIComponent(c.token)}` +
      `&payload=${encodeURIComponent(JSON.stringify(payloadObj || {}))}`;

    const res = await fetch(c.webAppUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body
    });

    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!data) {
      throw new Error(`Apps Script HTTP ${res.status}`);
    }
    return data;
  }

  async function getRemoteConfigStatus() {
    return await jsonpCall("efp_config_get");
  }

  async function saveRemoteConfig(cfg) {
    return await postAction("efp_config_set", cfg || {});
  }

  async function getTokenStatus() {
    return await jsonpCall("token_status");
  }

  async function setToken(rawTokenOrJson) {
    return await postAction("token_set", { bearerToken: rawTokenOrJson });
  }

  async function clearRemoteToken() {
    return await postAction("token_clear", {});
  }

  async function probeOData() {
    const res = await jsonpCall("efp_probe", {}, 15000);
    if (res && res.authError && window.PortalApp?.AuthPrompt?.open) {
      window.PortalApp.AuthPrompt.open({ reason: res.error });
    }
    return res;
  }

  async function getSyncHealth() {
    return await jsonpCall("sync_health");
  }

  async function syncModule(moduleName, extraPayload = {}) {
    const res = await postAction("sync_now", {
      module: moduleName || "all",
      ...(extraPayload && typeof extraPayload === "object" ? extraPayload : {})
    });
    const modResults = res?.results ? Object.values(res.results) : [];
    const authErr = modResults.find(r => r && r.authError);
    if (authErr && window.PortalApp?.AuthPrompt?.open) {
      window.PortalApp.AuthPrompt.open({ reason: authErr.error });
    }
    return res;
  }

  async function getStatusItems(opts = {}) {
    let syncWarning = "";
    let syncResult = null;

    if (opts.forceSync) {
      try {
        const sr = await syncModule("statusMonitor");
        syncResult = sr?.results?.statusMonitor || null;
        if (syncResult && syncResult.ok === false) {
          syncWarning = syncResult.error || "Status API sync failed (showing cached Sheet data).";
        }
      } catch (err) {
        syncWarning = err?.message || "Status API sync failed (showing cached Sheet data).";
      }
    }

    const res = await jsonpCall("status_get");
    if (res && typeof res === "object" && syncWarning) {
      res.syncWarning = syncWarning;
      res.syncResult = syncResult;
    }
    return res;
  }

  async function getNewTasks(opts = {}) {
    const limit = Number(opts.limit || 100);
    let syncWarning = "";
    let syncResult = null;

    if (opts.forceSync) {
      try {
        const sr = await syncModule("newTasks");
        syncResult = sr?.results?.newTasks || null;
        if (syncResult && syncResult.ok === false) {
          syncWarning = syncResult.error || "New Tasks API sync failed (showing cached Sheet data).";
        }
      } catch (err) {
        syncWarning = err?.message || "New Tasks API sync failed (showing cached Sheet data).";
      }
    }

    const res = await jsonpCall("new_tasks", { limit });
    if (res && typeof res === "object" && syncWarning) {
      res.syncWarning = syncWarning;
      res.syncResult = syncResult;
    }
    return res;
  }

  async function getBacklog(opts = {}) {
    const limit = Number(opts.limit || 200);
    const scope = String(opts.scope || "").trim();
    let syncWarning = "";
    let syncResult = null;

    if (opts.forceSync) {
      try {
        const sr = await syncModule("backlog");
        syncResult = sr?.results?.backlog || null;
        if (syncResult && syncResult.ok === false) {
          syncWarning = syncResult.error || "Backlog API sync failed (showing cached Sheet data).";
        }
      } catch (err) {
        syncWarning = err?.message || "Backlog API sync failed (showing cached Sheet data).";
      }
    }

    const res = await jsonpCall("backlog", { limit, scope });
    if (res && typeof res === "object" && syncWarning) {
      res.syncWarning = syncWarning;
      res.syncResult = syncResult;
    }
    return res;
  }

  async function getTracking(opts = {}) {
    let syncWarning = "";
    let syncResult = null;

    if (opts.forceSync) {
      try {
        const sr = await syncModule("tracking");
        syncResult = sr?.results?.tracking || null;
        if (syncResult && syncResult.ok === false) {
          syncWarning = syncResult.error || "Tracking API sync failed (showing cached Sheet data).";
        }
      } catch (err) {
        syncWarning = err?.message || "Tracking API sync failed (showing cached Sheet data).";
      }
    }

    const res = await jsonpCall("tracking");
    if (res && typeof res === "object" && syncWarning) {
      res.syncWarning = syncWarning;
      res.syncResult = syncResult;
    }
    return res;
  }

  async function getScheduledPms(opts = {}) {
    let syncWarning = "";
    let syncResult = null;

    if (opts.forceSync) {
      try {
        const sr = await syncModule("scheduledPms");
        syncResult = sr?.results?.scheduledPms || null;
        if (syncResult && syncResult.ok === false) {
          syncWarning = syncResult.error || "Scheduled PMs API sync failed (showing cached Sheet data).";
        }
      } catch (err) {
        syncWarning = err?.message || "Scheduled PMs API sync failed (showing cached Sheet data).";
      }
    }

    const res = await jsonpCall("scheduled_pms");
    if (res && typeof res === "object" && syncWarning) {
      res.syncWarning = syncWarning;
      res.syncResult = syncResult;
    }
    return res;
  }

  async function getPastDue(opts = {}) {
    const limit = Number(opts.limit || 500);
    let syncWarning = "";
    let syncResult = null;

    if (opts.forceSync) {
      try {
        const sr = await syncModule("pastDue");
        syncResult = sr?.results?.pastDue || null;
        if (syncResult && syncResult.ok === false) {
          syncWarning = syncResult.error || "Past Due API sync failed (showing cached Sheet data).";
        }
      } catch (err) {
        syncWarning = err?.message || "Past Due API sync failed (showing cached Sheet data).";
      }
    }

    const res = await jsonpCall("past_due", { limit });
    if (res && typeof res === "object" && syncWarning) {
      res.syncWarning = syncWarning;
      res.syncResult = syncResult;
    }
    return res;
  }

  async function addTrackedTask(taskNumber) {
    const res = await postAction("tracking_add", { taskNumber: String(taskNumber || "").trim() });
    if (res && res.authError && window.PortalApp?.AuthPrompt?.open) {
      window.PortalApp.AuthPrompt.open({ reason: res.error });
    }
    return res;
  }

  async function removeTrackedTask(taskNumber) {
    return await postAction("tracking_remove", { taskNumber: String(taskNumber || "").trim() });
  }

  window.PortalApp = window.PortalApp || {};
  window.PortalApp.EFP = {
    getRemoteConfigStatus,
    saveRemoteConfig,
    getTokenStatus,
    setToken,
    clearRemoteToken,
    probeOData,
    getSyncHealth,
    syncModule,
    getStatusItems,
    getNewTasks,
    getBacklog,
    getTracking,
    getScheduledPms,
    getPastDue,
    addTrackedTask,
    removeTrackedTask
  };
})();
