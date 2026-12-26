(() => {
  'use strict';

  const geometry = window.ShanhaiGeometry;
  if (!geometry) return;
  const { aspect, cellAt, cellPoint, placeLabelCell, zoneCircle } = geometry;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

  function placeAtPoint(node, point) {
    node.style.left = point.x * 100 + '%';
    node.style.top = point.y * 100 + '%';
  }

  function paintZones(layer, zones) {
    const nodes = document.createDocumentFragment();
    for (const zone of zones) {
      const circle = zoneCircle(zone);
      if (!circle) continue;
      const node = document.createElement('div');
      node.className = 'map-zone';
      node.classList.toggle('map-zone-closed', zone.allow_enter === 0 || zone.allow_enter === false);
      node.classList.toggle('map-zone-disabled', zone.enabled === 0 || zone.enabled === false);
      node.title = zone.name || '';
      placeAtPoint(node, circle);
      node.style.width = circle.radius * 200 + '%';
      node.style.height = circle.radius * circle.tilt / aspect * 200 + '%';
      node.style.opacity = zone.opacity ?? .45;
      node.style.backgroundImage = 'url(' + JSON.stringify(zone.image || 'imgs/zone/danger.png') + ')';
      nodes.appendChild(node);
    }
    layer.replaceChildren(nodes);
  }

  function createCamera(frame, options = {}) {
    const viewport = frame.querySelector('.shanhai-map-viewport');
    const camera = frame.querySelector('.shanhai-camera');
    const artwork = camera.querySelector('.map-bg');
    const zoomOut = frame.querySelector('[data-map-action=out]');
    const zoomIn = frame.querySelector('[data-map-action=in]');
    const overview = frame.querySelector('[data-map-action=overview]');
    const home = options.home;
    const normalZoom = home ? 1 : (options.normalZoom ?? 1.12);
    const maxZoom = options.maxZoom ?? 2.65;
    let width = 0, height = 0, x = 0, y = 0, zoom = normalZoom;
    let worldWidth = 0, worldHeight = 0;
    let wholeMap = false, atHome = false;
    let pendingPaint = 0;

    const minZoom = () => home
      ? Math.max(width / worldWidth, height / worldHeight)
      : Math.min(1, Math.max(1, height - 12) / worldHeight);
    const defaultY = () => Math.min(.47, .205 + height / (2 * width * aspect * normalZoom));
    const boundOffset = (offset, view, scene) => scene < view ? (view - scene) / 2 : clamp(offset, view - scene, 0);
    const project = point => ({ x: x + point.x * worldWidth * zoom, y: y + point.y * worldHeight * zoom });

    function paint() {
      pendingPaint = 0;
      camera.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + zoom + ')';
      zoomIn.disabled = zoom >= maxZoom - .001;
      zoomOut.disabled = zoom <= minZoom() + .001;
      overview.setAttribute('aria-pressed', String(wholeMap));
      if (options.onPaint) options.onPaint(width, height);
    }

    function schedulePaint() {
      if (!pendingPaint) pendingPaint = requestAnimationFrame(paint);
    }

    function setView(nextX, nextY, nextZoom) {
      if (!width || !height) return;
      atHome = false;
      zoom = clamp(nextZoom, minZoom(), maxZoom);
      x = boundOffset(nextX, width, worldWidth * zoom);
      y = boundOffset(nextY, height, worldHeight * zoom);
      schedulePaint();
    }

    function focus(point, nextZoom = zoom) {
      if (!width || !height) return;
      const z = clamp(nextZoom, minZoom(), maxZoom);
      wholeMap = z <= minZoom() + .001;
      setView(width / 2 - point.x * worldWidth * z, height / 2 - point.y * worldHeight * z, z);
    }

    function reset() {
      if (home) {
        wholeMap = false;
        setView(-home.left * worldWidth, -home.top * worldHeight, normalZoom);
      } else {
        focus({ x: .5, y: defaultY() }, normalZoom);
      }
      atHome = true;
    }

    function showFullMap() {
      focus({ x: .5, y: .5 }, minZoom());
    }

    function resize() {
      const nextWidth = viewport.clientWidth;
      const nextHeight = viewport.clientHeight;
      if (!nextWidth || !nextHeight || (nextWidth === width && nextHeight === height)) return;
      const firstLayout = !width;
      const previousCenter = firstLayout ? null : {
        x: (width / 2 - x) / (worldWidth * zoom),
        y: (height / 2 - y) / (worldHeight * zoom),
      };
      width = nextWidth;
      height = nextHeight;
      worldWidth = home ? width / (home.right - home.left) : width;
      worldHeight = home ? height / (home.bottom - home.top) : width * aspect;
      if (home) {
        camera.style.width = worldWidth + 'px';
        camera.style.height = worldHeight + 'px';
      }
      if (wholeMap || (firstLayout && options.startWithOverview)) showFullMap();
      else if (firstLayout || atHome) reset();
      else focus(previousCenter);
      if (options.onResize) options.onResize();
    }

    function zoomAt(nextZoom, anchorX = width / 2, anchorY = height / 2) {
      if (!width || !height) return;
      const resolved = clamp(nextZoom, minZoom(), maxZoom);
      const ratio = resolved / zoom;
      wholeMap = resolved <= minZoom() + .001;
      setView(anchorX - (anchorX - x) * ratio, anchorY - (anchorY - y) * ratio, resolved);
    }

    function pointAt(clientX, clientY) {
      const rect = artwork.getBoundingClientRect();
      return { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height };
    }

    // Claim the pointer once it becomes a pan or pinch so ordinary taps
    // reach the location, treasure or player underneath.
    const pointers = new Map();
    let gesture = null;
    let dragging = false;
    let suppressClick = false;

    function pointerGeometry() {
      const [first, second] = pointers.values();
      if (!second) return { x: first.x, y: first.y, distance: 0 };
      return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2,
        distance: Math.hypot(first.x - second.x, first.y - second.y) };
    }

    function startGesture() {
      const rect = viewport.getBoundingClientRect();
      gesture = { ...pointerGeometry(), left: rect.left, top: rect.top, startX: x, startY: y, zoom };
    }

    function claimGesture() {
      dragging = true;
      suppressClick = true;
      viewport.classList.add('shanhai-dragging');
      for (const id of pointers.keys()) viewport.setPointerCapture(id);
    }

    viewport.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointers.size >= 2) return;
      if (!pointers.size) suppressClick = false;
      if (options.acceptPointer && !options.acceptPointer(event)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      startGesture();
      if (pointers.size === 2) claimGesture();
    });

    viewport.addEventListener('pointermove', event => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const position = pointerGeometry();
      const dx = position.x - gesture.x;
      const dy = position.y - gesture.y;
      if (!dragging && Math.hypot(dx, dy) < 7) return;
      if (!dragging) claimGesture();
      if (gesture.distance > 0) {
        const resolved = clamp(gesture.zoom * position.distance / gesture.distance, minZoom(), maxZoom);
        const ratio = resolved / gesture.zoom;
        wholeMap = resolved <= minZoom() + .001;
        setView(position.x - gesture.left - (gesture.x - gesture.left - gesture.startX) * ratio,
          position.y - gesture.top - (gesture.y - gesture.top - gesture.startY) * ratio, resolved);
      } else {
        setView(gesture.startX + dx, gesture.startY + dy, zoom);
      }
    });

    function endPointer(event) {
      if (!pointers.delete(event.pointerId)) return;
      if (pointers.size) startGesture();
      else {
        const tapped = !dragging && event.type === 'pointerup' && event.pointerType === 'touch';
        gesture = null;
        dragging = false;
        viewport.classList.remove('shanhai-dragging');
        if (tapped && options.onTap?.(event)) suppressClick = true;
      }
    }

    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);
    viewport.addEventListener('lostpointercapture', event => {
      if (event.target === viewport) endPointer(event);
    });
    viewport.addEventListener('click', event => {
      if (!suppressClick || !event.detail) return;
      suppressClick = false;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, true);
    viewport.addEventListener('dragstart', event => event.preventDefault());
    viewport.addEventListener('wheel', event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      zoomAt(zoom * (event.deltaY < 0 ? 1.13 : 1 / 1.13), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });

    overview.addEventListener('click', () => wholeMap ? reset() : showFullMap());
    zoomOut.addEventListener('click', () => zoomAt(zoom / 1.24));
    zoomIn.addEventListener('click', () => zoomAt(zoom * 1.24));
    viewport.addEventListener('keydown', event => {
      if (event.target !== viewport) return;
      switch (event.key) {
        case 'ArrowLeft': setView(x + 48, y, zoom); break;
        case 'ArrowRight': setView(x - 48, y, zoom); break;
        case 'ArrowUp': setView(x, y + 48, zoom); break;
        case 'ArrowDown': setView(x, y - 48, zoom); break;
        case '+':
        case '=': zoomAt(zoom * 1.24); break;
        case '-': zoomAt(zoom / 1.24); break;
        case 'Home': home ? reset() : showFullMap(); break;
        default: return;
      }
      event.preventDefault();
    });
    viewport.addEventListener('focusin', event => {
      const target = event.target;
      if (target === viewport) return;
      const key = target.dataset.siteCell || target.dataset.chestCell;
      const point = target.dataset.mapX ? { x: Number(target.dataset.mapX), y: Number(target.dataset.mapY) } : cellPoint(key);
      if (!point) return;
      const local = project(point);
      if (local.x < 0 || local.x > width || local.y < 0 || local.y > height) focus(point);
    });

    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(viewport);
    else window.addEventListener('resize', resize);
    resize();
    return { resize, reset, focus, zoomAt, project, pointAt, get zoom() { return zoom; } };
  }

  window.ShanhaiMapView = { createCamera, placeAtPoint, paintZones };
  const frame = document.getElementById('shanhaiMap');
  if (!frame) return;
  const viewport = frame.querySelector('.shanhai-map-viewport');
  const sites = frame.querySelector('.shanhai-sites');
  const camera = frame.querySelector('.shanhai-camera');
  const grid = document.getElementById('mapGrid');
  const petLayer = document.getElementById('mapPlayerPets');
  const objects = document.getElementById('mapExtra');
  const zones = document.getElementById('mapZones');
  let siteSignature = '';
  let currentPlaces = new Map();
  let petsByPin = new Map();
  let petLayoutFrame = 0;
  let lastPetView = '';
  const angleOffsets = Array.from({ length: 72 }, (_, index) =>
    Math.ceil(index / 2) * (index % 2 ? -1 : 1) * Math.PI / 36);

  const view = createCamera(frame, {
    // Normalized edges of the red rectangle in 全局布局.jpg.
    home: { left: .2, right: .8, top: .125, bottom: .875 },
    onPaint(width, height) {
      camera.style.setProperty('--map-label-scale', 1 / view.zoom);
      const petView = [width, height, view.zoom].join(':');
      if (petView !== lastPetView) {
        lastPetView = petView;
        schedulePetLayout();
      }
    },
    onTap(event) {
      if (!grid.contains(event.target) || event.target.closest('.player-pin')) return false;
      pickGridCell(event);
      return true;
    },
  });

  function avatarCircle(pin) {
    const avatar = pin.querySelector('.player-pin-avatar');
    const rect = (avatar || pin).getBoundingClientRect();
    const yRatio = avatar ? .5 : pin.classList.contains('pin-below-plaque') ? .625 : .375;
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height * yRatio,
      radius: rect.width * (avatar ? .5 : .44),
    };
  }

  function layoutPets() {
    petLayoutFrame = 0;
    if (!petsByPin.size) return;
    const bounds = petLayer.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const petRadius = petLayer.firstElementChild.offsetWidth / 2;
    const avatars = new Map(Array.from(grid.children, pin => [pin, avatarCircle(pin)]));
    const signs = [...sites.children, ...grid.querySelectorAll('.player-pin-count')]
      .map(node => node.getBoundingClientRect());
    const placed = [];
    const gap = 2;

    for (const [pin, pets] of petsByPin) {
      const center = avatars.get(pin);
      if (!center) continue;
      const orbit = center.radius + petRadius + gap;
      const reach = orbit + petRadius * 1.5 + petRadius + gap;
      const nearbyAvatars = [...avatars.values()].filter(circle => circle !== center &&
        Math.abs(circle.x - center.x) < reach + circle.radius &&
        Math.abs(circle.y - center.y) < reach + circle.radius);
      const nearbySigns = signs.filter(rect => rect.left < center.x + reach && rect.right > center.x - reach &&
        rect.top < center.y + reach && rect.bottom > center.y - reach);
      const clearance = petRadius + gap;
      const distance = (x, y, circle) => Math.hypot(x - circle.x, y - circle.y);
      const isFree = (x, y) =>
        x >= bounds.left + petRadius && x <= bounds.right - petRadius &&
        y >= bounds.top + petRadius && y <= bounds.bottom - petRadius &&
        !nearbyAvatars.some(circle => distance(x, y, circle) < circle.radius + clearance) &&
        !nearbySigns.some(rect => Math.hypot(
          Math.max(rect.left - x, 0, x - rect.right),
          Math.max(rect.top - y, 0, y - rect.bottom)) < clearance) &&
        !placed.some(circle => distance(x, y, circle) < petRadius + clearance);
      const steps = pets.length - 1;
      const minStep = 2 * Math.asin(Math.min(1, (2 * petRadius + gap) / (2 * orbit)));
      const arc = Math.max(Math.PI * .55, steps * minStep);

      for (const [index, icon] of pets.entries()) {
        const preferred = -Math.PI / 2 + (steps ? (index / steps - .5) * arc : 0);
        let point;
        for (const radius of [orbit, orbit + petRadius * 1.5]) {
          for (const offset of angleOffsets) {
            const x = center.x + Math.cos(preferred + offset) * radius;
            const y = center.y + Math.sin(preferred + offset) * radius;
            if (isFree(x, y)) {
              point = { x, y };
              break;
            }
          }
          if (point) break;
        }
        icon.toggleAttribute('data-positioned', Boolean(point));
        if (!point) continue;
        placed.push(point);
        placeAtPoint(icon, { x: (point.x - bounds.left) / bounds.width, y: (point.y - bounds.top) / bounds.height });
      }
    }
  }

  function schedulePetLayout() {
    if (petsByPin.size && !petLayoutFrame) petLayoutFrame = requestAnimationFrame(layoutPets);
  }

  function renderPets(groups) {
    petsByPin = groups;
    const icons = document.createDocumentFragment();
    for (const pets of groups.values()) icons.append(...pets);
    petLayer.replaceChildren(icons);
    schedulePetLayout();
  }

  function renderSites(places) {
    const enabled = places.filter(place => place.enabled && place.name);
    currentPlaces = new Map(enabled.map(place => [String(place.id), place]));
    const signature = JSON.stringify(enabled.map(place => [place.id, place.name, place.cell, place.label_position, place.label_color]));
    if (signature === siteSignature) return;
    siteSignature = signature;
    const labels = document.createDocumentFragment();
    for (const place of enabled) {
      const cell = placeLabelCell(place);
      const point = cellPoint(cell);
      if (!point || !cell) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'shanhai-site';
      const label = document.createElement('span');
      label.textContent = place.name;
      if (/^#[\da-f]{6}$/i.test(place.label_color || '')) label.style.color = place.label_color;
      button.appendChild(label);
      button.title = place.name;
      button.dataset.siteCell = cell;
      button.dataset.siteId = String(place.id);
      button.dataset.mapX = point.x;
      button.dataset.mapY = point.y;
      placeAtPoint(button, point);
      button.addEventListener('click', () => showPlaceInfo(currentPlaces.get(String(place.id)), cell));
      labels.appendChild(button);
    }
    sites.replaceChildren(labels);
  }

  function pickGridCell(event) {
    const point = view.pointAt(event.clientX, event.clientY);
    const key = cellAt(point.x, point.y);
    if (key) onCellClick(key);
  }
  grid.addEventListener('click', pickGridCell);
  objects.addEventListener('click', event => {
    const chest = event.target.closest('[data-chest-cell]');
    if (chest) onCellClick(chest.dataset.chestCell, chest.dataset.chestPlace);
  });
  frame.querySelector('[data-map-action=home]').addEventListener('click', view.reset);

  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let inView = !('IntersectionObserver' in window);
  function syncMotion() {
    frame.classList.toggle('shanhai-moving', inView && !document.hidden && !reducedMotion.matches &&
      GAME_CONFIG.dynamic_map_enabled !== false);
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      syncMotion();
    }).observe(frame);
  }
  if (reducedMotion.addEventListener) reducedMotion.addEventListener('change', syncMotion);
  else reducedMotion.addListener(syncMotion);
  document.addEventListener('visibilitychange', syncMotion);
  window._applyMapBg = syncMotion;
  window.ShanhaiHallMap = {
    renderSites,
    renderPets,
    paintZones: entries => paintZones(zones, entries),
    focusCell(cell, zoom = 1.24) {
      const point = cellPoint(cell);
      if (point) view.focus(point, Math.max(1, zoom));
    },
    revealCell(cell) {
      const point = cellPoint(cell);
      if (!point) return;
      const { x, y } = view.project(point);
      if (x < 18 || x > viewport.clientWidth - 18 ||
          y < viewport.clientHeight * .22 || y > viewport.clientHeight * .82) view.focus(point);
    },
    reset() {
      document.getElementById('mapArrival').replaceChildren();
      renderSites([]);
      renderPets(new Map());
      zones.replaceChildren();
      objects.replaceChildren();
      grid.replaceChildren();
      view.resize();
      view.reset();
    },
  };
  // Keep the map available to pages that were cached before the new API name.
  window.shanhaiMap = window.ShanhaiHallMap;
  syncMotion();
})();
