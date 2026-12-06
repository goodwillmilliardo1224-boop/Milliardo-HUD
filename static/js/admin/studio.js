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
  const supportsLens = typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url("#studio-lens")');
  const chromium = navigator.userAgentData?.brands?.some(item => /Chrom/.test(item.brand)) ||
    navigator.userAgent.includes('Chrome/') || navigator.userAgent.includes('Chromium/');
  if (chromium && supportsLens) document.body.classList.add('studio-refraction');

  if (window.matchMedia('(hover:hover) and (pointer:fine) and (prefers-reduced-motion:no-preference)').matches) {
    for (const lens of document.querySelectorAll('.lens')) {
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
  const projects = [...document.querySelectorAll('[data-project]')];
  const noResults = document.querySelector('[data-no-results]');
  const normalize = value => value.toLocaleLowerCase('fr').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (search && noResults) {
    search.closest('[data-search-control]').hidden = false;
    search.addEventListener('input', () => {
      const terms = normalize(search.value).trim().split(/\s+/);
      let visible = 0;
      for (const card of projects) {
        const text = normalize(card.querySelector('[data-project-title]')?.textContent || '');
        card.hidden = !terms.every(term => text.includes(term));
        if (!card.hidden) visible++;
      }
      noResults.hidden = visible > 0;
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
