(() => {
  'use strict';

  const root = document.getElementById('adminWorldMap');
  if (!root) return;
  const geo = window.ShanhaiGeometry;
  const mapView = window.ShanhaiMapView;
  if (!geo || !mapView) return;
  const { placeAtPoint, paintZones, createCamera } = mapView;
  const viewport = root.querySelector('.shanhai-map-viewport');
  const camera = root.querySelector('.shanhai-camera');
  const sites = root.querySelector('.admin-map-sites');
  const pins = root.querySelector('.admin-map-players');
  const zoneLayer = root.querySelector('.admin-map-zones');
  const zoneHandles = root.querySelector('.admin-map-zone-handles');
  const canvas = root.querySelector('canvas');
  const dropTile = root.querySelector('.admin-map-drop');
  const ghost = root.querySelector('.admin-map-ghost');
  const tools = root.querySelector('.admin-map-area-tools');
  const selection = root.querySelector('.admin-map-selection');
  const status = root.querySelector('[role=status]');
  const areaSelect = root.querySelector('#adminMapArea');
  const memberSelect = root.querySelector('#adminMapMembers');
  const selectionText = root.querySelector('.admin-map-selected');
  const restoreLabel = root.querySelector('[data-editor=restore-label]');
  const save = root.querySelector('[data-editor=save]');
  const undo = root.querySelector('[data-editor=undo]');
  const gridMode = root.querySelector('[data-mode=grid]');
  const pointsMode = root.querySelector('[data-mode=points]');

  let places = [];
  let people = [];
  let zones = [];
  let serverTime = 0;
  let onlineWindow = 30;
  let owners = new Map();
  let groups = new Map();
  let mode = 'points';
  let areaId = '';
  let selectedPlace = '';
  let selectedPlayer = '';
  let selectedZone = '';
  let selectedCell = '';
  let tiles = new Set();
  let drag = null;
  let suppressClick = false;
  let dirty = false;
  let busy = false;
  let supported = false;
  let loading = false;
  let loadRevision = 0;
  let canvasFrame = 0;

  const isOpen = place => place.enabled === 1 || place.enabled === true;
  const placeById = id => places.find(place => String(place.id) === id);
  const playerById = id => people.find(player => player.id === id);
  const actionReady = () => supported && !busy && !loading;
  const canDrag = node => node && ['player', 'label', 'zone'].includes(node.dataset.dragKind);
  const pointHint = '拖动地点牌、玩家头像或雷区圆心定位（触屏长按地点牌后拖动）';
  const notify = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  };

  const view = createCamera(root, {
    startWithOverview: true,
    maxZoom: 6,
    acceptPointer: event => !drag && !(actionReady() &&
      canDrag(event.target.closest('[data-drag-kind]'))),
    onTap: useMapPoint,
    onPaint() { camera.style.setProperty('--map-label-scale', 1 / view.zoom); },
  });

  function updateControls() {
    root.dataset.mode = mode;
    pointsMode.setAttribute('aria-pressed', String(mode === 'points'));
    gridMode.setAttribute('aria-pressed', String(mode === 'grid'));
    gridMode.disabled = busy || loading || !places.some(isOpen);
    pointsMode.disabled = busy || loading;
    tools.hidden = mode !== 'grid';
    canvas.hidden = mode !== 'grid';
    areaSelect.disabled = busy || loading;
    save.disabled = !actionReady() || !dirty;
    undo.disabled = !actionReady() || !dirty;
    root.querySelector('[data-editor=refresh]').disabled = busy || loading;
    renderSelection();
  }

  function renderSelection() {
    const place = placeById(selectedPlace);
    const player = playerById(selectedPlayer);
    const zone = zones.find(entry => String(entry.id) === selectedZone);
    selection.hidden = mode !== 'points' || !(place || player || zone);
    memberSelect.hidden = true;
    restoreLabel.hidden = true;
    if (selection.hidden) return;
    selectionText.textContent = player ? player.name || player.id : place ? place.name || place.id : zone.name || zone.id;
    if (player) {
      const members = groups.get(selectedCell) || [];
      if (members.length > 1) {
        memberSelect.replaceChildren(...members.map(p => new Option(p.name || p.id, p.id)));
        memberSelect.value = player.id;
        memberSelect.hidden = false;
      }
    } else if (place) {
      restoreLabel.hidden = !geo.labelPosition(place.label_position);
      restoreLabel.disabled = !actionReady();
    }
  }

  function renderZoneHandles() {
    const handles = document.createDocumentFragment();
    for (const zone of zones) {
      const circle = geo.zoneCircle(zone);
      if (!circle) continue;
      const cell = geo.cellAt(circle.x, circle.y);
      const handle = document.createElement('button');
      handle.type = 'button';
      handle.className = 'admin-map-zone-handle';
      handle.classList.toggle('is-selected', String(zone.id) === selectedZone);
      handle.dataset.dragKind = 'zone';
      handle.dataset.zoneId = zone.id;
      handle.dataset.cell = cell;
      handle.dataset.mapX = circle.x;
      handle.dataset.mapY = circle.y;
      handle.title = (zone.name || '雷区') + ' · 拖动圆心调整位置';
      handle.setAttribute('aria-label', handle.title);
      handle.tabIndex = mode === 'points' ? 0 : -1;
      handle.innerHTML = '<span aria-hidden="true"></span>';
      placeAtPoint(handle, circle);
      handles.appendChild(handle);
    }
    zoneHandles.replaceChildren(handles);
  }

  const avatarQueue = [];
  let inFlight = 0;
  function drainAvatars() {
    while (inFlight < 3 && avatarQueue.length) {
      const node = avatarQueue.shift();
      if (!node.isConnected) continue;
      inFlight++;
      _loadPlayerAvatar(node.dataset.avatarId, node, true).finally(() => {
        inFlight--;
        drainAvatars();
      });
    }
  }
  const avatarObserver = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      avatarObserver.unobserve(entry.target);
      avatarQueue.push(entry.target);
    }
    drainAvatars();
  }, { root: viewport }) : null;

  function renderPoints() {
    const names = document.createDocumentFragment();
    for (const place of places) {
      const cell = geo.placeLabelCell(place);
      const position = geo.labelPosition(place.label_position);
      const point = geo.cellPoint(cell);
      if (!point) continue;
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'admin-map-site';
      node.classList.toggle('custom-position', Boolean(position));
      node.classList.toggle('is-closed', !isOpen(place));
      node.classList.toggle('is-selected', selectedPlace === String(place.id));
      node.dataset.dragKind = 'label';
      node.dataset.placeId = place.id;
      node.dataset.cell = cell;
      node.dataset.mapX = point.x;
      node.dataset.mapY = point.y;
      node.title = place.name || place.id;
      node.textContent = node.title;
      if (/^#[\da-f]{6}$/i.test(place.label_color || '')) node.style.color = place.label_color;
      node.tabIndex = mode === 'points' ? 0 : -1;
      placeAtPoint(node, point);
      names.appendChild(node);
    }
    sites.replaceChildren(names);

    groups = new Map();
    const unique = new Map();
    for (const player of people) {
      const place = placeById(String(player.place_id));
      const cell = geo.parseCell(player.current_cell)?.position ||
        (place && geo.resolveCell(place.cell, player.current_cell));
      if (!cell) continue;
      const key = player.uid || player.id;
      const previous = unique.get(key);
      if (previous && Number(previous.updated_at || 0) >= Number(player.updated_at || 0)) continue;
      unique.set(key, { ...player, cell });
    }
    for (const player of unique.values()) {
      if (!groups.has(player.cell)) groups.set(player.cell, []);
      groups.get(player.cell).push(player);
    }
    const players = document.createDocumentFragment();
    avatarObserver?.disconnect();
    for (const [cell, members] of groups) {
      const player = members.find(p => p.id === selectedPlayer) || members[0];
      const point = geo.cellPoint(cell);
      const node = document.createElement('button');
      node.type = 'button';
      node.className = 'admin-map-player';
      node.classList.toggle('is-selected', selectedPlayer === player.id);
      node.classList.toggle('is-online', serverTime - Number(player.last_seen || 0) <= onlineWindow);
      node.dataset.dragKind = 'player';
      node.dataset.playerId = player.id;
      node.dataset.cell = cell;
      node.dataset.mapX = point.x;
      node.dataset.mapY = point.y;
      node.title = (player.name || player.id) + ' · ' + cell + (members.length > 1 ? ' · 同格 ' + members.length + ' 人' : '');
      node.setAttribute('aria-label', node.title);
      node.tabIndex = mode === 'points' ? 0 : -1;
      placeAtPoint(node, point);
      const avatar = document.createElement('span');
      avatar.className = 'admin-map-avatar';
      avatar.dataset.avatarId = player.id;
      avatar.textContent = (player.name || player.id).slice(0, 1);
      node.appendChild(avatar);
      if (members.length > 1) {
        const count = document.createElement('span');
        count.className = 'admin-map-stack';
        count.textContent = '+' + (members.length - 1);
        node.appendChild(count);
      }
      players.appendChild(node);
    }
    pins.replaceChildren(players);
    for (const avatar of pins.querySelectorAll('.admin-map-avatar')) {
      if (avatarObserver) avatarObserver.observe(avatar);
      else avatarQueue.push(avatar);
    }
    drainAvatars();
    renderSelection();
  }

  function markOwners() {
    owners = new Map();
    for (const place of places.filter(isOpen)) {
      for (const cell of geo.coverage(place.cell)) {
        if (!owners.has(cell)) owners.set(cell, place);
      }
    }
  }

  function paintGrid() {
    canvasFrame = 0;
    if (mode !== 'grid') return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const end = geo.imagePoint(geo.columnCount, geo.rowCount);
    const start = geo.imagePoint(0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#16141145';
    ctx.fillRect(start.x * w, start.y * h, (end.x - start.x) * w, (end.y - start.y) * h);
    const fillCells = (cells, color) => {
      ctx.fillStyle = color;
      for (const cell of cells) {
        const box = geo.cellBox(cell);
        ctx.fillRect(box.x * w, box.y * h, box.width * w, box.height * h);
      }
    };
    fillCells([...owners].filter(([, place]) => String(place.id) !== areaId).map(([key]) => key), '#8e9eaf60');
    fillCells(tiles, '#f3b85a79');
    for (const fine of [true, false]) {
      const step = fine ? 1 : geo.subdivisions;
      ctx.beginPath();
      ctx.lineWidth = fine ? 1 : 1.5;
      ctx.strokeStyle = fine ? '#fff0cc48' : '#ffdc98ac';
      for (let column = 0; column <= geo.fineColumns; column += step) {
        const x = geo.imagePoint(column / geo.subdivisions, 0).x * w;
        ctx.moveTo(x, start.y * h);
        ctx.lineTo(x, end.y * h);
      }
      for (let row = 0; row <= geo.fineRows; row += step) {
        const y = geo.imagePoint(0, row / geo.subdivisions).y * h;
        ctx.moveTo(start.x * w, y);
        ctx.lineTo(end.x * w, y);
      }
      ctx.stroke();
    }
  }

  function queueGridPaint() {
    if (!canvasFrame) canvasFrame = requestAnimationFrame(paintGrid);
  }

  function resetTiles(id, focus) {
    areaId = id;
    areaSelect.value = id;
    const area = placeById(areaId);
    tiles = geo.coverage(area?.cell);
    dirty = false;
    if (focus) {
      const center = geo.cellPoint(geo.placeAnchor(area?.cell));
      if (center) view.focus(center, Math.max(2.8, view.zoom));
    }
    notify(!supported ? '更新云函数后可编辑格子' :
      (area ? tiles.size + ' 小格 · 点地图增减格子' : '选择地区后划分范围'));
    updateControls();
    queueGridPaint();
  }

  function selectPoint(node) {
    if (node.dataset.dragKind === 'player') {
      selectedPlace = '';
      selectedZone = '';
      selectedPlayer = node.dataset.playerId;
      selectedCell = node.dataset.cell;
      notify('拖动头像，或点目标格传送');
    } else if (node.dataset.dragKind === 'zone') {
      selectedPlace = selectedPlayer = '';
      selectedZone = node.dataset.zoneId;
      selectedCell = node.dataset.cell;
      notify('拖动雷区圆心到目标格即可调整位置');
    } else {
      selectedPlayer = '';
      selectedZone = '';
      selectedPlace = node.dataset.placeId;
      selectedCell = node.dataset.cell;
      notify('拖动地点牌到目标小格即可调整位置');
    }
    for (const label of sites.children) label.classList.toggle('is-selected', label.dataset.placeId === selectedPlace);
    for (const pin of pins.children) pin.classList.toggle('is-selected', pin.dataset.playerId === selectedPlayer);
    for (const handle of zoneHandles.querySelectorAll('.admin-map-zone-handle')) {
      handle.classList.toggle('is-selected', handle.dataset.zoneId === selectedZone);
    }
    renderSelection();
  }

  function clearSelection() {
    selectedPlayer = selectedPlace = selectedZone = selectedCell = '';
    for (const node of root.querySelectorAll('.is-selected')) node.classList.remove('is-selected');
    renderSelection();
    notify(pointHint);
  }

  function positionSaveError(response, kind) {
    const detail = String(response?.error || '');
    if (response?.httpStatus === 404 || /^not found$/i.test(detail) ||
        (kind === '地点' && /自定义(?:位置|地区)|^未开启$/.test(detail))) {
      return '当前云函数版本不支持' + kind + '拖动，请部署新版 hundun-api.zip 后重试';
    }
    return detail || kind + '位置未保存，请刷新地图后重试';
  }

  async function updatePlace(place, fields, previousCells, positionCell) {
    const session = loadRevision;
    busy = true;
    updateControls();
    try {
      const body = { id: place.id, fields, previous_cells: previousCells, position_cell: positionCell };
      if (positionCell) body.previous_anchor = geo.placeLabelCell(place);
      const res = await api('/api/admin/updatePlace', { method: 'POST', body: JSON.stringify(body) });
      if (session !== loadRevision) return false;
      if (!res.ok || (positionCell && geo.placeLabelCell({ ...place, ...res }) !== positionCell)) {
        const message = positionCell ? positionSaveError(res, '地点') : res.error || '保存失败';
        notify(message, true);
        toast(message, 'err');
        return false;
      }
      Object.assign(place, fields);
      if ('label_position' in res) place.label_position = res.label_position;
      if (Array.isArray(res.cell)) {
        place.cell = res.cell;
        markOwners();
      }
      renderPoints();
      return true;
    } finally {
      busy = false;
      updateControls();
    }
  }

  async function transfer(player, key) {
    const place = owners.get(key);
    const cell = geo.parseCell(key)?.position;
    if (!cell) return;
    const placeId = place?.id || '';
    if (String(player.place_id || '') === String(placeId) &&
        geo.parseCell(player.current_cell)?.position === cell) {
      notify('玩家已在这里');
      return;
    }
    const insideBlockedZone = zones.some(z => (z.allow_enter === 0 || z.allow_enter === false) && geo.inZone(z, cell));
    const dangerNote = insideBlockedZone ? '\n目标在禁入危险圈内，仍按后台强制传送处理。' : '';
    const session = loadRevision;
    busy = true;
    updateControls();
    try {
      const destination = place?.name || ('未命名地区 ' + cell);
      if (!await uiConfirm('将「' + (player.name || player.id) + '」移到「' + destination + '」 ' + cell + '？' + dangerNote, '移动玩家')) return;
      if (session !== loadRevision) return;
      const body = { player_id: player.id, place_id: placeId, cell };
      const res = await api('/api/admin/transferPlayer', { method: 'POST', body: JSON.stringify(body) });
      if (session !== loadRevision) return;
      if (!res.ok || res.cell !== cell) {
        const message = res.error || '服务器返回的坐标不同，请刷新地图';
        notify(message, true);
        toast(message, 'err');
        return;
      }
      const patch = { place_id: res.place_id || '', current_cell: res.cell };
      Object.assign(player, patch);
      const local = ALL_PLAYERS.find(p => String(p.id) === player.id);
      if (local) Object.assign(local, patch);
      selectedCell = cell;
      renderPoints();
      notify('已移动到「' + destination + '」 ' + cell);
      toast('玩家位置已保存');
    } finally {
      busy = false;
      updateControls();
    }
  }

  async function repositionZone(zone, cell) {
    if (!zone || !cell) return;
    const circle = geo.zoneCircle(zone);
    const previousCell = circle && geo.cellAt(circle.x, circle.y);
    const session = loadRevision;
    busy = true;
    updateControls();
    try {
      const result = await api('/api/admin/zonePosition', {
        method: 'POST',
        body: JSON.stringify({ id: zone.id, cell, previous_cell: previousCell }),
      });
      if (session !== loadRevision) return;
      if (!result?.ok || !result.geo || result.cell !== cell) {
        const message = positionSaveError(result, '雷区');
        notify(message, true);
        toast(message, 'err');
        return;
      }
      Object.assign(zone, {
        corners: result.corners,
        cx: result.geo.cx,
        cy: result.geo.cy,
        r: result.geo.r,
        zw: result.geo.w,
        zh: result.geo.h,
        tilt: result.geo.tilt,
        map_grid_version: geo.gridVersion,
      });
      selectedCell = cell;
      paintZones(zoneLayer, zones);
      renderZoneHandles();
      renderSelection();
      notify('「' + (zone.name || '雷区') + '」已移动到 ' + cell);
      toast('雷区位置已保存');
    } finally {
      busy = false;
      updateControls();
    }
  }

  function clientCell(event) {
    const point = view.pointAt(event.clientX, event.clientY);
    return geo.cellAt(point.x, point.y);
  }

  function showDrop(key, allowed = owners.has(key)) {
    const box = geo.cellBox(key);
    dropTile.hidden = !box;
    if (!box) return;
    placeAtPoint(dropTile, box);
    dropTile.style.width = box.width * 100 + '%';
    dropTile.style.height = box.height * 100 + '%';
    dropTile.classList.toggle('can-drop', allowed);
  }

  function moveDrag(active, event) {
    const rect = viewport.getBoundingClientRect();
    ghost.style.left = event.clientX - rect.left - active.offsetX + 'px';
    ghost.style.top = event.clientY - rect.top - active.offsetY + 'px';
    const cell = clientCell(event);
    if (cell === active.target) return;
    active.target = cell;
    if (active.kind === 'player') {
      showDrop(cell);
      return;
    }
    if (active.kind === 'zone') {
      showDrop(cell, Boolean(cell));
      return;
    }
    const place = placeById(active.node.dataset.placeId);
    const plan = place && geo.planPlacePosition(place, cell);
    const current = plan?.moved && geo.coverage(place.cell);
    const conflict = current && isOpen(place) && plan.cells.some(key => {
      const owner = owners.get(key);
      return owner && String(owner.id) !== String(place.id) && !current.has(key);
    });
    showDrop(cell, Boolean(plan && !conflict));
  }

  function startDrag(active, event) {
    if (drag !== active || !active.node.isConnected || !actionReady()) return;
    try { viewport.setPointerCapture(active.id); } catch {}
    active.armed = true;
    active.node.classList.add('is-drag-source');
    ghost.classList.toggle('is-avatar', active.kind === 'player' || active.kind === 'zone');
    const ghostContent = active.kind === 'player' || active.kind === 'zone'
      ? active.node.firstElementChild?.cloneNode(true)
      : document.createTextNode(active.node.textContent);
    if (ghostContent) ghost.replaceChildren(ghostContent);
    ghost.hidden = false;
    moveDrag(active, event);
  }

  viewport.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.isPrimary === false || drag) return;
    suppressClick = false;
    if (!actionReady() || dirty) return;
    const node = event.target.closest('[data-drag-kind]');
    if (!canDrag(node)) return;
    const rect = node.getBoundingClientRect();
    const active = {
      id: event.pointerId, node, kind: node.dataset.dragKind,
      x: event.clientX, y: event.clientY,
      offsetX: event.clientX - rect.left - rect.width / 2,
      offsetY: event.clientY - rect.top - rect.height / 2,
      moved: false, armed: false, timer: 0, target: null,
    };
    drag = active;
    if (active.kind === 'label' && event.pointerType === 'touch') {
      active.timer = setTimeout(() => startDrag(active, event), 380);
    }
  });

  // Continue tracking after pointer capture changes or the cursor leaves the map.
  window.addEventListener('pointermove', event => {
    const active = drag;
    if (!active || active.id !== event.pointerId) return;
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) {
      finishDrag(event, true);
      return;
    }
    const motion = Math.hypot(event.clientX - active.x, event.clientY - active.y);
    if (!active.armed && motion >= 8) {
      if (active.kind === 'label' && event.pointerType === 'touch') {
        suppressClick = true;
        finishDrag(event, true);
        return;
      }
      startDrag(active, event);
    }
    if (active.armed) {
      active.moved ||= motion >= 4;
      moveDrag(active, event);
    }
  });

  async function finishDrag(event, cancelled) {
    if (!drag || drag.id !== event.pointerId) return;
    const active = drag;
    drag = null;
    clearTimeout(active.timer);
    ghost.hidden = true;
    dropTile.hidden = true;
    active.node.classList.remove('is-drag-source');
    if (cancelled) return;
    if (!active.moved) {
      if (event.pointerType === 'touch') {
        suppressClick = true;
        selectPoint(active.node);
      }
      return;
    }
    suppressClick = true;
    const rect = viewport.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
    const target = clientCell(event);
    selectPoint(active.node);
    if (active.kind === 'player') {
      const player = playerById(active.node.dataset.playerId);
      if (player) await transfer(player, target);
      return;
    }
    if (active.kind === 'zone') {
      const zone = zones.find(entry => String(entry.id) === active.node.dataset.zoneId);
      if (zone) await repositionZone(zone, target);
      return;
    }
    const place = placeById(active.node.dataset.placeId);
    if (!place || !target) return;
    if (target === geo.placeLabelCell(place)) return;
    const plan = geo.planPlacePosition(place, target);
    if (!plan) {
      notify('移动后有格子超出地图', true);
      return;
    }
    if (await updatePlace(place, {}, place.cell, target)) {
      notify('「' + place.name + '」已保存到 ' + target + (plan.moved ? '，共 ' + plan.cells.length + ' 小格' : ''));
      toast(plan.moved ? '地区位置已保存' : '地点牌落点已保存');
    }
  }

  window.addEventListener('pointerup', event => finishDrag(event, false));
  window.addEventListener('pointercancel', event => finishDrag(event, true));
  window.addEventListener('blur', () => { if (drag) finishDrag({ pointerId: drag.id }, true); });
  viewport.addEventListener('contextmenu', event => {
    if (canDrag(event.target.closest('[data-drag-kind]'))) event.preventDefault();
  });
  viewport.addEventListener('click', event => {
    if (suppressClick && event.detail) {
      suppressClick = false;
      return;
    }
    const node = event.target.closest('[data-drag-kind]');
    if (actionReady() && node) {
      selectPoint(node);
      return;
    }
    useMapPoint(event);
  });
  function useMapPoint(event) {
    if (!actionReady()) return false;
    const cell = clientCell(event);
    if (!cell) return false;
    if (mode === 'points') {
      const player = playerById(selectedPlayer);
      if (!player) return false;
      transfer(player, cell);
      return true;
    }
    if (!areaId) return false;
    const owner = owners.get(cell);
    if (owner && String(owner.id) !== areaId && !geo.containsCell(placeById(areaId)?.cell, cell)) {
      notify(cell + ' 已属于「' + owner.name + '」', true);
      return true;
    }
    if (tiles.has(cell)) tiles.delete(cell);
    else tiles.add(cell);
    dirty = true;
    notify(cell + ' · 已选 ' + tiles.size + ' 格');
    updateControls();
    queueGridPaint();
    return true;
  }

  async function discardChanges() {
    return !dirty || await uiConfirm('放弃还没保存的格子改动？');
  }

  gridMode.addEventListener('click', () => {
    if (mode === 'grid' || busy || loading) return;
    mode = 'grid';
    resetTiles(areaId || areaSelect.value, true);
    renderPoints();
  });
  pointsMode.addEventListener('click', async () => {
    if (mode === 'points' || !await discardChanges()) return;
    mode = 'points';
    dirty = false;
    clearSelection();
    updateControls();
    renderPoints();
  });
  areaSelect.addEventListener('change', async () => {
    const next = areaSelect.value;
    if (await discardChanges()) resetTiles(next, true);
    else areaSelect.value = areaId;
  });
  memberSelect.addEventListener('change', () => {
    selectedPlayer = memberSelect.value;
    renderPoints();
    memberSelect.focus();
  });
  restoreLabel.addEventListener('click', async () => {
    const place = placeById(selectedPlace);
    if (place && await updatePlace(place, { label_position: null })) notify('名称已恢复到地区中心附近');
  });
  root.querySelector('[data-editor=clear]').addEventListener('click', clearSelection);
  root.querySelector('[data-editor=center]').addEventListener('click', () => {
    const point = geo.cellPoint(geo.placeAnchor(placeById(areaId)?.cell));
    if (point) view.focus(point, Math.max(2.8, view.zoom));
  });
  root.querySelector('[data-editor=refresh]').addEventListener('click', async () => {
    if (!await discardChanges()) return;
    dirty = false;
    await loadPlaces();
  });
  undo.addEventListener('click', () => resetTiles(areaId, false));
  save.addEventListener('click', async () => {
    const place = placeById(areaId);
    if (!place || !dirty) return;
    if (!tiles.size) {
      notify('请为地区至少保留一个格子', true);
      return;
    }
    const cells = geo.compactCoverage(tiles, place.cell);
    if (!await updatePlace(place, { cell: cells }, place.cell)) return;
    markOwners();
    resetTiles(areaId, false);
    notify('「' + place.name + '」已保存 ' + tiles.size + ' 小格');
    toast('地区范围已保存');
  });

  window.shanhaiAdminMap = {
    get editing() { return Boolean(drag || busy || dirty || loading); },
    async editArea(id) {
      const place = placeById(String(id));
      if (!place || !isOpen(place) || !actionReady()) return false;
      if (dirty && String(areaId) !== String(id) && !await discardChanges()) return false;
      mode = 'grid';
      resetTiles(String(id), true);
      renderPoints();
      root.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return true;
    },
    reset() {
      loadRevision++;
      loading = busy = dirty = supported = false;
      mode = 'points';
      clearTimeout(drag?.timer);
      drag = null;
      ghost.hidden = dropTile.hidden = true;
      selectedPlace = selectedPlayer = selectedZone = selectedCell = areaId = '';
      places = people = zones = [];
      owners.clear();
      areaSelect.replaceChildren();
      renderPoints();
      paintZones(zoneLayer, []);
      zoneHandles.replaceChildren();
      updateControls();
      notify('加载地图数据…');
    },
    async load(nextPlaces, version) {
      if (drag || busy || dirty) return;
      const revision = ++loadRevision;
      loading = true;
      supported = Number(version) >= geo.gridVersion;
      places = nextPlaces;
      markOwners();
      const open = places.filter(isOpen);
      areaSelect.replaceChildren(...open.map(p => new Option(p.name || p.id, String(p.id))));
      areaId = open.some(p => String(p.id) === areaId) ? areaId : areaSelect.value;
      areaSelect.value = areaId;
      if (!areaId) mode = 'points';
      updateControls();
      view.resize();
      const [pinsResult, zonesResult] = await Promise.all([
        Number(version) >= 2 ? api('/api/admin/mapPlayers') : null,
        api('/api/admin/zoneList'),
      ]);
      if (revision !== loadRevision) return;
      loading = false;
      if (pinsResult?.ok) {
        people = pinsResult.players || [];
        serverTime = pinsResult.now;
        onlineWindow = pinsResult.online_window || 30;
      } else if (!supported) people = [];
      if (zonesResult.ok) zones = zonesResult.zones || [];
      renderPoints();
      paintZones(zoneLayer, zones);
      renderZoneHandles();
      if (mode === 'grid') resetTiles(areaId, false);
      const error = pinsResult?.error || zonesResult.error;
      if (!supported) notify('上传新版云函数后即可拖动坐标和玩家');
      else if (error) notify(error, true);
      else if (mode === 'points') notify(selectedPlayer ? '拖动头像，或点目标格传送' : pointHint);
      updateControls();
    },
  };
  updateControls();
})();
