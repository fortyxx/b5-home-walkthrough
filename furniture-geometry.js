/**
 * Dependency-free plan geometry. Coordinates are [x, y] in metres, y down.
 * A positive planar rotation is clockwise: use -angle for Three.js rotateY.
 * Boxes become {shape:'polygon', points:[...]}; circles retain their radius.
 * Placement permits contact and penetration of at most 0.005 m. Walking uses
 * the supplied body radius without that placement allowance.
 */
const EPS = 1e-9;
const PLACEMENT_TOLERANCE = 0.005;

function point(value) {
  const p = Array.isArray(value) ? value : [value?.x, value?.z ?? value?.y];
  return p?.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
    ? [p[0], p[1]] : null;
}
function cross(a, b) { return a[0] * b[1] - a[1] * b[0]; }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1]; }
function at(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
function area(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) sum += cross(points[i], points[(i + 1) % points.length]);
  return sum / 2;
}
function polygon(value) {
  const raw = Array.isArray(value) ? value : value?.points ?? value?.polygon ?? value?.vertices;
  if (!Array.isArray(raw)) return null;
  const pts = raw.map(point);
  if (pts.some(p => !p)) return null;
  if (pts.length > 1 && Math.hypot(...sub(pts[0], pts.at(-1))) < EPS) pts.pop();
  return pts.length >= 3 && Math.abs(area(pts)) > EPS ? pts : null;
}
function shape(obstacle) {
  if (!obstacle || typeof obstacle !== 'object') return null;
  if (obstacle.shape === 'circle') {
    const center = point(obstacle.center);
    const radius = obstacle.radius ?? obstacle.radius_m;
    return center && Number.isFinite(radius) && radius > 0
      ? { shape: 'circle', center, radius } : null;
  }
  if (obstacle.shape === 'box' || obstacle.shape === 'aabb') {
    const b = obstacle.box ?? (obstacle.min && obstacle.max ? [...obstacle.min, ...obstacle.max] : null);
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return null;
    const x0 = Math.min(b[0], b[2]), x1 = Math.max(b[0], b[2]);
    const y0 = Math.min(b[1], b[3]), y1 = Math.max(b[1], b[3]);
    if (x1 - x0 < EPS || y1 - y0 < EPS) return null;
    return { shape: 'polygon', points: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] };
  }
  if (obstacle.shape === 'polygon') {
    const points = polygon(obstacle);
    return points ? { shape: 'polygon', points } : null;
  }
  return null;
}
function edgeDistance(p, a, b) {
  const v = sub(b, a), vv = dot(v, v);
  const t = vv > EPS * EPS ? Math.max(0, Math.min(1, dot(sub(p, a), v) / vv)) : 0;
  return Math.hypot(...sub(p, at(a, b, t)));
}
function boundaryDistance(p, poly) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, edgeDistance(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
}
function inside(p, poly) {
  if (boundaryDistance(p, poly) <= EPS) return true;
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) &&
        p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
function signedPolygonDistance(p, poly) {
  const d = boundaryDistance(p, poly);
  return inside(p, poly) ? -d : d;
}
function obstacleDistance(p, obstacle) {
  return obstacle.shape === 'circle'
    ? Math.hypot(...sub(p, obstacle.center)) - obstacle.radius
    : signedPolygonDistance(p, obstacle.points);
}

/** Transform an initial world-space obstacle around its furniture pivot. */
export function transformObstacle(obstacle, initialPivot, newPivot, angleRadians = 0) {
  const initial = point(initialPivot), next = point(newPivot), source = shape(obstacle);
  if (!initial || !next || !source || !Number.isFinite(angleRadians)) {
    throw new TypeError('Invalid obstacle, pivot, or rotation.');
  }
  const c = Math.cos(angleRadians), s = Math.sin(angleRadians);
  const move = p => {
    const x = p[0] - initial[0], y = p[1] - initial[1];
    return [next[0] + c * x - s * y, next[1] + s * x + c * y];
  };
  const result = { ...obstacle };
  for (const key of ['shape', 'box', 'min', 'max', 'points', 'polygon', 'vertices', 'center', 'radius', 'radius_m']) delete result[key];
  return source.shape === 'circle'
    ? { ...result, shape: 'circle', center: move(source.center), radius: source.radius }
    : { ...result, shape: 'polygon', points: source.points.map(move) };
}

/** A whole circular walking body must fit in the concave room and avoid objects. */
export function pointClear(x, z, footprint, obstacles = [], radius = 0.18) {
  const p = point([x, z]), room = polygon(footprint);
  if (!p || !room || !Number.isFinite(radius) || radius < 0 || !Array.isArray(obstacles)) return false;
  if (!inside(p, room) || boundaryDistance(p, room) + EPS < radius) return false;
  for (const obstacle of obstacles) {
    const s = shape(obstacle);
    if (!s || obstacleDistance(p, s) < radius - EPS) return false;
  }
  return true;
}

// Parameters at which segment a-b intersects a polygon boundary edge c-d.
function intersectionParameters(a, b, c, d) {
  const r = sub(b, a), s = sub(d, c), q = sub(c, a);
  const den = cross(r, s), rr = dot(r, r);
  if (rr < EPS * EPS) return [];
  if (Math.abs(den) < EPS) {
    if (Math.abs(cross(q, r)) > EPS) return [];
    return [dot(q, r) / rr, dot(sub(d, a), r) / rr].filter(t => t >= -EPS && t <= 1 + EPS);
  }
  const t = cross(q, s) / den, u = cross(q, r) / den;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS ? [Math.max(0, Math.min(1, t))] : [];
}
function circleInterval(a, b, center, radius) {
  const v = sub(b, a), q = sub(a, center), aa = dot(v, v);
  if (aa < EPS * EPS) return Math.hypot(...q) <= radius + EPS ? [0, 1] : null;
  const bb = 2 * dot(q, v), cc = dot(q, q) - radius * radius;
  const disc = bb * bb - 4 * aa * cc;
  if (disc < -EPS) return null;
  const root = Math.sqrt(Math.max(0, disc));
  const lo = Math.max(0, (-bb - root) / (2 * aa)), hi = Math.min(1, (-bb + root) / (2 * aa));
  return lo <= hi + EPS ? [lo, hi] : null;
}
function rectangleInterval(origin, vector, bounds) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 2; i++) {
    if (Math.abs(vector[i]) < EPS) {
      if (origin[i] < bounds[i][0] - EPS || origin[i] > bounds[i][1] + EPS) return null;
    } else {
      let a = (bounds[i][0] - origin[i]) / vector[i], b = (bounds[i][1] - origin[i]) / vector[i];
      if (a > b) [a, b] = [b, a];
      lo = Math.max(lo, a); hi = Math.min(hi, b);
      if (lo > hi + EPS) return null;
    }
  }
  return [lo, hi];
}
// Exact intervals inside the radius-tolerance capsule around a wall segment.
function capsuleIntervals(a, b, c, d, tolerance) {
  const out = [], v = sub(d, c), length = Math.hypot(...v);
  for (const end of [c, d]) {
    const interval = circleInterval(a, b, end, tolerance);
    if (interval) out.push(interval);
  }
  if (length > EPS) {
    const u = [v[0] / length, v[1] / length], n = [-u[1], u[0]], start = sub(a, c), delta = sub(b, a);
    const interval = rectangleInterval([dot(start, u), dot(start, n)], [dot(delta, u), dot(delta, n)], [[0, length], [-tolerance, tolerance]]);
    if (interval) out.push(interval);
  }
  return out;
}
// Check the complete edge, not just its endpoints or one midpoint. This catches
// furniture bridging a concave notch even when every furniture vertex is inside.
function edgeFitsRoom(a, b, room, tolerance) {
  const cuts = [0, 1], allowed = [];
  for (let i = 0; i < room.length; i++) {
    const c = room[i], d = room[(i + 1) % room.length];
    cuts.push(...intersectionParameters(a, b, c, d));
    allowed.push(...capsuleIntervals(a, b, c, d, tolerance));
  }
  cuts.sort((a, b) => a - b);
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] > EPS && inside(at(a, b, (cuts[i] + cuts[i - 1]) / 2), room)) allowed.push([cuts[i - 1], cuts[i]]);
  }
  allowed.sort((a, b) => a[0] - b[0]);
  let covered = 0;
  for (const [lo, hi] of allowed) {
    if (lo > covered + EPS) return false;
    covered = Math.max(covered, hi);
    if (covered >= 1 - EPS) return true;
  }
  return false;
}
function fitsRoom(s, room, tolerance) {
  if (s.shape === 'circle') {
    return inside(s.center, room) && boundaryDistance(s.center, room) + tolerance >= s.radius - EPS;
  }
  const ps = s.points;
  for (const p of ps) if (!inside(p, room) && boundaryDistance(p, room) > tolerance + EPS) return false;
  for (let i = 0; i < ps.length; i++) if (!edgeFitsRoom(ps[i], ps[(i + 1) % ps.length], room, tolerance)) return false;
  return true;
}

function convex(poly) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const c = cross(sub(poly[(i + 1) % poly.length], poly[i]), sub(poly[(i + 2) % poly.length], poly[(i + 1) % poly.length]));
    if (Math.abs(c) <= EPS) continue;
    const now = Math.sign(c);
    if (sign && sign !== now) return false;
    sign = now;
  }
  return true;
}
function triangleContains(p, a, b, c, sign) {
  return cross(sub(b, a), sub(p, a)) * sign >= -EPS &&
    cross(sub(c, b), sub(p, b)) * sign >= -EPS &&
    cross(sub(a, c), sub(p, c)) * sign >= -EPS;
}
function convexParts(poly) {
  if (convex(poly)) return [poly];
  const remaining = poly.slice(), result = [], sign = Math.sign(area(poly));
  while (remaining.length > 3) {
    let clipped = false;
    for (let i = 0; i < remaining.length; i++) {
      const prev = (i + remaining.length - 1) % remaining.length, next = (i + 1) % remaining.length;
      const a = remaining[prev], b = remaining[i], c = remaining[next];
      if (cross(sub(b, a), sub(c, b)) * sign <= EPS) continue;
      if (remaining.some((p, j) => j !== prev && j !== i && j !== next && triangleContains(p, a, b, c, sign))) continue;
      result.push([a, b, c]); remaining.splice(i, 1); clipped = true; break;
    }
    if (!clipped) return null; // Invalid/self-intersecting polygon: fail closed.
  }
  result.push(remaining);
  return result;
}
function satOverlap(a, b, tolerance) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const edge = sub(poly[(i + 1) % poly.length], poly[i]), length = Math.hypot(...edge);
      if (length < EPS) continue;
      const axis = [-edge[1] / length, edge[0] / length];
      const pa = a.map(p => dot(p, axis)), pb = b.map(p => dot(p, axis));
      const depth = Math.min(Math.max(...pa) - Math.min(...pb), Math.max(...pb) - Math.min(...pa));
      if (depth <= tolerance + EPS) return false;
    }
  }
  return true;
}
function overlap(a, b, tolerance) {
  if (a.shape === 'circle' && b.shape === 'circle') return Math.hypot(...sub(a.center, b.center)) < a.radius + b.radius - tolerance - EPS;
  if (a.shape === 'circle') return a.radius - signedPolygonDistance(a.center, b.points) > tolerance + EPS;
  if (b.shape === 'circle') return overlap(b, a, tolerance);
  const aa = convexParts(a.points), bb = convexParts(b.points);
  if (!aa || !bb) return true;
  return aa.some(pa => bb.some(pb => satOverlap(pa, pb, tolerance)));
}

/**
 * candidateObstacles is one furniture item's component colliders. Components
 * may overlap each other; allOtherObstacles must exclude that same furniture.
 * The room is a simple, potentially concave polygon (no holes).
 */
export function validatePlacement(candidateObstacles, fixedFootprint, allOtherObstacles = []) {
  const candidates = Array.isArray(candidateObstacles) ? candidateObstacles : [candidateObstacles];
  const room = polygon(fixedFootprint);
  if (!room || !candidates.length || !Array.isArray(allOtherObstacles)) return { valid: false, reason: '缺少有效的家具或室內邊界資料。' };
  const shapes = candidates.map(shape), others = allOtherObstacles.map(shape);
  if (shapes.some(s => !s) || others.some(s => !s)) return { valid: false, reason: '家具碰撞輪廓資料無效。' };
  for (const candidate of shapes) {
    if (!fitsRoom(candidate, room, PLACEMENT_TOLERANCE)) return { valid: false, reason: '家具超出可配置的室內範圍。' };
    for (let i = 0; i < others.length; i++) {
      if (overlap(candidate, others[i], PLACEMENT_TOLERANCE)) {
        const item = allOtherObstacles[i];
        return { valid: false, reason: `與「${item.label || item.name || item.id || (item.fixed ? '固定牆面' : '其他家具')}」重疊。` };
      }
    }
  }
  return { valid: true, reason: '' };
}
