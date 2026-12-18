// js/config.js
// Central environment + persistence config for A-Dubz v1.
// This file is intentionally loaded FIRST.
// NOTE: Never put the employer Bearer token in this file.
// The employer Bearer token lives exclusively in Google Apps Script ScriptProperties.

(function () {
  "use strict";

  const STORE_KEY = "adubz_portal_dataset_mode_v1";
  const BUILD_CHANNEL = "v1";

  // Dedicated A-Dubz v1 dataset targeting the A-Dubz v1 Google Apps Script Web App
  // and the dedicated A-Dubz v1 State spreadsheet (isolated from WEBZ v2 and v3).
  const DATASETS = {
    adubz: {
      key: "adubz",
      label: "A-Dubz v1",
      dashboardId: "adubz-v1",
      webAppUrl: "https://script.google.com/macros/s/AKfycbyoMfOeyCceEC0dg3y46n-gFqCfuQH0praV-Odci7IsZUZqHHqMSBZ2ZRMyNBDahf4e/exec",
      token: "28YyxKDRw7Bf9UheCMcJPgtXn54AspqT"
    }
  };

  function defaultDatasetKey() {
    return "adubz";
  }

  function normalizeKey(k) {
    k = (k || "").toString().trim().toLowerCase();
    return DATASETS[k] ? k : "";
  }

  function getDatasetKey() {
    const fromStore = normalizeKey(localStorage.getItem(STORE_KEY));
    return fromStore || defaultDatasetKey();
  }

  function setDatasetKey(k) {
    const nk = normalizeKey(k);
    if (!nk) return false;
    localStorage.setItem(STORE_KEY, nk);
    return true;
  }

  function getRemoteConfig() {
    const key = getDatasetKey();
    const ds = DATASETS[key] || DATASETS[defaultDatasetKey()];
    return {
      datasetKey: ds.key,
      label: ds.label,
      dashboardId: ds.dashboardId,
      webAppUrl: ds.webAppUrl,
      token: ds.token,
      buildChannel: BUILD_CHANNEL
    };
  }

  window.PortalApp = window.PortalApp || {};
  window.PortalApp.Env = {
    buildChannel: BUILD_CHANNEL,
    datasets: DATASETS,
    getDatasetKey,
    setDatasetKey,
    getRemoteConfig
  };

  // Back-compat globals
  const cfg = getRemoteConfig();
  window.PORTALSTATE_WEBAPP_URL = cfg.webAppUrl;
  window.PORTALSTATE_TOKEN = cfg.token;
  window.PORTALSTATE_DASHBOARD_ID = cfg.dashboardId;
  window.PORTALSTATE_DATASET = cfg.datasetKey;
})();
