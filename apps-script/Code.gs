/**
 * Code.gs — A-Dubz v1 Google Apps Script Backend (Single-File Modular Bundle)
 *
 * Targets dedicated spreadsheet "A-Dubz v1 State" (1eXUHLFbrAFtcICceOZ0rAM4ZThxOW-ewAs7UgM5ABNs),
 * completely isolated from WEBZ v2 / v3.
 *
 * Required Script Property:
 *   - ADUBZ_PORTAL_AUTH_TOKEN    : Shared app token matching js/config.js (auto-initialized by setupProjectProperties)
 *   - ADUBZ_EMPLOYER_BEARER_TOKEN: 24-hour eFactoryPro Bearer token (never stored in Sheets or GitHub)
 */

/* ============================================================================
 * 1. AppConfig
 * ============================================================================ */
var AppConfig = (function () {
  var SPREADSHEET_ID = "1eXUHLFbrAFtcICceOZ0rAM4ZThxOW-ewAs7UgM5ABNs";
  var DEFAULT_PORTAL_TOKEN = "28YyxKDRw7Bf9UheCMcJPgtXn54AspqT";

  var SHEETS = {
    kv: "PortalStateKV",
    status: "statusMonitor",
    syncHealth: "syncHealth"
  };

  var PROP_KEYS = {
    portalToken: "ADUBZ_PORTAL_AUTH_TOKEN",
    bearerToken: "ADUBZ_EMPLOYER_BEARER_TOKEN",
    bearerSetAt: "ADUBZ_EMPLOYER_BEARER_SET_AT",
    odataUrl: "ADUBZ_EFP_ODATA_URL",
    odataFilter: "ADUBZ_EFP_ODATA_FILTER",
    odataTop: "ADUBZ_EFP_ODATA_TOP"
  };

  var DEFAULTS = {
    siteId: "487A6172-4529-41D3-81A2-9ED514098FCC",
    odataUrl: "https://api.ats.k8p.efactorypro.com/tasks/odata/tasks",
    odataExpand: "obj",
    odataFilter: "(obj/siteid eq '487A6172-4529-41D3-81A2-9ED514098FCC') and ((obj/status eq 'new') or (obj/status eq 'hold') or (obj/status eq 'in planning') or (obj/status eq 'in progress') or (obj/status eq 'ready for execution'))",
    odataTop: 100,
    odataOrderBy: "obj/gridproperties/displayidnumber desc",
    statusUrl: "https://api.ats.k8p.efactorypro.com/grids/odata/siteassets",
    statusOrderBy: "displayid asc"
  };

  function getSiteId() {
    var filter = getProp(PROP_KEYS.odataFilter, DEFAULTS.odataFilter);
    var m = filter.match(/(?:SiteId|obj\/siteid)\s+eq\s+'([0-9a-fA-F-]{36})'/i);
    return (m && m[1]) ? m[1] : DEFAULTS.siteId;
  }

  function getStatusFilter() {
    var siteId = getSiteId();
    return "(SiteId eq '" + siteId + "') and (tolower(TenantId) eq '1') and ((tolower(OperatingStatus) eq 'down') or (tolower(OperatingStatus) eq 'reduced'))";
  }

  var TOKEN_TTL_HOURS = 24;

  function getProps() {
    return PropertiesService.getScriptProperties();
  }

  function getSpreadsheet() {
    return SpreadsheetApp.openById(SPREADSHEET_ID);
  }

  function getProp(key, fallback) {
    var val = getProps().getProperty(key);
    return (val !== null && val !== undefined && String(val).trim() !== "")
      ? String(val).trim()
      : (fallback !== undefined ? String(fallback) : "");
  }

  function setProp(key, value) {
    var cleaned = String(value !== null && value !== undefined ? value : "").trim();
    if (!cleaned) {
      getProps().deleteProperty(key);
    } else {
      getProps().setProperty(key, cleaned);
    }
  }

  function getODataConfig() {
    var topNum = parseInt(getProp(PROP_KEYS.odataTop, DEFAULTS.odataTop), 10);
    if (isNaN(topNum) || topNum < 1) topNum = DEFAULTS.odataTop;
    if (topNum > 1000) topNum = 1000;

    return {
      odataUrl: getProp(PROP_KEYS.odataUrl, DEFAULTS.odataUrl),
      odataFilter: getProp(PROP_KEYS.odataFilter, DEFAULTS.odataFilter),
      odataTop: topNum,
      odataOrderBy: DEFAULTS.odataOrderBy
    };
  }

  function setODataConfig(cfg) {
    var c = cfg || {};
    if (c.odataUrl !== undefined) {
      var url = String(c.odataUrl || "").trim();
      if (url && !/^https:\/\/([a-z0-9-]+\.)*efactorypro\.com\//i.test(url)) {
        throw new Error("OData URL must be an https://*.efactorypro.com/ endpoint");
      }
      setProp(PROP_KEYS.odataUrl, url || DEFAULTS.odataUrl);
    }
    if (c.odataFilter !== undefined) {
      setProp(PROP_KEYS.odataFilter, String(c.odataFilter || "").trim());
    }
    if (c.odataTop !== undefined) {
      var n = parseInt(String(c.odataTop || DEFAULTS.odataTop), 10);
      if (isNaN(n) || n < 1) n = DEFAULTS.odataTop;
      if (n > 1000) n = 1000;
      setProp(PROP_KEYS.odataTop, String(n));
    }
    return getODataConfig();
  }

  return {
    SPREADSHEET_ID: SPREADSHEET_ID,
    DEFAULT_PORTAL_TOKEN: DEFAULT_PORTAL_TOKEN,
    SHEETS: SHEETS,
    PROP_KEYS: PROP_KEYS,
    DEFAULTS: DEFAULTS,
    TOKEN_TTL_HOURS: TOKEN_TTL_HOURS,
    getProps: getProps,
    getSpreadsheet: getSpreadsheet,
    getProp: getProp,
    setProp: setProp,
    getODataConfig: getODataConfig,
    setODataConfig: setODataConfig,
    getSiteId: getSiteId,
    getStatusFilter: getStatusFilter
  };
})();

/* ============================================================================
 * 2. TokenService
 * ============================================================================ */
var TokenService = (function () {
  function extractTokenInput(rawInput) {
    var s = String(rawInput || "").trim();
    if (!s) return "";
    if (s.charAt(0) === "{") {
      try {
        var parsed = JSON.parse(s);
        if (parsed && parsed.access_token) s = String(parsed.access_token).trim();
      } catch (_) {}
    }
    return s.replace(/^Bearer\s+/i, "").trim();
  }

  function decodeJwtExpMs(jwt) {
    try {
      var parts = String(jwt || "").split(".");
      if (parts.length !== 3) return 0;
      var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var jsonStr = Utilities.newBlob(Utilities.base64Decode(b64)).getDataAsString();
      var payload = JSON.parse(jsonStr);
      return payload && payload.exp ? Number(payload.exp) * 1000 : 0;
    } catch (_) {
      return 0;
    }
  }

  function setBearerToken(rawToken) {
    var cleaned = extractTokenInput(rawToken);
    if (!cleaned) {
      throw new Error("Bearer token cannot be empty.");
    }
    AppConfig.setProp(AppConfig.PROP_KEYS.bearerToken, cleaned);
    AppConfig.setProp(AppConfig.PROP_KEYS.bearerSetAt, String(Date.now()));
    return getTokenStatus();
  }

  function clearBearerToken() {
    var props = AppConfig.getProps();
    props.deleteProperty(AppConfig.PROP_KEYS.bearerToken);
    props.deleteProperty(AppConfig.PROP_KEYS.bearerSetAt);
    return getTokenStatus();
  }

  function getBearerToken() {
    return AppConfig.getProp(AppConfig.PROP_KEYS.bearerToken, "");
  }

  function getTokenStatus() {
    var token = getBearerToken();
    var hasToken = Boolean(token);
    var setAtMs = Number(AppConfig.getProp(AppConfig.PROP_KEYS.bearerSetAt, "0")) || 0;
    var jwtExpMs = hasToken ? decodeJwtExpMs(token) : 0;
    var ttlMs = AppConfig.TOKEN_TTL_HOURS * 3600 * 1000;

    var ageMs = (hasToken && setAtMs > 0) ? Math.max(0, Date.now() - setAtMs) : null;
    var remainingMs = null;
    if (jwtExpMs > 0) {
      remainingMs = Math.max(0, jwtExpMs - Date.now());
    } else if (ageMs !== null) {
      remainingMs = Math.max(0, ttlMs - ageMs);
    }

    var isExpired = !hasToken || (remainingMs !== null && remainingMs <= 0);

    return {
      hasToken: hasToken,
      setAtIso: setAtMs > 0 ? new Date(setAtMs).toISOString() : null,
      expiresAtIso: jwtExpMs > 0 ? new Date(jwtExpMs).toISOString() : null,
      ageHours: ageMs !== null ? Number((ageMs / 3600000).toFixed(2)) : null,
      expiresInHours: remainingMs !== null ? Number((remainingMs / 3600000).toFixed(2)) : null,
      isExpired: isExpired
    };
  }

  return {
    setBearerToken: setBearerToken,
    clearBearerToken: clearBearerToken,
    getBearerToken: getBearerToken,
    getTokenStatus: getTokenStatus
  };
})();

/* ============================================================================
 * 3. HttpClient
 * ============================================================================ */
var HttpClient = (function () {
  function pick(obj, keys) {
    if (!obj || typeof obj !== "object") return "";
    for (var i = 0; i < keys.length; i++) {
      var val = obj[keys[i]];
      if (val !== null && val !== undefined && String(val).trim() !== "") {
        return String(val).trim();
      }
    }
    return "";
  }

  function buildODataUrl(baseUrl, opts) {
    var o = opts || {};
    var cleanBase = String(baseUrl || "").trim();
    if (!cleanBase) return "";
    if (cleanBase.indexOf("?") !== -1) return cleanBase;

    var parts = [];
    if (o.expand && String(o.expand).trim()) {
      parts.push("$expand=" + encodeURIComponent(String(o.expand).trim()));
    }

    var filters = [];
    if (o.siteFilter && String(o.siteFilter).trim()) {
      filters.push("(" + String(o.siteFilter).trim() + ")");
    }
    if (o.extraFilter && String(o.extraFilter).trim()) {
      filters.push("(" + String(o.extraFilter).trim() + ")");
    }
    if (filters.length) {
      parts.push("$filter=" + encodeURIComponent(filters.length === 1 ? filters[0] : filters.join(" and ")));
    }

    var topRaw = (o.top !== undefined) ? o.top : AppConfig.DEFAULTS.odataTop;
    var top = parseInt(String(topRaw), 10);
    if (!isNaN(top) && top > 0) {
      parts.push("$top=" + encodeURIComponent(String(top)));
    }

    var skip = parseInt(String(o.skip || 0), 10);
    if (!isNaN(skip) && skip > 0) {
      parts.push("$skip=" + encodeURIComponent(String(skip)));
    }

    var orderBy = String(o.orderBy !== undefined ? o.orderBy : AppConfig.DEFAULTS.odataOrderBy).trim();
    if (orderBy) {
      parts.push("$orderby=" + encodeURIComponent(orderBy));
    }

    parts.push("$count=true");
    return cleanBase + (parts.length ? ("?" + parts.join("&")) : "");
  }

  function extractRows(payload) {
    if (Array.isArray(payload)) return payload;
    if (payload && Array.isArray(payload.value)) return payload.value;
    if (payload && Array.isArray(payload.items)) return payload.items;
    if (payload && Array.isArray(payload.data)) return payload.data;
    if (payload && Array.isArray(payload.results)) return payload.results;
    return [];
  }

  function getJson(url, bearerToken, extraHeaders) {
    var targetUrl = String(url || "").trim();
    if (!targetUrl) {
      return { ok: false, httpStatus: 0, authError: false, error: "Endpoint URL is not configured." };
    }

    if (!/^https:\/\/([a-z0-9-]+\.)*efactorypro\.com\//i.test(targetUrl)) {
      return { ok: false, httpStatus: 0, authError: false, error: "Target URL must be under https://*.efactorypro.com/" };
    }

    var token = String(bearerToken || "").trim().replace(/^Bearer\s+/i, "");
    if (!token) {
      return { ok: false, httpStatus: 0, authError: true, error: "Employer Bearer token is not set." };
    }

    var headers = {
      "Authorization": "Bearer " + token,
      "Accept": "application/json, text/plain, */*",
      "Origin": "https://work.efactorypro.com",
      "Referer": "https://work.efactorypro.com/"
    };
    if (extraHeaders && typeof extraHeaders === "object") {
      Object.keys(extraHeaders).forEach(function (k) { headers[k] = extraHeaders[k]; });
    }

    try {
      var res = UrlFetchApp.fetch(targetUrl, {
        method: "get",
        headers: headers,
        muteHttpExceptions: true,
        followRedirects: true
      });

      var code = res.getResponseCode();
      var bodyText = res.getContentText() || "";

      if (code === 401 || code === 403) {
        return {
          ok: false,
          httpStatus: code,
          authError: true,
          error: "Bearer token rejected (HTTP " + code + "). Please sign in to eFactoryPro to refresh your 24h token."
        };
      }

      if (code < 200 || code >= 300) {
        return {
          ok: false,
          httpStatus: code,
          authError: false,
          error: "HTTP " + code + ": " + bodyText.slice(0, 240)
        };
      }

      var data = JSON.parse(bodyText);
      var nextLink = (data && data["@odata.nextLink"]) ? String(data["@odata.nextLink"]) : "";
      if (nextLink && !/^https:\/\/([a-z0-9-]+\.)*efactorypro\.com\//i.test(nextLink)) {
        nextLink = nextLink.replace(/^https?:\/\/[^\/]+/i, "https://api.ats.k8p.efactorypro.com");
      }

      return {
        ok: true,
        httpStatus: code,
        authError: false,
        data: data,
        rows: extractRows(data),
        nextLink: nextLink,
        odataCount: (data && typeof data["@odata.count"] === "number") ? data["@odata.count"] : null
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: 0,
        authError: false,
        error: String(err && err.message ? err.message : err)
      };
    }
  }

  function fetchODataCollection(baseUrl, opts) {
    var o = opts || {};
    var token = TokenService.getBearerToken();
    var maxPages = o.maxPages || 5;
    var url = buildODataUrl(baseUrl, o);

    var allRows = [];
    var page = 0;
    var lastRes = null;
    var firstUrl = url;

    while (url && page < maxPages) {
      var res = getJson(url, token, o.extraHeaders);
      lastRes = res;
      if (!res.ok) {
        res.requestUrl = url;
        return res;
      }
      if (res.rows && res.rows.length) {
        allRows = allRows.concat(res.rows);
      }

      var nextUrl = "";
      if (!o.singlePage) {
        if (res.nextLink) {
          nextUrl = res.nextLink;
        } else if (
          res.odataCount !== null &&
          allRows.length < res.odataCount &&
          res.rows &&
          res.rows.length > 0
        ) {
          nextUrl = buildODataUrl(baseUrl, {
            expand: o.expand,
            siteFilter: o.siteFilter,
            extraFilter: o.extraFilter,
            top: o.top,
            skip: allRows.length,
            orderBy: o.orderBy
          });
        }
      }
      url = nextUrl;
      page++;
    }

    return {
      ok: true,
      httpStatus: lastRes ? lastRes.httpStatus : 200,
      authError: false,
      requestUrl: firstUrl,
      rows: allRows,
      pagesFetched: page,
      odataCount: lastRes ? lastRes.odataCount : allRows.length
    };
  }

  function fetchODataTasks(opts) {
    var o = opts || {};
    var odataCfg = AppConfig.getODataConfig();
    return fetchODataCollection(odataCfg.odataUrl, {
      maxPages: o.maxPages || 5,
      singlePage: Boolean(o.singlePage),
      expand: o.expand !== undefined ? o.expand : AppConfig.DEFAULTS.odataExpand,
      top: o.top !== undefined ? o.top : odataCfg.odataTop,
      skip: o.skip || 0,
      siteFilter: o.siteFilter !== undefined ? o.siteFilter : odataCfg.odataFilter,
      extraFilter: o.extraFilter || "",
      orderBy: o.orderBy !== undefined ? o.orderBy : odataCfg.odataOrderBy,
      extraHeaders: o.extraHeaders
    });
  }

  function fetchSiteAssets(opts) {
    var o = opts || {};
    return fetchODataCollection(AppConfig.DEFAULTS.statusUrl, {
      maxPages: o.maxPages || 5,
      singlePage: Boolean(o.singlePage),
      expand: "",
      top: 0,
      siteFilter: AppConfig.getStatusFilter(),
      extraFilter: o.extraFilter || "",
      orderBy: AppConfig.DEFAULTS.statusOrderBy,
      extraHeaders: o.extraHeaders
    });
  }

  function probeOData() {
    var res = fetchODataTasks({ maxPages: 1, singlePage: true, top: 5 });
    if (!res.ok) return res;
    var rows = res.rows || [];
    var sample = rows[0] || null;
    var sampleFlat = (sample && sample.obj && typeof sample.obj === "object") ? sample.obj : sample;
    return {
      ok: true,
      httpStatus: res.httpStatus,
      requestUrl: res.requestUrl,
      rowCount: rows.length,
      odataCount: res.odataCount,
      sampleKeys: sampleFlat ? Object.keys(sampleFlat).slice(0, 30) : [],
      sampleRow: sample
    };
  }

  return {
    pick: pick,
    getJson: getJson,
    fetchODataCollection: fetchODataCollection,
    fetchODataTasks: fetchODataTasks,
    fetchSiteAssets: fetchSiteAssets,
    probeOData: probeOData
  };
})();

/* ============================================================================
 * 4. SyncHealth
 * ============================================================================ */
var SyncHealth = (function () {
  var HEADERS = ["module", "status", "lastRunAt", "lastSuccessAt", "recordCount", "httpStatus", "message"];
  var PROP_CACHE_KEY = "ADUBZ_SYNC_HEALTH_MAP";

  function readCachedMap() {
    try {
      var raw = AppConfig.getProp(PROP_CACHE_KEY, "");
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === "object") return obj;
      }
    } catch (_) {}
    return {};
  }

  function writeCachedMap(map) {
    try {
      AppConfig.setProp(PROP_CACHE_KEY, JSON.stringify(map || {}));
    } catch (_) {}
  }

  function getOrCreateHealthSheet() {
    var ss = AppConfig.getSpreadsheet();
    var sheet = ss.getSheetByName(AppConfig.SHEETS.syncHealth);
    if (!sheet) {
      sheet = ss.insertSheet(AppConfig.SHEETS.syncHealth);
      sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    } else if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    }
    return sheet;
  }

  function recordModuleHealth(moduleName, result) {
    var nowIso = new Date().toISOString();
    var statusLabel = result.ok ? "ok" : (result.authError ? "auth_expired" : "error");
    var msg = result.ok
      ? ("Synced " + (result.recordCount || 0) + " records")
      : String(result.error || "Unknown error");

    var map = readCachedMap();
    var prev = map[moduleName] || {};
    var lastOk = result.ok ? nowIso : String(prev.lastSuccessAt || "");
    var countVal = result.ok ? (result.recordCount || 0) : (prev.recordCount !== undefined ? prev.recordCount : "");

    map[moduleName] = {
      module: moduleName,
      status: statusLabel,
      lastRunAt: nowIso,
      lastSuccessAt: lastOk,
      recordCount: countVal,
      httpStatus: result.httpStatus || 0,
      message: msg.slice(0, 300)
    };
    writeCachedMap(map);

    try {
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(5000)) return;
      try {
        var sheet = getOrCreateHealthSheet();
        var values = sheet.getDataRange().getValues();
        var rowIdx = -1;
        for (var i = 1; i < values.length; i++) {
          if (String(values[i][0] || "").trim() === moduleName) {
            rowIdx = i + 1;
            break;
          }
        }
        var row = [
          moduleName,
          statusLabel,
          nowIso,
          lastOk,
          countVal,
          result.httpStatus || 0,
          msg.slice(0, 300)
        ];
        if (rowIdx === -1) {
          sheet.appendRow(row);
        } else {
          sheet.getRange(rowIdx, 1, 1, HEADERS.length).setValues([row]);
        }
      } finally {
        try { lock.releaseLock(); } catch (_) {}
      }
    } catch (_) {}
  }

  function readAllModuleHealth() {
    var map = readCachedMap();
    var keys = Object.keys(map);
    if (keys.length) {
      return keys.map(function (k) { return map[k]; });
    }
    var sheet = AppConfig.getSpreadsheet().getSheetByName(AppConfig.SHEETS.syncHealth);
    if (!sheet) return [];
    var values = sheet.getDataRange().getValues();
    if (values.length < 2) return [];
    var out = [];
    for (var i = 1; i < values.length; i++) {
      var row = values[i];
      if (!String(row[0] || "").trim()) continue;
      out.push({
        module: String(row[0] || ""),
        status: String(row[1] || ""),
        lastRunAt: row[2] instanceof Date ? row[2].toISOString() : String(row[2] || ""),
        lastSuccessAt: row[3] instanceof Date ? row[3].toISOString() : String(row[3] || ""),
        recordCount: row[4],
        httpStatus: row[5],
        message: String(row[6] || "")
      });
    }
    return out;
  }

  return {
    recordModuleHealth: recordModuleHealth,
    readAllModuleHealth: readAllModuleHealth
  };
})();

/* ============================================================================
 * 5. SheetStore
 * ============================================================================ */
var SheetStore = (function () {
  var KV_HEADERS = ["dashboardId", "key", "updatedAt", "deviceId", "json"];

  function getOrCreateSheet(name, headers) {
    var ss = AppConfig.getSpreadsheet();
    var sheet = ss.getSheetByName(name);
    if (!sheet) {
      sheet = ss.insertSheet(name);
      if (headers && headers.length) {
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      }
    } else if (sheet.getLastRow() === 0 && headers && headers.length) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
    return sheet;
  }

  function toNum(v) {
    var n = Number(v);
    return isNaN(n) ? 0 : n;
  }

  function readKvState(dashboardId) {
    var sheet = getOrCreateSheet(AppConfig.SHEETS.kv, KV_HEADERS);
    var values = sheet.getDataRange().getValues();
    var out = {};
    var metaKeys = {};
    var maxTs = 0;

    for (var i = 1; i < values.length; i++) {
      var rowDash = String(values[i][0] || "").trim();
      var key = String(values[i][1] || "").trim();
      if (rowDash !== dashboardId || !key) continue;

      var updatedAt = toNum(values[i][2]);
      var deviceId = String(values[i][3] || "") || "unknown";
      var rawJson = values[i][4];

      try {
        out[key] = rawJson ? JSON.parse(String(rawJson)) : null;
      } catch (_) {
        out[key] = rawJson;
      }

      metaKeys[key] = { updatedAt: updatedAt, deviceId: deviceId };
      if (updatedAt > maxTs) maxTs = updatedAt;
    }

    out.__meta = { updatedAt: maxTs, deviceId: "server", keys: metaKeys };
    return out;
  }

  function readKvKey(dashboardId, key) {
    var sheet = getOrCreateSheet(AppConfig.SHEETS.kv, KV_HEADERS);
    var values = sheet.getDataRange().getValues();
    for (var i = 1; i < values.length; i++) {
      var rowDash = String(values[i][0] || "").trim();
      var rowKey = String(values[i][1] || "").trim();
      if (rowDash === dashboardId && rowKey === key) {
        var val = null;
        try {
          val = values[i][4] ? JSON.parse(String(values[i][4])) : null;
        } catch (_) {
          val = values[i][4];
        }
        return {
          ok: true,
          key: key,
          value: val,
          updatedAt: toNum(values[i][2]),
          deviceId: String(values[i][3] || "") || "unknown"
        };
      }
    }
    return { ok: true, key: key, value: null, updatedAt: 0, deviceId: "server" };
  }

  function upsertKvEntries(dashboardId, entries) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) {
      return { ok: false, error: "busy_lock_timeout" };
    }
    try {
      var sheet = getOrCreateSheet(AppConfig.SHEETS.kv, KV_HEADERS);
      var values = sheet.getDataRange().getValues();
      var rowByKey = {};

      for (var i = 1; i < values.length; i++) {
        var rowDash = String(values[i][0] || "").trim();
        var rowKey = String(values[i][1] || "").trim();
        if (rowDash === dashboardId && rowKey) {
          rowByKey[rowKey] = i;
        }
      }

      var applied = 0;
      var skippedOlder = 0;
      var updated = 0;
      var appended = 0;

      Object.keys(entries).forEach(function (key) {
        if (!key || key === "__meta") return;
        var entry = entries[key];
        var t = toNum(entry.updatedAt) || Date.now();
        var deviceId = String(entry.deviceId || "client");
        var jsonStr = JSON.stringify(entry.value !== undefined ? entry.value : null);

        var idx = rowByKey[key];
        if (idx === undefined) {
          sheet.appendRow([dashboardId, key, t, deviceId, jsonStr]);
          appended++;
          applied++;
          return;
        }

        var existingT = toNum(values[idx][2]);
        if (t < existingT) {
          skippedOlder++;
          return;
        }

        sheet.getRange(idx + 1, 1, 1, KV_HEADERS.length).setValues([[dashboardId, key, t, deviceId, jsonStr]]);
        updated++;
        applied++;
      });

      return { ok: true, applied: applied, skippedOlder: skippedOlder, updated: updated, appended: appended };
    } finally {
      try { lock.releaseLock(); } catch (_) {}
    }
  }

  function setKvState(dashboardId, stateObj) {
    var meta = (stateObj && stateObj.__meta) || {};
    var metaKeys = (meta && meta.keys) || {};
    var defaultUpdatedAt = toNum(meta.updatedAt) || Date.now();
    var defaultDeviceId = String(meta.deviceId || "client");

    var entries = {};
    Object.keys(stateObj || {}).forEach(function (key) {
      if (key === "__meta") return;
      var ks = metaKeys[key] || {};
      entries[key] = {
        value: stateObj[key],
        updatedAt: toNum(ks.updatedAt) || defaultUpdatedAt,
        deviceId: String(ks.deviceId || defaultDeviceId)
      };
    });

    return upsertKvEntries(dashboardId, entries);
  }

  function patchKvState(dashboardId, patchPayload) {
    var keysObj = {};
    if (patchPayload && patchPayload.keys && typeof patchPayload.keys === "object") {
      keysObj = patchPayload.keys;
    } else if (patchPayload && typeof patchPayload === "object") {
      var meta = patchPayload.__meta || {};
      var metaKeys = meta.keys || {};
      Object.keys(patchPayload).forEach(function (k) {
        if (k === "__meta") return;
        var ks = metaKeys[k] || {};
        keysObj[k] = {
          value: patchPayload[k],
          updatedAt: toNum(ks.updatedAt || meta.updatedAt) || Date.now(),
          deviceId: String(ks.deviceId || meta.deviceId || "client")
        };
      });
    }

    return upsertKvEntries(dashboardId, keysObj);
  }

  function toDisplayValue(v) {
    return (v instanceof Date) ? v.toISOString() : v;
  }

  function readStatusMonitor() {
    var sheet = AppConfig.getSpreadsheet().getSheetByName(AppConfig.SHEETS.status);
    if (!sheet) return { ok: true, columns: [], items: [] };

    var values = sheet.getDataRange().getValues();
    if (!values.length) return { ok: true, columns: [], items: [] };

    var headers = values[0].map(function (c, i) {
      var s = String(c || "").trim();
      return s || ("col" + (i + 1));
    });
    if (values.length < 2) return { ok: true, columns: headers, items: [] };

    var items = [];
    for (var r = 1; r < values.length; r++) {
      var row = values[r] || [];
      var hasAny = row.some(function (cell) { return String(cell !== null && cell !== undefined ? cell : "").trim() !== ""; });
      if (!hasAny) continue;

      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = toDisplayValue(row[c]);
      }
      items.push(obj);
    }

    items.sort(function (a, b) {
      var at = Date.parse(a.escalatedAt || a.emailReceivedAt || "") || 0;
      var bt = Date.parse(b.escalatedAt || b.emailReceivedAt || "") || 0;
      return bt - at;
    });

    return { ok: true, columns: headers, items: items };
  }

  function replaceTableRows(sheetName, headers, rowArrays) {
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) {
      throw new Error("busy_lock_timeout");
    }
    try {
      var sheet = getOrCreateSheet(sheetName, headers);
      sheet.clearContents();
      var output = [headers].concat(rowArrays || []);
      sheet.getRange(1, 1, output.length, headers.length).setValues(output);
      return { ok: true, rowCount: (rowArrays || []).length };
    } finally {
      try { lock.releaseLock(); } catch (_) {}
    }
  }

  function computeDigest(payload) {
    var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(payload || []));
    return Utilities.base64EncodeWebSafe(bytes);
  }

  function replaceTableRowsIfChanged(sheetName, headers, rowArrays, digestPropKey, stablePayload) {
    var hash = computeDigest(stablePayload !== undefined ? stablePayload : rowArrays);
    if (digestPropKey && AppConfig.getProp(digestPropKey, "") === hash) {
      return { ok: true, skippedSheetWrite: true, rowCount: (rowArrays || []).length };
    }
    var out = replaceTableRows(sheetName, headers, rowArrays);
    if (digestPropKey) {
      try { AppConfig.setProp(digestPropKey, hash); } catch (_) {}
    }
    out.skippedSheetWrite = false;
    return out;
  }

  return {
    readKvState: readKvState,
    readKvKey: readKvKey,
    setKvState: setKvState,
    patchKvState: patchKvState,
    readStatusMonitor: readStatusMonitor,
    replaceTableRows: replaceTableRows,
    replaceTableRowsIfChanged: replaceTableRowsIfChanged
  };
})();

/* ============================================================================
 * 6. StatusSync (eFactoryPro ESM siteassets -> Down & Reduced ONLY)
 * ============================================================================ */
var StatusSync = (function () {
  var MODULE_NAME = "statusMonitor";
  var HEADERS = [
    "workOrderNumber", "equipmentId", "assetId", "assetDescription", "site", "subLocation",
    "bldgLocation", "operationalStatus", "workOrderStatus", "workOrderDescription",
    "equipmentCriticality", "workOrderPriority", "workOrderType", "taskTemplate",
    "workOrderDateTime", "escalatedAt", "assignedTechnician", "resolvedAt", "taskStatus",
    "notes", "emailSubject", "emailReceivedAt", "emailMessageId", "sourceEmail",
    "createdAt", "lastUpdatedAt", "lastTransitionAt", "lastSyncStatus", "lastSyncError"
  ];

  function titleStatus(raw) {
    var s = String(raw || "").trim().toLowerCase();
    if (!s) return "";
    if (s === "down") return "Down";
    if (s === "reduced") return "Reduced";
    if (s === "up") return "Up";
    if (s === "idle") return "Idle";
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function extractSiteCode(raw) {
    var gp = (raw && raw.gridproperties) || {};
    var label = HttpClient.pick(gp, ["teamname", "teamdisplayid"]) || HttpClient.pick(raw, ["submodelid"]);
    var m = String(label).match(/^(\d{3,6})\b/);
    return (m && m[1]) ? m[1] : (label || HttpClient.pick(raw, ["sitedisplayid"]));
  }

  function scoreTaskForStatus(task) {
    var o = (task && task.obj) ? task.obj : (task || {});
    var gp = o.gridproperties || {};
    var mal = String(gp.malfunctiontype || "").toLowerCase();
    var m = (mal === "down") ? 30 : (mal === "reduced" ? 20 : 0);
    var ts = Date.parse(o.modifieddt || o.createddt || "") || 0;
    return (m * 1e13) + ts;
  }

  function fetchOpenTasksByAssetId(assetRows) {
    var ids = [];
    var wanted = {};
    for (var i = 0; i < assetRows.length; i++) {
      var aid = String((assetRows[i] && assetRows[i].id) || "").trim();
      if (aid && !wanted[aid.toLowerCase()]) {
        wanted[aid.toLowerCase()] = aid;
        ids.push(aid);
      }
    }
    if (!ids.length) return {};

    var byAsset = {};
    for (var start = 0; start < ids.length; start += 15) {
      var chunk = ids.slice(start, start + 15);
      var orFilter = chunk.map(function (id) {
        return "(obj/assignedentityid eq '" + id + "')";
      }).join(" or ");

      var res = HttpClient.fetchODataTasks({
        maxPages: 1,
        singlePage: true,
        top: 100,
        extraFilter: orFilter
      });
      if (!res.ok || !Array.isArray(res.rows)) continue;

      res.rows.forEach(function (t) {
        var o = (t && t.obj) ? t.obj : (t || {});
        var eid = String(o.assignedentityid || "").trim().toLowerCase();
        if (!eid) return;
        if (!byAsset[eid] || scoreTaskForStatus(t) > scoreTaskForStatus(byAsset[eid])) {
          byAsset[eid] = t;
        }
      });
    }
    return byAsset;
  }

  function mapStatusAsset(asset, task, nowIso) {
    var a = asset || {};
    var tObj = (task && task.obj) ? task.obj : (task || {});
    var gp = tObj.gridproperties || {};
    var wo = gp.workorder || {};

    var opStatus = titleStatus(HttpClient.pick(a, ["operatingstatus"]));
    var woNum = HttpClient.pick(wo, ["displayidnumber"]) || HttpClient.pick(tObj, ["displayid"]);
    var woStatus = [tObj.status || "", tObj.statusreason || ""].filter(function (s) { return String(s).trim() !== ""; }).join(" — ");
    var woType = String(HttpClient.pick(wo, ["type"]) || HttpClient.pick(tObj, ["type"]) || "").trim().toUpperCase();
    var woPriority = HttpClient.pick(wo, ["priority"]) || HttpClient.pick(tObj, ["priority"]);
    var minStart = HttpClient.pick(a, ["minstart"]);
    var modifiedDt = HttpClient.pick(a, ["modifieddt"]);
    var woCreatedDt = HttpClient.pick(wo, ["createddt"]) || HttpClient.pick(tObj, ["createddt"]);
    var escalatedAt = minStart || modifiedDt || woCreatedDt || nowIso;

    var skillsets = Array.isArray(gp.skillsets) ? gp.skillsets : [];
    var techName = "";
    for (var i = 0; i < skillsets.length; i++) {
      var sk = skillsets[i] || {};
      var fn = [sk.firstname || "", sk.lastname || ""].filter(function (s) { return String(s).trim() !== ""; }).join(" ");
      if (fn) { techName = fn; break; }
    }

    var notesParts = [];
    if (a.waitingcount) notesParts.push("Waiting tasks: " + a.waitingcount);
    if (a.safetycount) notesParts.push("Safety: " + a.safetycount);
    if (a.regulatorycount) notesParts.push("Regulatory: " + a.regulatorycount);

    return [
      woNum,
      HttpClient.pick(a, ["displayid"]),
      HttpClient.pick(a, ["assetid"]),
      HttpClient.pick(a, ["assetdescription", "modeldescription"]),
      extractSiteCode(a),
      HttpClient.pick(a, ["subname"]),
      HttpClient.pick(a, ["buildinglocation"]),
      opStatus,
      woStatus,
      HttpClient.pick(tObj, ["description"]),
      HttpClient.pick(a, ["criticalityid"]),
      woPriority,
      woType,
      HttpClient.pick(gp, ["jobplandisplayid"]),
      woCreatedDt,
      escalatedAt,
      techName,
      "",
      HttpClient.pick(tObj, ["status"]),
      notesParts.join(" | "),
      "eFactoryPro ESM (siteassets)", "", "", "",
      minStart || modifiedDt || nowIso,
      nowIso,
      "",
      "", ""
    ];
  }

  function syncStatusMonitor() {
    var result;
    try {
      var res = HttpClient.fetchSiteAssets({ maxPages: 3 });
      if (!res.ok) {
        result = res;
      } else {
        var nowMs = Date.now();
        var nowIso = new Date(nowMs).toISOString();
        var rawAssets = Array.isArray(res.rows) ? res.rows : [];
        var uniqueAssets = [];
        var seenAssetIds = {};
        for (var i = 0; i < rawAssets.length; i++) {
          var a = rawAssets[i] || {};
          var st = String(a.operatingstatus || "").trim().toLowerCase();
          if (st !== "down" && st !== "reduced") continue;
          var key = String(a.id || a.displayid || i).toLowerCase();
          if (seenAssetIds[key]) continue;
          seenAssetIds[key] = true;
          uniqueAssets.push(a);
        }

        var taskByAsset = fetchOpenTasksByAssetId(uniqueAssets);
        var mapped = uniqueAssets.map(function (asset) {
          var aid = String((asset && asset.id) || "").trim().toLowerCase();
          return mapStatusAsset(asset, taskByAsset[aid] || null, nowIso);
        });

        var stablePayload = mapped.map(function (row) { return [row.slice(0, 24), row[26]]; });
        var writeRes = SheetStore.replaceTableRowsIfChanged(
          AppConfig.SHEETS.status,
          HEADERS,
          mapped,
          "ADUBZ_LAST_STATUS_HASH",
          stablePayload
        );
        try { AppConfig.setProp("ADUBZ_LAST_STATUS_SYNC_MS", String(nowMs)); } catch (_) {}
        result = {
          ok: true,
          httpStatus: res.httpStatus,
          recordCount: mapped.length,
          skippedSheetWrite: Boolean(writeRes && writeRes.skippedSheetWrite)
        };
      }
    } catch (err) {
      result = {
        ok: false,
        httpStatus: (err && err.httpStatus) || 0,
        authError: Boolean(err && err.authError),
        error: String(err && err.message ? err.message : err)
      };
    }

    try { SyncHealth.recordModuleHealth(MODULE_NAME, result); } catch (_) {}
    return result;
  }

  return { HEADERS: HEADERS, syncStatusMonitor: syncStatusMonitor };
})();

/* ============================================================================
 * 7. Router, Setup Helpers & Scheduled Trigger Entrypoints
 * ============================================================================ */
function jsonOut(obj, callbackName) {
  var json = JSON.stringify(obj);
  if (callbackName && /^[A-Za-z0-9_.$]+$/.test(callbackName)) {
    return ContentService
      .createTextOutput(callbackName + "(" + json + ");")
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

function textOut(msg) {
  return ContentService
    .createTextOutput(String(msg || ""))
    .setMimeType(ContentService.MimeType.TEXT);
}

function isAuthorized(tokenParam) {
  var expected = AppConfig.getProp(AppConfig.PROP_KEYS.portalToken, AppConfig.DEFAULT_PORTAL_TOKEN);
  if (!expected) return false;
  return String(tokenParam || "").trim() === expected;
}

function doGet(e) {
  var p = (e && e.parameter) || {};
  var cb = p.callback ? String(p.callback).trim() : "";

  if (!isAuthorized(p.token)) {
    return cb ? jsonOut({ ok: false, error: "Unauthorized" }, cb) : textOut("Unauthorized");
  }

  var action = String(p.action || "get").trim().toLowerCase();
  var dashboardId = String(p.dashboardId || "adubz-v1").trim();

  try {
    if (action === "get") {
      return jsonOut({ ok: true, state: SheetStore.readKvState(dashboardId) }, cb);
    }
    if (action === "getkey") {
      var key = String(p.key || "").trim();
      if (!key) return jsonOut({ ok: false, error: "Missing key" }, cb);
      return jsonOut(SheetStore.readKvKey(dashboardId, key), cb);
    }
    if (action === "status" || action === "status_get") {
      return jsonOut(SheetStore.readStatusMonitor(), cb);
    }
    if (action === "sync_health") {
      return jsonOut({
        ok: true,
        tokenStatus: TokenService.getTokenStatus(),
        odataConfig: AppConfig.getODataConfig(),
        modules: SyncHealth.readAllModuleHealth()
      }, cb);
    }
    if (action === "token_status") {
      return jsonOut({ ok: true, tokenStatus: TokenService.getTokenStatus() }, cb);
    }
    if (action === "efp_config_get") {
      return jsonOut({
        ok: true,
        odataConfig: AppConfig.getODataConfig(),
        tokenStatus: TokenService.getTokenStatus()
      }, cb);
    }
    if (action === "efp_probe") {
      return jsonOut(HttpClient.probeOData(), cb);
    }
    return jsonOut({ ok: false, error: "Unknown action: " + action }, cb);
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) }, cb);
  }
}

function doPost(e) {
  var p = (e && e.parameter) || {};
  if (!isAuthorized(p.token)) {
    return textOut("Unauthorized");
  }

  var action = String(p.action || "set").trim().toLowerCase();
  var dashboardId = String(p.dashboardId || "adubz-v1").trim();

  try {
    if (action === "set") {
      var stateObj = p.payload ? JSON.parse(p.payload) : {};
      return jsonOut(SheetStore.setKvState(dashboardId, stateObj));
    }
    if (action === "patch") {
      var patchObj = p.payload ? JSON.parse(p.payload) : {};
      return jsonOut(SheetStore.patchKvState(dashboardId, patchObj));
    }
    if (action === "token_set") {
      var tokenBody = p.payload ? JSON.parse(p.payload) : {};
      var status = TokenService.setBearerToken(tokenBody.bearerToken || p.bearerToken || "");
      return jsonOut({ ok: true, tokenStatus: status });
    }
    if (action === "token_clear") {
      return jsonOut({ ok: true, tokenStatus: TokenService.clearBearerToken() });
    }
    if (action === "efp_config_set") {
      var cfgBody = p.payload ? JSON.parse(p.payload) : {};
      var savedCfg = AppConfig.setODataConfig(cfgBody);
      var tokenStatus = TokenService.getTokenStatus();
      if (cfgBody.bearerToken && String(cfgBody.bearerToken).trim()) {
        tokenStatus = TokenService.setBearerToken(cfgBody.bearerToken);
      }
      return jsonOut({ ok: true, odataConfig: savedCfg, tokenStatus: tokenStatus });
    }
    if (action === "sync_now") {
      var payloadBody = p.payload ? JSON.parse(p.payload) : {};
      var target = String(payloadBody.module || p.module || "all").trim().toLowerCase();
      var forceSync = Boolean(payloadBody.force);
      var results = {};
      if (target === "all" || target === "status" || target === "statusmonitor") {
        var lastStatusMs = Number(AppConfig.getProp("ADUBZ_LAST_STATUS_SYNC_MS", "0")) || 0;
        if (!forceSync && lastStatusMs > 0 && (Date.now() - lastStatusMs) < 45000) {
          results.statusMonitor = { ok: true, throttled: true, message: "Using recent sync (<45s ago)." };
        } else {
          results.statusMonitor = StatusSync.syncStatusMonitor();
        }
      }
      return jsonOut({
        ok: true,
        tokenStatus: TokenService.getTokenStatus(),
        modules: SyncHealth.readAllModuleHealth(),
        results: results
      });
    }
    return jsonOut({ ok: false, error: "Unknown action: " + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function setupProjectProperties() {
  if (!AppConfig.getProp(AppConfig.PROP_KEYS.portalToken, "")) {
    AppConfig.setProp(AppConfig.PROP_KEYS.portalToken, AppConfig.DEFAULT_PORTAL_TOKEN);
  }
  return {
    ok: true,
    spreadsheetId: AppConfig.SPREADSHEET_ID,
    hasPortalToken: Boolean(AppConfig.getProp(AppConfig.PROP_KEYS.portalToken, ""))
  };
}

function installTriggers() {
  setupProjectProperties();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "scheduledStatusSync") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger("scheduledStatusSync").timeBased().everyMinutes(1).create();
  return { ok: true, trigger: "scheduledStatusSync every 1 minute" };
}

function isShopActiveWindow() {
  var now = new Date();
  var dow = parseInt(Utilities.formatDate(now, "America/Chicago", "u"), 10);
  var hour = parseInt(Utilities.formatDate(now, "America/Chicago", "HH"), 10);
  return dow >= 1 && dow <= 5 && hour >= 6 && hour < 15;
}

function scheduledStatusSync(e) {
  if (e && e.triggerUid) {
    var tokenStatus = TokenService.getTokenStatus();
    if (!isShopActiveWindow() || tokenStatus.isExpired) {
      var lastMs = Number(AppConfig.getProp("ADUBZ_LAST_STATUS_SYNC_MS", "0")) || 0;
      if (lastMs && (Date.now() - lastMs) < 15 * 60 * 1000) {
        return { ok: true, skippedOffShift: true };
      }
    }
  }
  return StatusSync.syncStatusMonitor();
}

function scheduledSyncAll() {
  return {
    statusMonitor: StatusSync.syncStatusMonitor()
  };
}
