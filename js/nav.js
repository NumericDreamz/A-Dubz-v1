/* ATS Drawer Nav
   Loads partial (partials/nav.html) and wires up open/close + active link.
   Also renders the current dataset marker (BETA / STABLE label) across pages.
*/
(function(){
  const PARTIAL_PATH = './partials/nav.html';
  const DATASET_STORE_KEY = 'ats_portal_dataset_mode_v1';
  const THEME_STORE_KEY = 'ats_portal_theme_mode_v1';

  // Apply theme early so pages don't look like they were rendered by a haunted VGA cable.
  function getThemeMode(){
    const v = (localStorage.getItem(THEME_STORE_KEY) || '').toString().trim().toLowerCase();
    return (v === 'light' || v === 'dark') ? v : 'dark';
  }

  function setThemeMode(mode){
    const m = (mode === 'light') ? 'light' : 'dark';
    try{ localStorage.setItem(THEME_STORE_KEY, m); }catch(e){}

    // CSS uses :root[data-theme="light"] overrides.
    try{ document.documentElement.setAttribute('data-theme', m); }catch(e){}

    // Update the browser chrome color if present.
    try{
      const color = (m === 'light') ? '#f4f6f8' : '#0b0b0b';
      let meta = document.querySelector('meta[name="theme-color"]');
      if(!meta){
        meta = document.createElement('meta');
        meta.setAttribute('name','theme-color');
        document.head.appendChild(meta);
      }
      meta.setAttribute('content', color);
    }catch(e){}
  }

  // Run immediately.
  setThemeMode(getThemeMode());

  // Expose a tiny API so Settings can flip themes without waiting on page reload.
  window.PortalApp = window.PortalApp || {};
  window.PortalApp.Theme = window.PortalApp.Theme || {
    key: THEME_STORE_KEY,
    get: getThemeMode,
    set: setThemeMode,
    apply: () => setThemeMode(getThemeMode())
  };

  function getPathname(){
    try{
      return (new URL(window.location.href)).pathname.split('/').pop() || 'index.html';
    }catch(e){
      return 'index.html';
    }
  }

  function getDatasetKey(){
    try{
      const env = window.PortalApp && window.PortalApp.Env;
      if(env && typeof env.getDatasetKey === 'function') return env.getDatasetKey();
    }catch(e){}
    const k = (localStorage.getItem(DATASET_STORE_KEY) || '').toString().trim().toLowerCase();
    return k || 'adubz';
  }

  function getDatasetLabel(){
    try{
      const env = window.PortalApp && window.PortalApp.Env;
      if(env && typeof env.getRemoteConfig === 'function'){
        const cfg = env.getRemoteConfig();
        return cfg && cfg.label ? String(cfg.label) : '';
      }
    }catch(e){}
    return 'A-Dubz v1';
  }

  function escapeHtml(s){
    return String(s)
      .replaceAll('&','&amp;')
      .replaceAll('<','&lt;')
      .replaceAll('>','&gt;')
      .replaceAll('"','&quot;')
      .replaceAll("'","&#039;");
  }

  function ensureEnvMarker(){
    let marker = document.getElementById('atsEnvMarker');
    if(!marker){
      // Back-compat: old marker id in index.html
      marker = document.getElementById('atsBetaMarker');
      if(marker) marker.id = 'atsEnvMarker';
    }

    if(!marker){
      const logo = document.querySelector('.logo');
      if(logo && logo.parentNode){
        marker = document.createElement('div');
        marker.id = 'atsEnvMarker';
        marker.className = 'ats-env-marker';
        logo.insertAdjacentElement('afterend', marker);
      }
    }

    if(!marker) return;

    const label = getDatasetLabel();
    marker.innerHTML = `
      <div class="ats-env-marker__line"></div>
      <div class="ats-env-marker__label">${escapeHtml(label)}</div>
      <div class="ats-env-marker__line"></div>
    `;

    // Also show inside the drawer if the partial supports it
    const drawerEnv = document.getElementById('ats-drawer-env');
    if(drawerEnv){
      drawerEnv.textContent = 'Dataset: ' + getDatasetKey().toUpperCase();
    }
  }

  function markActive(root){
    const current = getPathname();
    root.querySelectorAll('[data-ats-link]').forEach(a=>{
      const href = (a.getAttribute('href') || '').split('/').pop();
      if(href === current) a.classList.add('is-active');
    });
  }

  function wire(root){
    const drawer = root.querySelector('#ats-drawer');
    const burger = root.querySelector('.ats-nav__hamburger');
    const overlay = root.querySelector('.ats-drawer__overlay');
    const closeBtns = root.querySelectorAll('[data-ats-drawer-close]');

    if(!drawer || !burger || !overlay) return;

    const kebab = root.querySelector('.ats-drawer__kebab');
    const quick = root.querySelector('#atsQuick');
    const themeToggle = root.querySelector('#atsThemeToggle');
    const themeLabel = root.querySelector('#atsThemeLabel');
    const dsLabel = root.querySelector('#atsDatasetLabel');
    const dsBtns = Array.from(root.querySelectorAll('[data-ats-ds]'));

    function syncQuick(){
      if(themeToggle){
        const isDark = getThemeMode() === 'dark';
        themeToggle.checked = isDark;
        if(themeLabel) themeLabel.textContent = isDark ? 'Theme: Dark' : 'Theme: Light';
      }
      if(dsLabel){
        const k = getDatasetKey();
        dsLabel.textContent = 'Current: ' + k.toUpperCase();
      }
      if(dsBtns && dsBtns.length){
        const k = getDatasetKey();
        dsBtns.forEach(btn=>{
          const dk = (btn.getAttribute('data-ats-ds')||'').toString().trim().toLowerCase();
          btn.classList.toggle('is-active', dk === k);
        });
      }
      if(kebab){
        const open = quick && quick.classList.contains('is-open');
        kebab.classList.toggle('is-open', !!open);
        try{ kebab.setAttribute('aria-expanded', open ? 'true' : 'false'); }catch(e){}
      }
      if(quick){
        try{ quick.setAttribute('aria-hidden', quick.classList.contains('is-open') ? 'false' : 'true'); }catch(e){}
      }
    }

    function openQuick(){
      if(!quick) return;
      quick.classList.add('is-open');
      if(kebab) kebab.classList.add('is-open');
      syncQuick();
    }

    function closeQuick(){
      if(!quick) return;
      quick.classList.remove('is-open');
      if(kebab) kebab.classList.remove('is-open');
      syncQuick();
    }

    function toggleQuick(){
      if(!quick) return;
      if(quick.classList.contains('is-open')) closeQuick();
      else openQuick();
    }

    if(kebab && quick){
      kebab.addEventListener('click', (e)=>{
        e.preventDefault();
        e.stopPropagation();
        toggleQuick();
      });
    }

    if(themeToggle){
      themeToggle.addEventListener('change', ()=>{
        setThemeMode(themeToggle.checked ? 'dark' : 'light');
        syncQuick();
      });
    }

    if(dsBtns && dsBtns.length){
      dsBtns.forEach(btn=>{
        btn.addEventListener('click', ()=>{
          const target = (btn.getAttribute('data-ats-ds')||'').toString().trim().toLowerCase();
          if(!target) return;
          if(target !== getDatasetKey()){
            try{
              const env = window.PortalApp && window.PortalApp.Env;
              if(env && typeof env.setDatasetKey === 'function') env.setDatasetKey(target);
              else localStorage.setItem(DATASET_STORE_KEY, target);
            }catch(e){}
            // Dataset changes need a reload so every page pulls the correct endpoints.
            try{ window.location.reload(); }catch(e){}
            return;
          }
          closeDrawer();
        });
      });
    }


    function openDrawer(){
      drawer.classList.add('is-open');
      overlay.hidden = false;
      drawer.setAttribute('aria-hidden', 'false');
      burger.setAttribute('aria-expanded', 'true');
      document.body.classList.add('ats-drawer-lock');
      try{ syncQuick(); }catch(e){}
    }

    function closeDrawer(){
      drawer.classList.remove('is-open');
      overlay.hidden = true;
      drawer.setAttribute('aria-hidden', 'true');
      burger.setAttribute('aria-expanded', 'false');
      document.body.classList.remove('ats-drawer-lock');
      try{ closeQuick(); }catch(e){}
    }

    burger.addEventListener('click', ()=>{
      if(drawer.classList.contains('is-open')) closeDrawer();
      else openDrawer();
    });

    closeBtns.forEach(btn => btn.addEventListener('click', closeDrawer));

    window.addEventListener('keydown', (e)=>{
      if(e.key === 'Escape' && drawer.classList.contains('is-open')) closeDrawer();
    });

    root.querySelectorAll('[data-ats-link]').forEach(a=>{
      a.addEventListener('click', closeDrawer);
    });

    markActive(root);
  }

  async function init(){
    let host = document.getElementById('ats-nav-root');
    if(!host){
      host = document.createElement('div');
      host.id = 'ats-nav-root';
      document.body.prepend(host);
    }

    try{
      const res = await fetch(PARTIAL_PATH, { cache: 'no-store' });
      if(!res.ok) throw new Error('Nav partial not found');
      host.innerHTML = await res.text();
    }catch(err){
      host.innerHTML = `
        <nav class="ats-nav">
          <button class="ats-nav__hamburger" type="button" aria-label="Open menu" aria-controls="ats-drawer" aria-expanded="false">
            <img src="./images/icons/hamburger-24.png" alt="" width="24" height="24">
          </button>
          <div class="ats-drawer__overlay" data-ats-drawer-close hidden></div>
          <aside id="ats-drawer" class="ats-drawer" aria-hidden="true">
            <div class="ats-drawer__header">
              <div class="ats-drawer__headtext">
                <div class="ats-drawer__title">Menu</div>
                <div class="ats-drawer__sub" id="ats-drawer-env"></div>
              </div>
              <button class="ats-drawer__close" type="button" aria-label="Close menu" data-ats-drawer-close>✕</button>
            </div>
            <ul class="ats-drawer__list">
              <li><a class="ats-drawer__link" href="./index.html" data-ats-link>Home</a></li>
              <li><a class="ats-drawer__link" href="./settings.html" data-ats-link>Settings</a></li>
            </ul>
          </aside>
        </nav>
      `;
    }

    wire(host);
    ensureEnvMarker();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
