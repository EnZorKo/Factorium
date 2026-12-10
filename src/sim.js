// Simulación: edificios, cintas, flujo de objetos, yacimientos y progreso.
import { HAND_RECIPES, HAND_SLOW, BUILDINGS, FURNACE_RECIPES, RECIPES, RESOURCES, MILESTONES, START_INVENTORY, UPS, ITEM_IDS, REVEAL_R, FUEL, PUMP_BOILERS, BOILER_GENS, DAY_LEN, LAUNCHES, LAUNCH_CHARGE } from './config.js';
import { World, T_WATER } from './world.js';

export const DX = [1, 0, -1, 0];
export const DY = [0, 1, 0, -1];
const GAP = 0.25;          // separación mínima entre objetos en una cinta (4 por casilla)
const MAX_ON_BELT = 4;
const OUT_BUF = 20;
const HAND_SET = new Set(HAND_RECIPES);
const ITEM_NUM = Object.fromEntries(ITEM_IDS.map((id, i) => [id, i]));

export class Game {
  constructor(seed = (Math.random() * 1e9) | 0, size) {
    this.world = new World(seed, size);
    const n = this.world.w * this.world.h;
    this.grid = new Int32Array(n).fill(-1);
    this.ents = [];
    this.free = [];
    this.belts = [];
    this.machines = [];
    this.orderDirty = true;
    this.tick = 0;
    this.inv = Object.fromEntries(ITEM_IDS.map((id) => [id, 0]));
    Object.assign(this.inv, START_INVENTORY);
    this.milestone = 0;
    this.unlocked = new Set(MILESTONES[0].unlocks);
    this.stats = { mined: {}, built: {}, delivered: {} };
    this.task = 0;
    this.launches = 0;
    this.craftQ = [];
    this.markers = [];
    this.depleted = new Set(); // casillas cuya cantidad cambió (para guardar)
    this.listeners = new Set();
    // estadísticas: lo producido/consumido en el tramo actual de 10 s y el historial
    this.prod = new Float64Array(ITEM_IDS.length);
    this.cons = new Float64Array(ITEM_IDS.length);
    this.hist = [];
    this.nets = [];
    this.wires = [];
    this.powerDirty = true;
    const s = this.world.spawn;
    this.drone = { x: s.x + 1.5, y: s.y + 4.5, vx: 0, vy: 0, angle: 0 };
    this.world.reveal(this.drone.x, this.drone.y, REVEAL_R + 4);
    this.hub = this.place('baliza', s.x, s.y, 0, true);
  }

  on(fn) { this.listeners.add(fn); }
  emit(type, data) {
    if (type === 'changed') { this.powerDirty = true; this.orderDirty = true; }
    for (const fn of this.listeners) fn(type, data);
  }

  entityAt(x, y) {
    if (!this.world.inside(x, y)) return null;
    const id = this.grid[y * this.world.w + x];
    return id < 0 ? null : this.ents[id];
  }

  // ---------- Construcción ----------

  // Lo que tienes para construir: tu inventario + todo lo guardado en cajas.
  stock() {
    if (this._stockTick === this.tick && this._stock) return this._stock;
    const st = { ...this.inv };
    for (const e of this.machines) if (e.kind === 'chest') for (const k in e.store) st[k] = (st[k] || 0) + e.store[k];
    this._stock = st; this._stockTick = this.tick;
    return st;
  }
  touchStock() { this._stock = null; }

  canAfford(cost) {
    const st = this.stock();
    for (const k in cost) if ((st[k] || 0) < cost[k]) return false;
    return true;
  }

  // Paga primero del inventario y lo que falte de las cajas (las más cercanas al dron primero).
  pay(cost) {
    let chests = null;
    for (const k in cost) {
      let need = cost[k];
      const take = Math.min(need, this.inv[k] || 0);
      this.inv[k] -= take; need -= take;
      if (need <= 0) continue;
      if (!chests) {
        const d = this.drone;
        chests = this.machines.filter((e) => e.kind === 'chest' && e.total > 0)
          .sort((a, b) => Math.hypot(a.x - d.x, a.y - d.y) - Math.hypot(b.x - d.x, b.y - d.y));
      }
      for (const c of chests) {
        const t = Math.min(need, c.store[k] || 0);
        if (!t) continue;
        c.store[k] -= t; c.total -= t; need -= t;
        if (need <= 0) break;
      }
    }
    this.touchStock();
  }
  refund(cost) { for (const k in cost) this.inv[k] = (this.inv[k] || 0) + cost[k]; this.touchStock(); }

  // ---------- Fabricar a mano ----------
  // Plan para conseguir 'cost': usa lo que hay y fabrica a mano las piezas que falten.
  // force = fabricar 'cost' aunque ya lo tengas. Devuelve { use, crafts } o null.
  planCraft(cost, force = false) {
    const real = { ...this.stock() }, extra = {}, use = {}, crafts = [], eat = {};
    const take = (k, v, top) => {
      const fromExtra = Math.min(v, extra[k] || 0);
      extra[k] = (extra[k] || 0) - fromExtra; v -= fromExtra;
      if (!top) eat[k] = (eat[k] || 0) + fromExtra;
      if (!(top && force)) {
        const fromReal = Math.min(v, real[k] || 0);
        real[k] -= fromReal; v -= fromReal;
        if (!top) use[k] = (use[k] || 0) + fromReal;
      }
      if (v <= 0) return true;
      if (!HAND_SET.has(k)) return false;
      const r = RECIPES[k];
      const times = Math.ceil(v / r.n);
      for (const i in r.in) if (!take(i, r.in[i] * times, false)) return false;
      crafts.push([k, times]);
      extra[k] = (extra[k] || 0) + times * r.n - v;
      if (!top) eat[k] = (eat[k] || 0) + v;
      return true;
    };
    for (const k in cost) if (!take(k, cost[k], true)) return null;
    return { use, crafts, eat };
  }

  // Encola lo que haga falta. Paga los materiales al empezar.
  craft(cost, force = false) {
    const p = this.planCraft(cost, force);
    if (!p || !p.crafts.length) return false;
    this.pay(p.use);
    // eat = unidades de esta pieza que se gasta otra fabricación de la cola (no van al inventario)
    for (const [k, n] of p.crafts) {
      const e = Math.min(p.eat[k] || 0, n * RECIPES[k].n);
      if (e) p.eat[k] -= e;
      const last = this.craftQ[this.craftQ.length - 1];
      if (last && last.r === k) { last.n += n; last.eat = (last.eat || 0) + e; } else this.craftQ.push({ r: k, n, t: 0, eat: e });
    }
    this.emit('craft');
    return true;
  }

  // Cancela toda la cola y devuelve los materiales.
  cancelCraft() {
    for (const q of this.craftQ) {
      const r = RECIPES[q.r];
      for (const k in r.in) this.inv[k] += r.in[k] * q.n;
    }
    for (const q of this.craftQ) if (q.eat) this.inv[q.r] = Math.max(0, this.inv[q.r] - q.eat);
    this.craftQ = [];
    this.touchStock();
    this.emit('craft');
  }

  stepCraft() {
    const q = this.craftQ[0];
    if (!q) return;
    const r = RECIPES[q.r];
    q.t += 1 / UPS;
    if (q.t < r.time * HAND_SLOW) return;
    q.t = 0; q.n--;
    const eaten = Math.min(q.eat || 0, r.n);
    q.eat = (q.eat || 0) - eaten;
    this.inv[q.r] += r.n - eaten;
    this.touchStock();
    if (q.n <= 0) this.craftQ.shift();
    this.emit('crafted', q.r);
  }

  check(type, x, y, dir, free = false) {
    const def = BUILDINGS[type];
    if (!def) return { ok: false, reason: 'Desconocido' };
    if (!free && !this.unlocked.has(type)) return { ok: false, reason: 'Bloqueado' };
    const s = def.size;
    let replace = null;
    for (let j = 0; j < s; j++) {
      for (let i = 0; i < s; i++) {
        const tx = x + i, ty = y + j;
        if (!this.world.inside(tx, ty)) return { ok: false, reason: 'Fuera del mapa' };
        if (!free && !this.world.explored[this.world.idx(tx, ty)]) return { ok: false, reason: 'Zona sin explorar: acércate con el dron' };
        if (!this.world.buildable(tx, ty) && !free) return { ok: false, reason: 'No se puede construir en el agua' };
        const e = this.entityAt(tx, ty);
        if (e) {
          const sameSpot = e.x === x && e.y === y && BUILDINGS[e.type].size === s;
          if (sameSpot && def.upgradeOf && [].concat(def.upgradeOf).includes(e.type)) { replace = e; continue; }
          if (sameSpot && e.type === type && def.kind === 'belt' && e.dir !== dir) { replace = e; continue; }
          return { ok: false, reason: 'Ocupado' };
        }
      }
    }
    if (def.kind === 'miner' && !this.minerTiles(x, y, s, def.res).length) return { ok: false, reason: def.res ? 'El pozo va encima de petróleo' : 'El taladro va encima de un recurso sólido' };
    if (def.kind === 'pump') {
      const w = this.world;
      let wet = false;
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (w.inside(nx, ny) && w.terrain[w.idx(nx, ny)] === T_WATER) wet = true;
      }
      if (!wet) return { ok: false, reason: 'La bomba tiene que tocar el agua' };
    }
    if (!free && !(replace && replace.type === type)) {
      const cost = replace ? diffCost(def.cost, BUILDINGS[replace.type].cost) : def.cost;
      if (!this.canAfford(cost)) return { ok: false, reason: 'Faltan materiales: ' + missing(this, cost) };
    }
    return { ok: true, replace };
  }

  // casillas de recurso bajo un taladro, del tipo más abundante
  minerTiles(x, y, s, allowed = [1, 2, 3, 5]) {
    const w = this.world;
    const counts = [0, 0, 0, 0, 0, 0];
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      if (!w.inside(x + i, y + j)) continue;
      const k = w.idx(x + i, y + j);
      if (w.amount[k] > 0) counts[w.resource[k]]++;
    }
    let best = 0;
    for (const r of allowed) if (counts[r] > (best ? counts[best] : 0)) best = r;
    if (!best) return [];
    const out = [];
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
      const k = w.idx(x + i, y + j);
      if (w.resource[k] === best && w.amount[k] > 0) out.push(k);
    }
    return out;
  }

  place(type, x, y, dir, free = false) {
    const c = this.check(type, x, y, dir, free);
    if (!c.ok) return null;
    const def = BUILDINGS[type];
    if (c.replace) {
      const old = c.replace;
      if (old.type === type) {
        old.dir = dir;
        this.orderDirty = true;
        this.emit('changed');
        return old;
      }
      if (!free) { this.pay(def.cost); this.refund(BUILDINGS[old.type].cost); }
      old.type = type;
      old.def = def;
      this.emit('changed');
      return old;
    }
    if (!free) this.pay(def.cost);
    const id = this.free.length ? this.free.pop() : this.ents.length;
    const e = { id, type, def, kind: def.kind, x, y, dir, size: def.size, status: 'idle' };
    initEntity(e, this);
    this.ents[id] = e;
    for (let j = 0; j < e.size; j++) for (let i = 0; i < e.size; i++) this.grid[(y + j) * this.world.w + x + i] = id;
    if (e.kind === 'belt') { this.belts.push(e); this.orderDirty = true; }
    else this.machines.push(e);
    if (!free) this.stats.built[type] = (this.stats.built[type] || 0) + 1;
    this.emit('changed');
    return e;
  }

  // Devuelve al inventario lo que tiene dentro (sin coste del edificio).
  emptyInto(e) {
    const inv = this.inv;
    this.touchStock();
    if (e.kind === 'belt' || e.kind === 'underground') { for (const t of e.it) inv[ITEM_IDS[t]]++; e.it.length = 0; e.ip.length = 0; }
    if (e.kind === 'underground' && e.pair) { e.pair.pair = null; e.pair = null; }
    if (e.kind === 'chest' || e.kind === 'port') { for (const k in e.store) inv[k] += e.store[k]; e.store = {}; e.total = 0; }
    if (e.kind === 'port' && e.fly && !e.fly.back) {
      inv[e.fly.item] += e.fly.n;
      e.fly.dst.reserved = Math.max(0, e.fly.dst.reserved - e.fly.n);
      e.fly = null;
    }
    if (e.kind === 'furnace') {
      if (e.inType) inv[e.inType] += e.inCount;
      if (e.outType) inv[e.outType] += e.outCount;
      e.inType = null; e.inCount = 0; e.outCount = 0;
    }
    if (e.kind === 'crafter') {
      for (const k in e.inb) inv[k] += e.inb[k];
      for (const k in e.inb) e.inb[k] = 0;
      if (e.recipe) inv[RECIPES[e.recipe].out] += e.outCount;
      e.outCount = 0; e.progress = 0;
    }
    if ((e.kind === 'miner' || e.kind === 'splitter') && e.buf) { inv[e.buf]++; e.buf = null; }
    if ((e.kind === 'boiler' || e.kind === 'fuelgen' || e.kind === 'reactor') && e.fuelType) { inv[e.fuelType] += e.fuel; e.fuel = 0; }
  }

  remove(e) {
    if (!e || e.kind === 'hub') return false;
    this.refund(e.def.cost);
    this.emptyInto(e);
    for (let j = 0; j < e.size; j++) for (let i = 0; i < e.size; i++) this.grid[(e.y + j) * this.world.w + e.x + i] = -1;
    this.ents[e.id] = null;
    this.free.push(e.id);
    if (e.kind === 'belt') { this.belts.splice(this.belts.indexOf(e), 1); this.orderDirty = true; }
    else this.machines.splice(this.machines.indexOf(e), 1);
    this.emit('changed');
    return true;
  }

  setRecipe(e, rid) {
    if (e.kind !== 'crafter' || !RECIPES[rid] || RECIPES[rid].machine !== (e.def.recipesOf || e.type)) return;
    this.emptyInto(e);
    e.recipe = rid;
    e.inb = Object.fromEntries(Object.keys(RECIPES[rid].in).map((k) => [k, 0]));
    this.emit('changed');
  }

  // Extraer una unidad de una casilla (a mano o con taladro). Devuelve el objeto o null.
  extract(k) {
    const w = this.world;
    if (w.amount[k] === 0) return null;
    const item = RESOURCES[w.resource[k]].item;
    w.amount[k]--;
    this.prod[ITEM_NUM[item]]++;
    this.depleted.add(k);
    if (w.amount[k] === 0) {
      w.resource[k] = 0;
      this.emit('depleted', k);
    }
    return item;
  }

  handMine(x, y) {
    const w = this.world;
    if (!w.inside(x, y) || this.entityAt(x, y)) return null;
    const k = w.idx(x, y);
    if (w.resource[k] === 4) return null; // el petróleo necesita un pozo
    const item = this.extract(k);
    if (item) {
      this.inv[item]++;
      this.touchStock();
      this.stats.mined[item] = (this.stats.mined[item] || 0) + 1;
    }
    return item;
  }

  // ---------- Hitos ----------

  nextMilestone() { return MILESTONES[this.milestone + 1]; }

  completeMilestone() {
    const m = this.nextMilestone();
    if (!m || !m.cost || !this.canAfford(m.cost)) return false;
    this.pay(m.cost);
    this.milestone++;
    for (const u of m.unlocks) this.unlocked.add(u);
    this.emit('milestone', m);
    return true;
  }

  // ---------- Transferencia de objetos ----------

  pushTo(tx, ty, item, travel) {
    const e = this.entityAt(tx, ty);
    if (!e) return false;
    return accept(this, e, item, travel);
  }

  outputTile(e) {
    const s = e.size, m = (s - 1) >> 1;
    switch (e.dir) {
      case 0: return [e.x + s, e.y + m];
      case 1: return [e.x + s - 1 - m, e.y + s];
      case 2: return [e.x - 1, e.y + s - 1 - m];
      default: return [e.x + m, e.y - 1];
    }
  }

  // Vuelve a emparejar entradas y salidas de cintas subterráneas (al cargar).
  pairUnderground() {
    const us = this.machines.filter((e) => e.kind === 'underground');
    for (const e of us) { e.pair = null; e.len = 0; }
    for (const e of us) {
      if (e.mode !== 'in') continue;
      for (let k = 1; k <= e.def.reach; k++) {
        const o = this.entityAt(e.x + DX[e.dir] * k, e.y + DY[e.dir] * k);
        if (o && o.kind === 'underground' && o.dir === e.dir) {
          if (o.mode === 'out' && !o.pair) { e.pair = o; o.pair = e; e.len = k; }
          break;
        }
      }
    }
  }

  // Ritmo por minuto de cada objeto en los últimos `buckets` tramos de 10 s.
  rates(buckets = 6) {
    const h = this.hist.slice(-buckets);
    const n = ITEM_IDS.length;
    const p = new Float64Array(n), c = new Float64Array(n);
    for (const b of h) for (let i = 0; i < n; i++) { p[i] += b.p[i]; c[i] += b.c[i]; }
    const mins = Math.max(1, h.length) / 6;
    for (let i = 0; i < n; i++) { p[i] /= mins; c[i] /= mins; }
    return { p, c, span: h.length * 10 };
  }

  // Puerto de destino más cercano: mismo canal, modo Recibir y con sitio.
  pickPort(e) {
    let best = null, bd = Infinity;
    for (const p of this.machines) {
      if (p.kind !== 'port' || p === e || p.mode !== 'recv' || p.ch !== e.ch) continue;
      if (p.def.capacity - p.total - p.reserved <= 0) continue;
      const d = Math.hypot(p.x - e.x, p.y - e.y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  rebuildOrder() {
    const w = this.world.w;
    const depth = new Map();
    const next = (b) => {
      const nx = b.x + DX[b.dir], ny = b.y + DY[b.dir];
      if (!this.world.inside(nx, ny)) return null;
      const id = this.grid[ny * w + nx];
      const n = id < 0 ? null : this.ents[id];
      return n && n.kind === 'belt' ? n : null;
    };
    for (const b of this.belts) {
      if (depth.has(b)) continue;
      const chain = [];
      const seen = new Set();
      let cur = b, base = 0;
      while (cur && !depth.has(cur) && !seen.has(cur)) { seen.add(cur); chain.push(cur); cur = next(cur); }
      if (cur && depth.has(cur)) base = depth.get(cur) + 1;
      for (let i = chain.length - 1; i >= 0; i--) depth.set(chain[i], base + (chain.length - 1 - i));
    }
    this.belts.sort((a, b) => depth.get(a) - depth.get(b));
    // curvas: una cinta sin nada detrás y alimentada por un solo lado se dibuja y se comporta como curva
    const feeds = (x, y, d) => {
      const e = this.entityAt(x, y);
      return !!e && ((e.kind === 'belt' && e.dir === d) || (e.kind === 'underground' && e.mode === 'out' && e.dir === d));
    };
    for (const b of this.belts) {
      b.curveIn = -1;
      const d = b.dir;
      if (feeds(b.x - DX[d], b.y - DY[d], d)) continue;
      const l = (d + 1) % 4, r = (d + 3) % 4; // sentido de viaje de quien entra por cada lado
      const fl = feeds(b.x - DX[l], b.y - DY[l], l), fr = feeds(b.x - DX[r], b.y - DY[r], r);
      if (fl !== fr) b.curveIn = fl ? l : r;
    }
    this.orderDirty = false;
  }

  // ---------- Energía ----------

  // Recalcula redes eléctricas (postes + Baliza) y de agua (bombas, tuberías, calderas).
  rebuildPower() {
    const w = this.world;
    const poles = this.machines.filter((e) => e.kind === 'pole' || e.kind === 'hub');
    const parent = poles.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const cx = (e) => e.x + e.size / 2, cy = (e) => e.y + e.size / 2;
    this.wires = [];
    // rejilla de cubos para buscar postes cercanos
    const B = 32, buckets = new Map();
    poles.forEach((p, i) => {
      const k = ((cx(p) / B) | 0) * 1000 + ((cy(p) / B) | 0);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(i);
    });
    poles.forEach((p, i) => {
      const bx = (cx(p) / B) | 0, by = (cy(p) / B) | 0;
      const near = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        for (const j of buckets.get((bx + dx) * 1000 + by + dy) || []) {
          if (j <= i) continue;
          const q = poles[j];
          const d = Math.hypot(cx(p) - cx(q), cy(p) - cy(q));
          if (d <= Math.min(p.def.wire, q.def.wire)) near.push([d, j]);
        }
      }
      near.sort((a, b) => a[0] - b[0]);
      near.forEach(([, j], n) => {
        parent[find(i)] = find(j);
        if (n < 3) this.wires.push([p, poles[j]]);
      });
    });
    const nets = new Map();
    const cover = new Int32Array(w.w * w.h).fill(-1);
    poles.forEach((p, i) => {
      const root = find(i);
      if (!nets.has(root)) nets.set(root, { id: nets.size, cap: 0, demand: 0, ratio: 0, load: 0, gens: [], solars: [], batts: [], hub: false, users: 0 });
      const net = nets.get(root);
      p.net = net;
      if (p.kind === 'hub') net.hub = true;
      const r = p.def.supply;
      for (let y = p.y - r; y < p.y + p.size + r; y++) for (let x = p.x - r; x < p.x + p.size + r; x++) {
        if (w.inside(x, y)) cover[y * w.w + x] = root;
      }
    });
    const list = [...nets.values()];
    for (const e of this.machines) {
      if (e.kind === 'pole' || e.kind === 'hub') continue;
      e.net = null;
      if (!e.def.power && !e.def.output && e.kind !== 'battery') continue;
      outer: for (let j = 0; j < e.size; j++) for (let i = 0; i < e.size; i++) {
        const root = cover[(e.y + j) * w.w + e.x + i];
        if (root >= 0) { e.net = nets.get(root); break outer; }
      }
      if (e.net) {
        if (e.kind === 'generator' || e.kind === 'fuelgen' || e.kind === 'reactor') e.net.gens.push(e);
        else if (e.kind === 'solar') e.net.solars.push(e);
        else if (e.kind === 'battery') e.net.batts.push(e);
      }
      if (e.def.power && e.net) e.net.users++;
    }
    this.nets = list;
    this.rebuildWater();
    this.powerDirty = false;
  }

  rebuildWater() {
    const fluid = new Set(['pipe', 'pump', 'boiler', 'reactor']);
    const seen = new Set();
    for (const e of this.machines) {
      if (e.kind === 'boiler' || e.kind === 'reactor') { e.water = 0; e.gens = []; }
    }
    for (const start of this.machines) {
      if (!fluid.has(start.kind) || seen.has(start)) continue;
      const comp = [];
      const stack = [start];
      seen.add(start);
      while (stack.length) {
        const e = stack.pop();
        comp.push(e);
        for (const [nx, ny] of this.neighbors(e)) {
          const n = this.entityAt(nx, ny);
          if (n && fluid.has(n.kind) && !seen.has(n)) { seen.add(n); stack.push(n); }
        }
      }
      const pumps = comp.filter((e) => e.kind === 'pump').length;
      const boilers = comp.filter((e) => e.kind === 'boiler' || e.kind === 'reactor');
      const need = boilers.reduce((a, e) => a + (e.kind === 'reactor' ? 3 : 1), 0);
      const ratio = need ? Math.min(1, (pumps * PUMP_BOILERS) / need) : 0;
      for (const b of boilers) b.water = ratio;
    }
    // generadores: cada uno toma vapor de una caldera que lo toque
    for (const e of this.machines) {
      if (e.kind !== 'generator') continue;
      e.boiler = null;
      for (const [nx, ny] of this.neighbors(e)) {
        const n = this.entityAt(nx, ny);
        if (n && n.kind === 'boiler' && n.gens.length < BOILER_GENS) { n.gens.push(e); e.boiler = n; break; }
      }
    }
  }

  // casillas que rodean a una entidad (sin esquinas)
  neighbors(e) {
    const out = [];
    for (let i = 0; i < e.size; i++) {
      out.push([e.x + i, e.y - 1], [e.x + i, e.y + e.size], [e.x - 1, e.y + i], [e.x + e.size, e.y + i]);
    }
    return out;
  }

  // Luz del día (0 noche, 1 mediodía). Un día dura DAY_LEN segundos.
  daylight() {
    const t = ((this.tick / UPS) / DAY_LEN + 0.3) % 1; // empieza por la mañana
    const v = Math.sin(t * Math.PI * 2) * 1.6 + 0.9;
    return Math.max(0, Math.min(1, v));
  }

  computePower() {
    const light = this.daylight();
    this.light = light;
    for (const net of this.nets) {
      const D = net.demand;
      // gratis: Baliza y solar
      let free = net.hub ? BUILDINGS.baliza.output : 0;
      let solar = 0;
      for (const p of net.solars) solar += p.def.output * light;
      free += solar;
      // generadores con combustible
      let G = 0;
      for (const gen of net.gens) { gen.avail = genAvail(gen); G += gen.avail; }
      // baterías
      let room = 0, stored = 0;
      for (const bt of net.batts) {
        bt.room = Math.min(bt.def.rate, (bt.def.capacity - bt.charge) * UPS);
        bt.out = Math.min(bt.def.rate, bt.charge * UPS);
        room += bt.room; stored += bt.out;
      }
      let genUsed = 0, charge = 0, discharge = 0, ratio = 1;
      if (free + G >= D) {
        charge = Math.min(room, free + G - D);
        genUsed = Math.min(G, Math.max(0, D + charge - free));
      } else {
        genUsed = G;
        discharge = Math.min(stored, D - free - G);
        ratio = D > 0 ? (free + G + discharge) / D : 1;
      }
      // repartir carga/descarga entre baterías
      for (const bt of net.batts) {
        if (charge > 0 && room > 0) bt.charge += (bt.room / room) * charge / UPS;
        if (discharge > 0 && stored > 0) bt.charge -= (bt.out / stored) * discharge / UPS;
        bt.charge = Math.max(0, Math.min(bt.def.capacity, bt.charge));
        bt.status = charge > 0 ? 'work' : discharge > 0 ? 'discharge' : 'idle';
      }
      for (const p of net.solars) p.status = light > 0.02 ? 'work' : 'idle';
      net.cap = free + G;
      net.solar = solar;
      net.batt = net.batts.reduce((a, b) => a + b.charge, 0);
      net.battMax = net.batts.reduce((a, b) => a + b.def.capacity, 0);
      net.discharge = discharge;
      net.ratio = Math.min(1, ratio);
      net.lastDemand = D;
      net.demand = 0;
      const load = G > 0 ? genUsed / G : 0;
      for (const gen of net.gens) {
        const kw = gen.avail * load;
        gen.status = kw > 0 ? 'work' : 'idle';
        if (kw > 0) genDraw(this, gen, kw);
      }
    }
  }

  // ---------- Paso de simulación ----------

  step() {
    if (this.orderDirty) this.rebuildOrder();
    if (this.craftQ.length) this.stepCraft();
    const w = this.world.w;
    const belts = this.belts;
    for (let k = 0; k < belts.length; k++) {
      const b = belts[k];
      const n = b.it.length;
      if (n === 0) continue;
      const ip = b.ip;
      const step = b.def.speed / UPS;
      let limit = 1;
      for (let i = 0; i < n; i++) {
        const p = ip[i] + step;
        ip[i] = p < limit ? p : (limit > ip[i] ? limit : ip[i]);
        limit = ip[i] - GAP;
      }
      if (ip[0] >= 1) {
        const nx = b.x + DX[b.dir], ny = b.y + DY[b.dir];
        if (nx >= 0 && ny >= 0 && nx < w && ny < this.world.h) {
          const id = this.grid[ny * w + nx];
          if (id >= 0 && accept(this, this.ents[id], ITEM_IDS[b.it[0]], b.dir)) {
            b.it.shift();
            ip.shift();
          }
        }
      }
    }
    if (this.powerDirty) this.rebuildPower();
    this.computePower();
    const ms = this.machines;
    for (let k = 0; k < ms.length; k++) updateMachine(this, ms[k]);
    this.tick++;
    if (this.tick % (UPS * 10) === 0) {
      this.hist.push({ p: this.prod, c: this.cons, kw: this.nets.reduce((a, n) => a + (n.lastDemand || 0), 0), cap: this.nets.reduce((a, n) => a + (n.cap || 0), 0) });
      if (this.hist.length > 60) this.hist.shift();
      this.prod = new Float64Array(ITEM_IDS.length);
      this.cons = new Float64Array(ITEM_IDS.length);
    }
  }

  // ---------- Guardado ----------

  serialize() {
    const ents = [];
    for (const e of this.ents) {
      if (!e || e.kind === 'hub') continue;
      const rec = [e.type, e.x, e.y, e.dir];
      if (e.kind === 'belt') rec.push(e.it.map((t, i) => [ITEM_IDS[t], +e.ip[i].toFixed(3)]));
      else if (e.kind === 'launcher') rec.push([e.mods, e.charge]);
      else if (e.kind === 'chest') rec.push(e.limit ? { s: e.store, l: e.limit } : e.store);
      else if (e.kind === 'port') rec.push([e.mode, e.ch, e.store, e.fly && !e.fly.back ? [e.fly.item, e.fly.n] : null]);
      else if (e.kind === 'furnace') rec.push([e.inType, e.inCount, e.outType, e.outCount, e.progress]);
      else if (e.kind === 'crafter') rec.push([e.recipe, e.inb, e.outCount, e.progress]);
      else if (e.kind === 'boiler' || e.kind === 'fuelgen' || e.kind === 'reactor') rec.push([e.fuelType, e.fuel, e.energy]);
      else if (e.kind === 'battery') rec.push(e.charge);
      else if (e.kind === 'miner') rec.push(e.buf);
      else if (e.kind === 'splitter') rec.push({ buf: e.buf, filter: e.filter, prio: e.prio });
      else if (e.kind === 'inserter') rec.push({ filter: e.filter });
      else if (e.kind === 'underground') rec.push({ m: e.mode, it: e.it.map((t, i) => [ITEM_IDS[t], +e.ip[i].toFixed(3)]) });
      ents.push(rec);
    }
    const w = this.world;
    const dep = [];
    for (const k of this.depleted) dep.push(k, w.amount[k]);
    return {
      v: 2, seed: w.seed, size: w.w, tick: this.tick, inv: this.inv, milestone: this.milestone, task: this.task, launches: this.launches, markers: this.markers, craftQ: this.craftQ,
      stats: this.stats, drone: { x: this.drone.x, y: this.drone.y }, ents, dep, fog: packBits(w.explored),
    };
  }

  static load(data) {
    if (!data || data.v !== 2) throw new Error('versión de partida antigua');
    const g = new Game(data.seed, data.size || 192);
    g.tick = data.tick || 0;
    const w = g.world;
    if (data.fog) unpackBits(data.fog, w.explored);
    for (let i = 0; i < data.dep.length; i += 2) {
      const k = data.dep[i];
      w.amount[k] = data.dep[i + 1];
      if (!w.amount[k]) w.resource[k] = 0;
      g.depleted.add(k);
    }
    for (let i = 1; i <= data.milestone; i++) {
      g.milestone = i;
      for (const u of MILESTONES[i].unlocks) g.unlocked.add(u);
    }
    for (const [type, x, y, dir, extra] of data.ents) {
      const e = g.place(type, x, y, dir, true);
      if (!e || extra == null) continue;
      if (e.kind === 'belt') {
        for (const [t, p] of extra) {
          const n = typeof t === 'string' ? ITEM_NUM[t] : t;
          if (n == null || n >= ITEM_IDS.length) continue;
          e.it.push(n); e.ip.push(p);
        }
      } else if (e.kind === 'launcher') [e.mods, e.charge] = extra;
      else if (e.kind === 'underground') { e.mode = extra.m; for (const [t, p] of extra.it) if (ITEM_NUM[t] != null) { e.it.push(ITEM_NUM[t]); e.ip.push(p); } }
      else if (e.kind === 'splitter' && typeof extra === 'object') { e.buf = extra.buf; e.filter = extra.filter || null; e.prio = !!extra.prio; }
      else if (e.kind === 'inserter') e.filter = extra.filter || null;
      else if (e.kind === 'chest') { if (extra.s) { e.limit = extra.l; extra = extra.s; } e.store = extra; e.total = Object.values(extra).reduce((a, b) => a + b, 0); }
      else if (e.kind === 'port') {
        [e.mode, e.ch, e.store] = extra;
        if (extra[3]) e.store[extra[3][0]] = (e.store[extra[3][0]] || 0) + extra[3][1];
        e.total = Object.values(e.store).reduce((a, b) => a + b, 0);
      }
      else if (e.kind === 'furnace') [e.inType, e.inCount, e.outType, e.outCount, e.progress] = extra;
      else if (e.kind === 'crafter') { g.setRecipe(e, extra[0]); Object.assign(e.inb, extra[1]); e.outCount = extra[2]; e.progress = extra[3]; }
      else if (e.kind === 'boiler' || e.kind === 'fuelgen' || e.kind === 'reactor') [e.fuelType, e.fuel, e.energy] = extra;
      else if (e.kind === 'battery') e.charge = extra;
      else e.buf = extra;
    }
    g.pairUnderground();
    g.inv = Object.fromEntries(ITEM_IDS.map((id) => [id, data.inv[id] || 0]));
    g.stats = data.stats || g.stats;
    g.task = data.task || 0;
    g.launches = data.launches || 0;
    g.markers = data.markers || [];
    g.craftQ = (data.craftQ || []).filter((q) => HAND_SET.has(q.r));
    if (data.drone) Object.assign(g.drone, data.drone);
    return g;
  }
}

function packBits(arr) {
  let s = '';
  for (let i = 0; i < arr.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) if (arr[i + j]) b |= 1 << j;
    s += String.fromCharCode(b);
  }
  return btoa(s);
}

function unpackBits(str, arr) {
  const s = atob(str);
  for (let i = 0; i < s.length; i++) {
    const b = s.charCodeAt(i);
    for (let j = 0; j < 8; j++) if (i * 8 + j < arr.length) arr[i * 8 + j] = (b >> j) & 1;
  }
}

function diffCost(a, b) {
  const out = { ...a };
  for (const k in b) out[k] = Math.max(0, (out[k] || 0) - b[k]);
  return out;
}

function missing(g, cost) {
  const st = g.stock();
  return Object.entries(cost).filter(([k, v]) => (st[k] || 0) < v)
    .map(([k, v]) => `${v - (st[k] || 0)} ${itemName(k)}`).join(', ');
}
let itemName = (k) => k;
export function setItemNamer(fn) { itemName = fn; }

function initEntity(e, g) {
  switch (e.kind) {
    case 'belt': e.it = []; e.ip = []; e.curveIn = -1; break;
    case 'underground': {
      e.it = []; e.ip = []; e.mode = 'in'; e.pair = null; e.len = 0;
      // si hay una entrada libre detrás (misma dirección, a 5 casillas o menos), esto es su salida
      for (let k = 1; k <= e.def.reach; k++) {
        const o = g.entityAt(e.x - DX[e.dir] * k, e.y - DY[e.dir] * k);
        if (o && o.kind === 'underground' && o.dir === e.dir) {
          if (o.mode === 'in' && !o.pair) { e.mode = 'out'; e.pair = o; o.pair = e; o.len = k; }
          break;
        }
      }
      if (e.mode === 'in') {
        // ¿hay una salida suelta delante?
        for (let k = 1; k <= e.def.reach; k++) {
          const o = g.entityAt(e.x + DX[e.dir] * k, e.y + DY[e.dir] * k);
          if (o && o.kind === 'underground' && o.dir === e.dir) {
            if (o.mode === 'out' && !o.pair) { e.pair = o; o.pair = e; e.len = k; }
            break;
          }
        }
      }
      break;
    }
    case 'miner': {
      const tiles = g.minerTiles(e.x, e.y, e.size, e.def.res);
      e.res = g.world.resource[tiles[0]];
      e.tiles = tiles;
      e.item = RESOURCES[e.res].item;
      e.progress = 0; e.buf = null; e.rr = 0;
      break;
    }
    case 'furnace': e.inType = null; e.inCount = 0; e.outType = null; e.outCount = 0; e.progress = 0; break;
    case 'crafter':
      e.recipe = null; e.inb = {}; e.outCount = 0; e.progress = 0;
      g.setRecipe(e, e.def.defaultRecipe);
      break;
    case 'chest': e.store = {}; e.total = 0; break;
    case 'port': e.store = {}; e.total = 0; e.mode = 'send'; e.ch = 0; e.fly = null; e.wait = 0; e.reserved = 0; break;
    case 'splitter': e.buf = null; e.rr = 0; e.filter = null; e.prio = false; break;
    case 'boiler': e.fuelType = null; e.fuel = 0; e.energy = 0; e.water = 0; e.gens = []; e.burning = 0; break;
    case 'generator': e.boiler = null; e.avail = 0; break;
    case 'solar': e.status = 'idle'; break;
    case 'battery': e.charge = 0; e.status = 'idle'; break;
    case 'fuelgen': case 'reactor': e.fuelType = null; e.fuel = 0; e.energy = 0; e.burning = 0; e.water = 0; e.status = 'idle'; break;
    case 'launcher': e.mods = 0; e.charge = 0; e.fx = 0; break;
    case 'inserter': e.progress = 0; e.held = null; e.filter = null; break;
    case 'hub': break;
  }
}

function insertOnBelt(b, item, p) {
  const n = b.it.length;
  if (n >= MAX_ON_BELT) return false;
  const t = ITEM_NUM[item];
  let i = 0;
  while (i < n && b.ip[i] > p) i++;
  if (i > 0 && b.ip[i - 1] - p < GAP) return false;
  if (i < n && p - b.ip[i] < GAP) return false;
  b.it.splice(i, 0, t);
  b.ip.splice(i, 0, p);
  return true;
}

function accept(g, e, item, travel) {
  switch (e.kind) {
    case 'belt': {
      if ((travel + 2) % 4 === e.dir) return false;
      return insertOnBelt(e, item, travel === e.dir || travel === e.curveIn ? 0 : 0.5);
    }
    case 'furnace': {
      const r = FURNACE_RECIPES[item];
      if (!r) return false;
      if (e.inType && e.inType !== item && e.inCount > 0) return false;
      if (e.inCount >= OUT_BUF) return false;
      if (e.outType && e.outType !== r.out && e.outCount > 0) return false;
      e.inType = item; e.inCount++;
      return true;
    }
    case 'crafter': {
      if (!e.recipe) return false;
      const need = RECIPES[e.recipe].in[item];
      if (!need || e.inb[item] >= need * 4) return false;
      e.inb[item]++;
      return true;
    }
    case 'reactor':
    case 'fuelgen':
    case 'boiler': {
      if (!FUEL[item] || (e.def.fuels && !e.def.fuels.includes(item))) return false;
      if (e.fuelType && e.fuelType !== item && e.fuel > 0) return false;
      if (e.fuel >= 20) return false;
      e.fuelType = item; e.fuel++;
      return true;
    }
    case 'chest': {
      if (e.total >= (e.limit || e.def.capacity)) return false;
      e.store[item] = (e.store[item] || 0) + 1; e.total++;
      return true;
    }
    case 'port': {
      if (e.mode !== 'send' || e.total >= e.def.capacity) return false;
      e.store[item] = (e.store[item] || 0) + 1; e.total++;
      return true;
    }
    case 'launcher': {
      const need = LAUNCHES[g.launches];
      if (item !== 'modulo' || !need || e.mods >= need) return false;
      e.mods++;
      return true;
    }
    case 'splitter': {
      if (travel !== e.dir || e.buf) return false;
      e.buf = item;
      return true;
    }
    case 'underground': {
      if (e.mode !== 'in' || (travel + 2) % 4 === e.dir) return false;
      if (e.it.length >= 4 * ((e.len || 0) + 2)) return false;
      const n = e.ip.length;
      if (n && e.ip[n - 1] < GAP) return false;
      e.it.push(ITEM_NUM[item]); e.ip.push(0);
      return true;
    }
    case 'hub': {
      g.inv[item]++;
      g.stats.delivered[item] = (g.stats.delivered[item] || 0) + 1;
      g.emit('delivered', item);
      return true;
    }
    default: return false;
  }
}

// Potencia disponible de un generador ahora mismo (kW).
function genAvail(gen) {
  if (gen.kind === 'generator') {
    const b = gen.boiler;
    return b && b.water > 0 && (b.energy > 0 || b.fuel > 0) ? gen.def.output * b.water : 0;
  }
  if (gen.kind === 'reactor' && !(gen.water > 0)) return 0;
  return gen.energy > 0 || gen.fuel > 0 ? gen.def.output * (gen.kind === 'reactor' ? gen.water : 1) : 0;
}

// Gasta combustible por entregar kw durante un tick.
function genDraw(g, gen, kw) {
  const b = gen.kind === 'generator' ? gen.boiler : gen;
  if (!b) return;
  b.energy -= kw / UPS;
  b.burning = 30;
  while (b.energy <= 0 && b.fuel > 0) { b.fuel--; b.energy += FUEL[b.fuelType]; g.cons[ITEM_NUM[b.fuelType]]++; }
  if (b.energy < 0) b.energy = 0;
}

// Factor de energía de la máquina: 1 = a tope, 0 = sin energía. Anota la demanda.
function powerFactor(e) {
  if (!e.def.power) return 1;
  const net = e.net;
  if (!net) return 0;
  net.demand += e.def.power;
  return net.ratio;
}

function updateMachine(g, e) {
  switch (e.kind) {
    case 'reactor': {
      if (e.burning > 0) e.burning--;
      if (e.water <= 0) e.status = 'nowater';
      else if (!e.fuel && !(e.energy > 0)) e.status = 'nofuel';
      break;
    }
    case 'boiler': {
      if (e.burning > 0) e.burning--;
      e.status = e.water <= 0 ? 'nowater' : (e.fuel > 0 || e.energy > 0) ? (e.burning > 0 ? 'work' : 'idle') : 'nofuel';
      break;
    }
    case 'miner': {
      if (!e.buf) {
        let tiles = e.tiles;
        if (tiles.length && g.world.amount[tiles[e.rr % tiles.length]] === 0) tiles = e.tiles = tiles.filter((k) => g.world.amount[k] > 0);
        if (!tiles.length) { e.status = 'empty'; break; }
        const f = powerFactor(e);
        e.status = f > 0 ? 'work' : 'nopower';
        e.progress += (e.def.rate * f) / UPS;
        if (e.progress >= 1) {
          e.progress -= 1;
          e.rr = (e.rr + 1) % tiles.length;
          e.buf = g.extract(tiles[e.rr]);
        }
      }
      if (e.buf) {
        const [tx, ty] = g.outputTile(e);
        if (g.pushTo(tx, ty, e.buf, e.dir)) e.buf = null;
        else e.status = 'full';
      }
      break;
    }
    case 'furnace': {
      const r = e.inType && FURNACE_RECIPES[e.inType];
      e.status = 'idle';
      if (r && e.inCount >= r.inCount) {
        if (e.outCount >= OUT_BUF || (e.outType && e.outType !== r.out && e.outCount > 0)) e.status = 'full';
        else {
          const f = powerFactor(e);
          e.status = f > 0 ? 'work' : 'nopower';
          e.progress += (f * (e.def.speed || 1)) / (r.time * UPS);
          if (e.progress >= 1) {
            e.progress = 0;
            e.inCount -= r.inCount;
            g.cons[ITEM_NUM[e.inType]] += r.inCount;
            g.prod[ITEM_NUM[r.out]]++;
            e.outType = r.out; e.outCount++;
            if (e.inCount === 0) e.inType = null;
          }
        }
      }
      if (e.outCount > 0) {
        const [tx, ty] = g.outputTile(e);
        if (g.pushTo(tx, ty, e.outType, e.dir)) e.outCount--;
        else if (e.status !== 'work' && e.status !== 'nopower') e.status = 'full';
      }
      break;
    }
    case 'crafter': {
      const r = RECIPES[e.recipe];
      e.status = 'idle';
      if (!r) break;
      let ready = true;
      for (const k in r.in) if (e.inb[k] < r.in[k]) { ready = false; break; }
      if (ready || e.progress > 0) {
        if (e.outCount >= OUT_BUF) e.status = 'full';
        else {
          const f = powerFactor(e);
          if (f > 0 && e.progress === 0) { for (const k in r.in) { e.inb[k] -= r.in[k]; g.cons[ITEM_NUM[k]] += r.in[k]; } e.progress = 1e-9; }
          e.status = f > 0 ? 'work' : 'nopower';
          if (e.progress > 0) e.progress += (f * (e.def.speed || 1)) / (r.time * UPS);
          if (e.progress >= 1) { e.progress = 0; e.outCount += r.n; g.prod[ITEM_NUM[r.out]] += r.n; }
        }
      }
      if (e.outCount > 0) {
        const [tx, ty] = g.outputTile(e);
        if (g.pushTo(tx, ty, r.out, e.dir)) e.outCount--;
        else if (e.status !== 'work' && e.status !== 'nopower') e.status = 'full';
      }
      break;
    }
    case 'port': updatePort(g, e); break;
    case 'lamp': {
      const on = (g.light ?? 1) < 0.6;
      const f = on ? powerFactor(e) : 1;
      e.status = !on ? 'idle' : f > 0 ? 'work' : 'nopower';
      break;
    }
    case 'inserter': {
      const f = powerFactor(e);
      if (f <= 0) { e.status = 'nopower'; break; }
      if (e.progress < 1) { e.progress = Math.min(1, e.progress + (e.def.rate * 2 * f) / UPS); e.status = 'work'; break; }
      // en la posición de coger (progress = 1): intenta pasar un objeto
      const item = inserterMove(g, e);
      if (item) { e.held = item; e.progress = -1; e.status = 'work'; } else e.status = 'idle';
      break;
    }
    case 'launcher': {
      if (e.fx > 0) e.fx -= 1 / UPS;
      const need = LAUNCHES[g.launches];
      if (!need) { e.status = 'done'; break; }
      if (e.mods < need) { e.status = 'idle'; break; }
      const f = powerFactor(e);
      e.status = f > 0 ? 'work' : 'nopower';
      e.charge += f / (LAUNCH_CHARGE * UPS);
      if (e.charge >= 1) {
        e.charge = 0;
        e.mods -= need;
        e.fx = 5;
        g.launches++;
        g.emit('launch', g.launches);
      }
      break;
    }
    case 'splitter': {
      if (!e.buf) break;
      const front = e.dir, sides = [(e.dir + 3) % 4, (e.dir + 1) % 4];
      // filtro: lo filtrado solo va delante y lo demás solo a los lados
      let dirs = e.filter ? (e.buf === e.filter ? [front] : sides) : [front, ...sides];
      if (e.prio && !e.filter && g.pushTo(e.x + DX[front], e.y + DY[front], e.buf, front)) { e.buf = null; break; }
      if (e.prio && !e.filter) dirs = sides;
      for (let k = 0; k < dirs.length; k++) {
        const d = dirs[(e.rr + k) % dirs.length];
        if (g.pushTo(e.x + DX[d], e.y + DY[d], e.buf, d)) { e.buf = null; if (dirs.length > 1) e.rr = (e.rr + k + 1) % dirs.length; break; }
      }
      break;
    }
    case 'underground': {
      if (e.mode !== 'in') break;
      const n = e.it.length;
      if (!n) break;
      const L = e.pair ? e.len + 1 : 0.5; // sin salida, se para en la boca
      const ip = e.ip, step = e.def.speed / UPS;
      let limit = L;
      for (let i = 0; i < n; i++) {
        const p = ip[i] + step;
        ip[i] = p < limit ? p : (limit > ip[i] ? limit : ip[i]);
        limit = ip[i] - GAP;
      }
      if (e.pair && ip[0] >= L) {
        const o = e.pair;
        if (g.pushTo(o.x + DX[o.dir], o.y + DY[o.dir], ITEM_IDS[e.it[0]], o.dir)) { e.it.shift(); ip.shift(); }
      }
      break;
    }
  }
}

function updatePort(g, e) {
  if (e.fly) { portFly(g, e); return; }
  if (e.mode === 'recv') {
    e.status = e.total ? 'work' : 'idle';
    if (!e.total) return;
    let k = null;
    for (const key in e.store) if (e.store[key] > 0) { k = key; break; }
    const [tx, ty] = g.outputTile(e);
    if (g.pushTo(tx, ty, k, e.dir)) {
      if (--e.store[k] === 0) delete e.store[k];
      e.total--;
    } else e.status = 'full';
    return;
  }
  {
    e.status = 'idle';
    if (!e.total) { e.wait = 0; return; }
    e.wait++;
    if (e.total < e.def.load && e.wait < 3 * UPS) return;
    const dst = g.pickPort(e);
    if (!dst) { e.status = 'nodest'; return; }
    let item = null;
    for (const key in e.store) if (!item || e.store[key] > e.store[item]) item = key;
    const n = Math.min(e.def.load, e.store[item], dst.def.capacity - dst.total - dst.reserved);
    if ((e.store[item] -= n) === 0) delete e.store[item];
    e.total -= n;
    dst.reserved += n;
    const sx = e.x + e.size / 2, sy = e.y + e.size / 2, dx = dst.x + dst.size / 2, dy = dst.y + dst.size / 2;
    e.fly = { dst, item, n, t: 0, len: Math.max(1, Math.hypot(dx - sx, dy - sy)), back: false, sx, sy, dx, dy };
    e.wait = 0;
  }
}

function portFly(g, e) {
  const f = e.fly;
  const pf = powerFactor(e);
  e.status = pf > 0 ? 'work' : 'nopower';
  f.t += (e.def.speed * pf) / UPS;
  if (f.t < f.len) return;
  if (!f.back) {
    const dst = f.dst;
    if (g.ents[dst.id] === dst) {
      dst.store[f.item] = (dst.store[f.item] || 0) + f.n;
      dst.total += f.n;
      dst.reserved = Math.max(0, dst.reserved - f.n);
    } else {
      e.store[f.item] = (e.store[f.item] || 0) + f.n;
      e.total += f.n;
    }
    f.n = 0; f.back = true; f.t = 0;
  } else e.fly = null;
}

// Brazo: coge de la casilla de detrás y deja en la de delante. Devuelve el objeto movido.
function inserterMove(g, e) {
  const r = e.def.reach || 1;
  const src = g.entityAt(e.x - DX[e.dir] * r, e.y - DY[e.dir] * r);
  const dst = g.entityAt(e.x + DX[e.dir] * r, e.y + DY[e.dir] * r);
  if (!src || !dst || src === dst) return null;
  const d = e.dir;
  const fl = e.filter;
  switch (src.kind) {
    case 'chest': case 'port': {
      for (const k in src.store) {
        if (fl && k !== fl) continue;
        if (src.store[k] > 0 && accept(g, dst, k, d)) {
          if (--src.store[k] === 0) delete src.store[k];
          src.total--;
          return k;
        }
      }
      return null;
    }
    case 'belt': {
      // coge el primer objeto de la cinta que le sirva a la máquina de delante
      const tried = new Set();
      for (let i = 0; i < src.it.length; i++) {
        const k = ITEM_IDS[src.it[i]];
        if ((fl && k !== fl) || tried.has(k)) continue;
        tried.add(k);
        if (accept(g, dst, k, d)) { src.it.splice(i, 1); src.ip.splice(i, 1); return k; }
      }
      return null;
    }
    case 'furnace':
      if (src.outCount > 0 && (!fl || fl === src.outType) && accept(g, dst, src.outType, d)) { src.outCount--; return src.outType; }
      return null;
    case 'crafter': {
      const out = src.recipe && RECIPES[src.recipe].out;
      if (src.outCount > 0 && (!fl || fl === out) && accept(g, dst, out, d)) { src.outCount--; return out; }
      return null;
    }
    case 'miner': case 'splitter':
      if (src.buf && (!fl || fl === src.buf) && accept(g, dst, src.buf, d)) { const k = src.buf; src.buf = null; return k; }
      return null;
  }
  return null;
}
