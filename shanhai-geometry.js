(() => {
  'use strict';

  const gridVersion = 4;
  const columnCount = 5;
  const rowCount = 9;
  const subdivisions = 5;
  const fineColumns = columnCount * subdivisions;
  const fineRows = rowCount * subdivisions;
  const aspect = 4403 / 2751;

  // Keep the artwork footprint, and retain the old edges for reading saved coordinates.
  const previousColumns = [1.2, 11.5, 21.8, 32.1, 42.4, 52.7, 63.0, 73.3, 83.6, 98.4];
  const previousRows = [1.0, 18.9, 37.4, 56.2, 75.4, 98.8];
  const left = previousColumns[0] / 100;
  const top = previousRows[0] / 100;
  const right = previousColumns[previousColumns.length - 1] / 100;
  const bottom = previousRows[previousRows.length - 1] / 100;
  const width = right - left;
  const height = bottom - top;
  const clamp = (number, min, max) => Math.max(min, Math.min(max, number));

  function imagePoint(column, row) {
    return { x: left + column / columnCount * width, y: top + row / rowCount * height };
  }

  function gridPoint(x, y) {
    return { column: (x - left) / width * columnCount, row: (y - top) / height * rowCount };
  }

  function interpolate(axis, value) {
    const index = clamp(Math.floor(value), 0, axis.length - 2);
    return (axis[index] + (axis[index + 1] - axis[index]) * (value - index)) / 100;
  }

  function previousImagePoint(column, row) {
    return { x: interpolate(previousColumns, column), y: interpolate(previousRows, row) };
  }

  function baseCell(column, row) {
    if (!Number.isInteger(column) || column < 0 || column >= columnCount ||
        !Number.isInteger(row) || row < 0 || row >= rowCount) return '';
    return String.fromCharCode(65 + column) + String(row + 1).padStart(2, '0');
  }

  function fineCell(column, row) {
    if (!Number.isInteger(column) || column < 0 || column >= fineColumns ||
        !Number.isInteger(row) || row < 0 || row >= fineRows) return '';
    const parent = baseCell(Math.floor(column / subdivisions), Math.floor(row / subdivisions));
    const detail = row % subdivisions * subdivisions + column % subdivisions + 1;
    return parent + '-' + String(detail).padStart(2, '0');
  }

  function finePoint(column, row, key = '') {
    const position = fineCell(column, row);
    return {
      parent: position.slice(0, 3),
      detail: row % subdivisions * subdivisions + column % subdivisions + 1,
      key: key || position,
      fineKey: position,
      position,
      fineColumn: column,
      fineRow: row,
      column: (column + .5) / subdivisions,
      row: (row + .5) / subdivisions,
    };
  }

  function fineIndices(key) {
    // A01-01 is a new tile; A1-01 still refers to its former place on the map.
    const match = /^([A-E])0([1-9])-(0[1-9]|1[0-9]|2[0-5])$/.exec(key);
    if (!match) return null;
    const offset = Number(match[3]) - 1;
    return {
      column: (match[1].charCodeAt(0) - 65) * subdivisions + offset % subdivisions,
      row: (Number(match[2]) - 1) * subdivisions + Math.floor(offset / subdivisions),
    };
  }

  function legacyBox(key) {
    const previous = /^([A-I])([1-5])-(0[1-9]|1[0-9]|2[0-5])$/.exec(key);
    const original = /^([A-T])(1[0-2]|[1-9])(?:-([1-9]))?$/.exec(key);
    const match = previous || original;
    if (!match) return null;
    const column = match[1].charCodeAt(0) - 65;
    const row = Number(match[2]) - 1;
    const detail = match[3] ? Number(match[3]) - 1 : 0;
    const steps = previous ? 5 : (match[3] ? 3 : 1);
    const spanX = previous ? 1 : (previousColumns.length - 1) / 20;
    const spanY = previous ? 1 : (previousRows.length - 1) / 12;
    const col = column + detail % steps / steps;
    const line = row + Math.floor(detail / steps) / steps;
    return {
      start: previousImagePoint(col * spanX, line * spanY),
      end: previousImagePoint((col + 1 / steps) * spanX, (line + 1 / steps) * spanY),
    };
  }

  function cellAt(x, y) {
    if (!(x >= left && x < right && y >= top && y < bottom)) return '';
    const point = gridPoint(x, y);
    return fineCell(Math.min(fineColumns - 1, Math.floor(point.column * subdivisions)),
      Math.min(fineRows - 1, Math.floor(point.row * subdivisions)));
  }

  function boxCenterCell(box) {
    return cellAt((box.start.x + box.end.x) / 2, (box.start.y + box.end.y) / 2);
  }

  function parseCell(value) {
    const key = String(value ?? '').trim().toUpperCase();
    const current = fineIndices(key);
    if (current) return finePoint(current.column, current.row, key);
    const box = legacyBox(key);
    if (!box) return null;
    const mapped = fineIndices(boxCenterCell(box));
    return mapped ? finePoint(mapped.column, mapped.row, key) : null;
  }

  let legacyKeysByPosition;

  // Look up old and new records for the same current tile without scanning the database.
  function positionKeys(cell) {
    const position = parseCell(cell)?.position;
    if (!position) return [];
    if (!legacyKeysByPosition) {
      legacyKeysByPosition = new Map();
      const add = key => {
        const mapped = parseCell(key).position;
        if (!legacyKeysByPosition.has(mapped)) legacyKeysByPosition.set(mapped, []);
        legacyKeysByPosition.get(mapped).push(key);
      };
      for (let column = 0; column < 20; column++) {
        const letter = String.fromCharCode(65 + column);
        for (let row = 1; row <= 12; row++) {
          const base = letter + row;
          add(base);
          for (let detail = 1; detail <= 9; detail++) add(base + '-' + detail);
          if (column < previousColumns.length - 1 && row < previousRows.length) {
            for (let detail = 1; detail <= 25; detail++) add(base + '-' + String(detail).padStart(2, '0'));
          }
        }
      }
    }
    return [position, ...(legacyKeysByPosition.get(position) || [])];
  }

  function cellPoint(cell) {
    const point = parseCell(cell);
    return point && imagePoint(point.column, point.row);
  }

  function cellBox(cell) {
    const point = parseCell(cell);
    if (!point) return null;
    const x1 = imagePoint(point.fineColumn / subdivisions, point.fineRow / subdivisions);
    const x2 = imagePoint((point.fineColumn + 1) / subdivisions, (point.fineRow + 1) / subdivisions);
    return { x: x1.x, y: x1.y, width: x2.x - x1.x, height: x2.y - x1.y };
  }

  function cellList(value) {
    return [...new Set((Array.isArray(value) ? value : [value])
      .flatMap(part => String(part ?? '').toUpperCase().split(/[,，\s]+/))
      .filter(Boolean))];
  }

  function coverage(value) {
    const cells = new Set();
    for (const key of cellList(value)) {
      if (fineIndices(key)) {
        cells.add(key);
        continue;
      }
      const box = legacyBox(key);
      if (!box) continue;
      // Keep every tile with positive overlap, prioritizing the old center as a landing point.
      cells.add(boxCenterCell(box));
      const start = gridPoint(box.start.x, box.start.y);
      const end = gridPoint(box.end.x, box.end.y);
      const x1 = Math.max(0, Math.floor(start.column * subdivisions + 1e-9));
      const y1 = Math.max(0, Math.floor(start.row * subdivisions + 1e-9));
      const x2 = Math.min(fineColumns, Math.ceil(end.column * subdivisions - 1e-9));
      const y2 = Math.min(fineRows, Math.ceil(end.row * subdivisions - 1e-9));
      for (let row = y1; row < y2; row++) {
        for (let column = x1; column < x2; column++) cells.add(fineCell(column, row));
      }
    }
    return cells;
  }

  function compactCoverage(cells) {
    return [...new Set(cells)].filter(key => parseCell(key));
  }

  function containsCell(list, cell) {
    const point = parseCell(cell);
    return Boolean(point && coverage(list).has(point.position));
  }

  function resolveCell(list, preferred) {
    const requested = parseCell(preferred);
    const available = coverage(list);
    if (requested && available.has(requested.position)) return requested.position;
    return available.values().next().value || '';
  }

  function placeAnchor(cells) {
    const points = [...coverage(cells)].map(parseCell);
    if (!points.length) return '';
    const center = {
      column: points.reduce((sum, point) => sum + point.column, 0) / points.length,
      row: points.reduce((sum, point) => sum + point.row, 0) / points.length,
    };
    return points.reduce((best, next) => {
      const distance = point => (point.column - center.column) ** 2 + (point.row - center.row) ** 2;
      return distance(next) + 1e-9 < distance(best) ? next : best;
    }).position;
  }

  function labelPosition(value) {
    if (!value || typeof value.x !== 'number' || typeof value.y !== 'number') return null;
    return value.x >= 0 && value.x <= 1 && value.y >= 0 && value.y <= 1
      ? { x: value.x, y: value.y } : null;
  }

  function placeLabelCell(place) {
    const custom = labelPosition(place?.label_position);
    const cell = custom && cellAt(custom.x, custom.y);
    return cell && containsCell(place.cell, cell) ? cell : placeAnchor(place?.cell);
  }

  function planPlacePosition(place, target) {
    const point = parseCell(target);
    const origin = parseCell(placeLabelCell(place));
    if (!origin || !point) return null;
    const cells = [...coverage(place.cell)];
    if (cells.includes(point.position)) return { anchor: point.position, cells, moved: false };
    const dx = point.fineColumn - origin.fineColumn;
    const dy = point.fineRow - origin.fineRow;
    const shifted = cells.map(cell => {
      const position = parseCell(cell);
      return fineCell(position.fineColumn + dx, position.fineRow + dy);
    });
    return shifted.every(Boolean) ? { anchor: point.position, cells: shifted, moved: true } : null;
  }

  const zoneTilt = (row, count) => .73 + .14 * clamp(row / count, 0, 1);

  function projectedCircle(project, cx, cy, radius, tilt) {
    const center = project(cx, cy);
    const a = project(cx - radius, cy - radius);
    const b = project(cx + radius, cy + radius);
    return { ...center, tilt, radius: Math.min(center.x - a.x, b.x - center.x,
      (center.y - a.y) * aspect / tilt, (b.y - center.y) * aspect / tilt) };
  }

  function circleContains(circle, point) {
    return Math.hypot(point.x - circle.x, (point.y - circle.y) * aspect / circle.tilt) <= circle.radius + 1e-9;
  }

  function normalizeZone(zone) {
    const version = Number(zone?.map_grid_version || zone?.grid_version) || 0;
    const cx = Number(zone?.cx), cy = Number(zone?.cy), r = Number(zone?.r);
    if (version >= gridVersion || !Number.isFinite(cx) || !Number.isFinite(cy) || !(r > 0 && Number.isFinite(r))) return zone;

    const oldCols = previousColumns.length - 1;
    const oldRows = previousRows.length - 1;
    const scaleX = version >= 3 ? 1 : oldCols / 20;
    const scaleY = version >= 3 ? 1 : oldRows / 12;
    const x = cx * scaleX, y = cy * scaleY;
    const tilt = zoneTilt(y, oldRows);
    const circle = projectedCircle(previousImagePoint, x, y, r * scaleX, tilt);
    const w = (Number(zone.zw) || r * 2) * scaleX;
    const h = (Number(zone.zh) || r * 2) * scaleY;
    const a = previousImagePoint(x - w / 2, y - h / 2);
    const b = previousImagePoint(x + w / 2, y + h / 2);
    const tileCenter = cellPoint(cellAt(circle.x, circle.y));
    // Preserve the effect of small legacy zones whose old center falls between current tile centers.
    const center = tileCenter && !circleContains(circle, tileCenter) ? tileCenter : circle;
    const point = gridPoint(center.x, center.y);
    const radiusPerUnit = Math.min(width / columnCount, height / rowCount * aspect / tilt);
    return { ...zone, map_grid_version: gridVersion, cx: point.column, cy: point.row,
      r: circle.radius / radiusPerUnit, tilt, zw: (b.x - a.x) / width * columnCount,
      zh: (b.y - a.y) / height * rowCount };
  }

  function zoneCircle(rawZone) {
    const zone = normalizeZone(rawZone);
    const cx = Number(zone?.cx), cy = Number(zone?.cy), radius = Number(zone?.r);
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(radius > 0 && Number.isFinite(radius))) return null;
    return projectedCircle(imagePoint, cx, cy, radius, Number(zone.tilt) || zoneTilt(cy, rowCount));
  }

  function inZone(zone, cell) {
    const circle = zoneCircle(zone);
    const point = cellPoint(cell);
    return Boolean(circle && point && circleContains(circle, point));
  }

  const geometry = {
    gridVersion, aspect, subdivisions, columnCount, rowCount, fineColumns, fineRows,
    baseCell, fineCell, imagePoint, cellAt, cellBox, cellList, cellPoint,
    compactCoverage, containsCell, coverage, inZone, labelPosition,
    parseCell, positionKeys, placeAnchor, placeLabelCell, planPlacePosition, resolveCell, zoneCircle, normalizeZone,
  };
  if (typeof module === 'object' && module.exports) module.exports = geometry;
  else window.ShanhaiGeometry = geometry;
})();
