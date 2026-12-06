(() => {
  'use strict';
  const backdrop = document.getElementById('particles-js');
  if (backdrop && typeof window.particlesJS?.load === 'function'
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.particlesJS.load(backdrop.id, backdrop.dataset.particlesConfig);
  }
  const layout = document.querySelector('[data-studio-layout]');
  const sidebar = document.getElementById('studio-sidebar');
  const toggle = document.querySelector('[data-sidebar-toggle]');
  const sidebarClose = document.querySelector('[data-sidebar-close]');
  const scrim = document.querySelector('[data-sidebar-scrim]');
  const workspace = document.querySelector('.studio-workspace');
  if (layout && sidebar && toggle && sidebarClose && scrim && workspace) {
    const handset = window.matchMedia('(max-width: 700px)');
    let collapsed = false;
    let drawerOpen = false;
    try { collapsed = localStorage.getItem('milliardo-studio-rail') === 'compact'; } catch {}
    layout.classList.add('has-sidebar-js');
    toggle.hidden = false;
    function renderSidebar({ returnFocus = false, enter = false } = {}) {
      const mobile = handset.matches;
      const modal = mobile && drawerOpen;
      layout.classList.toggle('sidebar-compact', !mobile && collapsed);
      layout.classList.toggle('drawer-open', modal);
      document.body.classList.toggle('sidebar-modal-open', modal);
      workspace.inert = modal;
      sidebar.inert = mobile && !drawerOpen;
      scrim.hidden = !modal;
      sidebarClose.hidden = !modal;
      if (modal) {
        sidebar.setAttribute('role', 'dialog');
        sidebar.setAttribute('aria-modal', 'true');
      } else {
        sidebar.removeAttribute('role');
        sidebar.removeAttribute('aria-modal');
      }
      toggle.setAttribute('aria-expanded', String(mobile ? drawerOpen : !collapsed));
      toggle.setAttribute('aria-label', mobile ? 'Ouvrir le menu' : (collapsed ? 'Déplier le menu' : 'Replier le menu'));
      if (modal && enter) sidebarClose.focus();
      else if (returnFocus) toggle.focus();
    }
    function closeDrawer() {
      if (!drawerOpen) return;
      drawerOpen = false;
      renderSidebar({returnFocus:true});
    }
    toggle.addEventListener('click', () => {
      if (handset.matches) { drawerOpen = true; renderSidebar({enter:true}); }
      else {
        collapsed = !collapsed;
        try { localStorage.setItem('milliardo-studio-rail', collapsed ? 'compact' : 'wide'); } catch {}
        renderSidebar();
      }
    });
    sidebarClose.addEventListener('click', closeDrawer);
    scrim.addEventListener('click', closeDrawer);
    handset.addEventListener('change', () => {
      const wasInMenu = sidebar.contains(document.activeElement);
      drawerOpen = false;
      renderSidebar({returnFocus: handset.matches && wasInMenu});
    });
    document.addEventListener('keydown', event => {
      if (!drawerOpen || !handset.matches) return;
      if (event.key === 'Escape') { event.preventDefault(); closeDrawer(); return; }
      if (event.key !== 'Tab') return;
      const targets = [...sidebar.querySelectorAll('a[href],button:not([hidden])')];
      const first = targets[0], last = targets.at(-1);
      if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    });
    renderSidebar();
  }
  // Custom vector field: neutral in the centre, displacement concentrated around the rounded edge.
  function opticalPixels(w, h, width, height, radius) {
    const pixels = new Uint8ClampedArray(w * h * 4);
    const rim = Math.min(18, Math.max(8, radius * .68));
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const x = (i + .5) * width / w - width * .5;
        const y = (j + .5) * height / h - height * .5;
        const qx = Math.abs(x) - (width * .5 - radius);
        const qy = Math.abs(y) - (height * .5 - radius);
        const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
        const corner = Math.hypot(ox, oy);
        const distance = corner + Math.min(Math.max(qx, qy), 0) - radius;
        const t = Math.max(0, Math.min(1, -distance / rim));
        const edge = distance < 0 && distance > -rim ? Math.sin(Math.PI * t) ** 1.25 : 0;
        const nx = (corner > 0 ? ox / corner : Number(qx >= qy)) * Math.sign(x);
        const ny = (corner > 0 ? oy / corner : Number(qy > qx)) * Math.sign(y);
        const index = 4 * (j * w + i);
        pixels[index] = 128 - 112 * nx * edge;
        pixels[index + 1] = 128 - 112 * ny * edge;
        pixels[index + 2] = 128;
        pixels[index + 3] = 255;
      }
    }
    return pixels;
  }

  function installOpticalSurfaces() {
    const defs = document.getElementById('studio-optical-filters');
    const cssSupports = typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url("#studio-optical-0")');
    const chromium = navigator.userAgentData?.brands?.some(item => /Chrom/.test(item.brand)) ||
      navigator.userAgent.includes('Chrome/') || navigator.userAgent.includes('Chromium/');
    if (!defs || !chromium || !cssSupports || typeof ResizeObserver === 'undefined'
        || window.matchMedia('(prefers-reduced-transparency: reduce), (prefers-contrast: more)').matches) return;
    const ns = 'http://www.w3.org/2000/svg';
    const svgNode = (tag, attrs) => {
      const node = document.createElementNS(ns, tag);
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    const field = document.createElement('canvas');
    const context = field.getContext('2d');
    if (!context) return;

    const surfaces = [...document.querySelectorAll('.studio-sidebar.lens,.studio-toolbar.lens,.dashboard-library,.cms-editor,.login-panel,.editor-panel,.tools-panel')];
    surfaces.forEach((surface, index) => {
      const id = 'studio-optical-' + index;
      const filter = svgNode('filter',{id,filterUnits:'userSpaceOnUse',primitiveUnits:'userSpaceOnUse',
        x:0,y:0,'color-interpolation-filters':'sRGB'});
      const image = svgNode('feImage',{x:0,y:0,preserveAspectRatio:'none',result:'edgeVector'});
      const bend = svgNode('feDisplacementMap',{in:'SourceGraphic',in2:'edgeVector',xChannelSelector:'R',yChannelSelector:'G'});
      filter.append(image,bend);
      defs.append(filter);
      let timer;
      let previous = '';
      const refresh = () => {
        const width = Math.round(surface.clientWidth), height = Math.round(surface.clientHeight);
        if (width < 24 || height < 24 || previous === width + 'x' + height) return;
        previous = width + 'x' + height;
        const radius = Math.min(width / 2, height / 2, parseFloat(getComputedStyle(surface).borderTopLeftRadius) || 28);
        const w = Math.max(25, Math.min(272, Math.round(width * .5)));
        const h = Math.max(25, Math.min(230, Math.round(height * .5)));
        field.width = w;
        field.height = h;
        context.putImageData(new ImageData(opticalPixels(w,h,width,height,radius), w, h),0,0);
        for (const el of [filter,image]) {
          el.setAttribute('width',width);
          el.setAttribute('height',height);
        }
        image.setAttribute('href',field.toDataURL('image/png'));
        bend.setAttribute('scale', surface.matches('.studio-sidebar,.studio-toolbar') ? 35 : 25);
        surface.style.setProperty('--studio-glass-optics', 'url(#' + id + ')');
        surface.setAttribute('data-optical','');
      };
      new ResizeObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 110);
      }).observe(surface);
      refresh();
    });
    document.body.classList.add('studio-refraction');
  }
  try { installOpticalSurfaces(); } catch { /* Keep the CSS material if optical filters are unavailable. */ }

  if (window.matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)').matches) {
    for (const lens of document.querySelectorAll('.glass,.lens')) {
      lens.addEventListener('pointermove', event => {
        const bounds = lens.getBoundingClientRect();
        lens.style.setProperty('--spark-x', (event.clientX - bounds.left) + 'px');
        lens.style.setProperty('--spark-y', (event.clientY - bounds.top) + 'px');
      }, {passive:true});
      lens.addEventListener('pointerleave', () => {
        lens.style.removeProperty('--spark-x'); lens.style.removeProperty('--spark-y');
      });
    }
  }

  const search = document.querySelector('[data-project-search]');
  const category = document.querySelector('[data-project-category]');
  const projects = [...document.querySelectorAll('[data-project]')];
  const noResults = document.querySelector('[data-no-results]');
  const normalize = value => value.toLocaleLowerCase('fr').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (search && noResults) {
    search.closest('[data-search-control]').hidden = false;
    const applyFilters = () => {
      const terms = normalize(search.value).trim().split(/\s+/);
      let visible = 0;
      for (const row of projects) {
        const text = normalize([...row.querySelectorAll('[data-project-title],.project-description,.tags')].map(el => el.textContent).join(' '));
        row.hidden = (Boolean(category?.value) && row.dataset.category !== category.value)
          || !terms.every(term => text.includes(term));
        if (!row.hidden) visible++;
      }
      noResults.hidden = visible > 0;
    };
    const storageKey = 'milliardo-studio-project-search';
    try { search.value = sessionStorage.getItem(storageKey) || ''; } catch {}
    search.addEventListener('input', () => {
      try { sessionStorage.setItem(storageKey, search.value); } catch {}
      applyFilters();
    });
    category?.addEventListener('change', applyFilters);
    applyFilters();
  }
  const actionMenus = [...document.querySelectorAll('.row-more')];
  for (const menu of actionMenus) {
    menu.addEventListener('toggle', () => {
      if (menu.open) for (const other of actionMenus) if (other !== menu) other.open = false;
    });
    menu.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menu.open) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    });
  }
  for (const img of document.querySelectorAll('[data-cover-image]')) {
    const showFallback = () => {
      img.hidden = true;
      const fallback = img.nextElementSibling;
      if (fallback) fallback.hidden = false;
    };
    img.addEventListener('error', showFallback);
    if (img.complete && !img.naturalWidth) showFallback();
  }
  document.querySelectorAll('[data-delete-form]').forEach(form => {
    form.addEventListener('submit', event => {
      if (!window.confirm('Supprimer définitivement ce projet ?')) event.preventDefault();
    });
  });
  const cmsEditor = document.querySelector('[data-cms-editor]');
  const cmsBrowser = document.querySelector('[data-cms-browser]');
  const workspaceEditorForm = document.querySelector('[data-workspace-editor-form]');
  if (cmsEditor && cmsBrowser && workspaceEditorForm) {
    const fullScreen = window.matchMedia('(max-width: 1100px)');
    const close = cmsEditor.querySelector('[data-editor-close]');
    const chrome = document.querySelector('.studio-toolbar');
    let dirty = false;
    const updateEditorMode = () => {
      const modal = fullScreen.matches;
      cmsBrowser.inert = modal;
      if (chrome) chrome.inert = modal;
      document.body.classList.toggle('cms-editor-modal', modal);
      if (modal) {
        cmsEditor.setAttribute('role','dialog');
        cmsEditor.setAttribute('aria-modal','true');
        if (!cmsEditor.contains(document.activeElement)) close.focus();
      } else {
        cmsEditor.removeAttribute('role');
        cmsEditor.removeAttribute('aria-modal');
      }
    };
    fullScreen.addEventListener('change', updateEditorMode);
    updateEditorMode();
    workspaceEditorForm.addEventListener('input', () => { dirty = true; });
    workspaceEditorForm.addEventListener('change', () => { dirty = true; });
    workspaceEditorForm.addEventListener('submit', () => { dirty = false; });
    window.addEventListener('beforeunload', event => {
      if (!dirty) return;
      event.preventDefault();
      event.returnValue = '';
    });
    cmsEditor.addEventListener('keydown', event => {
      if (event.key === 'Escape' && fullScreen.matches) {
        event.preventDefault();
        close.click();
      }
      if (event.key !== 'Tab' || !fullScreen.matches) return;
      const focusable = [...cmsEditor.querySelectorAll('a[href],input:not([type=hidden]):not(:disabled),select:not(:disabled),textarea:not(:disabled),button:not(:disabled)')];
      const first = focusable[0], last = focusable.at(-1);
      if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    });
  }
  const cover = document.querySelector('[data-cover-input]');
  const preview = document.getElementById('coverPreview');
  const placeholder = document.querySelector('[data-cover-placeholder]');
  const imageStatus = document.querySelector('[data-image-status]');
  if (cover && preview && placeholder && imageStatus) {
    let objectUrl;
    function updatePreview(source) {
      preview.hidden = !source;
      placeholder.hidden = Boolean(source);
      if (source) preview.src = source;
      else preview.removeAttribute('src');
    }
    function fallbackImage() {
      updatePreview('');
      placeholder.textContent = 'Couverture indisponible';
    }
    preview.addEventListener('error', fallbackImage);
    if (preview.currentSrc && preview.complete && !preview.naturalWidth) fallbackImage();
    cover.addEventListener('change', () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = undefined;
      imageStatus.textContent = '';
      const file = cover.files[0];
      if (file && file.size > 3 * 1024 * 1024) {
        cover.value = '';
        imageStatus.textContent = 'Cette image dépasse 3 Mio. Choisis un fichier plus léger.';
      } else if (file) {
        objectUrl = URL.createObjectURL(file);
      }
      placeholder.textContent = 'Pas d’image sélectionnée';
      updatePreview(objectUrl || preview.dataset.originalSrc);
    });
  }
  const notificationPanel = document.getElementById('studio-notifications');
  function openLinkedSection() {
    if (notificationPanel && window.location.hash === '#studio-notifications') {
      notificationPanel.open = true;
      if (layout?.classList.contains('drawer-open')) sidebarClose?.click();
    }
  }
  if (notificationPanel) {
    window.addEventListener('hashchange', openLinkedSection);
    openLinkedSection();
  }
  const notify = document.querySelector('[data-notify-url]');
  if (notify) {
    const button = notify.querySelector('[data-notify-button]');
    const status = notify.querySelector('[data-notify-status]');
    button.disabled = false;
    notify.addEventListener('submit', async event => {
      event.preventDefault();
      const data = new FormData(notify);
      const title = String(data.get('title') || '').trim();
      const body = String(data.get('body') || '').trim();
      if (!title || !body) {
        status.textContent = 'Renseigne le titre et le message.';
        return;
      }
      if (!window.confirm('Envoyer cette notification à tous les abonnés ?')) return;
      button.disabled = true;
      status.textContent = 'Envoi en cours…';
      try {
        const res = await fetch(notify.dataset.notifyUrl, {
          method:'POST',
          headers:{'Content-Type':'application/json','X-CSRF-Token':String(data.get('csrf_token') || '')},
          body:JSON.stringify({title,body})
        });
        if (!res.ok || (await res.json()).status !== 'ok') throw new Error('notification failed');
        status.textContent = 'Demande de notification envoyée.';
        notify.reset();
      } catch {
        status.textContent = 'Envoi non confirmé. Réessaie dans un instant.';
      } finally {
        button.disabled = false;
      }
    });
  }
})();


(() => {
  'use strict';
  const tools = document.querySelector('[data-wallpaper-tools]');
  const layer = document.querySelector('[data-wallpaper-layer]');
  if (!tools || !layer) return;
  const file = tools.querySelector('[data-wallpaper-file]');
  const bg = layer.querySelector('img');
  const pick = tools.querySelector('[data-wallpaper-pick]');
  const reset = tools.querySelector('[data-wallpaper-reset]');
  const status = tools.querySelector('[data-wallpaper-status]');
  const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const settingsStore = 'appearance';
  const currentWallpaper = 'wallpaper';
  let displayed = null;
  let revision = 0;
  let pendingWrite = Promise.resolve();
  let database;

  function announce(text, error = false) {
    status.classList.toggle('sr-only', !error);
    status.textContent = text;
  }
  function isSupported(image) {
    return Boolean(image && allowed.has(image.type)
      && image.size > 0 && image.size <= 12 * 1024 * 1024);
  }
  function getDatabase() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = window.indexedDB.open('milliardo-studio-settings', 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(settingsStore)) {
            request.result.createObjectStore(settingsStore);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = request.onblocked = () => reject(request.error || new Error('Settings unavailable'));
      });
    }
    return database;
  }
  async function readWallpaper() {
    const db = await getDatabase();
    return new Promise((resolve, reject) => {
      const request = db.transaction(settingsStore, 'readonly').objectStore(settingsStore).get(currentWallpaper);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function persistWallpaper(image) {
    const write = pendingWrite.then(async () => {
      const db = await getDatabase();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(settingsStore, 'readwrite');
        const settings = tx.objectStore(settingsStore);
        tx.oncomplete = resolve;
        tx.onerror = tx.onabort = () => reject(tx.error || new Error('Settings unavailable'));
        if (image) settings.put(image, currentWallpaper);
        else settings.delete(currentWallpaper);
      });
    });
    pendingWrite = write.catch(() => {});
    return write;
  }
  function resetWallpaper() {
    layer.hidden = reset.hidden = true;
    document.body.classList.remove('studio-wallpaper-on');
    bg.removeAttribute('src');
    if (displayed) URL.revokeObjectURL(displayed);
    displayed = null;
  }
  async function showWallpaper(image, current) {
    const link = URL.createObjectURL(image);
    try {
      const probe = new Image();
      probe.src = link;
      await probe.decode();
      if (current !== revision) return false;
      bg.classList.toggle('is-portrait', probe.naturalHeight > probe.naturalWidth);
      bg.src = link;
      if (displayed) URL.revokeObjectURL(displayed);
      displayed = link;
      layer.hidden = reset.hidden = false;
      document.body.classList.add('studio-wallpaper-on');
      return true;
    } finally {
      if (displayed !== link) URL.revokeObjectURL(link);
    }
  }

  tools.hidden = false;
  pick.addEventListener('click', () => file.click());
  reset.addEventListener('click', async () => {
    const current = ++revision;
    resetWallpaper();
    announce('Fond d’origine rétabli.');
    pick.focus();
    try {
      await persistWallpaper(null);
    } catch {
      if (current === revision) announce('Le fond a été masqué, mais le navigateur n’a pas pu effacer le réglage.', true);
    }
  });
  file.addEventListener('change', async () => {
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    if (!isSupported(selected)) {
      announce('Choisis un JPEG, PNG ou WebP de 12 Mo maximum.', true);
      return;
    }
    const current = ++revision;
    try {
      if (!await showWallpaper(selected, current)) return;
    } catch {
      if (current === revision) announce('Impossible de lire cette image.', true);
      return;
    }
    try {
      await persistWallpaper(selected);
      if (current === revision) announce('Fond enregistré dans ce navigateur.');
    } catch {
      if (current === revision) announce('Fond appliqué, mais ce navigateur ne l’a pas enregistré.', true);
    }
  });
  void (async () => {
    const current = revision;
    try {
      const image = await readWallpaper();
      if (current === revision && isSupported(image)) await showWallpaper(image, current);
    } catch {
      // When storage is unavailable, the default atmosphere still works.
    }
  })();
})();
