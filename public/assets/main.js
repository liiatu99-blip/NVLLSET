(() => {
  const root = document.documentElement;
  const nav = document.getElementById('nav');
  const burger = document.getElementById('burger');
  const menu = document.getElementById('navLinks');
  const toggleLang = document.getElementById('langToggle');
  const viewer = document.getElementById('viewer');
  const preview = document.getElementById('case-preview');
  const stage = viewer.querySelector('.viewer-stage');
  const zoom = viewer.querySelector('.viewer-zoom');
  const mobile = matchMedia('(max-width: 860px)');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const translate = (zh, en) => root.dataset.lang === 'zh' ? zh : en;
  const toast = document.getElementById('toast');
  let toastTimer;

  function notify(message) {
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2800);
  }

  // The early head script already selected the language before first paint.
  function labelMenu() {
    const isOpen = nav.classList.contains('open');
    burger.setAttribute('aria-expanded', String(isOpen));
    burger.setAttribute('aria-label', isOpen ? translate('关闭菜单', 'Close menu') : translate('打开菜单', 'Open menu'));
  }

  function setLanguage(lang, changed = false) {
    root.dataset.lang = lang;
    root.lang = translate('zh-CN', 'en');
    const title = document.querySelector('title');
    const desc = document.querySelector('meta[name=description]');
    title.textContent = title.dataset[lang];
    desc.content = desc.dataset[lang];
    document.querySelector('meta[property="og:title"]').content = title.textContent;
    document.querySelector('meta[property="og:description"]').content = desc.content;
    toggleLang.setAttribute('aria-label', translate('Switch to English', '切换至中文'));
    document.querySelectorAll('[data-label-zh]').forEach(el => {
      el.setAttribute('aria-label', translate(el.dataset.labelZh, el.dataset.labelEn));
    });
    labelMenu();

    const url = new URL(location.href);
    if (changed) {
      url.searchParams.set('lang', lang);
      history.replaceState(history.state, '', url);
    }
    // Preserve the language across routes even in private browsers without storage.
    if (url.searchParams.has('lang')) {
      try { localStorage.setItem('nv-lang', lang); } catch {}
      document.querySelectorAll('a[href^="/"]:not([data-view])').forEach(link => {
        const target = new URL(link.href);
        if (target.origin !== location.origin || !target.pathname.endsWith('/')) return;
        if (target.pathname === url.pathname && target.hash) target.search = url.search;
        target.searchParams.set('lang', lang);
        link.href = target.pathname + target.search + target.hash;
      });
    }
  }

  setLanguage(root.dataset.lang);
  toggleLang.addEventListener('click', () => {
    // Keep the current case in view when translated paragraphs reflow.
    const mark = document.elementFromPoint(innerWidth / 2, innerHeight / 3)?.closest('article, section, footer');
    const top = mark?.getBoundingClientRect().top;
    setLanguage(translate('en', 'zh'), true);
    if (mark && scrollY > 0) {
      window.scrollBy({ top: mark.getBoundingClientRect().top - top, behavior: 'instant' });
    }
  });

  function setMenu(open, returnFocus = false) {
    nav.classList.toggle('open', open);
    root.classList.toggle('menu-open', open);
    for (const element of document.querySelectorAll('main, footer, .skip-link')) element.inert = open;
    labelMenu();
    syncCases();
    if (open) {
      menu.scrollTop = 0;
      menu.querySelector('a').focus({ preventScroll: true });
    } else if (returnFocus) {
      burger.focus({ preventScroll: true });
    }
  }
  burger.addEventListener('click', () => setMenu(!nav.classList.contains('open')));
  nav.addEventListener('click', event => {
    if (nav.classList.contains('open') && (event.target === nav || event.target.closest('a'))) setMenu(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.classList.contains('open')) setMenu(false, true);
  });
  mobile.addEventListener('change', () => setMenu(false));
  window.addEventListener('pagehide', () => {
    if (nav.classList.contains('open')) setMenu(false);
    if (viewer.open) viewer.close();
    if (preview?.open) preview.close();
  });

  if (document.body.dataset.page === 'home') {
    const sections = Array.from(document.querySelectorAll('main > section[id]'));
    const links = menu.querySelectorAll('a');
    let previous;
    function highlight() {
      const current = sections.filter(s => s.getBoundingClientRect().top <= innerHeight * .35).pop()?.id;
      if (current === previous) return;
      previous = current;
      for (const link of links) {
        if (link.dataset.section === current) link.setAttribute('aria-current', 'location');
        else link.removeAttribute('aria-current');
      }
    }
    highlight();
    addEventListener('scroll', highlight, { passive: true });
    addEventListener('resize', highlight);
  }

  if ('IntersectionObserver' in window && !reduceMotion.matches) {
    const reveal = new IntersectionObserver(entries => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        target.classList.add('in');
        reveal.unobserve(target);
      }
    });
    document.querySelectorAll('.reveal').forEach(el => reveal.observe(el));
  }

  document.querySelectorAll('[data-copy]').forEach(button => {
    button.addEventListener('click', async () => {
      const value = button.dataset.copy;
      try {
        await navigator.clipboard.writeText(value);
        notify(translate('已复制手机号 ', 'Copied ') + value);
      } catch {
        // A denied or unavailable clipboard must never be reported as success.
        const manual = document.getElementById(button.getAttribute('aria-controls'));
        manual.hidden = false;
        manual.querySelector('input').select();
        notify(translate('请手动复制已选中的手机号', 'Copy the selected number manually'));
      }
    });
  });

  // Previews have no audio. Only play visible cases and respect explicit pauses.
  const cases = Array.from(document.querySelectorAll('.case-video'));
  const visible = new Set();
  const autoAllowed = () => !reduceMotion.matches && !navigator.connection?.saveData;
  function updateButton(video) {
    const button = video.closest('.browser').querySelector('.case-toggle');
    button.classList.toggle('playing', !video.paused);
    const label = video.paused ? translate('播放演示', 'Play demo') : translate('暂停演示', 'Pause demo');
    button.setAttribute('aria-label', label + ' · ' + video.getAttribute('aria-label'));
    button.title = label;
  }
  function syncCase(video) {
    const allowed = video.dataset.playback === 'play' || (autoAllowed() && !video.dataset.playback);
    if (allowed && visible.has(video) && !document.hidden && !viewer.open && !preview?.open && !root.classList.contains('menu-open')) {
      if (video.paused) video.play().catch(() => updateButton(video));
    } else {
      video.pause();
    }
  }
  const syncCases = () => cases.forEach(syncCase);
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      const video = entry.target;
      if (entry.intersectionRatio >= .2) visible.add(video);
      else visible.delete(video);
      syncCase(video);
    }
  }, { threshold: [.2] }) : null;
  for (const video of cases) {
    const button = video.closest('.browser').querySelector('.case-toggle');
    video.controls = false;
    video.muted = true;
    updateButton(video);
    for (const name of ['play', 'pause']) video.addEventListener(name, () => updateButton(video));
    const toggle = () => {
      video.dataset.playback = video.paused ? 'play' : 'pause';
      if (video.paused) visible.add(video);
      syncCase(video);
    };
    button.addEventListener('click', toggle);
    video.addEventListener('click', toggle);
    observer?.observe(video);
  }
  reduceMotion.addEventListener('change', syncCases);
  document.addEventListener('visibilitychange', syncCases);
  toggleLang.addEventListener('click', () => cases.forEach(updateButton));

  // Evidence stays in the current page. Only the current case's images are grouped.
  if (preview) {
    const title = preview.querySelector('h2');
    const frame = preview.querySelector('.preview-frame');
    const image = frame.querySelector('img');
    const error = frame.querySelector('[role="status"]');
    const zoomButton = preview.querySelector('.preview-zoom');
    const pager = preview.querySelector('.preview-pager');
    const count = pager.querySelector('.preview-count');
    let trigger, items, index, openedAt, center;
    const enlarged = () => preview.classList.contains('zoomed');

    function imagePoint(point) {
      const rect = image.getBoundingClientRect();
      return { x: (point.clientX - rect.left) / rect.width, y: (point.clientY - rect.top) / rect.height };
    }
    function rememberCenter() {
      if (!enlarged() || image.hidden) return;
      center = {
        x: (frame.scrollLeft + frame.clientWidth / 2) / image.clientWidth,
        y: (frame.scrollTop + frame.clientHeight / 2) / image.clientHeight
      };
    }
    function placeImage(focus, fingers) {
      const rect = frame.getBoundingClientRect();
      frame.scrollLeft = focus.x * image.clientWidth - (fingers ? fingers.clientX - rect.left : rect.width / 2);
      frame.scrollTop = focus.y * image.clientHeight - (fingers ? fingers.clientY - rect.top : rect.height / 2);
    }
    function scaleImage(scale, focus, fingers) {
      const full = scale > 1;
      frame.style.setProperty('--scale', scale);
      if (full !== enlarged()) {
        preview.classList.toggle('zoomed', full);
        zoomButton.setAttribute('aria-label', full ? translate('还原', 'Zoom out') : translate('放大', 'Zoom in'));
        frame.tabIndex = full ? 0 : -1;
      }
      if (!full) {
        center = null;
        frame.scrollTo(0, 0);
        return;
      }
      // Keep the touched detail in place even as the portrait frame grows taller.
      placeImage(focus, fingers);
      rememberCenter();
    }
    function toggleImageZoom(point) {
      if (enlarged()) return scaleImage(1);
      const { focusX = .5, focusY = .5, focusWidth } = items[index].dataset;
      const scale = Math.min(!point && focusWidth ? 1 / Number(focusWidth) : 2.7, image.naturalWidth / frame.clientWidth);
      scaleImage(scale, point ? imagePoint(point) : { x: Number(focusX), y: Number(focusY) });
    }

    function showImage(next) {
      index = (next + items.length) % items.length;
      const item = items[index];
      scaleImage(1);
      title.textContent = item.getAttribute('aria-label');
      pager.hidden = items.length < 2;
      count.textContent = (index + 1) + ' / ' + items.length;
      error.hidden = true;
      image.hidden = true;
      zoomButton.disabled = true;
      image.alt = title.textContent;
      preview.style.setProperty('--ratio', item.dataset.ratio);
      image.src = item.dataset.caseImage;
    }
    image.addEventListener('load', () => {
      preview.style.setProperty('--ratio', image.naturalWidth / image.naturalHeight);
      image.hidden = false;
      zoomButton.disabled = false;
    });
    image.addEventListener('error', () => { error.hidden = false; });

    document.querySelectorAll('[data-case-image]').forEach(button => {
      button.addEventListener('click', () => {
        trigger = button;
        openedAt = { width: innerWidth, top: scrollY };
        const group = button.closest('.case-evidence, .gallery');
        items = group ? Array.from(group.querySelectorAll('[data-case-image]')) : [button];
        showImage(items.indexOf(button));
        preview.showModal();
        root.classList.add('viewer-open');
        syncCases();
      });
    });
    // Reflow can move the original case when the device turns.
    function restoreCase() {
      if (innerWidth === openedAt.width) window.scrollTo({ top: openedAt.top, behavior: 'instant' });
      else trigger.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    frame.addEventListener('scroll', rememberCenter, { passive: true });
    window.addEventListener('resize', () => {
      if (!preview.open) return;
      restoreCase();
      if (center) placeImage(center);
    });
    zoomButton.addEventListener('click', () => toggleImageZoom());
    // Touch uses native two-axis scrolling. On desktop, drag the enlarged image.
    let pan, dragged;
    image.addEventListener('pointerdown', event => {
      dragged = false;
      if (!enlarged() || event.pointerType !== 'mouse' || event.button !== 0) return;
      pan = { x: event.clientX, y: event.clientY, left: frame.scrollLeft, top: frame.scrollTop };
      image.setPointerCapture(event.pointerId);
    });
    image.addEventListener('pointermove', event => {
      if (!pan) return;
      const dx = event.clientX - pan.x, dy = event.clientY - pan.y;
      if (!dragged && Math.hypot(dx, dy) < 4) return;
      dragged = true;
      frame.scrollLeft = pan.left - dx;
      frame.scrollTop = pan.top - dy;
    });
    image.addEventListener('lostpointercapture', () => { pan = null; });
    image.addEventListener('click', event => {
      if (!dragged) toggleImageZoom(event);
    });
    pager.querySelectorAll('[data-step]').forEach(button => {
      button.addEventListener('click', () => showImage(index + Number(button.dataset.step)));
    });
    preview.addEventListener('keydown', event => {
      if (items.length < 2 || (enlarged() && event.target === frame)) return;
      if (event.key === 'ArrowLeft') showImage(index - 1);
      if (event.key === 'ArrowRight') showImage(index + 1);
    });

    // Pinch inside the glass without magnifying the page or its controls.
    let touch, pinch;
    function fingers([a, b]) {
      return {
        clientX: (a.clientX + b.clientX) / 2,
        clientY: (a.clientY + b.clientY) / 2,
        distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      };
    }
    frame.addEventListener('touchstart', event => {
      touch = !enlarged() && items.length > 1 && event.touches.length === 1 ? event.touches[0] : null;
      if (event.touches.length !== 2 || image.hidden) return;
      const start = fingers(event.touches);
      pinch = {
        focus: imagePoint(start),
        scale: image.clientWidth / frame.clientWidth,
        distance: Math.max(1, start.distance),
        limit: Math.max(2.7, image.naturalWidth / frame.clientWidth)
      };
    }, { passive: true });
    frame.addEventListener('touchmove', event => {
      if (!pinch || event.touches.length !== 2) return;
      if (event.cancelable) event.preventDefault();
      const now = fingers(event.touches);
      const scale = Math.min(pinch.limit, pinch.scale * now.distance / pinch.distance);
      scaleImage(Math.max(1, scale), pinch.focus, now);
    }, { passive: false });
    frame.addEventListener('touchcancel', () => { touch = pinch = null; });
    frame.addEventListener('touchend', event => {
      pinch = null;
      if (!touch) return;
      const dx = event.changedTouches[0].clientX - touch.clientX;
      const dy = event.changedTouches[0].clientY - touch.clientY;
      touch = null;
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (event.cancelable) event.preventDefault();
        showImage(index + (dx < 0 ? 1 : -1));
      }
    });
    preview.querySelector('.preview-close').addEventListener('click', () => preview.close());
    preview.addEventListener('click', event => {
      if (event.target !== preview) return;
      const box = preview.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) preview.close();
    });
    preview.addEventListener('close', () => {
      image.removeAttribute('src');
      root.classList.remove('viewer-open');
      trigger?.focus({ preventScroll: true });
      restoreCase();
      syncCases();
    });
  }

  // Video and the contact QR code still use the fullscreen viewer.
  let opener;
  let sourceVideo;
  function setZoom(fullSize) {
    stage.classList.toggle('zoomed', fullSize);
    zoom.setAttribute('aria-pressed', String(fullSize));
    zoom.textContent = fullSize ? translate('适应屏幕', 'Fit to screen') : translate('放大', 'Zoom in');
    stage.scrollTo(0, 0);
  }
  zoom.addEventListener('click', () => setZoom(!stage.classList.contains('zoomed')));
  if (viewer.showModal) document.querySelectorAll('a[data-view]').forEach(link => {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      event.preventDefault();
      opener = link;
      sourceVideo = link.closest('.browser')?.querySelector('video');
      const name = link.getAttribute('aria-label') || link.innerText;
      document.getElementById('viewerTitle').textContent = name;
      const isImage = link.dataset.view === 'image';
      const media = document.createElement(isImage ? 'img' : 'video');
      zoom.hidden = true;
      setZoom(false);
      if (isImage) {
        media.alt = name;
        media.addEventListener('load', () => {
          if (media.isConnected) zoom.hidden = media.clientWidth >= media.naturalWidth;
        }, { once: true });
      } else {
        media.controls = true;
        media.playsInline = true;
        media.muted = Boolean(sourceVideo);
        media.setAttribute('aria-label', name);
        if (sourceVideo) media.poster = sourceVideo.poster;
      }
      media.src = link.href;
      stage.replaceChildren(media);
      viewer.showModal();
      root.classList.add('viewer-open');
      syncCases();
      if (!isImage) {
        if (sourceVideo) media.currentTime = sourceVideo.currentTime;
        media.play().catch(() => { /* Native controls are available if playback needs a tap. */ });
      }
    });
  });
  viewer.addEventListener('click', event => {
    if (event.target === stage || event.target === viewer) viewer.close();
  });
  viewer.addEventListener('close', () => {
    const video = stage.querySelector('video');
    if (video) {
      video.pause();
      if (sourceVideo && video.readyState) sourceVideo.currentTime = video.currentTime;
      video.removeAttribute('src');
      video.load();
    }
    stage.replaceChildren();
    root.classList.remove('viewer-open');
    opener?.focus({ preventScroll: true });
    syncCases();
  });
})();

/* hero mark parallax */
(function () {
  var mark = document.querySelector('.hero-mark svg');
  if (!mark || matchMedia('(prefers-reduced-motion: reduce)').matches || matchMedia('(hover: none)').matches) return;
  var hero = document.querySelector('.hero');
  hero.addEventListener('mousemove', function (e) {
    var x = (e.clientX / innerWidth - .5) * -26, y = (e.clientY / innerHeight - .5) * -18;
    mark.style.setProperty('--px', x + 'px'); mark.style.setProperty('--py', y + 'px');
  });
})();
