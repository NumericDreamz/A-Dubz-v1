// js/authPrompt.js — A-Dubz v1 eFactoryPro Session Prompt + PKCE Bookmarklet
(function () {
  "use strict";

  console.log("[A-Dubz] authPrompt.js loaded");

  const DISMISS_KEY = "adubz_v1_auth_prompt_dismissed_ts";
  const DISMISS_TTL_MS = 15 * 60 * 1000;
  const BACKGROUND_POLL_MS = 60 * 1000;
  const MODAL_WATCH_MS = 3 * 1000;

  let modalEl = null;
  let onTokenSavedCallback = null;
  let modalWatchTimer = null;
  let bgPollStarted = false;
  let checkingStatus = false;

  function esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function getRemoteCfg() {
    try {
      const env = window.PortalApp && window.PortalApp.Env;
      if (env && typeof env.getRemoteConfig === "function") {
        return env.getRemoteConfig();
      }
    } catch (_) {}
    return {
      webAppUrl: String(window.PORTALSTATE_WEBAPP_URL || "").trim(),
      token: String(window.PORTALSTATE_TOKEN || "").trim(),
      dashboardId: String(window.PORTALSTATE_DASHBOARD_ID || "adubz-v1").trim()
    };
  }

  function buildBookmarkletHref() {
    const c = getRemoteCfg();
    const endpoint = String(c?.webAppUrl || "").trim();
    const portalTok = String(c?.token || "").trim();
    const dashId = String(c?.dashboardId || "adubz-v1").trim();

    /* No single-line comments inside this bookmarklet string. */
    const fn = `(function(){
      if(location.hostname.indexOf("efactorypro.com")===-1){
        window.open("https://work.efactorypro.com/","_blank","noopener");
        alert("Switch to the work.efactorypro.com tab, then click this bookmarklet again to refresh A-Dubz v1 without DevTools.");
        return;
      }
      function b64u(buf){
        var arr=new Uint8Array(buf),s="";
        for(var i=0;i<arr.length;i++) s+=String.fromCharCode(arr[i]);
        return btoa(s).replace(/\\+/g,"-").replace(/\\//g,"_").replace(/=+$/,"");
      }
      function rnd(n){
        var a=new Uint8Array(n);
        crypto.getRandomValues(a);
        return b64u(a.buffer);
      }
      function toast(msg,isErr){
        var id="__adubz_tok_toast";
        var el=document.getElementById(id);
        if(!el){
          el=document.createElement("div");
          el.id=id;
          el.style.cssText="position:fixed;top:16px;right:16px;z-index:999999;padding:12px 16px;border-radius:12px;font:700 13px/1.4 system-ui,sans-serif;color:#fff;box-shadow:0 10px 30px rgba(0,0,0,.45);max-width:360px;";
          document.body.appendChild(el);
        }
        el.style.background=isErr?"#991b1b":"#166534";
        el.style.border="1px solid "+(isErr?"#f87171":"#4ade80");
        el.textContent=msg;
        setTimeout(function(){if(el&&el.parentNode)el.parentNode.removeChild(el);},8000);
      }
      function sendTok(tok){
        var body="action=token_set&dashboardId="+encodeURIComponent(${JSON.stringify(dashId)})+"&token="+encodeURIComponent(${JSON.stringify(portalTok)})+"&payload="+encodeURIComponent(JSON.stringify({bearerToken:tok}));
        return fetch(${JSON.stringify(endpoint)},{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded;charset=UTF-8"},body:body})
          .then(function(r){return r.json();})
          .then(function(d){
            if(d&&d.ok){ toast("A-Dubz v1 24h token updated! Return to A-Dubz v1.",false); }
            else { toast("Token send failed: "+JSON.stringify(d),true); }
          });
      }
      var pop=window.open("about:blank","adubz_efp_auth","width=540,height=700");
      if(!pop){
        toast("Popup blocked! Allow popups for work.efactorypro.com and click the bookmarklet again.",true);
        return;
      }
      var verifier=rnd(32),state=rnd(16),nonce=rnd(16);
      crypto.subtle.digest("SHA-256",new TextEncoder().encode(verifier)).then(function(hash){
        var challenge=b64u(hash);
        var authUrl="https://identity.efactorypro.com/authorize?"+new URLSearchParams({
          client_id:"SmFDwHX5DVl16m2BYFNjQD0GgV9hPg5l",
          redirect_uri:"https://work.efactorypro.com",
          response_type:"code",
          scope:"openid profile email",
          audience:"urn:efp:api",
          organization:"org_qOaSeqgX0AmUJcN9",
          code_challenge:challenge,
          code_challenge_method:"S256",
          state:state,
          nonce:nonce
        }).toString();
        pop.location.href=authUrl;
        var timer=setInterval(function(){
          if(!pop||pop.closed){ clearInterval(timer); return; }
          var href="";
          try{ href=pop.location.href||""; }catch(e){ return; }
          if(href.indexOf("https://work.efactorypro.com")===0){
            var u=new URL(href);
            var code=u.searchParams.get("code");
            var err=u.searchParams.get("error");
            if(!code&&!err) return;
            clearInterval(timer);
            try{ pop.stop(); }catch(_){}
            try{ pop.close(); }catch(_){}
            if(err){
              toast("Login error: "+(u.searchParams.get("error_description")||err),true);
              return;
            }
            toast("Exchanging login code for A-Dubz v1 token...",false);
            fetch("https://identity.efactorypro.com/oauth/token",{
              method:"POST",
              headers:{"Content-Type":"application/json"},
              body:JSON.stringify({
                client_id:"SmFDwHX5DVl16m2BYFNjQD0GgV9hPg5l",
                code_verifier:verifier,
                grant_type:"authorization_code",
                code:code,
                redirect_uri:"https://work.efactorypro.com"
              })
            }).then(function(r){return r.json();}).then(function(tokObj){
              if(tokObj&&tokObj.access_token){ return sendTok(tokObj.access_token); }
              toast("No access_token returned: "+JSON.stringify(tokObj),true);
            }).catch(function(e){ toast("Token exchange failed: "+e,true); });
          }
        },35);
      }).catch(function(e){
        try{ pop.close(); }catch(_){}
        toast("PKCE error: "+e,true);
      });
    })();`;

    return "javascript:" + encodeURIComponent(fn.replace(/\s+/g, " ").trim());
  }

  function injectStyles() {
    if (document.getElementById("efp-auth-modal-styles")) return;
    const style = document.createElement("style");
    style.id = "efp-auth-modal-styles";
    style.textContent = `
      .efp-auth-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9999;
        background: rgba(0, 0, 0, 0.72);
        backdrop-filter: blur(4px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 16px;
        box-sizing: border-box;
      }
      .efp-auth-backdrop.is-open { display: flex; }
      .efp-auth-dialog {
        width: 100%;
        max-width: 540px;
        background: #14161a;
        color: #f3f5f8;
        border: 1px solid rgba(255,255,255,0.16);
        border-radius: 16px;
        padding: 18px;
        box-shadow: 0 18px 50px rgba(0,0,0,0.55);
        box-sizing: border-box;
      }
      .efp-auth-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 10px;
      }
      .efp-auth-title {
        font-size: 14px;
        font-weight: 900;
        letter-spacing: 0.1em;
        text-transform: uppercase;
      }
      .efp-auth-msg {
        font-size: 13px;
        line-height: 1.45;
        opacity: 0.88;
        margin: 0 0 12px 0;
      }
      .efp-auth-step {
        border: 1px solid rgba(255,255,255,0.1);
        background: rgba(255,255,255,0.03);
        border-radius: 12px;
        padding: 12px;
        margin-bottom: 10px;
      }
      .efp-auth-stepTitle {
        font-size: 11px;
        font-weight: 900;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        opacity: 0.82;
        margin-bottom: 8px;
      }
      .efp-auth-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
      }
      .efp-auth-btn {
        border: 1px solid rgba(255,255,255,0.18);
        background: rgba(255,255,255,0.08);
        color: inherit;
        border-radius: 10px;
        padding: 8px 12px;
        font-size: 12px;
        font-weight: 800;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        cursor: pointer;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .efp-auth-btn:hover { background: rgba(255,255,255,0.14); }
      .efp-auth-btn.primary {
        background: #2563eb;
        border-color: #3b82f6;
        color: #fff;
      }
      .efp-auth-btn.primary:hover { background: #1d4ed8; }
      .efp-auth-btn.bookmarklet {
        background: rgba(245, 158, 11, 0.16);
        border-color: rgba(245, 158, 11, 0.55);
        color: #fde68a;
        cursor: grab;
      }
      .efp-auth-textarea {
        width: 100%;
        min-height: 66px;
        box-sizing: border-box;
        border: 1px solid rgba(255,255,255,0.16);
        background: rgba(0,0,0,0.4);
        color: inherit;
        border-radius: 10px;
        padding: 8px 10px;
        font-size: 12px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        resize: vertical;
      }
      .efp-auth-status {
        font-size: 12px;
        margin-top: 8px;
        min-height: 16px;
        opacity: 0.9;
      }
      .efp-auth-note {
        font-size: 11.5px;
        line-height: 1.45;
        opacity: 0.72;
        margin-top: 8px;
      }
      .efp-auth-details summary {
        cursor: pointer;
        font-size: 11px;
        font-weight: 900;
        letter-spacing: 0.1em;
        text-transform: uppercase;
        opacity: 0.78;
      }
    `;
    document.head.appendChild(style);
  }

  async function syncAndFinish(resObj) {
    const efp = window.PortalApp && window.PortalApp.EFP;
    if (efp && typeof efp.syncModule === "function") {
      try { await efp.syncModule("all"); } catch (_) {}
    }
    try { sessionStorage.removeItem(DISMISS_KEY); } catch (_) {}
    close();
    if (typeof onTokenSavedCallback === "function") {
      onTokenSavedCallback(resObj);
    } else {
      location.reload();
    }
  }

  function startModalWatcher() {
    stopModalWatcher();
    modalWatchTimer = setInterval(async () => {
      if (!modalEl || !modalEl.classList.contains("is-open") || document.hidden) return;
      const efp = window.PortalApp && window.PortalApp.EFP;
      if (!efp || typeof efp.getTokenStatus !== "function") return;
      try {
        const res = await efp.getTokenStatus();
        if (res?.ok && res?.tokenStatus?.hasToken && !res.tokenStatus.isExpired && !res.tokenStatus.missingTenant) {
          stopModalWatcher();
          const statusEl = modalEl.querySelector("#efpAuthStatus");
          if (statusEl) statusEl.textContent = "Refreshed token detected! Syncing eFactoryPro…";
          await syncAndFinish(res);
        }
      } catch (_) {}
    }, MODAL_WATCH_MS);
  }

  function stopModalWatcher() {
    if (modalWatchTimer) {
      clearInterval(modalWatchTimer);
      modalWatchTimer = null;
    }
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    injectStyles();

    const wrap = document.createElement("div");
    wrap.id = "efpAuthModal";
    wrap.className = "efp-auth-backdrop";
    wrap.setAttribute("aria-hidden", "true");

    const bmHref = buildBookmarkletHref();

    wrap.innerHTML = `
      <div class="efp-auth-dialog" role="dialog" aria-modal="true" aria-label="eFactoryPro Session Login">
        <div class="efp-auth-head">
          <div class="efp-auth-title">eFactoryPro Session Required</div>
          <button type="button" class="efp-auth-btn" data-efp-action="dismiss">Dismiss</button>
        </div>
        <p class="efp-auth-msg" id="efpAuthReason">
          Your 24-hour eFactoryPro Bearer token is missing or expired. Sign into eFactoryPro via Microsoft SSO to refresh it.
        </p>

        <div class="efp-auth-step">
          <div class="efp-auth-stepTitle">1-Click Login Refresh (No DevTools Needed)</div>
          <div class="efp-auth-actions">
            <button type="button" class="efp-auth-btn primary" data-efp-action="open-efp">Open eFactoryPro</button>
            <a class="efp-auth-btn bookmarklet" id="efpBookmarkletLink" href="${esc(bmHref)}" title="Drag this button to your Chrome bookmarks bar once">★ Refresh A-Dubz Token</a>
            <button type="button" class="efp-auth-btn" data-efp-action="check-again">Check Now</button>
          </div>
          <div class="efp-auth-note">
            <strong>One-time setup:</strong> Drag <strong>★ Refresh A-Dubz Token</strong> to your Chrome bookmarks bar.<br>
            <strong>To refresh anytime:</strong> Click <strong>Open eFactoryPro</strong>, then click <strong>★ Refresh A-Dubz Token</strong> in your bookmarks bar — it triggers the Microsoft SSO popup and sends your new 24h token straight to A-Dubz v1 automatically.
          </div>
        </div>

        <details class="efp-auth-step efp-auth-details">
          <summary>Manual Fallback (Paste /oauth/token JSON or Bearer JWT)</summary>
          <div style="margin-top:10px;">
            <textarea id="efpAuthTokenInput" class="efp-auth-textarea" placeholder='Paste raw Bearer token OR the full {"access_token":"..."} JSON response…'></textarea>
            <div class="efp-auth-actions" style="margin-top:8px;">
              <button type="button" class="efp-auth-btn primary" data-efp-action="save-sync">Save Token &amp; Sync</button>
            </div>
          </div>
        </details>

        <div class="efp-auth-status" id="efpAuthStatus">Waiting for refreshed token…</div>
      </div>
    `;

    document.body.appendChild(wrap);

    wrap.addEventListener("click", async (e) => {
      if (e.target === wrap) {
        dismiss();
        return;
      }
      const btn = e.target.closest("[data-efp-action]");
      if (!btn) return;
      const act = btn.getAttribute("data-efp-action");

      if (act === "dismiss") {
        dismiss();
        return;
      }

      if (act === "open-efp") {
        window.open("https://work.efactorypro.com/", "adubz_efp_portal", "width=1100,height=780");
        const statusEl = wrap.querySelector("#efpAuthStatus");
        if (statusEl) statusEl.textContent = "Opened work.efactorypro.com — click ★ Refresh A-Dubz Token in your bookmarks bar there.";
        return;
      }

      const statusEl = wrap.querySelector("#efpAuthStatus");
      const efp = window.PortalApp && window.PortalApp.EFP;

      if (act === "save-sync") {
        const inputEl = wrap.querySelector("#efpAuthTokenInput");
        const raw = String(inputEl ? inputEl.value : "").trim();
        if (!raw) {
          if (statusEl) statusEl.textContent = "Paste a token or /oauth/token JSON first.";
          return;
        }
        if (!efp || typeof efp.setToken !== "function") {
          if (statusEl) statusEl.textContent = "PortalApp.EFP not ready.";
          return;
        }

        btn.disabled = true;
        if (statusEl) statusEl.textContent = "Saving token and syncing eFactoryPro…";
        try {
          const saveRes = await efp.setToken(raw);
          if (!saveRes || saveRes.ok !== true) {
            throw new Error(saveRes?.error || "Failed to save token");
          }
          if (inputEl) inputEl.value = "";
          if (statusEl) statusEl.textContent = "Token saved! Syncing…";
          await syncAndFinish(saveRes);
        } catch (err) {
          if (statusEl) statusEl.textContent = "Error: " + (err?.message || String(err));
        } finally {
          btn.disabled = false;
        }
      }

      if (act === "check-again") {
        if (!efp || typeof efp.getTokenStatus !== "function") return;
        btn.disabled = true;
        if (statusEl) statusEl.textContent = "Checking Apps Script token status…";
        try {
          const res = await efp.getTokenStatus();
          if (res?.ok && res?.tokenStatus?.hasToken && !res.tokenStatus.isExpired && !res.tokenStatus.missingTenant) {
            if (statusEl) statusEl.textContent = "Token active! Syncing eFactoryPro…";
            await syncAndFinish(res);
          } else {
            if (statusEl) statusEl.textContent = "Token is still missing or expired in Apps Script.";
          }
        } catch (err) {
          if (statusEl) statusEl.textContent = "Check failed: " + (err?.message || String(err));
        } finally {
          btn.disabled = false;
        }
      }
    });

    modalEl = wrap;
    return modalEl;
  }

  function open(opts = {}) {
    const m = ensureModal();
    const reasonEl = m.querySelector("#efpAuthReason");
    if (reasonEl && opts.reason) {
      reasonEl.textContent = String(opts.reason);
    }
    if (typeof opts.onSuccess === "function") {
      onTokenSavedCallback = opts.onSuccess;
    }
    const statusEl = m.querySelector("#efpAuthStatus");
    if (statusEl) statusEl.textContent = "Waiting for refreshed token…";

    m.classList.add("is-open");
    m.setAttribute("aria-hidden", "false");
    startModalWatcher();
  }

  function close() {
    stopModalWatcher();
    if (!modalEl) return;
    modalEl.classList.remove("is-open");
    modalEl.setAttribute("aria-hidden", "true");
  }

  function dismiss() {
    try { sessionStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (_) {}
    close();
  }

  function wasRecentlyDismissed() {
    try {
      const ts = Number(sessionStorage.getItem(DISMISS_KEY) || "0");
      return ts > 0 && (Date.now() - ts) < DISMISS_TTL_MS;
    } catch (_) {
      return false;
    }
  }

  async function checkTokenStatus(ignoreDismiss = false) {
    if (checkingStatus) return;
    if (!ignoreDismiss && wasRecentlyDismissed()) return;
    if (modalEl && modalEl.classList.contains("is-open")) return;
    const efp = window.PortalApp && window.PortalApp.EFP;
    if (!efp || typeof efp.getTokenStatus !== "function") return;

    checkingStatus = true;
    try {
      const res = await efp.getTokenStatus();
      if (res?.ok && res?.tokenStatus && (!res.tokenStatus.hasToken || res.tokenStatus.isExpired || res.tokenStatus.missingTenant)) {
        const reason = !res.tokenStatus.hasToken
          ? "No eFactoryPro Bearer token is currently saved. Click Open eFactoryPro and refresh via your bookmarklet."
          : res.tokenStatus.missingTenant
            ? "Your saved eFactoryPro token is missing the tenant/organization claim, so Work Orders and New Tasks return 0 rows. Drag the updated ★ Refresh A-Dubz Token bookmarklet (replacing any older bookmark) and run it on work.efactorypro.com."
            : "Your 24-hour eFactoryPro Bearer token has expired. Refresh it via eFactoryPro to resume live syncing.";
        open({ reason });
      }
    } catch (_) {
    } finally {
      checkingStatus = false;
    }
  }

  function startBackgroundChecks() {
    checkTokenStatus(false);
    if (bgPollStarted) return;
    bgPollStarted = true;

    setInterval(() => {
      if (!document.hidden) checkTokenStatus(false);
    }, BACKGROUND_POLL_MS);

    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) checkTokenStatus(false);
    });
    window.addEventListener("focus", () => {
      checkTokenStatus(false);
    });
  }

  window.PortalApp = window.PortalApp || {};
  window.PortalApp.AuthPrompt = { open, close, checkOnBoot: () => checkTokenStatus(true) };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startBackgroundChecks);
  } else {
    startBackgroundChecks();
  }
})();
