(() => {
  'use strict';
  const backdrop = document.getElementById('particles-js');
  if (backdrop && typeof window.particlesJS?.load === 'function'
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.particlesJS.load(backdrop.id, backdrop.dataset.particlesConfig);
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
