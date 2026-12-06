(() => {
    'use strict';

    function makeNode(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function safeProjectUrl(value) {
        if (typeof value !== 'string' || !value.trim()) return null;
        try {
            const url = new URL(value);
            return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
                ? url.href : null;
        } catch {
            return null;
        }
    }

    function projectCard(project, uploadsUrl) {
        const title = typeof project.title === 'string' ? project.title : '';
        const card = makeNode('article', 'ar-card');
        const filename = project.image_url;
        if (typeof filename === 'string' && /^[A-Za-z0-9_.-]+$/.test(filename)
                && filename !== '.' && filename !== '..') {
            const img = makeNode('img', 'ar-card-img');
            img.src = uploadsUrl + encodeURIComponent(filename);
            img.alt = title;
            img.loading = 'lazy';
            card.append(img);
        } else {
            const placeholder = makeNode('div', 'ar-card-img-placeholder', '🎨');
            placeholder.setAttribute('aria-hidden', 'true');
            card.append(placeholder);
        }

        const body = makeNode('div', 'ar-card-body');
        body.append(makeNode('h2', 'ar-card-title', title || 'Projet sans titre'));
        if (typeof project.description === 'string' && project.description) {
            const description = Array.from(project.description);
            body.append(makeNode('p', 'ar-card-desc', description.length > 90
                ? description.slice(0, 90).join('') + '…' : project.description));
        }

        const tags = typeof project.tech_stack === 'string'
            ? project.tech_stack.split(',').map(tag => tag.trim()).filter(Boolean) : [];
        if (tags.length) {
            const row = makeNode('div', 'ar-card-tags');
            tags.forEach(tag => row.append(makeNode('span', 'ar-card-tag', tag)));
            body.append(row);
        }

        const live = safeProjectUrl(project.live_url);
        const url = live || safeProjectUrl(project.github_url);
        if (url) {
            const link = makeNode('a', 'ar-card-link', live ? 'Voir le projet' : 'Voir sur GitHub');
            link.href = url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            body.append(link);
        }
        card.append(body);
        return card;
    }

    async function loadGallery() {
        const gallery = document.getElementById('ar-gallery');
        if (!gallery) return;
        const status = gallery.querySelector('[role="status"]');
        try {
            const response = await fetch(gallery.dataset.projectsUrl);
            if (!response.ok) throw new Error('Galerie indisponible');
            const projects = await response.json();
            if (!Array.isArray(projects)) throw new Error('Réponse inattendue');
            const cards = projects.filter(project => project && typeof project === 'object'
                && !Array.isArray(project)).map(project => projectCard(project, gallery.dataset.uploadsUrl));
            if (cards.length) {
                gallery.replaceChildren(...cards);
            } else {
                status.textContent = 'Aucun projet artistique publié pour le moment.';
            }
        } catch {
            status.textContent = 'La galerie est temporairement indisponible. Réessaie plus tard.';
        } finally {
            gallery.setAttribute('aria-busy', 'false');
        }
    }

    function animateHeading() {
        const heading = document.getElementById('typewriter');
        if (!heading || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const text = heading.textContent.trim();
        if (!text) return;
        const chars = Array.from(text);
        const animated = makeNode('span', 'ar-typewriter-text');
        animated.setAttribute('aria-hidden', 'true');
        heading.setAttribute('aria-label', text);
        heading.replaceChildren(animated);
        let index = 0;
        function tick() {
            const char = chars[index++];
            if (char === '\n') {
                animated.append(document.createElement('br'));
            } else {
                animated.append(makeNode('span', char === ' ' ? '' : 'lettre-flash',
                    char === ' ' ? '\u00a0' : char));
            }
            if (index < chars.length) {
                setTimeout(tick, char === '\n' ? 250 : /[.,]/.test(char) ? 140 : 55);
            } else {
                heading.classList.add('done');
            }
        }
        tick();
    }

    document.addEventListener('DOMContentLoaded', () => {
        animateHeading();
        loadGallery();
    });
})();
