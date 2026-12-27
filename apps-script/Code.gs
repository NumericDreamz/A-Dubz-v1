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
    newTasks: "newTasks",
    backlog: "backlogState",
    tracking: "trackingState",
    scheduledPms: "scheduledPms",
    pastDue: "pastDue",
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

  function decodeJwtPayload(jwt) {
    try {
      var parts = String(jwt || "").split(".");
      if (parts.length !== 3) return null;
      var b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b64.length % 4) b64 += "=";
      var jsonStr = Utilities.newBlob(Utilities.base64Decode(b64)).getDataAsString();
      return JSON.parse(jsonStr);
    } catch (_) {
      return null;
    }
  }

  function decodeJwtExpMs(jwt) {
    var payload = decodeJwtPayload(jwt);
    return payload && payload.exp ? Number(payload.exp) * 1000 : 0;
  }

  function getSafeClaims(jwt) {
    var p = decodeJwtPayload(jwt);
    if (!p || typeof p !== "object") return null;
    var perms = Array.isArray(p.permissions) ? p.permissions : [];
    return {
      aud: p.aud || null,
      azp: p.azp || null,
      orgId: p.org_id || null,
      tenant: p["https://efactorypro.com/tenant"] || null,
      siteId: p["https://efactorypro.com/siteid"] || null,
      roles: p["https://efactorypro.com/roles"] || null,
      permCount: perms.length,
      hasReadTask: perms.indexOf("read:task") !== -1,
      hasReadWorkorder: perms.indexOf("read:workorder") !== -1
    };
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
    var claims = hasToken ? getSafeClaims(token) : null;
    var missingTenant = Boolean(hasToken && claims && !claims.tenant && !claims.orgId);

    return {
      hasToken: hasToken,
      setAtIso: setAtMs > 0 ? new Date(setAtMs).toISOString() : null,
      expiresAtIso: jwtExpMs > 0 ? new Date(jwtExpMs).toISOString() : null,
      ageHours: ageMs !== null ? Number((ageMs / 3600000).toFixed(2)) : null,
      expiresInHours: remainingMs !== null ? Number((remainingMs / 3600000).toFixed(2)) : null,
      isExpired: isExpired,
      missingTenant: missingTenant,
      claims: claims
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

  function fetchJsonBatch(urls, extraHeaders) {
    var results = {};
    var token = TokenService.getBearerToken();
    if (!token || !Array.isArray(urls) || !urls.length) return results;

    var baseHeaders = {
      "Authorization": "Bearer " + token,
      "Accept": "application/json, text/plain, */*",
      "Origin": "https://work.efactorypro.com",
      "Referer": "https://work.efactorypro.com/"
    };
    if (extraHeaders && typeof extraHeaders === "object") {
      Object.keys(extraHeaders).forEach(function (k) { baseHeaders[k] = extraHeaders[k]; });
    }

    var chunkSize = 25;
    for (var start = 0; start < urls.length; start += chunkSize) {
      var slice = urls.slice(start, start + chunkSize);
      var reqs = [];
      var reqUrls = [];
      for (var i = 0; i < slice.length; i++) {
        var u = String(slice[i] || "").trim();
        if (!u || !/^https:\/\/([a-z0-9-]+\.)*efactorypro\.com\//i.test(u)) continue;
        reqs.push({
          url: u,
          method: "get",
          headers: baseHeaders,
          muteHttpExceptions: true,
          followRedirects: true
        });
        reqUrls.push(u);
      }
      if (!reqs.length) continue;

      try {
        var responses = UrlFetchApp.fetchAll(reqs);
        for (var j = 0; j < responses.length; j++) {
          var res = responses[j];
          var code = res.getResponseCode();
          if (code >= 200 && code < 300) {
            try {
              results[reqUrls[j]] = JSON.parse(res.getContentText() || "{}");
            } catch (_) {}
          }
        }
      } catch (_) {}
    }

    return results;
  }

  function probeOData() {
    var res = fetchODataTasks({ maxPages: 1, singlePage: true, top: 5 });
    if (!res.ok) return res;
    var rows = res.rows || [];
    var sample = rows[0] || null;
    var sampleFlat = (sample && sample.obj && typeof sample.obj === "object") ? sample.obj : sample;
    var unfilt = fetchODataTasks({ maxPages: 1, singlePage: true, top: 3, siteFilter: "", extraFilter: "", orderBy: "" });
    return {
      ok: true,
      httpStatus: res.httpStatus,
      requestUrl: res.requestUrl,
      rowCount: rows.length,
      odataCount: res.odataCount,
      unfilteredOk: Boolean(unfilt && unfilt.ok),
      unfilteredHttpStatus: unfilt ? unfilt.httpStatus : 0,
      unfilteredODataCount: unfilt ? unfilt.odataCount : null,
      unfilteredRowCount: (unfilt && unfilt.rows) ? unfilt.rows.length : 0,
      unfilteredError: (unfilt && !unfilt.ok) ? unfilt.error : "",
      sampleKeys: sampleFlat ? Object.keys(sampleFlat).slice(0, 30) : [],
      sampleRow: sample
    };
  }

  return {
    pick: pick,
    getJson: getJson,
    fetchJsonBatch: fetchJsonBatch,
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

  function readNewTasks(limit) {
    var sheet = AppConfig.getSpreadsheet().getSheetByName(AppConfig.SHEETS.newTasks);
    if (!sheet) return { ok: true, columns: [], items: [] };

    var values = sheet.getDataRange().getValues();
    if (!values.length) return { ok: true, columns: [], items: [] };

    var headers = values[0].map(function (c, i) {
      var s = String(c || "").trim();
      return s || ("col" + (i + 1));
    });
    if (values.length < 2) return { ok: true, columns: headers, items: [] };

    var max = Math.min(values.length - 1, Math.max(1, limit || 200));
    var items = [];
    for (var r = 1; r < values.length && items.length < max; r++) {
      var row = values[r] || [];
      var hasAny = row.some(function (cell) { return String(cell !== null && cell !== undefined ? cell : "").trim() !== ""; });
      if (!hasAny) continue;

      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = toDisplayValue(row[c]);
      }
      items.push(obj);
    }

    return { ok: true, columns: headers, items: items };
  }

  function readBacklog(limit, scopeFilter) {
    var sheet = AppConfig.getSpreadsheet().getSheetByName(AppConfig.SHEETS.backlog);
    if (!sheet) return { ok: true, columns: [], items: [], items200: [], items19: [] };

    var values = sheet.getDataRange().getValues();
    if (!values.length) return { ok: true, columns: [], items: [], items200: [], items19: [] };

    var headers = values[0].map(function (c, i) {
      var s = String(c || "").trim();
      return s || ("col" + (i + 1));
    });
    if (values.length < 2) return { ok: true, columns: headers, items: [], items200: [], items19: [] };

    var headersLower = headers.map(function (h) { return h.toLowerCase(); });
    var taskCol = -1;
    var descCol = -1;
    ["task", "task #", "task#", "task number", "tasknumber", "task id", "taskid", "id", "#"].some(function (cand) {
      var idx = headersLower.indexOf(cand);
      if (idx !== -1) { taskCol = idx; return true; }
      return false;
    });
    ["description", "desc", "details", "task description"].some(function (cand) {
      var idx = headersLower.indexOf(cand);
      if (idx !== -1) { descCol = idx; return true; }
      return false;
    });
    if (taskCol === -1) taskCol = 0;
    if (descCol === -1) descCol = 1;

    var max = Math.min(values.length - 1, Math.max(1, limit || 200));
    var items200 = [];
    var items19 = [];
    for (var r = 1; r < values.length; r++) {
      var row = values[r] || [];
      var hasAny = row.some(function (cell) { return String(cell !== null && cell !== undefined ? cell : "").trim() !== ""; });
      if (!hasAny) continue;

      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = toDisplayValue(row[c]);
      }
      obj.task = String(row[taskCol] !== null && row[taskCol] !== undefined ? row[taskCol] : "").trim();
      obj.description = String(row[descCol] !== null && row[descCol] !== undefined ? row[descCol] : "").trim();

      var scope = String(obj.Scope || obj.scope || "").trim();
      if (scope === "19") {
        if (items19.length < max) items19.push(obj);
      } else {
        if (items200.length < max) items200.push(obj);
      }
    }

    var reqScope = String(scopeFilter || "").trim();
    var items = (reqScope === "19") ? items19 : items200;
    return {
      ok: true,
      columns: headers,
      items: items,
      items200: items200,
      items19: items19
    };
  }

  function readTracking(opts) {
    var o = opts || {};
    var includeExpired = Boolean(o.includeExpired);
    var mondayMs = includeExpired ? 0 : EfpTaskHelpers.getCurrentMondayMidnightMs(new Date());

    var sheet = AppConfig.getSpreadsheet().getSheetByName(AppConfig.SHEETS.tracking);
    if (!sheet) return { ok: true, columns: [], items: [], expiredCount: 0 };

    var values = sheet.getDataRange().getValues();
    if (!values.length) return { ok: true, columns: [], items: [], expiredCount: 0 };

    var headers = values[0].map(function (c, i) {
      var s = String(c || "").trim();
      return s || ("col" + (i + 1));
    });
    if (values.length < 2) return { ok: true, columns: headers, items: [], expiredCount: 0 };

    var headersLower = headers.map(function (h) { return h.toLowerCase(); });
    var taskCol = headersLower.indexOf("task number");
    var descCol = headersLower.indexOf("description");
    if (taskCol === -1) taskCol = 1;
    if (descCol === -1) descCol = 2;

    var items = [];
    var expiredCount = 0;
    for (var r = 1; r < values.length; r++) {
      var row = values[r] || [];
      var hasAny = row.some(function (cell) { return String(cell !== null && cell !== undefined ? cell : "").trim() !== ""; });
      if (!hasAny) continue;

      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = toDisplayValue(row[c]);
      }
      obj.task = String(row[taskCol] !== null && row[taskCol] !== undefined ? row[taskCol] : "").trim();
      obj.description = String(row[descCol] !== null && row[descCol] !== undefined ? row[descCol] : "").trim();

      if (!includeExpired && mondayMs > 0) {
        var addedMs = Date.parse(String(obj["Added At"] || "").trim()) || 0;
        if (!addedMs || addedMs < mondayMs) {
          expiredCount++;
          continue;
        }
      }
      items.push(obj);
    }

    return { ok: true, columns: headers, items: items, expiredCount: expiredCount };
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

  function readScheduledPms() {
    var sheet = AppConfig.getSpreadsheet().getSheetByName(AppConfig.SHEETS.scheduledPms);
    var wk = ScheduledPmsSync.getCurrentWeekBounds();
    var team = ScheduledPmsSync.TEAM_NAMES.slice();
    if (!sheet) {
      return { ok: true, columns: ScheduledPmsSync.HEADERS, items: [], weekStartYmd: wk.startYmd, weekEndYmd: wk.endYmd, team: team };
    }

    var values = sheet.getDataRange().getValues();
    if (!values.length) {
      return { ok: true, columns: ScheduledPmsSync.HEADERS, items: [], weekStartYmd: wk.startYmd, weekEndYmd: wk.endYmd, team: team };
    }

    var headers = values[0].map(function (c, i) {
      var s = String(c || "").trim();
      return s || ("col" + (i + 1));
    });
    if (values.length < 2) {
      return { ok: true, columns: headers, items: [], weekStartYmd: wk.startYmd, weekEndYmd: wk.endYmd, team: team };
    }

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

    return { ok: true, columns: headers, items: items, weekStartYmd: wk.startYmd, weekEndYmd: wk.endYmd, team: team };
  }

  function readPastDue(limit) {
    var sheet = AppConfig.getSpreadsheet().getSheetByName(AppConfig.SHEETS.pastDue);
    if (!sheet) return { ok: true, columns: PastDueSync.HEADERS, items: [] };

    var values = sheet.getDataRange().getValues();
    if (!values.length) return { ok: true, columns: PastDueSync.HEADERS, items: [] };

    var headers = values[0].map(function (c, i) {
      var s = String(c || "").trim();
      return s || ("col" + (i + 1));
    });
    if (values.length < 2) return { ok: true, columns: headers, items: [] };

    var max = Math.min(values.length - 1, Math.max(1, limit || 500));
    var items = [];
    for (var r = 1; r < values.length && items.length < max; r++) {
      var row = values[r] || [];
      var hasAny = row.some(function (cell) { return String(cell !== null && cell !== undefined ? cell : "").trim() !== ""; });
      if (!hasAny) continue;
      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = toDisplayValue(row[c]);
      }
      items.push(obj);
    }
    return { ok: true, columns: headers, items: items };
  }

  return {
    readKvState: readKvState,
    readKvKey: readKvKey,
    setKvState: setKvState,
    patchKvState: patchKvState,
    readStatusMonitor: readStatusMonitor,
    readNewTasks: readNewTasks,
    readBacklog: readBacklog,
    readTracking: readTracking,
    readScheduledPms: readScheduledPms,
    readPastDue: readPastDue,
    replaceTableRows: replaceTableRows,
    replaceTableRowsIfChanged: replaceTableRowsIfChanged
  };
})();

/* ============================================================================
 * 5b. EfpTaskHelpers (shared status, non-200 filter, children evaluation)
 * ============================================================================ */
var EfpTaskHelpers = (function () {
  var EXCLUDED_STATUSES = {
    "closed": true,
    "canceled": true,
    "cancelled": true,
    "reviewed": true,
    "canceled-reviewed": true,
    "cancelled-reviewed": true,
    "canceledreviewed": true,
    "cancelledreviewed": true,
    "complete": true,
    "completed": true
  };

  function isExcludedStatusValue(val) {
    var s = String(val || "").trim().toLowerCase().replace(/\s*-\s*/g, "-");
    if (!s) return false;
    if (EXCLUDED_STATUSES[s]) return true;
    var compact = s.replace(/[\s-]+/g, "");
    return Boolean(EXCLUDED_STATUSES[compact]);
  }

  function isClosedOrCanceled(raw) {
    var o = (raw && raw.obj) ? raw.obj : (raw || {});
    var gp = o.gridproperties || {};
    var wo = gp.workorder || {};
    return isExcludedStatusValue(o.status) || isExcludedStatusValue(wo.status);
  }

  function matchesSublocation200(o, ae) {
    var subLoc = String(HttpClient.pick(ae, ["sublocationname"]) || "").trim();
    if (subLoc) {
      return subLoc.toLowerCase().indexOf("200") !== -1;
    }
    var assignedType = String(o.assignedentitytype || "").trim().toLowerCase();
    if (assignedType === "sublocation") {
      var fallbackLoc = String(HttpClient.pick(ae, ["description", "displayid", "secondaryid"]) || "").trim();
      return fallbackLoc.toLowerCase().indexOf("200") !== -1;
    }
    return false;
  }

  function getPeopleNameMap() {
    var cacheProp = "ADUBZ_PEOPLE_NAME_MAP_JSON";
    var cacheTimeProp = "ADUBZ_PEOPLE_NAME_MAP_AT_MS";
    var nowMs = Date.now();
    try {
      var cachedAt = Number(AppConfig.getProp(cacheTimeProp, "0")) || 0;
      var cachedJson = AppConfig.getProp(cacheProp, "");
      if (cachedJson && cachedAt > 0 && (nowMs - cachedAt) < 12 * 3600 * 1000) {
        return JSON.parse(cachedJson);
      }
    } catch (_) {}

    var map = {};
    try {
      var res = HttpClient.fetchODataCollection(
        "https://api.ats.k8p.efactorypro.com/people/odata/peopleworkingfromcurrentsite",
        { maxPages: 5, expand: "obj", top: 0, siteFilter: "", extraFilter: "", orderBy: "" }
      );
      if (res && res.ok && Array.isArray(res.rows) && res.rows.length) {
        for (var i = 0; i < res.rows.length; i++) {
          var r = res.rows[i] || {};
          var o = (r.obj && typeof r.obj === "object") ? r.obj : r;
          var id = String(o.id || r.id || "").trim().toLowerCase();
          var fullName = [o.firstname || "", o.lastname || ""].map(function (s) { return String(s).trim(); }).filter(Boolean).join(" ");
          if (id && fullName) {
            map[id] = fullName;
          }
        }
        try {
          AppConfig.setProp(cacheProp, JSON.stringify(map));
          AppConfig.setProp(cacheTimeProp, String(nowMs));
        } catch (_) {}
      }
    } catch (_) {}
    return map;
  }

  function getDailyResetStartMs(nowDate) {
    var now = nowDate || new Date();
    var hour = parseInt(Utilities.formatDate(now, "America/Chicago", "HH"), 10);
    // Daily window resets each morning at 06:00 AM America/Chicago
    var targetDay = (hour < 6) ? new Date(now.getTime() - 86400000) : now;
    var ymd = Utilities.formatDate(targetDay, "America/Chicago", "yyyy-MM-dd");
    var offset = Utilities.formatDate(targetDay, "America/Chicago", "XXX");
    return Date.parse(ymd + "T06:00:00" + offset) || 0;
  }

  function getCurrentMondayMidnightMs(nowDate) {
    var now = nowDate || new Date();
    // ISO day of week in America/Chicago: Mon=1 .. Sun=7
    var dow = parseInt(Utilities.formatDate(now, "America/Chicago", "u"), 10);
    var daysSinceMonday = (dow >= 1 && dow <= 7) ? (dow - 1) : 0;
    var ymdNow = Utilities.formatDate(now, "America/Chicago", "yyyy-MM-dd").split("-");
    var monUtc = new Date(Date.UTC(Number(ymdNow[0]), Number(ymdNow[1]) - 1, Number(ymdNow[2]) - daysSinceMonday, 12, 0, 0));
    var monYmd = Utilities.formatDate(monUtc, "UTC", "yyyy-MM-dd");
    var monOffset = Utilities.formatDate(monUtc, "America/Chicago", "XXX");
    return Date.parse(monYmd + "T00:00:00" + monOffset) || 0;
  }

  var EXCLUDED_DESC_PREFIXES = ["aci", "pdm", "mhm"];
  var EXCLUDED_TASK_TYPES = { pm: true, pd: true, pdm: true };

  function isReactiveTaskBase(raw) {
    var meta = (raw && raw.meta) || {};
    if (meta.isDeleted) return false;

    var o = (raw && raw.obj) ? raw.obj : (raw || {});
    var gp = o.gridproperties || {};
    var wo = gp.workorder || {};

    // Exclude proactive PM / PD / PdM task types
    var oType = String(o.type || "").trim().toLowerCase();
    var woType = String(wo.type || "").trim().toLowerCase();
    if (EXCLUDED_TASK_TYPES[oType] || (!oType && EXCLUDED_TASK_TYPES[woType])) return false;

    // Exclude ACI, PdM, or MHM descriptions (prefix with optional building/area code, or standalone PdM/MHM)
    var desc = String(HttpClient.pick(o, ["description"]) || "").trim().toLowerCase();
    var descNoSitePrefix = desc.replace(/^(?:0?56[0-9]|200)[\s_-]+/, "");
    for (var i = 0; i < EXCLUDED_DESC_PREFIXES.length; i++) {
      var pfx = EXCLUDED_DESC_PREFIXES[i];
      if (desc.indexOf(pfx) === 0 || descNoSitePrefix.indexOf(pfx) === 0) {
        return false;
      }
    }
    if (/\b(?:pdm|mhm)\b/.test(desc)) return false;

    return true;
  }

  function isReactive200AreaCandidate(raw) {
    if (!isReactiveTaskBase(raw)) return false;
    var o = (raw && raw.obj) ? raw.obj : (raw || {});
    var ae = (o.gridproperties && o.gridproperties.assignedentity) || {};
    return matchesSublocation200(o, ae);
  }

  function isReactiveNon200AreaCandidate(raw) {
    if (!isReactiveTaskBase(raw)) return false;
    var o = (raw && raw.obj) ? raw.obj : (raw || {});
    var ae = (o.gridproperties && o.gridproperties.assignedentity) || {};
    return !matchesSublocation200(o, ae);
  }

  function fetchClosedTasksSince(sinceMs, opts) {
    var o = opts || {};
    var maxPages = o.maxPages || 5;
    var extraFilter = String(o.extraFilter || "").trim();
    var siteId = AppConfig.getSiteId();
    var closedFilter = "(obj/siteid eq '" + siteId + "') and ((obj/status eq 'completed') or (obj/status eq 'closed') or (obj/status eq 'reviewed') or (obj/status eq 'canceled') or (obj/status eq 'canceled-reviewed'))";
    var sinceIso = new Date(sinceMs).toISOString().replace(/\.\d{3}Z$/, "Z");
    var dateFilter = "obj/modifieddt ge " + sinceIso;

    function runClosedQuery(filterExtra) {
      return HttpClient.fetchODataTasks({
        maxPages: maxPages,
        singlePage: false,
        top: 100,
        siteFilter: closedFilter,
        extraFilter: filterExtra || "",
        orderBy: "obj/gridproperties/displayidnumber desc"
      });
    }

    var combinedExtra = extraFilter ? ("(" + dateFilter + ") and (" + extraFilter + ")") : dateFilter;
    var res = runClosedQuery(combinedExtra);
    if (!res.ok && !res.authError && res.httpStatus === 400 && extraFilter) {
      res = runClosedQuery(dateFilter);
    }
    if (!res.ok && !res.authError && res.httpStatus === 400) {
      res = runClosedQuery("");
    }
    if (!res || !res.ok) {
      var err = new Error((res && res.error) || "Closed tasks OData query failed.");
      err.httpStatus = (res && res.httpStatus) || 0;
      err.authError = Boolean(res && res.authError);
      throw err;
    }

    var rows = Array.isArray(res.rows) ? res.rows : [];
    var kept = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i] || {};
      if (r.meta && r.meta.isDeleted) continue;
      var obj = (r && r.obj) ? r.obj : r;
      var modTs = Date.parse(obj.modifieddt || "") || 0;
      var compRaw = String(obj.completeddt || "").trim();
      var compTs = Date.parse(compRaw) || 0;
      var compHasTime = /T\d{2}:\d{2}/.test(compRaw);
      var closedTs = Math.max(modTs, compHasTime ? compTs : 0) || compTs || Date.parse(obj.createddt || "") || 0;
      if (closedTs >= sinceMs) {
        kept.push(r);
      }
    }
    return kept;
  }

  function summarizePromisedByDate(unallocatedParts) {
    if (!unallocatedParts || !unallocatedParts.length) return "";
    var dates = [];
    var seen = {};
    var hasMissing = false;
    for (var i = 0; i < unallocatedParts.length; i++) {
      var raw = String((unallocatedParts[i] && unallocatedParts[i].promisedbydt) || "").trim();
      var dateOnly = raw ? raw.slice(0, 10) : "";
      if (!dateOnly) {
        hasMissing = true;
      } else if (!seen[dateOnly]) {
        seen[dateOnly] = true;
        dates.push(dateOnly);
      }
    }
    dates.sort();
    if (!dates.length) return "Awaiting PBD";
    if (hasMissing) return dates.join(", ") + ", Awaiting PBD";
    return dates.join(", ");
  }

  function extractTechNotes(ch, peopleMap) {
    var notesArr = (ch && Array.isArray(ch.notes)) ? ch.notes : [];
    if (!notesArr.length) return "";
    var pMap = peopleMap || {};
    var out = [];
    for (var i = 0; i < notesArr.length; i++) {
      var note = notesArr[i] || {};
      if (note.meta && note.meta.isDeleted) continue;
      var no = (note.obj && typeof note.obj === "object") ? note.obj : {};
      var text = String(no.text || "").trim();
      if (!text) continue;
      var ts = Date.parse(no.createddt || no.modifieddt || "") || 0;
      var dateStr = ts ? Utilities.formatDate(new Date(ts), "America/Chicago", "yyyy-MM-dd") : "";
      var creatorId = String(no.createdby || no.modifiedby || "").trim().toLowerCase();
      var author = creatorId && pMap[creatorId] ? pMap[creatorId] : "";
      out.push({
        id: "efp_" + String(note.id || no.id || i),
        date: dateStr,
        createdAt: ts,
        author: author,
        text: text,
        source: "efp"
      });
    }
    if (!out.length) return "";
    out.sort(function (a, b) {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
    if (out.length > 25) out = out.slice(out.length - 25);
    var json = JSON.stringify(out);
    while (json.length > 40000 && out.length > 1) {
      out.shift();
      json = JSON.stringify(out);
    }
    return json;
  }

  function extractOrderedParts(ch) {
    var rawParts = (ch && Array.isArray(ch.partneeds)) ? ch.partneeds : [];
    if (!rawParts.length) return "";
    var out = [];
    for (var i = 0; i < rawParts.length; i++) {
      var pn = rawParts[i] || {};
      if (pn.meta && pn.meta.isDeleted) continue;
      var po = (pn.obj && typeof pn.obj === "object") ? pn.obj : {};
      var pnStatus = String(po.status || "").trim().toLowerCase();
      if (pnStatus === "canceled" || pnStatus === "cancelled") continue;
      var qtyObj = (po.quantity && typeof po.quantity === "object") ? po.quantity : {};
      var requested = Number(qtyObj.requested || 0) || 0;
      if (requested <= 0) continue;

      var allocs = Array.isArray(qtyObj.allocations) ? qtyObj.allocations : [];
      var allocSum = 0;
      for (var a = 0; a < allocs.length; a++) {
        allocSum += Number((allocs[a] && allocs[a].quantity) || 0) || 0;
      }
      var issued = Number(qtyObj.issued || 0) || 0;
      var covered = Math.max(allocSum, issued);
      var pbdRaw = String(HttpClient.pick(po, ["promisedbydt"]) || "").trim();
      var needRaw = String(HttpClient.pick(po, ["needbydt"]) || "").trim();
      out.push({
        displayId: String(HttpClient.pick(po, ["displayid"]) || "").trim(),
        mfgPartNumber: String(HttpClient.pick(po, ["manufacturerpartnumber"]) || "").trim(),
        manufacturer: String(HttpClient.pick(po, ["manufacturer"]) || "").trim(),
        description: String(HttpClient.pick(po, ["description"]) || "").trim(),
        requested: requested,
        allocated: covered,
        issued: issued,
        status: pnStatus || "entered",
        needByDate: needRaw ? needRaw.slice(0, 10) : "",
        promisedByDate: pbdRaw ? pbdRaw.slice(0, 10) : ""
      });
    }
    if (!out.length) return "";
    var json = JSON.stringify(out);
    while (json.length > 40000 && out.length > 1) {
      out.pop();
      json = JSON.stringify(out);
    }
    return json;
  }

  function evaluateTaskChildren(rawTask, children, nowMs, peopleMap) {
    var ch = (children && typeof children === "object") ? children : null;
    var techNotesJson = extractTechNotes(ch, peopleMap);
    var partsJson = extractOrderedParts(ch);

    if (isClosedOrCanceled(rawTask)) {
      return { autoStatus: "complete", promisedByDate: "", techNotesJson: techNotesJson, partsJson: partsJson };
    }

    var o = (rawTask && rawTask.obj) ? rawTask.obj : (rawTask || {});
    var gp = o.gridproperties || {};

    var rawParts = (ch && Array.isArray(ch.partneeds)) ? ch.partneeds : [];
    var activeParts = [];
    var unallocatedParts = [];
    for (var i = 0; i < rawParts.length; i++) {
      var pn = rawParts[i] || {};
      if (pn.meta && pn.meta.isDeleted) continue;
      var po = (pn.obj && typeof pn.obj === "object") ? pn.obj : {};
      var pnStatus = String(po.status || "").trim().toLowerCase();
      if (pnStatus === "canceled" || pnStatus === "cancelled") continue;
      var qtyObj = (po.quantity && typeof po.quantity === "object") ? po.quantity : {};
      var requested = Number(qtyObj.requested || 0) || 0;
      if (requested <= 0) continue;

      var allocs = Array.isArray(qtyObj.allocations) ? qtyObj.allocations : [];
      var allocSum = 0;
      for (var a = 0; a < allocs.length; a++) {
        allocSum += Number((allocs[a] && allocs[a].quantity) || 0) || 0;
      }
      var issued = Number(qtyObj.issued || 0) || 0;
      var covered = Math.max(allocSum, issued);
      var item = {
        requested: requested,
        allocated: covered,
        promisedbydt: HttpClient.pick(po, ["promisedbydt"])
      };
      activeParts.push(item);
      if (covered < requested) {
        unallocatedParts.push(item);
      }
    }

    if (activeParts.length > 0) {
      if (unallocatedParts.length > 0) {
        return {
          autoStatus: "on_order",
          promisedByDate: summarizePromisedByDate(unallocatedParts),
          techNotesJson: techNotesJson,
          partsJson: partsJson
        };
      }
      return { autoStatus: "scheduled", promisedByDate: "", techNotesJson: techNotesJson, partsJson: partsJson };
    }

    var cutoff24h = nowMs - (24 * 60 * 60 * 1000);
    var hasRecentLabor = false;
    var hasRecentNote = false;

    if (ch) {
      var laborArr = Array.isArray(ch.labor) ? ch.labor : [];
      for (var l = 0; l < laborArr.length; l++) {
        var lab = laborArr[l] || {};
        if (lab.meta && lab.meta.isDeleted) continue;
        var lo = (lab.obj && typeof lab.obj === "object") ? lab.obj : {};
        var lTs = Date.parse(lo.enddt || lo.modifieddt || lo.createddt || lo.startdt || "") || 0;
        if (lTs >= cutoff24h) {
          hasRecentLabor = true;
          break;
        }
      }

      var notesArr = Array.isArray(ch.notes) ? ch.notes : [];
      for (var n = 0; n < notesArr.length; n++) {
        var note = notesArr[n] || {};
        if (note.meta && note.meta.isDeleted) continue;
        var no = (note.obj && typeof note.obj === "object") ? note.obj : {};
        var nTs = Date.parse(no.modifieddt || no.createddt || "") || 0;
        if (nTs >= cutoff24h) {
          hasRecentNote = true;
          break;
        }
      }
    } else {
      var lastLaborMs = Date.parse(gp.lastlaborenddate || "") || 0;
      if (lastLaborMs >= cutoff24h) hasRecentLabor = true;
    }

    if (hasRecentLabor || hasRecentNote) {
      return { autoStatus: "in_progress", promisedByDate: "", techNotesJson: techNotesJson, partsJson: partsJson };
    }

    return { autoStatus: "awaiting_parts", promisedByDate: "", techNotesJson: techNotesJson, partsJson: partsJson };
  }

  return {
    isClosedOrCanceled: isClosedOrCanceled,
    matchesSublocation200: matchesSublocation200,
    isReactiveTaskBase: isReactiveTaskBase,
    isReactive200AreaCandidate: isReactive200AreaCandidate,
    isReactiveNon200AreaCandidate: isReactiveNon200AreaCandidate,
    fetchClosedTasksSince: fetchClosedTasksSince,
    getDailyResetStartMs: getDailyResetStartMs,
    getCurrentMondayMidnightMs: getCurrentMondayMidnightMs,
    getPeopleNameMap: getPeopleNameMap,
    evaluateTaskChildren: evaluateTaskChildren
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

  function scoreTaskForStatus(rawTask) {
    var o = (rawTask && rawTask.obj) ? rawTask.obj : (rawTask || {});
    var gp = o.gridproperties || {};
    var wo = gp.workorder || {};
    var taskType = String(o.type || "").toLowerCase();
    var woType = String(wo.type || "").toLowerCase();
    var malf = String(gp.malfunctiontype || "").toLowerCase();
    var score = 0;
    if (malf === "down" || malf === "reduced") score += 100;
    if (taskType && taskType !== "pm") score += 50;
    if (woType && woType !== "mpro") score += 25;
    var ts = Date.parse(o.modifieddt || o.createddt || wo.createddt || "") || 0;
    return (score * 1e13) + ts;
  }

  function fetchOpenTasksByAssetId(assetRows) {
    var byAsset = {};
    try {
      var ids = [];
      var wanted = {};
      for (var i = 0; i < assetRows.length; i++) {
        var aid = String((assetRows[i] && assetRows[i].id) || "").trim();
        if (aid && !wanted[aid.toLowerCase()]) {
          wanted[aid.toLowerCase()] = aid;
          ids.push(aid);
        }
      }
      if (!ids.length) return byAsset;

      var siteId = AppConfig.getSiteId();
      var statusClauses = "(obj/status eq 'new') or (obj/status eq 'hold') or (obj/status eq 'in planning') or (obj/status eq 'in progress') or (obj/status eq 'ready for execution')";

      for (var start = 0; start < ids.length; start += 25) {
        var chunk = ids.slice(start, start + 25);
        var idClauses = chunk.map(function (id) {
          return "(obj/assignedentityid eq '" + id.replace(/'/g, "") + "')";
        }).join(" or ");

        var res = HttpClient.fetchODataTasks({
          maxPages: 2,
          top: 100,
          siteFilter: "(obj/siteid eq '" + siteId + "') and (" + idClauses + ") and (" + statusClauses + ")",
          orderBy: "obj/modifieddt desc"
        });
        if (!res || !res.ok || !Array.isArray(res.rows)) {
          res = HttpClient.fetchODataTasks({
            maxPages: 2,
            top: 100,
            siteFilter: "(obj/siteid eq '" + siteId + "') and (" + idClauses + ")",
            orderBy: ""
          });
        }
        if (!res || !res.ok || !Array.isArray(res.rows)) continue;

        for (var j = 0; j < res.rows.length; j++) {
          var t = res.rows[j];
          var o = (t && t.obj) ? t.obj : (t || {});
          var eid = String(o.assignedentityid || o.affectedequipmentid || "").trim().toLowerCase();
          if (!eid) continue;
          if (!byAsset[eid] || scoreTaskForStatus(t) > scoreTaskForStatus(byAsset[eid])) {
            byAsset[eid] = t;
          }
        }
      }

      // Fallback: if any Down/Reduced asset still lacked a direct match, scan active site tasks once
      var hasMissing = ids.some(function (id) { return !byAsset[id.toLowerCase()]; });
      if (hasMissing) {
        var fallbackRes = HttpClient.fetchODataTasks({
          maxPages: 2,
          top: 100,
          orderBy: "obj/modifieddt desc"
        });
        if (fallbackRes && fallbackRes.ok && Array.isArray(fallbackRes.rows)) {
          for (var k = 0; k < fallbackRes.rows.length; k++) {
            var ft = fallbackRes.rows[k];
            var fo = (ft && ft.obj) ? ft.obj : (ft || {});
            [fo.assignedentityid, fo.affectedequipmentid].forEach(function (cand) {
              var ceid = String(cand || "").trim().toLowerCase();
              if (!ceid || !wanted[ceid]) return;
              if (!byAsset[ceid] || scoreTaskForStatus(ft) > scoreTaskForStatus(byAsset[ceid])) {
                byAsset[ceid] = ft;
              }
            });
          }
        }
      }
    } catch (_) {}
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
    var statusReason = String(HttpClient.pick(tObj, ["statusreason"]) || "").trim();
    if (statusReason) notesParts.push(statusReason);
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
 * 6b. NewTasksSync (isolated reactive NON-200 tasks created since 06:00 AM CT -> newTasks)
 * ============================================================================ */
var NewTasksSync = (function () {
  var MODULE_NAME = "newTasks";
  var HEADERS = [
    "Task Number", "WO", "Description", "Task Type", "Created",
    "Asset ID", "Asset Description", "Sublocation", "Building Location",
    "Requestor", "Status", "Operating Status", "Auto Status",
    "Promised By Date", "Tech Notes", "Parts"
  ];

  function normalizeOpStatus(raw) {
    var s = String(raw || "").trim().toLowerCase();
    if (!s) return "";
    if (s === "down") return "Down";
    if (s === "reduced") return "Reduced";
    if (s === "up") return "Up";
    if (s === "idle") return "Idle";
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function mapNewTaskItem(raw, evalRes, liveAssetMap) {
    var r = raw || {};
    var o = (r.obj && typeof r.obj === "object") ? r.obj : r;
    var gp = o.gridproperties || {};
    var ae = gp.assignedentity || {};
    var wo = gp.workorder || {};
    var ev = evalRes || {};

    var taskNum = HttpClient.pick(o, ["displayid"]) || HttpClient.pick(gp, ["displayidnumber"]) || HttpClient.pick(r, ["displayid", "id"]);
    var woNum = HttpClient.pick(wo, ["displayidnumber"]) || HttpClient.pick(o, ["workorderid"]);
    var taskType = String(HttpClient.pick(o, ["type"]) || HttpClient.pick(wo, ["type"]) || "").trim().toUpperCase();
    var statusText = [o.status || "", o.statusreason || ""].filter(function (s) { return String(s).trim() !== ""; }).join(" — ");
    var requestor = [wo.requestorfirstname || "", wo.requestorlastname || ""]
      .map(function (s) { return String(s).trim(); })
      .filter(Boolean)
      .join(" ");

    var assignedId = String(o.assignedentityid || "").trim().toLowerCase();
    var equipKey = String(HttpClient.pick(ae, ["displayid"]) || "").trim().toLowerCase();
    var assetKey = String(HttpClient.pick(ae, ["secondaryid"]) || "").trim().toLowerCase();
    var opStatus = "";
    if (liveAssetMap && liveAssetMap.ok) {
      opStatus = liveAssetMap.byKey[assignedId] || liveAssetMap.byKey[equipKey] || liveAssetMap.byKey[assetKey] || "Up";
    } else {
      opStatus = normalizeOpStatus(HttpClient.pick(ae, ["operatingstatus"]) || HttpClient.pick(gp, ["malfunctiontype"]));
    }

    return [
      taskNum,
      woNum,
      HttpClient.pick(o, ["description"]),
      taskType,
      HttpClient.pick(o, ["createddt"]) || HttpClient.pick(wo, ["createddt"]),
      HttpClient.pick(ae, ["secondaryid", "displayid"]),
      HttpClient.pick(ae, ["description"]) || HttpClient.pick(ae, ["sublocationname"]),
      HttpClient.pick(ae, ["sublocationname"]),
      HttpClient.pick(ae, ["buildinglocation"]),
      requestor,
      statusText || HttpClient.pick(wo, ["status"]),
      opStatus,
      String(ev.autoStatus || ""),
      String(ev.promisedByDate || ""),
      String(ev.techNotesJson || ""),
      String(ev.partsJson || "")
    ];
  }

  function syncNewTasks() {
    var result;
    try {
      var nowMs = Date.now();
      var dailyStartMs = EfpTaskHelpers.getDailyResetStartMs(new Date(nowMs));
      var dailyStartIso = new Date(dailyStartMs).toISOString().replace(/\.\d{3}Z$/, "Z");
      var dateFilter = "obj/createddt ge " + dailyStartIso;

      var res = HttpClient.fetchODataTasks({
        maxPages: 5,
        top: 100,
        extraFilter: "(" + dateFilter + ") and (obj/type ne 'pm')"
      });
      if (!res.ok && !res.authError && res.httpStatus === 400) {
        res = HttpClient.fetchODataTasks({
          maxPages: 5,
          top: 100,
          extraFilter: dateFilter
        });
      }
      if (!res.ok && !res.authError && res.httpStatus === 400) {
        res = HttpClient.fetchODataTasks({ maxPages: 5, top: 100 });
      }

      if (!res.ok) {
        result = res;
      } else {
        var allRows = Array.isArray(res.rows) ? res.rows : [];
        var chosen = allRows.filter(function (t) {
          if (EfpTaskHelpers.isClosedOrCanceled(t)) return false;
          if (!EfpTaskHelpers.isReactiveNon200AreaCandidate(t)) return false;
          var o = (t && t.obj) ? t.obj : (t || {});
          var gp = o.gridproperties || {};
          var wo = gp.workorder || {};
          var createdMs = Date.parse(o.createddt || wo.createddt || "") || 0;
          return createdMs >= dailyStartMs;
        });

        var unique = [];
        var seenIds = {};
        for (var i = 0; i < chosen.length; i++) {
          var t = chosen[i];
          var o = (t && t.obj) ? t.obj : (t || {});
          var tid = String(t.id || o.id || o.displayid || "").trim().toLowerCase();
          if (!tid || seenIds[tid]) continue;
          seenIds[tid] = true;
          unique.push(t);
        }
        unique.sort(function (a, b) {
          var oa = (a && a.obj) ? a.obj : (a || {});
          var ob = (b && b.obj) ? b.obj : (b || {});
          var woa = (oa.gridproperties && oa.gridproperties.workorder) || {};
          var wob = (ob.gridproperties && ob.gridproperties.workorder) || {};
          var ta = Date.parse(oa.createddt || woa.createddt || "") || 0;
          var tb = Date.parse(ob.createddt || wob.createddt || "") || 0;
          if (tb !== ta) return tb - ta;
          var na = Number(oa.displayid || (oa.gridproperties && oa.gridproperties.displayidnumber) || 0) || 0;
          var nb = Number(ob.displayid || (ob.gridproperties && ob.gridproperties.displayidnumber) || 0) || 0;
          return nb - na;
        });

        // Live asset status from ESM siteassets (Down = red, Reduced = orange)
        var liveAssetMap = { ok: false, byKey: {} };
        try {
          var saRes = HttpClient.fetchSiteAssets({ maxPages: 3 });
          if (saRes && saRes.ok) {
            liveAssetMap.ok = true;
            var saRows = Array.isArray(saRes.rows) ? saRes.rows : [];
            for (var s = 0; s < saRows.length; s++) {
              var a = saRows[s] || {};
              var st = normalizeOpStatus(a.operatingstatus);
              if (!st) continue;
              [a.id, a.displayid, a.assetid].forEach(function (k) {
                var key = String(k || "").trim().toLowerCase();
                if (key) liveAssetMap.byKey[key] = st;
              });
            }
          }
        } catch (_) {}

        var childUrls = [];
        var urlByTaskId = {};
        unique.slice(0, 40).forEach(function (t) {
          var o = (t && t.obj) ? t.obj : (t || {});
          var tid = String(t.id || o.id || "").trim();
          if (!tid) return;
          var cUrl = "https://api.ats.k8p.efactorypro.com/tasks/api/tasks/" + encodeURIComponent(tid) + "/children";
          childUrls.push(cUrl);
          urlByTaskId[tid.toLowerCase()] = cUrl;
        });
        var childrenByUrl = childUrls.length ? HttpClient.fetchJsonBatch(childUrls) : {};
        var peopleMap = childUrls.length ? EfpTaskHelpers.getPeopleNameMap() : {};

        var rows = unique.map(function (t) {
          var o = (t && t.obj) ? t.obj : (t || {});
          var tid = String(t.id || o.id || "").trim().toLowerCase();
          var cUrl = urlByTaskId[tid] || "";
          var children = cUrl ? (childrenByUrl[cUrl] || null) : null;
          var evalRes = EfpTaskHelpers.evaluateTaskChildren(t, children, nowMs, peopleMap);
          return mapNewTaskItem(t, evalRes, liveAssetMap);
        });

        var writeRes = SheetStore.replaceTableRowsIfChanged(
          AppConfig.SHEETS.newTasks,
          HEADERS,
          rows,
          "ADUBZ_LAST_NEW_TASKS_HASH",
          rows
        );
        try { AppConfig.setProp("ADUBZ_LAST_NEW_TASKS_SYNC_MS", String(Date.now())); } catch (_) {}
        result = {
          ok: true,
          httpStatus: res.httpStatus,
          recordCount: rows.length,
          fetchedCount: allRows.length,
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

  return { HEADERS: HEADERS, syncNewTasks: syncNewTasks };
})();

/* ============================================================================
 * 6c. BacklogSync (200 Backlog + 19 Non-200 Backlog -> backlogState)
 *    Same WEBZ v3 filters, split by Sublocation ("200" vs non-200 "19"):
 *      - Open statuses (excludes Completed, Closed, Reviewed, Canceled, Canceled-Reviewed)
 *        PLUS keeps tasks closed today since 06:00 AM CT flagged "complete"
 *      - Task Type != PM
 *      - Description does NOT start with ACI, PdM, or MHM
 *      - Created BEFORE today's 06:00 AM CT window (today's tasks stay in New Tasks)
 * ============================================================================ */
var BacklogSync = (function () {
  var MODULE_NAME = "backlog";
  var HEADERS = [
    "WO", "Task Number", "Description", "Task Type", "Created",
    "Asset Description", "First Name", "Last Name", "Status",
    "Asset ID", "Priority", "Site", "Sublocation", "Auto Status",
    "Promised By Date", "Tech Notes", "Scope"
  ];

  function isCreatedBeforeDailyWindow(raw, dailyStartMs) {
    var o = (raw && raw.obj) ? raw.obj : (raw || {});
    var gp = o.gridproperties || {};
    var wo = gp.workorder || {};
    var createdMs = Date.parse(o.createddt || wo.createddt || "") || 0;
    return !createdMs || createdMs < dailyStartMs;
  }

  function sortOldestFirst(list) {
    return list.slice().sort(function (a, b) {
      var oa = (a && a.obj) ? a.obj : (a || {});
      var ob = (b && b.obj) ? b.obj : (b || {});
      var woa = (oa.gridproperties && oa.gridproperties.workorder) || {};
      var wob = (ob.gridproperties && ob.gridproperties.workorder) || {};
      var ta = Date.parse(oa.createddt || woa.createddt || "") || 0;
      var tb = Date.parse(ob.createddt || wob.createddt || "") || 0;
      if (ta !== tb) return ta - tb;
      var na = Number(oa.displayid || (oa.gridproperties && oa.gridproperties.displayidnumber) || 0) || 0;
      var nb = Number(ob.displayid || (ob.gridproperties && ob.gridproperties.displayidnumber) || 0) || 0;
      return na - nb;
    });
  }

  function mapBacklogItem(raw, evalRes, scopeLabel) {
    var r = raw || {};
    var o = (r.obj && typeof r.obj === "object") ? r.obj : r;
    var gp = o.gridproperties || {};
    var ae = gp.assignedentity || {};
    var wo = gp.workorder || {};
    var ev = evalRes || {};

    var taskNum = HttpClient.pick(o, ["displayid"]) || HttpClient.pick(gp, ["displayidnumber"]) || HttpClient.pick(r, ["displayid", "id"]);
    var woNum = HttpClient.pick(wo, ["displayidnumber"]) || HttpClient.pick(o, ["workorderid"]);
    var statusText = [o.status || "", o.statusreason || ""].filter(function (s) { return String(s).trim() !== ""; }).join(" — ");
    var taskType = String(HttpClient.pick(o, ["type"]) || HttpClient.pick(wo, ["type"]) || "").trim().toUpperCase();

    return [
      woNum,
      taskNum,
      HttpClient.pick(o, ["description"]),
      taskType,
      HttpClient.pick(o, ["createddt"]) || HttpClient.pick(wo, ["createddt"]),
      HttpClient.pick(ae, ["description"]) || HttpClient.pick(ae, ["sublocationname"]),
      HttpClient.pick(wo, ["requestorfirstname"]),
      HttpClient.pick(wo, ["requestorlastname"]),
      statusText || HttpClient.pick(wo, ["status"]),
      HttpClient.pick(ae, ["secondaryid", "displayid"]),
      HttpClient.pick(wo, ["priority"]) || HttpClient.pick(o, ["priority"]),
      HttpClient.pick(gp, ["teamname", "teamdisplayid"]) || HttpClient.pick(r, ["partition_key"]),
      HttpClient.pick(ae, ["sublocationname"]),
      String(ev.autoStatus || ""),
      String(ev.promisedByDate || ""),
      String(ev.techNotesJson || ""),
      scopeLabel
    ];
  }

  function syncBacklog() {
    var result;
    try {
      var res = HttpClient.fetchODataTasks({ maxPages: 15, top: 100, extraFilter: "obj/type ne 'pm'" });
      if (!res.ok && !res.authError && res.httpStatus === 400) {
        res = HttpClient.fetchODataTasks({ maxPages: 15, top: 100 });
      }

      if (!res.ok) {
        result = res;
      } else {
        var nowMs = Date.now();
        var dailyStartMs = EfpTaskHelpers.getDailyResetStartMs(new Date(nowMs));
        var allRows = Array.isArray(res.rows) ? res.rows : [];

        var openChosen = allRows.filter(function (t) {
          return !EfpTaskHelpers.isClosedOrCanceled(t) &&
                 EfpTaskHelpers.isReactiveTaskBase(t) &&
                 isCreatedBeforeDailyWindow(t, dailyStartMs);
        });

        var closedToday = [];
        try {
          closedToday = EfpTaskHelpers.fetchClosedTasksSince(dailyStartMs, {
            maxPages: 3,
            extraFilter: "obj/type ne 'pm'"
          }).filter(function (t) {
            return EfpTaskHelpers.isReactiveTaskBase(t) && isCreatedBeforeDailyWindow(t, dailyStartMs);
          });
        } catch (_) {}

        var combined200 = [];
        var combined19 = [];
        var seenIds = {};
        openChosen.concat(closedToday).forEach(function (t) {
          var o = (t && t.obj) ? t.obj : (t || {});
          var ae = (o.gridproperties && o.gridproperties.assignedentity) || {};
          var tid = String(t.id || o.id || o.displayid || "").trim().toLowerCase();
          if (!tid || seenIds[tid]) return;
          seenIds[tid] = true;
          if (EfpTaskHelpers.matchesSublocation200(o, ae)) {
            combined200.push(t);
          } else {
            combined19.push(t);
          }
        });

        combined200 = sortOldestFirst(combined200);
        combined19 = sortOldestFirst(combined19);

        var childUrls = [];
        var urlByTaskId = {};
        combined200.slice(0, 40).concat(combined19.slice(0, 40)).forEach(function (t) {
          var o = (t && t.obj) ? t.obj : (t || {});
          var tid = String(t.id || o.id || "").trim();
          if (!tid) return;
          var key = tid.toLowerCase();
          if (urlByTaskId[key]) return;
          var cUrl = "https://api.ats.k8p.efactorypro.com/tasks/api/tasks/" + encodeURIComponent(tid) + "/children";
          childUrls.push(cUrl);
          urlByTaskId[key] = cUrl;
        });

        var childrenByUrl = childUrls.length ? HttpClient.fetchJsonBatch(childUrls) : {};
        var peopleMap = childUrls.length ? EfpTaskHelpers.getPeopleNameMap() : {};

        function buildGroupRows(list, scopeLabel) {
          return list.map(function (t) {
            var o = (t && t.obj) ? t.obj : (t || {});
            var tid = String(t.id || o.id || "").trim().toLowerCase();
            var cUrl = urlByTaskId[tid] || "";
            var children = cUrl ? (childrenByUrl[cUrl] || null) : null;
            var evalRes = EfpTaskHelpers.evaluateTaskChildren(t, children, nowMs, peopleMap);
            return mapBacklogItem(t, evalRes, scopeLabel);
          });
        }

        var rows200 = buildGroupRows(combined200, "200");
        var rows19 = buildGroupRows(combined19, "19");
        var rows = rows200.concat(rows19);

        var writeRes = SheetStore.replaceTableRowsIfChanged(
          AppConfig.SHEETS.backlog,
          HEADERS,
          rows,
          "ADUBZ_LAST_BACKLOG_HASH",
          rows
        );
        try { AppConfig.setProp("ADUBZ_LAST_BACKLOG_SYNC_MS", String(Date.now())); } catch (_) {}
        result = {
          ok: true,
          httpStatus: res.httpStatus,
          recordCount: rows.length,
          count200: rows200.length,
          count19: rows19.length,
          fetchedCount: allRows.length,
          pagesFetched: res.pagesFetched || 1,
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

  return { HEADERS: HEADERS, syncBacklog: syncBacklog };
})();

/* ============================================================================
 * 6d. TrackingSync (user-curated list of arbitrary task numbers -> trackingState)
 *    - Queries tasks regardless of status, PM/non-PM, or 200/non-200 sublocation
 *    - Completed/closed/reviewed/canceled tasks stay in list with autoStatus="complete"
 * ============================================================================ */
var TrackingSync = (function () {
  var MODULE_NAME = "tracking";
  var HEADERS = [
    "WO", "Task Number", "Description", "Task Type", "Created",
    "Asset Description", "First Name", "Last Name", "Status",
    "Asset ID", "Priority", "Site", "Sublocation", "Auto Status",
    "Promised By Date", "Tech Notes", "Added At", "Task ID"
  ];

  function normalizeTaskNumber(raw) {
    return String(raw || "").trim().replace(/^#/, "").trim();
  }

  function escapeODataStr(s) {
    return String(s || "").replace(/'/g, "''");
  }

  function fetchTasksByNumbers(taskNums) {
    var cleanNums = [];
    var seen = {};
    (taskNums || []).forEach(function (n) {
      var s = normalizeTaskNumber(n);
      if (s && !seen[s.toLowerCase()]) {
        seen[s.toLowerCase()] = true;
        cleanNums.push(s);
      }
    });
    if (!cleanNums.length) return { ok: true, httpStatus: 200, byNum: {} };

    var siteId = AppConfig.getSiteId();
    var byNum = {};
    var lastHttp = 200;

    for (var start = 0; start < cleanNums.length; start += 20) {
      var chunk = cleanNums.slice(start, start + 20);
      var numClauses = chunk.map(function (n) {
        if (/^\d+$/.test(n)) {
          return "(obj/gridproperties/displayidnumber eq " + n + ")";
        }
        return "(obj/displayid eq '" + escapeODataStr(n) + "')";
      }).join(" or ");

      var res = HttpClient.fetchODataTasks({
        maxPages: 2,
        top: 100,
        siteFilter: "(obj/siteid eq '" + siteId + "') and (" + numClauses + ")",
        orderBy: "obj/gridproperties/displayidnumber desc"
      });

      if (!res.ok && !res.authError && res.httpStatus === 400) {
        var strClauses = chunk.map(function (n) {
          return "(obj/displayid eq '" + escapeODataStr(n) + "')";
        }).join(" or ");
        res = HttpClient.fetchODataTasks({
          maxPages: 2,
          top: 100,
          siteFilter: "(obj/siteid eq '" + siteId + "') and (" + strClauses + ")",
          orderBy: ""
        });
      }

      if (!res.ok) {
        return res;
      }
      lastHttp = res.httpStatus || 200;
      var rows = Array.isArray(res.rows) ? res.rows : [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i] || {};
        if (r.meta && r.meta.isDeleted) continue;
        var o = (r.obj && typeof r.obj === "object") ? r.obj : r;
        var gp = o.gridproperties || {};
        var tNum = String(HttpClient.pick(o, ["displayid"]) || HttpClient.pick(gp, ["displayidnumber"]) || "").trim();
        if (tNum) byNum[tNum.toLowerCase()] = r;
      }
    }

    return { ok: true, httpStatus: lastHttp, byNum: byNum };
  }

  function mapTrackedRow(raw, evalRes, addedAtIso) {
    var r = raw || {};
    var o = (r.obj && typeof r.obj === "object") ? r.obj : r;
    var gp = o.gridproperties || {};
    var ae = gp.assignedentity || {};
    var wo = gp.workorder || {};
    var ev = evalRes || {};

    var taskId = String(r.id || o.id || "").trim();
    var taskNum = String(HttpClient.pick(o, ["displayid"]) || HttpClient.pick(gp, ["displayidnumber"]) || HttpClient.pick(r, ["displayid", "id"])).trim();
    var woNum = HttpClient.pick(wo, ["displayidnumber"]) || HttpClient.pick(o, ["workorderid"]);
    var statusText = [o.status || "", o.statusreason || ""].filter(function (s) { return String(s).trim() !== ""; }).join(" — ");
    var taskType = String(HttpClient.pick(o, ["type"]) || HttpClient.pick(wo, ["type"]) || "").trim().toUpperCase();

    return [
      woNum,
      taskNum,
      HttpClient.pick(o, ["description"]),
      taskType,
      HttpClient.pick(o, ["createddt"]) || HttpClient.pick(wo, ["createddt"]),
      HttpClient.pick(ae, ["description"]) || HttpClient.pick(ae, ["sublocationname"]),
      HttpClient.pick(wo, ["requestorfirstname"]),
      HttpClient.pick(wo, ["requestorlastname"]),
      statusText || HttpClient.pick(wo, ["status"]),
      HttpClient.pick(ae, ["secondaryid", "displayid"]),
      HttpClient.pick(wo, ["priority"]) || HttpClient.pick(o, ["priority"]),
      HttpClient.pick(gp, ["teamname", "teamdisplayid"]) || HttpClient.pick(r, ["partition_key"]),
      HttpClient.pick(ae, ["sublocationname"]),
      String(ev.autoStatus || ""),
      String(ev.promisedByDate || ""),
      String(ev.techNotesJson || ""),
      addedAtIso || new Date().toISOString(),
      taskId
    ];
  }

  function itemToRow(item) {
    return HEADERS.map(function (h) {
      return item && item[h] !== undefined && item[h] !== null ? item[h] : "";
    });
  }

  function addTask(rawTaskNum) {
    var taskNum = normalizeTaskNumber(rawTaskNum);
    if (!taskNum) {
      return { ok: false, error: "Please enter a task number." };
    }
    if (!/^[A-Za-z0-9-]+$/.test(taskNum)) {
      return { ok: false, error: "Task number contains invalid characters." };
    }

    var current = SheetStore.readTracking();
    var existingItems = Array.isArray(current.items) ? current.items : [];
    var existing = existingItems.find(function (it) {
      return normalizeTaskNumber(it["Task Number"] || it.task).toLowerCase() === taskNum.toLowerCase();
    });
    if (existing) {
      return {
        ok: true,
        duplicate: true,
        message: "Task #" + taskNum + " is already in Tracking.",
        item: existing,
        columns: current.columns.length ? current.columns : HEADERS,
        items: existingItems
      };
    }

    var fetchRes = fetchTasksByNumbers([taskNum]);
    if (!fetchRes.ok) {
      return fetchRes;
    }

    var rawTask = fetchRes.byNum[taskNum.toLowerCase()];
    if (!rawTask) {
      return { ok: false, error: "Task #" + taskNum + " was not found in eFactoryPro for this site." };
    }

    var o = (rawTask && rawTask.obj) ? rawTask.obj : rawTask;
    var tid = String(rawTask.id || o.id || "").trim();
    var children = null;
    var peopleMap = {};
    if (tid) {
      var cUrl = "https://api.ats.k8p.efactorypro.com/tasks/api/tasks/" + encodeURIComponent(tid) + "/children";
      var chMap = HttpClient.fetchJsonBatch([cUrl]);
      children = chMap[cUrl] || null;
      peopleMap = EfpTaskHelpers.getPeopleNameMap();
    }

    var nowMs = Date.now();
    var nowIso = new Date(nowMs).toISOString();
    var evalRes = EfpTaskHelpers.evaluateTaskChildren(rawTask, children, nowMs, peopleMap);
    var newRow = mapTrackedRow(rawTask, evalRes, nowIso);

    var allRows = existingItems.map(itemToRow);
    allRows.push(newRow);
    SheetStore.replaceTableRowsIfChanged(AppConfig.SHEETS.tracking, HEADERS, allRows, "ADUBZ_LAST_TRACKING_HASH", allRows);
    try { AppConfig.setProp("ADUBZ_LAST_TRACKING_SYNC_MS", String(nowMs)); } catch (_) {}

    var updated = SheetStore.readTracking();
    var addedItem = (updated.items || []).find(function (it) {
      return normalizeTaskNumber(it["Task Number"] || it.task).toLowerCase() === String(newRow[1] || taskNum).toLowerCase();
    }) || null;

    return {
      ok: true,
      added: true,
      item: addedItem,
      columns: updated.columns,
      items: updated.items
    };
  }

  function removeTask(rawTaskNum) {
    var taskNum = normalizeTaskNumber(rawTaskNum);
    if (!taskNum) {
      return { ok: false, error: "Missing task number." };
    }
    var current = SheetStore.readTracking();
    var existingItems = Array.isArray(current.items) ? current.items : [];
    var kept = existingItems.filter(function (it) {
      return normalizeTaskNumber(it["Task Number"] || it.task).toLowerCase() !== taskNum.toLowerCase();
    });
    var rows = kept.map(itemToRow);
    SheetStore.replaceTableRowsIfChanged(AppConfig.SHEETS.tracking, HEADERS, rows, "ADUBZ_LAST_TRACKING_HASH", rows);
    var updated = SheetStore.readTracking();
    return { ok: true, removed: existingItems.length - kept.length, columns: updated.columns, items: updated.items };
  }

  function syncTracking() {
    var result;
    try {
      var nowMs = Date.now();
      var mondayMs = EfpTaskHelpers.getCurrentMondayMidnightMs(new Date(nowMs));
      var rawRead = SheetStore.readTracking({ includeExpired: true });
      var rawItems = Array.isArray(rawRead.items) ? rawRead.items : [];
      var existingItems = rawItems.filter(function (it) {
        var addedMs = Date.parse(String((it && it["Added At"]) || "").trim()) || 0;
        return addedMs >= mondayMs;
      });
      var expiredRemoved = rawItems.length - existingItems.length;

      if (!existingItems.length) {
        if (expiredRemoved > 0) {
          SheetStore.replaceTableRowsIfChanged(AppConfig.SHEETS.tracking, HEADERS, [], "ADUBZ_LAST_TRACKING_HASH", []);
        }
        result = {
          ok: true,
          httpStatus: 200,
          recordCount: 0,
          expiredRemoved: expiredRemoved,
          message: expiredRemoved > 0 ? ("Weekly reset cleared " + expiredRemoved + " tasks") : "No tracked tasks"
        };
        try { AppConfig.setProp("ADUBZ_LAST_TRACKING_SYNC_MS", String(nowMs)); } catch (_) {}
        try { SyncHealth.recordModuleHealth(MODULE_NAME, result); } catch (_) {}
        return result;
      }

      var taskNums = existingItems.map(function (it) {
        return normalizeTaskNumber(it["Task Number"] || it.task);
      }).filter(Boolean);

      var fetchRes = fetchTasksByNumbers(taskNums);
      if (!fetchRes.ok) {
        result = fetchRes;
      } else {
        var childUrls = [];
        var urlByTaskId = {};
        var matchedRaw = [];

        taskNums.forEach(function (tn) {
          var rt = fetchRes.byNum[tn.toLowerCase()];
          if (!rt) return;
          matchedRaw.push(rt);
          var o = (rt && rt.obj) ? rt.obj : rt;
          var tid = String(rt.id || o.id || "").trim();
          if (!tid) return;
          var key = tid.toLowerCase();
          if (urlByTaskId[key]) return;
          var cUrl = "https://api.ats.k8p.efactorypro.com/tasks/api/tasks/" + encodeURIComponent(tid) + "/children";
          childUrls.push(cUrl);
          urlByTaskId[key] = cUrl;
        });

        var childrenByUrl = childUrls.length ? HttpClient.fetchJsonBatch(childUrls) : {};
        var peopleMap = childUrls.length ? EfpTaskHelpers.getPeopleNameMap() : {};

        var rows = existingItems.map(function (it) {
          var tn = normalizeTaskNumber(it["Task Number"] || it.task);
          var rt = fetchRes.byNum[tn.toLowerCase()];
          if (!rt) {
            return itemToRow(it);
          }
          var o = (rt && rt.obj) ? rt.obj : rt;
          var tid = String(rt.id || o.id || "").trim().toLowerCase();
          var cUrl = urlByTaskId[tid] || "";
          var children = cUrl ? (childrenByUrl[cUrl] || null) : null;
          var evalRes = EfpTaskHelpers.evaluateTaskChildren(rt, children, nowMs, peopleMap);
          return mapTrackedRow(rt, evalRes, String(it["Added At"] || "").trim() || new Date(nowMs).toISOString());
        });

        var writeRes = SheetStore.replaceTableRowsIfChanged(
          AppConfig.SHEETS.tracking,
          HEADERS,
          rows,
          "ADUBZ_LAST_TRACKING_HASH",
          rows
        );
        try { AppConfig.setProp("ADUBZ_LAST_TRACKING_SYNC_MS", String(nowMs)); } catch (_) {}
        result = {
          ok: true,
          httpStatus: fetchRes.httpStatus || 200,
          recordCount: rows.length,
          matchedCount: matchedRaw.length,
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

  return {
    HEADERS: HEADERS,
    addTask: addTask,
    removeTask: removeTask,
    syncTracking: syncTracking
  };
})();

/* ============================================================================
 * 7. Router, Setup Helpers & Scheduled Trigger Entrypoints
 * ============================================================================ */
/* ============================================================================
 * ScheduledPmsSync (Mon-Sun PM & PdM schedule for shift team -> scheduledPms)
 *    Team: Shelly Williams, Maxwell Sepulvado, Josh Lingle
 *    Window: Current Monday through Sunday (America/Chicago)
 * ============================================================================ */
var ScheduledPmsSync = (function () {
  var MODULE_NAME = "scheduledPms";
  var HEADERS = [
    "Scheduled Date", "Day Name", "Tech", "Task Number", "WO",
    "Description", "Task Type", "Asset ID", "Asset Description",
    "Sublocation", "Building Location", "Status", "Compliance Finish", "Est Minutes"
  ];
  var TEAM_SPECS = [
    { name: "Shelly Williams", firstPrefix: "shel", last: "williams" },
    { name: "Maxwell Sepulvado", firstPrefix: "max", last: "sepulvado" },
    { name: "Josh Lingle", firstPrefix: "josh", last: "lingle" }
  ];
  var TEAM_NAMES = TEAM_SPECS.map(function (t) { return t.name; });

  function extractYmd(rawDt) {
    var s = String(rawDt || "").trim();
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var isoDateOnly = s.match(/^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?(?:Z|[+-]00:00)?$/i);
    if (isoDateOnly) return isoDateOnly[1];
    var ms = Date.parse(s);
    if (!ms || isNaN(ms)) return s.slice(0, 10);
    return Utilities.formatDate(new Date(ms), "America/Chicago", "yyyy-MM-dd");
  }

  function addDaysToYmd(ymd, days) {
    var m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    var dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
    dt.setUTCDate(dt.getUTCDate() + days);
    var y = dt.getUTCFullYear();
    var mo = String(dt.getUTCMonth() + 1);
    if (mo.length < 2) mo = "0" + mo;
    var d = String(dt.getUTCDate());
    if (d.length < 2) d = "0" + d;
    return y + "-" + mo + "-" + d;
  }

  function dayNameForYmd(ymd) {
    var m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    var dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
    return Utilities.formatDate(dt, "UTC", "EEEE");
  }

  function getCurrentWeekBounds(nowDate) {
    var now = nowDate || new Date();
    var dow = parseInt(Utilities.formatDate(now, "America/Chicago", "u"), 10); // Mon=1..Sun=7
    var daysSinceMon = (dow >= 1 && dow <= 7) ? (dow - 1) : 0;
    var todayYmd = Utilities.formatDate(now, "America/Chicago", "yyyy-MM-dd");
    var startYmd = addDaysToYmd(todayYmd, -daysSinceMon);
    var endYmd = addDaysToYmd(startYmd, 6);
    return { startYmd: startYmd, endYmd: endYmd, todayYmd: todayYmd };
  }

  function isPmOrPdmTask(raw) {
    var meta = (raw && raw.meta) || {};
    if (meta.isDeleted) return false;
    if (EfpTaskHelpers.isClosedOrCanceled(raw)) return false;

    var o = (raw && raw.obj) ? raw.obj : (raw || {});
    var gp = o.gridproperties || {};
    var wo = gp.workorder || {};

    var oType = String(o.type || "").trim().toLowerCase();
    var woType = String(wo.type || "").trim().toLowerCase();
    if (oType === "pm" || oType === "pd" || oType === "pdm") return true;
    if (!oType && (woType === "pm" || woType === "pd" || woType === "pdm")) return true;

    var desc = String(HttpClient.pick(o, ["description"]) || "").trim().toLowerCase();
    var descNoPrefix = desc.replace(/^(?:0?564|200)[\s_-]+/, "");
    if (/^(?:pdm|mhm)\b/.test(desc) || /^(?:pdm|mhm)\b/.test(descNoPrefix)) return true;
    return false;
  }

  function matchTeamMemberName(fullName) {
    var norm = String(fullName || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (!norm) return "";
    for (var i = 0; i < TEAM_SPECS.length; i++) {
      var spec = TEAM_SPECS[i];
      if (norm === spec.name.toLowerCase()) return spec.name;
      var parts = norm.split(" ");
      var first = parts[0] || "";
      var last = parts[parts.length - 1] || "";
      if (last === spec.last && first.indexOf(spec.firstPrefix) === 0) {
        return spec.name;
      }
    }
    return "";
  }

  function syncScheduledPms() {
    var result;
    try {
      var res = HttpClient.fetchODataTasks({
        maxPages: 12,
        top: 100,
        extraFilter: "(obj/type eq 'pm') or (obj/type eq 'pd') or (obj/type eq 'pdm')"
      });
      if (!res.ok && !res.authError && res.httpStatus === 400) {
        res = HttpClient.fetchODataTasks({ maxPages: 12, top: 100 });
      }

      if (!res.ok) {
        result = res;
      } else {
        var wk = getCurrentWeekBounds();
        var allRows = Array.isArray(res.rows) ? res.rows : [];
        var peopleMap = allRows.length ? EfpTaskHelpers.getPeopleNameMap() : {};
        var entries = [];
        var seen = {};

        for (var i = 0; i < allRows.length; i++) {
          var t = allRows[i];
          if (!isPmOrPdmTask(t)) continue;

          var o = (t && t.obj) ? t.obj : (t || {});
          var gp = o.gridproperties || {};
          var ae = gp.assignedentity || {};
          var wo = gp.workorder || {};
          var skillsets = Array.isArray(gp.skillsets) ? gp.skillsets : [];
          if (!skillsets.length) continue;

          var taskNum = HttpClient.pick(o, ["displayid"]) || HttpClient.pick(gp, ["displayidnumber"]) || HttpClient.pick(t, ["displayid", "id"]);
          var woNum = HttpClient.pick(wo, ["displayidnumber"]) || HttpClient.pick(o, ["workorderid"]);
          var taskType = String(HttpClient.pick(o, ["type"]) || HttpClient.pick(wo, ["type"]) || "").trim().toUpperCase();
          var statusText = [o.status || "", o.statusreason || ""].filter(function (s) { return String(s).trim() !== ""; }).join(" — ");
          var compFinish = extractYmd(o.compliancefinishdt);

          for (var j = 0; j < skillsets.length; j++) {
            var sk = skillsets[j] || {};
            var rawName = [sk.firstname || "", sk.lastname || ""]
              .map(function (p) { return String(p).trim(); })
              .filter(Boolean)
              .join(" ");
            if (!rawName && sk.technicianid) {
              rawName = String(peopleMap[String(sk.technicianid).trim().toLowerCase()] || "").trim();
            }
            var canonicalTech = matchTeamMemberName(rawName);
            if (!canonicalTech) continue;

            var schedYmd = extractYmd(sk.scheduleddt) || extractYmd(o.dateplanneddt) || extractYmd(o.plannedstartdt) || compFinish;
            if (!schedYmd || schedYmd < wk.startYmd || schedYmd > wk.endYmd) continue;

            var dedupKey = schedYmd + "|" + canonicalTech + "|" + taskNum;
            if (seen[dedupKey]) continue;
            seen[dedupKey] = true;

            entries.push([
              schedYmd,
              dayNameForYmd(schedYmd),
              canonicalTech,
              taskNum,
              woNum,
              HttpClient.pick(o, ["description"]),
              taskType,
              HttpClient.pick(ae, ["secondaryid", "displayid"]),
              HttpClient.pick(ae, ["description"]) || HttpClient.pick(ae, ["sublocationname"]),
              HttpClient.pick(ae, ["sublocationname"]),
              HttpClient.pick(ae, ["buildinglocation"]),
              statusText || HttpClient.pick(wo, ["status"]),
              compFinish,
              sk.time !== null && sk.time !== undefined ? sk.time : (o.duration || "")
            ]);
          }
        }

        entries.sort(function (a, b) {
          if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
          if (a[2] !== b[2]) return a[2] < b[2] ? -1 : 1;
          return (Number(a[3]) || 0) - (Number(b[3]) || 0);
        });

        var writeRes = SheetStore.replaceTableRowsIfChanged(
          AppConfig.SHEETS.scheduledPms,
          HEADERS,
          entries,
          "ADUBZ_LAST_SCHEDULED_PMS_HASH",
          entries
        );
        try { AppConfig.setProp("ADUBZ_LAST_SCHEDULED_PMS_SYNC_MS", String(Date.now())); } catch (_) {}
        result = {
          ok: true,
          httpStatus: res.httpStatus,
          recordCount: entries.length,
          weekStartYmd: wk.startYmd,
          weekEndYmd: wk.endYmd,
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

  return {
    HEADERS: HEADERS,
    TEAM_NAMES: TEAM_NAMES,
    getCurrentWeekBounds: getCurrentWeekBounds,
    syncScheduledPms: syncScheduledPms
  };
})();

/* ============================================================================
 * 6e. PastDueSync (ALL departments: 200, FAB, PRIME, HYDRO, COATINGS -> pastDue)
 *    Tracks open PMs & PdMs with compliancefinishdt <= tomorrow (America/Chicago)
 * ============================================================================ */
var PastDueSync = (function () {
  var MODULE_NAME = "pastDue";
  var HEADERS = [
    "Task Number", "WO", "Description", "Task Type", "Compliance Finish",
    "Due State", "Assigned Tech", "Asset ID", "Asset Description", "Sublocation",
    "Building Location", "Status", "Priority", "Team"
  ];

  function extractYmd(rawDt) {
    var s = String(rawDt || "").trim();
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var isoDateOnly = s.match(/^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.0+)?(?:Z|[+-]00:00)?$/i);
    if (isoDateOnly) return isoDateOnly[1];
    var ms = Date.parse(s);
    if (!ms || isNaN(ms)) return s.slice(0, 10);
    return Utilities.formatDate(new Date(ms), "America/Chicago", "yyyy-MM-dd");
  }

  function addDaysToYmd(ymd, days) {
    var m = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return "";
    var dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
    dt.setUTCDate(dt.getUTCDate() + days);
    var y = dt.getUTCFullYear();
    var mo = String(dt.getUTCMonth() + 1);
    if (mo.length < 2) mo = "0" + mo;
    var d = String(dt.getUTCDate());
    if (d.length < 2) d = "0" + d;
    return y + "-" + mo + "-" + d;
  }

  function isPmOrPdmTask(raw) {
    var meta = (raw && raw.meta) || {};
    if (meta.isDeleted) return false;
    if (EfpTaskHelpers.isClosedOrCanceled(raw)) return false;

    var o = (raw && raw.obj) ? raw.obj : (raw || {});
    var gp = o.gridproperties || {};
    var wo = gp.workorder || {};

    var oType = String(o.type || "").trim().toLowerCase();
    var woType = String(wo.type || "").trim().toLowerCase();
    if (oType === "pm" || oType === "pd" || oType === "pdm") return true;
    if (!oType && (woType === "pm" || woType === "pd" || woType === "pdm")) return true;

    var desc = String(HttpClient.pick(o, ["description"]) || "").trim().toLowerCase();
    var descNoPrefix = desc.replace(/^(?:0?564|200)[\s_-]+/, "");
    if (/^(?:pdm|mhm)\b/.test(desc) || /^(?:pdm|mhm)\b/.test(descNoPrefix)) return true;
    return false;
  }

  function classifyDueState(dueYmd, todayYmd, tomorrowYmd) {
    if (!dueYmd) return "";
    if (dueYmd < todayYmd) return "past_due";
    if (dueYmd === todayYmd) return "due_today";
    if (dueYmd === tomorrowYmd) return "due_tomorrow";
    return "";
  }

  function extractAssignedTech(gp, peopleMap) {
    var list = (gp && Array.isArray(gp.skillsets)) ? gp.skillsets : [];
    var names = [];
    var seen = {};
    for (var i = 0; i < list.length; i++) {
      var s = list[i] || {};
      var full = [s.firstname || "", s.lastname || ""]
        .map(function (p) { return String(p).trim(); })
        .filter(Boolean)
        .join(" ");
      if (!full && s.technicianid && peopleMap) {
        full = String(peopleMap[String(s.technicianid).trim().toLowerCase()] || "").trim();
      }
      if (!full) continue;
      var key = full.toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      names.push(full);
    }
    return names.join(", ");
  }

  function mapPastDueItem(raw, dueYmd, dueState, peopleMap) {
    var r = raw || {};
    var o = (r.obj && typeof r.obj === "object") ? r.obj : r;
    var gp = o.gridproperties || {};
    var ae = gp.assignedentity || {};
    var wo = gp.workorder || {};

    var taskNum = HttpClient.pick(o, ["displayid"]) || HttpClient.pick(gp, ["displayidnumber"]) || HttpClient.pick(r, ["displayid", "id"]);
    var woNum = HttpClient.pick(wo, ["displayidnumber"]) || HttpClient.pick(o, ["workorderid"]);
    var taskType = String(HttpClient.pick(o, ["type"]) || HttpClient.pick(wo, ["type"]) || "").trim().toUpperCase();
    var statusText = [o.status || "", o.statusreason || ""].filter(function (s) { return String(s).trim() !== ""; }).join(" — ");
    var assignedTech = extractAssignedTech(gp, peopleMap);

    return [
      taskNum,
      woNum,
      HttpClient.pick(o, ["description"]),
      taskType,
      dueYmd,
      dueState,
      assignedTech,
      HttpClient.pick(ae, ["secondaryid", "displayid"]),
      HttpClient.pick(ae, ["description"]) || HttpClient.pick(ae, ["sublocationname"]),
      HttpClient.pick(ae, ["sublocationname"]),
      HttpClient.pick(ae, ["buildinglocation"]),
      statusText || HttpClient.pick(wo, ["status"]),
      HttpClient.pick(wo, ["priority"]) || HttpClient.pick(o, ["priority"]),
      HttpClient.pick(gp, ["teamname", "teamdisplayid"]) || HttpClient.pick(r, ["partition_key"])
    ];
  }

  function syncPastDue() {
    var result;
    try {
      var res = HttpClient.fetchODataTasks({
        maxPages: 12,
        top: 100,
        extraFilter: "(obj/type eq 'pm') or (obj/type eq 'pd') or (obj/type eq 'pdm')"
      });
      if (!res.ok && !res.authError && res.httpStatus === 400) {
        res = HttpClient.fetchODataTasks({ maxPages: 12, top: 100 });
      }

      if (!res.ok) {
        result = res;
      } else {
        var now = new Date();
        var todayYmd = Utilities.formatDate(now, "America/Chicago", "yyyy-MM-dd");
        var tomorrowYmd = addDaysToYmd(todayYmd, 1);

        var allRows = Array.isArray(res.rows) ? res.rows : [];
        var candidates = [];
        var seenIds = {};
        for (var i = 0; i < allRows.length; i++) {
          var t = allRows[i];
          if (!isPmOrPdmTask(t)) continue;
          var o = (t && t.obj) ? t.obj : (t || {});
          var dueYmd = extractYmd(o.compliancefinishdt);
          var dueState = classifyDueState(dueYmd, todayYmd, tomorrowYmd);
          if (!dueState) continue;

          var tid = String(t.id || o.id || o.displayid || "").trim().toLowerCase();
          if (!tid || seenIds[tid]) continue;
          seenIds[tid] = true;
          candidates.push({ raw: t, dueYmd: dueYmd, dueState: dueState });
        }

        candidates.sort(function (a, b) {
          if (a.dueYmd !== b.dueYmd) return a.dueYmd < b.dueYmd ? -1 : 1;
          var oa = (a.raw && a.raw.obj) ? a.raw.obj : (a.raw || {});
          var ob = (b.raw && b.raw.obj) ? b.raw.obj : (b.raw || {});
          var na = Number(oa.displayid || (oa.gridproperties && oa.gridproperties.displayidnumber) || 0) || 0;
          var nb = Number(ob.displayid || (ob.gridproperties && ob.gridproperties.displayidnumber) || 0) || 0;
          return na - nb;
        });

        var peopleMap = candidates.length ? EfpTaskHelpers.getPeopleNameMap() : {};
        var rows = candidates.map(function (c) {
          return mapPastDueItem(c.raw, c.dueYmd, c.dueState, peopleMap);
        });

        var writeRes = SheetStore.replaceTableRowsIfChanged(
          AppConfig.SHEETS.pastDue,
          HEADERS,
          rows,
          "ADUBZ_LAST_PAST_DUE_HASH",
          rows
        );
        try { AppConfig.setProp("ADUBZ_LAST_PAST_DUE_SYNC_MS", String(Date.now())); } catch (_) {}
        result = {
          ok: true,
          httpStatus: res.httpStatus,
          recordCount: rows.length,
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

  return { HEADERS: HEADERS, syncPastDue: syncPastDue };
})();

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
    if (action === "new_tasks" || action === "newtasks") {
      var ntLimit = parseInt(String(p.limit || "200"), 10);
      return jsonOut(SheetStore.readNewTasks(ntLimit), cb);
    }
    if (action === "backlog") {
      var blLimit = parseInt(String(p.limit || "200"), 10);
      var blScope = String(p.scope || "").trim();
      return jsonOut(SheetStore.readBacklog(blLimit, blScope), cb);
    }
    if (action === "tracking") {
      return jsonOut(SheetStore.readTracking(), cb);
    }
    if (action === "scheduled_pms" || action === "scheduledpms") {
      return jsonOut(SheetStore.readScheduledPms(), cb);
    }
    if (action === "past_due" || action === "pastdue") {
      var pdLimit = parseInt(String(p.limit || "500"), 10);
      return jsonOut(SheetStore.readPastDue(pdLimit), cb);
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
    if (action === "tracking_add") {
      var addBody = p.payload ? JSON.parse(p.payload) : {};
      return jsonOut(TrackingSync.addTask(addBody.taskNumber || p.taskNumber || ""));
    }
    if (action === "tracking_remove") {
      var remBody = p.payload ? JSON.parse(p.payload) : {};
      return jsonOut(TrackingSync.removeTask(remBody.taskNumber || p.taskNumber || ""));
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
      if (target === "all" || target === "newtasks" || target === "new_tasks") {
        var lastNtMs = Number(AppConfig.getProp("ADUBZ_LAST_NEW_TASKS_SYNC_MS", "0")) || 0;
        if (!forceSync && lastNtMs > 0 && (Date.now() - lastNtMs) < 45000) {
          results.newTasks = { ok: true, throttled: true, message: "Using recent sync (<45s ago)." };
        } else {
          results.newTasks = NewTasksSync.syncNewTasks();
        }
      }
      if (target === "all" || target === "backlog") {
        var lastBlMs = Number(AppConfig.getProp("ADUBZ_LAST_BACKLOG_SYNC_MS", "0")) || 0;
        if (!forceSync && lastBlMs > 0 && (Date.now() - lastBlMs) < 45000) {
          results.backlog = { ok: true, throttled: true, message: "Using recent sync (<45s ago)." };
        } else {
          results.backlog = BacklogSync.syncBacklog();
        }
      }
      if (target === "all" || target === "tracking") {
        var lastTrkMs = Number(AppConfig.getProp("ADUBZ_LAST_TRACKING_SYNC_MS", "0")) || 0;
        if (!forceSync && lastTrkMs > 0 && (Date.now() - lastTrkMs) < 45000) {
          results.tracking = { ok: true, throttled: true, message: "Using recent sync (<45s ago)." };
        } else {
          results.tracking = TrackingSync.syncTracking();
        }
      }
      if (target === "all" || target === "scheduledpms" || target === "scheduled_pms") {
        var lastSpMs = Number(AppConfig.getProp("ADUBZ_LAST_SCHEDULED_PMS_SYNC_MS", "0")) || 0;
        if (!forceSync && lastSpMs > 0 && (Date.now() - lastSpMs) < 45000) {
          results.scheduledPms = { ok: true, throttled: true, message: "Using recent sync (<45s ago)." };
        } else {
          results.scheduledPms = ScheduledPmsSync.syncScheduledPms();
        }
      }
      if (target === "all" || target === "pastdue" || target === "past_due") {
        var lastPdMs = Number(AppConfig.getProp("ADUBZ_LAST_PAST_DUE_SYNC_MS", "0")) || 0;
        if (!forceSync && lastPdMs > 0 && (Date.now() - lastPdMs) < 45000) {
          results.pastDue = { ok: true, throttled: true, message: "Using recent sync (<45s ago)." };
        } else {
          results.pastDue = PastDueSync.syncPastDue();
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
  var isTrigger = Boolean(e && e.triggerUid);
  var activeWindow = isShopActiveWindow();
  var tokenStatus = TokenService.getTokenStatus();

  if (isTrigger && (!activeWindow || tokenStatus.isExpired)) {
    var lastMs = Number(AppConfig.getProp("ADUBZ_LAST_STATUS_SYNC_MS", "0")) || 0;
    if (lastMs && (Date.now() - lastMs) < 15 * 60 * 1000) {
      return { ok: true, skippedOffShift: true };
    }
  }

  var statusRes = StatusSync.syncStatusMonitor();
  var out = { statusMonitor: statusRes };

  var ntMinInterval = (activeWindow && !tokenStatus.isExpired) ? (5 * 60 * 1000) : (15 * 60 * 1000);
  var lastNtMs = Number(AppConfig.getProp("ADUBZ_LAST_NEW_TASKS_SYNC_MS", "0")) || 0;
  if (!isTrigger || !lastNtMs || (Date.now() - lastNtMs) >= ntMinInterval) {
    out.newTasks = NewTasksSync.syncNewTasks();
  }

  var blMinInterval = (activeWindow && !tokenStatus.isExpired) ? (10 * 60 * 1000) : (15 * 60 * 1000);
  var lastBlMs = Number(AppConfig.getProp("ADUBZ_LAST_BACKLOG_SYNC_MS", "0")) || 0;
  if (!isTrigger || !lastBlMs || (Date.now() - lastBlMs) >= blMinInterval) {
    out.backlog = BacklogSync.syncBacklog();
  }

  var trkMinInterval = (activeWindow && !tokenStatus.isExpired) ? (5 * 60 * 1000) : (15 * 60 * 1000);
  var lastTrkMs = Number(AppConfig.getProp("ADUBZ_LAST_TRACKING_SYNC_MS", "0")) || 0;
  if (!isTrigger || !lastTrkMs || (Date.now() - lastTrkMs) >= trkMinInterval) {
    out.tracking = TrackingSync.syncTracking();
  }

  var spMinInterval = (activeWindow && !tokenStatus.isExpired) ? (10 * 60 * 1000) : (15 * 60 * 1000);
  var lastSpMs = Number(AppConfig.getProp("ADUBZ_LAST_SCHEDULED_PMS_SYNC_MS", "0")) || 0;
  if (!isTrigger || !lastSpMs || (Date.now() - lastSpMs) >= spMinInterval) {
    out.scheduledPms = ScheduledPmsSync.syncScheduledPms();
  }

  var pdMinInterval = (activeWindow && !tokenStatus.isExpired) ? (10 * 60 * 1000) : (15 * 60 * 1000);
  var lastPdMs = Number(AppConfig.getProp("ADUBZ_LAST_PAST_DUE_SYNC_MS", "0")) || 0;
  if (!isTrigger || !lastPdMs || (Date.now() - lastPdMs) >= pdMinInterval) {
    out.pastDue = PastDueSync.syncPastDue();
  }

  return out;
}

function scheduledPmsSync() {
  return ScheduledPmsSync.syncScheduledPms();
}

function scheduledPastDueSync() {
  return PastDueSync.syncPastDue();
}

function scheduledSyncAll() {
  return {
    statusMonitor: StatusSync.syncStatusMonitor(),
    newTasks: NewTasksSync.syncNewTasks(),
    backlog: BacklogSync.syncBacklog(),
    tracking: TrackingSync.syncTracking(),
    scheduledPms: ScheduledPmsSync.syncScheduledPms(),
    pastDue: PastDueSync.syncPastDue()
  };
}
