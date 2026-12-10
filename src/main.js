// Arranque, bucle principal y la interfaz (HUD, dron, objetivos y paneles).
import { HAND_RECIPES, FURNACE_RECIPES, BUILDINGS, ITEMS, ITEM_IDS, MILESTONES, RECIPES, RESOURCES, TASKS, TILE, UPS, REVEAL_R, MINE_RANGE, ROADMAP, FUEL, LAUNCHES } from './config.js';
import { Game, setItemNamer } from './sim.js';
import { Renderer, PORT_CH, PORT_COLORS } from './render.js';
import { Input } from './input.js';
import { buildSprites, toolIcon } from './sprites.js';
import { sfx, unlockAudio, isMuted, setMuted } from './audio.js';
import { buildingRates, recipeRate, throughput, fmtRate, fmtKw } from './rates.js';
import { saveLocal, loadLocal, clearLocal, exportFile, readFile } from './save.js';

const $ = (id) => document.getElementById(id);
const escapeHtml = (t) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const AUTOSAVE_S = 30;
const DIR_NAMES = ['→', '↓', '←', '↑'];
const STATUS_TEXT = {
  work: ['st-work', 'Trabajando', '✔'],
  idle: ['st-idle', 'Esperando material', '⏳'],
  full: ['st-full', 'Salida atascada: conecta una cinta o máquina donde apunta la flecha', '⛔'],
  empty: ['st-empty', 'Yacimiento agotado: muévelo a otra veta', '∅'],
  nopower: ['st-power', 'Sin energía: ponle un poste cerca conectado a la red', '⚡'],
  nowater: ['st-full', 'Sin agua: conéctala con tuberías a una bomba', '💧'],
  nofuel: ['st-idle', 'Sin combustible: llévale carbón o coque', '🔥'],
  done: ['st-work', 'Proyecto final completado', '★'],
  nodest: ['st-full', 'Sin destino: pon otro puerto del mismo canal en modo Recibir (y con sitio)', '⛔'],
};
// Pestañas del menú de construcción.
const CATS = [
  ['log', 'Logística', ['belt', 'underground', 'splitter', 'inserter', 'chest', 'port']],
  ['prod', 'Producción', ['miner', 'furnace', 'crafter', 'launcher']],
  ['ene', 'Energía', ['pole', 'pump', 'pipe', 'boiler', 'generator', 'solar', 'battery', 'fuelgen', 'reactor', 'lamp']],
];
const SHORT = {
  cinta: 'Cinta', cinta2: 'Cinta Mk2', cinta3: 'Cinta Mk3', tunel: 'Subterránea', divisor: 'Divisor', brazo: 'Brazo', brazo2: 'Brazo rápido',
  brazoL: 'Brazo largo', caja: 'Caja', caja2: 'Caja grande', puerto: 'Puerto', taladro: 'Taladro', taladro2: 'Taladro Mk2', pozo: 'Pozo',
  horno: 'Horno', horno2: 'Horno arco', prensa: 'Constructor', ensambladora: 'Ensambladora', ensambladora2: 'Ensambl. Mk2', refineria: 'Refinería',
  centrifugadora: 'Centrifugadora', catapulta: 'Catapulta', poste: 'Poste', torre: 'Torre AT', bomba: 'Bomba', tuberia: 'Tubería', caldera: 'Caldera',
  generador: 'Generador', solar: 'Panel solar', acumulador: 'Acumulador', genComb: 'Gen. combust.', reactor: 'Reactor', lampara: 'Lámpara',
};
const fmtNum = (n) => (n >= 10000 ? `${Math.floor(n / 1000)}k` : String(n));
const catOf = (id) => (CATS.find((c) => c[2].includes(BUILDINGS[id].kind)) || CATS[0])[0];
setItemNamer((k) => ITEMS[k].name);

class App {
  constructor() {
    this.sprites = buildSprites();
    this.itemImg = Object.fromEntries(ITEM_IDS.map((id) => [id, this.sprites.items[id].toDataURL()]));
    this.toolImg = {};
    for (const id of Object.keys(BUILDINGS)) if (!BUILDINGS[id].hidden) this.toolImg[id] = toolIcon(this.sprites, id);
    this.cat = 'log';
    this.state = { tool: null, dir: 0, erase: false, hover: null, preview: null, guide: null, selected: null, mining: null };
    this.joy = { x: 0, y: 0 };
    this.freeCam = false;
    const params = new URLSearchParams(location.search);
    this.bench = parseInt(params.get('bench') || '0', 10);
    const saved = this.bench ? null : loadLocal();
    let game = null;
    if (saved) { try { game = Game.load(saved); } catch (e) { console.warn('Partida antigua o dañada, empiezo nueva', e); } }
    this.renderer = new Renderer($('game'), game || new Game(), this.sprites);
    this.setGame(this.renderer.game);
    this.input = new Input($('game'), this);
    if (this.bench) this.buildBench(this.bench);
    this.bindUI();
    this.bindJoystick();
    this.bindMinimap();
    this.buildToolbar();
    this.refreshInv();
    this.refreshTask();
    this.lastSave = performance.now();
    this.acc = 0;
    this.last = performance.now();
    this.fps = { frames: 0, t: 0, value: 0, ups: 0, steps: 0, simMs: 0, drawMs: 0 };
    window.addEventListener('resize', () => this.renderer.resize());
    const flush = () => { if (!this.bench) saveLocal(this.game); };
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
    window.addEventListener('pagehide', flush);
    if (!game && !this.bench) this.openWelcome();
    requestAnimationFrame((t) => this.loop(t));
    window.factorium = this;
  }

  setGame(g) {
    this.game = g;
    g.on((type, data) => {
      if (type === 'changed' || type === 'craft') this.invDirty = true;
      else if (type === 'crafted') {
        this.invDirty = true;
        const d = g.drone;
        this.renderer.floater(data, d.x * TILE, d.y * TILE - 20);
        sfx('click');
      }
      else if (type === 'milestone') {
        this.toast(`Hito completado: ${data.name}. ¡Nuevos edificios abajo!`);
        sfx('milestone');
        this.buildToolbar(data.unlocks);
      } else if (type === 'delivered') {
        const now = performance.now();
        if (!this._lastFloat || now - this._lastFloat > 140) {
          this._lastFloat = now;
          const h = g.hub;
          this.renderer.floater(data, (h.x + 1.5 + (Math.random() - 0.5)) * TILE, (h.y + 1) * TILE);
        }
      } else if (type === 'depleted') this.renderer.invalidateTile(data);
      else if (type === 'launch') {
        sfx('launch');
        if (!this.bench) saveLocal(g);
        setTimeout(() => this.openLaunch(data), 3500);
      }
    });
    if (this.renderer.game !== g) this.renderer.setGame(g);
    this.freeCam = false;
    const d = g.drone;
    this.renderer.cam.x = d.x * TILE;
    this.renderer.cam.y = d.y * TILE;
    this.renderer.cam.z = window.innerWidth < 700 ? 0.85 : 1.1;
    this.closeSheet();
  }

  // ---------- Bucle ----------
  loop(now) {
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.input.update(dt);
    this.updateDrone(dt);
    this.acc += dt;
    const t0 = performance.now();
    let steps = 0;
    while (this.acc >= 1 / UPS && steps < 6) { this.game.step(); this.acc -= 1 / UPS; steps++; }
    if (steps === 6) this.acc = 0;
    const t1 = performance.now();
    this.state.showRange = !!this.input.mineTile;
    this.renderer.draw(this.state, dt);
    const t2 = performance.now();
    const f = this.fps;
    f.frames++; f.steps += steps; f.simMs += t1 - t0; f.drawMs += t2 - t1; f.t += dt;
    if (f.t >= 0.5) {
      f.value = f.frames / f.t; f.ups = f.steps / f.t;
      f.sim = f.simMs / f.frames; f.draw = f.drawMs / f.frames;
      f.frames = f.steps = f.simMs = f.drawMs = f.t = 0;
      if (!$('debug').classList.contains('hidden')) this.updateDebug();
      this.refreshTask();
      this.updateClock();
      if (this.state.selected) this.renderSheet();
    }
    if (this.renderer.frame % 8 === 0) this.renderer.drawMinimap($('minimap'), this.state);
    if (this.invDirty || this.renderer.frame % 15 === 0) { this.refreshInv(); this.invDirty = false; }
    if (!this.bench && now - this.lastSave > AUTOSAVE_S * 1000) { saveLocal(this.game); this.lastSave = now; }
    requestAnimationFrame((t) => this.loop(t));
  }

  updateDrone(dt) {
    const d = this.game.drone;
    const m = this.input.moveVec || { x: 0, y: 0 };
    let mx = m.x + this.joy.x, my = m.y + this.joy.y;
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    const speed = m.fast ? 13 : 8;
    // inercia suave
    d.vx += (mx * speed - d.vx) * Math.min(1, dt * 8);
    d.vy += (my * speed - d.vy) * Math.min(1, dt * 8);
    const w = this.game.world;
    d.x = Math.max(0.5, Math.min(w.w - 0.5, d.x + d.vx * dt));
    d.y = Math.max(0.5, Math.min(w.h - 0.5, d.y + d.vy * dt));
    if (Math.hypot(d.vx, d.vy) > 0.5) {
      const target = Math.atan2(d.vy, d.vx);
      let diff = target - d.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      d.angle += diff * Math.min(1, dt * 10);
    }
    if (len > 0.1) this.freeCam = false;
    const tx = d.x | 0, ty = d.y | 0;
    if (tx !== this._rx || ty !== this._ry) {
      this._rx = tx; this._ry = ty;
      if (w.reveal(d.x, d.y, REVEAL_R)) this.renderer.markDirty(d.x - REVEAL_R - 1, d.y - REVEAL_R - 1, d.x + REVEAL_R + 1, d.y + REVEAL_R + 1);
    }
    const cam = this.renderer.cam;
    if (!this.freeCam) {
      const k = Math.min(1, dt * 6);
      cam.x += (d.x * TILE - cam.x) * k;
      cam.y += (d.y * TILE - cam.y) * k;
    }
    $('btnCenter').classList.toggle('hidden', !this.freeCam);
  }

  inMineRange(x, y) {
    const d = this.game.drone;
    return Math.hypot(x + 0.5 - d.x, y + 0.5 - d.y) <= MINE_RANGE;
  }

  updateClock() {
    const l = this.game.light ?? 1;
    const t = (((this.game.tick / UPS) / 300 + 0.3) % 1);
    const txt = `${l > 0.02 ? '☀' : '☾'} ${String(Math.floor((t * 24 + 6) % 24)).padStart(2, '0')}:00`;
    if ($('clock').textContent !== txt) $('clock').textContent = txt;
  }

  updateDebug() {
    const f = this.fps, g = this.game;
    let items = 0;
    for (const b of g.belts) items += b.it.length;
    $('debug').textContent = `${f.value.toFixed(0)} fps · ${f.ups.toFixed(0)} ups · sim ${f.sim.toFixed(2)} ms · dibujo ${f.draw.toFixed(2)} ms · ${g.belts.length} cintas · ${items} objetos`;
  }

  toggleDebug() { $('debug').classList.toggle('hidden'); this.updateDebug(); }

  // ---------- Acciones ----------
  selectTool(id) {
    this.state.tool = id;
    this.state.erase = false;
    if (id) {
      this.closeSheet();
      if (this.cat !== catOf(id)) { this.cat = catOf(id); this.buildToolbar(); }
    }
    this.syncButtons();
    this.renderBuildCard();
    this.updatePreview();
    this.hoverInfo();
  }

  toggleErase() {
    this.state.erase = !this.state.erase;
    if (this.state.erase) { this.state.tool = null; this.closeSheet(); }
    this.syncButtons();
    this.updatePreview();
    this.hoverInfo();
  }

  rotate(d = 1) {
    const sel = this.state.selected;
    if (!this.state.tool && sel) { this.rotateEntity(sel, d); return; }
    this.state.dir = (this.state.dir + d + 4) % 4;
    if (!this.state.tool && this.state.hover) {
      const e = this.game.entityAt(this.state.hover.x, this.state.hover.y);
      if (e) this.rotateEntity(e, d);
    }
    this.updatePreview();
    this.hoverInfo();
  }

  rotateEntity(e, d) {
    if (e.kind === 'hub') return;
    if (e.kind === 'underground') { this.hintMsg('Para girar una cinta subterránea, quítala y ponla otra vez', true); return; }
    e.dir = (e.dir + d + 4) % 4;
    this.game.orderDirty = true;
  }

  originFor(type, x, y) {
    const o = (BUILDINGS[type].size - 1) >> 1;
    return { x: x - o, y: y - o };
  }

  placeTool(x, y, silent = false) {
    const type = this.state.tool;
    if (!type) return;
    const o = this.originFor(type, x, y);
    const c = this.game.check(type, o.x, o.y, this.state.dir);
    if (!c.ok) {
      if (!silent || c.reason.startsWith('Faltan')) { this.hintMsg(c.reason, true); sfx('error', 0.4); }
      return;
    }
    const e = this.game.place(type, o.x, o.y, this.state.dir);
    if (e) {
      sfx(BUILDINGS[type].size === 1 ? 'belt' : 'place');
      for (let i = 0; i < 6; i++) this.renderer.puff((o.x + e.size / 2) * TILE, (o.y + e.size / 2) * TILE, 'dust');
      if (this.moving && this.moving === type) { this.moving = null; this.selectTool(null); }
    }
    this.invDirty = true;
  }

  erase(x, y) {
    const e = this.game.entityAt(x, y);
    if (e && this.game.remove(e)) {
      sfx('remove', 0.06);
      if (this.state.selected === e) this.closeSheet();
      this.invDirty = true;
    }
  }

  handMine(x, y) {
    const item = this.game.handMine(x, y);
    if (!item) return null;
    this.invDirty = true;
    sfx('mine');
    this.flashInv();
    const d = this.game.drone;
    this.renderer.floater(item, d.x * TILE, d.y * TILE - 20);
    return item;
  }

  tap(x, y, mined) {
    const e = this.game.entityAt(x, y);
    if (!e) {
      this.closeSheet();
      const w = this.game.world;
      if (!mined && w.inside(x, y) && w.resource[w.idx(x, y)] && !this.inMineRange(x, y)) {
        this.hintMsg('Demasiado lejos: acerca el dron (WASD o joystick)', true);
      }
      return;
    }
    if (e.kind === 'hub') { this.openMilestones(); return; }
    if (this.state.tool) this.selectTool(null);
    this.state.selected = e;
    this.renderSheet();
  }

  updatePreview() {
    const s = this.state;
    if (!s.tool || !s.hover) { s.preview = null; return; }
    const o = this.originFor(s.tool, s.hover.x, s.hover.y);
    const c = this.game.check(s.tool, o.x, o.y, s.dir);
    s.preview = [{ type: s.tool, x: o.x, y: o.y, dir: s.dir, ok: c.ok }];
  }

  // ---------- Panel de máquina ----------
  slot(item, n) { return `<span class="slot"><img src="${this.itemImg[item]}" alt="">${n}</span>`; }

  // Filas "entrada/min → salida/min". e = máquina (para avisar si va más lenta por energía).
  ratesHtml(lines, e, compact = false) {
    if (!lines || !lines.length) return '';
    const chip = ([k, v]) => k
      ? `<span class="rchip"><img src="${this.itemImg[k]}" alt="" title="${ITEMS[k].name}"><b>${fmtRate(v)}</b><small>/min</small></span>`
      : `<span class="rchip"><b>${fmtRate(v)}</b><small>/min de mineral</small></span>`;
    let h = `<div class="rates ${compact ? 'compact' : ''}">`;
    for (const l of lines) {
      h += `<div class="rline">${l.ins.map(chip).join('')}${l.ins.length && l.outs.length ? '<span class="rarrow">→</span>' : ''}${l.outs.map(chip).join('')}${l.note ? `<small class="rnote">${l.note}</small>` : ''}</div>`;
    }
    h += '</div>';
    if (e && e.net && e.net.ratio < 1 && e.def.power) h += `<div class="help bad">Ahora va al ${(e.net.ratio * 100) | 0}% por falta de energía</div>`;
    return h;
  }

  filterPicker(e) {
    let h = `<div class="help">Filtro: <b>${e.filter ? ITEMS[e.filter].name : 'ninguno'}</b></div><div class="filters">`;
    h += `<button class="btn ${!e.filter ? 'active' : ''}" data-filter="">✕</button>`;
    for (const id of ITEM_IDS) h += `<button class="btn ${e.filter === id ? 'active' : ''}" data-filter="${id}" title="${ITEMS[id].name}"><img src="${this.itemImg[id]}" alt=""></button>`;
    return h + '</div>';
  }

  renderSheet() {
    const e = this.state.selected;
    if (!e || this.game.ents[e.id] !== e) { this.closeSheet(); return; }
    const d = BUILDINGS[e.type];
    const st = STATUS_TEXT[e.status];
    let h = `<h3><img class="hicon" src="${this.toolImg[e.type]}" alt=""> ${d.name}</h3>`;
    if (st && e.kind !== 'chest' && e.kind !== 'belt' && e.kind !== 'splitter') {
      let txt = st[1];
      if (e.kind === 'crafter' && e.status === 'idle' && e.recipe) {
        const r = RECIPES[e.recipe];
        const lack = Object.keys(r.in).filter((k) => (e.inb[k] || 0) < r.in[k]);
        if (lack.length) txt = `Le falta: ${lack.map((k) => `<span class="chip-inline"><img src="${this.itemImg[k]}" alt="">${ITEMS[k].name}</span>`).join(' ')}`;
      }
      if (e.kind === 'furnace' && e.status === 'idle') txt = 'Esperando mineral: méteselo por cinta o con un brazo';
      h += `<div class="bigstatus ${st[0]}"><span class="sico">${st[2]}</span><span>${txt}</span></div>`;
    }
    const net = e.net;
    if (e.def.power || e.def.output || e.kind === 'pole' || e.kind === 'battery') {
      if (net) {
        const pct = (net.ratio * 100).toFixed(0);
        h += `<div class="help">⚡ Red: puede dar <b>${net.cap.toFixed(0)} kW</b>${net.solar > 0 ? ` (solar ${net.solar.toFixed(0)})` : ''} · consume <b>${(net.lastDemand || 0).toFixed(0)} kW</b>${net.ratio < 1 ? ` · <span class="bad">las máquinas van al ${pct}%</span>` : ''}</div>`;
        if (net.battMax) h += `<div class="help">🔋 Acumuladores: ${(net.batt / 1000).toFixed(1)} / ${(net.battMax / 1000).toFixed(0)} MJ${net.discharge > 0 ? ` · aportando ${net.discharge.toFixed(0)} kW` : ''}</div>`;
      } else if (e.kind !== 'pole') h += `<div class="help bad">⚡ No está conectado a ninguna red</div>`;
      if (e.def.power) h += `<div class="help">Consume ${fmtKw(e.def.power)}</div>`;
    }
    switch (e.kind) {
      case 'boiler': {
        h += `<div class="slots">${e.fuelType ? this.slot(e.fuelType, e.fuel) : '<span class="slot">sin combustible</span>'}</div>`;
        h += this.ratesHtml(buildingRates('caldera'), e);
        h += `<div class="help">Agua: ${(e.water * 100).toFixed(0)}% · alimenta ${e.gens.length} de 2 generadores · quema carbón o coque (que le llegue por cinta).</div>`;
        break;
      }
      case 'reactor': h += this.ratesHtml(buildingRates('reactor'), e) + `<div class="slots">${e.fuelType ? this.slot(e.fuelType, e.fuel) : '<span class="slot">sin celdas</span>'}</div><div class="help">Agua: ${((e.water || 0) * 100).toFixed(0)}% · cada celda dura unos 13 minutos a plena carga.</div>`; break;
      case 'fuelgen': h += this.ratesHtml(buildingRates('genComb'), e) + `<div class="slots">${e.fuelType ? this.slot(e.fuelType, e.fuel) : '<span class="slot">sin combustible</span>'}</div><div class="help">Llévale Combustible por cinta. Da hasta 1500 kW.</div>`; break;
      case 'generator': h += `<div class="help">${e.boiler ? `Recibe vapor de una caldera · da ${(e.avail || 0).toFixed(0)} kW disponibles` : '<span class="bad">Necesita una caldera tocándolo</span>'}</div>`; break;
      case 'solar': h += `<div class="help">Ahora da ${(e.def.output * (this.game.light || 0)).toFixed(0)} de 60 kW (${this.game.light > 0.02 ? 'de día' : 'de noche'}).</div>`; break;
      case 'battery': h += `<div class="help">Carga: ${((e.charge / e.def.capacity) * 100).toFixed(0)}% · ${e.status === 'work' ? 'cargando' : e.status === 'discharge' ? 'descargando' : 'en reposo'}</div>`; break;
      case 'pump': h += '<div class="help">Saca agua para hasta 4 calderas conectadas con tuberías.</div>'; break;
      case 'pipe': h += '<div class="help">Une bombas y calderas.</div>'; break;
      case 'pole': h += `<div class="help">Da energía a lo que esté en su zona azul y se conecta solo a postes cercanos (hasta ${d.wire} casillas).</div>`; break;
      case 'lamp': h += '<div class="help">Se enciende sola cuando anochece.</div>'; break;
      case 'miner': {
        const w = this.game.world;
        let left = 0;
        for (const k of e.tiles) left += w.amount[k];
        h += this.ratesHtml(buildingRates(e.type, { item: e.item }), e);
        h += `<div class="help">Quedan <b>${left}</b> unidades en el yacimiento bajo el taladro.</div>`;
        break;
      }
      case 'furnace': {
        h += '<div class="slots">';
        h += e.inType ? this.slot(e.inType, e.inCount) : '<span class="slot">vacío</span>';
        h += '<span class="arrow">→</span>';
        h += e.outCount ? this.slot(e.outType, e.outCount) : '<span class="slot">—</span>';
        h += '</div>';
        const fin = e.inType || (e.outType && Object.keys(FURNACE_RECIPES).find((k) => FURNACE_RECIPES[k].out === e.outType));
        h += fin ? this.ratesHtml(buildingRates(e.type, { inType: fin }), e) : '';
        h += `<div class="help">Funde solo lo que le llegue:</div>${this.ratesHtml(buildingRates(e.type), null, true)}`;
        break;
      }
      case 'crafter': {
        const r = RECIPES[e.recipe];
        h += '<div class="slots">';
        h += Object.entries(r.in).map(([k, v]) => this.slot(k, `${e.inb[k]}/${v}`)).join('');
        h += `<span class="arrow">→</span>${this.slot(r.out, e.outCount)}</div>`;
        h += `<div class="bar"><i style="width:${(e.progress * 100) | 0}%"></i></div>`;
        h += this.ratesHtml([recipeRate(r, d.speed || 1)], e);
        h += '<div class="help">Elige qué fabrica (ritmo por minuto):</div><div class="recipes">';
        for (const [rid, rr] of Object.entries(RECIPES)) {
          if (rr.machine !== (d.recipesOf || e.type)) continue;
          const rt = recipeRate(rr, d.speed || 1);
          const ins = rt.ins.map(([k, v]) => `<span class="chip-inline"><img src="${this.itemImg[k]}" alt="">${fmtRate(v)}</span>`).join('');
          h += `<button class="btn ${rid === e.recipe ? 'active' : ''}" data-recipe="${rid}"><img src="${this.itemImg[rr.out]}" alt=""><span class="rname">${ITEMS[rr.out].name}<br><small>${ins} → <b>${fmtRate(rt.outs[0][1])}/min</b></small></span></button>`;
        }
        h += '</div>';
        break;
      }
      case 'chest': {
        const list = Object.entries(e.store).filter(([, v]) => v > 0);
        h += `<div class="status">${e.total}/${e.limit || d.capacity}</div><div class="slots">${list.map(([k, v]) => this.slot(k, v)).join('') || 'vacía'}</div>`;
        h += `<div class="help">Límite de llenado (lo que entra por cinta o brazo):</div><div class="row">${[0, 10, 50, 100, 200, d.capacity >= 800 ? 800 : null].filter((v) => v !== null && v <= d.capacity).map((v) => `<button class="btn ${(e.limit || 0) === v ? 'active' : ''}" data-limit="${v}">${v || 'Sin límite'}</button>`).join('')}</div>`;
        break;
      }
      case 'port': {
        const list = Object.entries(e.store).filter(([, v]) => v > 0);
        h += `<div class="row">${['send', 'recv'].map((m) => `<button class="btn ${e.mode === m ? 'active' : ''}" data-mode="${m}">${m === 'send' ? '▲ Enviar' : '▼ Recibir'}</button>`).join('')}</div>`;
        h += `<div class="row">Canal ${PORT_CH.map((c, i) => `<button class="btn ${e.ch === i ? 'active' : ''}" data-ch="${i}" style="color:${PORT_COLORS[i]}">${c}</button>`).join('')}</div>`;
        h += `<div class="status">${e.total}/${d.capacity}</div><div class="slots">${list.map(([k, v]) => this.slot(k, v)).join('') || 'vacío'}</div>`;
        let peers = 0;
        for (const p of this.game.machines) if (p.kind === 'port' && p !== e && p.ch === e.ch && p.mode !== e.mode) peers++;
        h += `<div class="help">${e.mode === 'send'
          ? `Mete cosas por cinta. El dron lleva hasta ${d.load} por viaje al puerto en Recibir más cercano del canal ${PORT_CH[e.ch]} (${peers} disponibles).${e.fly ? ` En vuelo: ${e.fly.back ? 'volviendo' : `${e.fly.n} ${ITEMS[e.fly.item].name}`}.` : ''}`
          : `Saca por la flecha lo que traen los drones del canal ${PORT_CH[e.ch]} (${peers} puertos envían aquí). Apúntalo a la Baliza o a una cinta.`}</div>`;
        break;
      }
      case 'launcher': {
        const need = LAUNCHES[this.game.launches];
        h += `<div class="status">Lanzamientos: <b>${this.game.launches} de ${LAUNCHES.length}</b></div>`;
        if (need) {
          h += `<div class="slots">${this.slot('modulo', `${e.mods}/${need}`)}</div>`;
          h += `<div class="bar"><i style="width:${((e.mods / need) * 100) | 0}%"></i></div>`;
          h += `<div class="help">${e.mods < need ? `Llévale Módulos orbitales por cinta. Este lanzamiento necesita ${need}.` : `Cargando la catapulta: ${((e.charge * 100) | 0)}%`}</div>`;
          if (e.charge > 0) h += `<div class="bar"><i style="width:${(e.charge * 100) | 0}%;background:#4fd1bd"></i></div>`;
        } else h += '<div class="help">¡Has completado los 4 lanzamientos! Veyra ya tiene su enlace orbital. Puedes seguir ampliando la fábrica.</div>';
        break;
      }
      case 'inserter': h += `<div class="help">Coge de lo que tiene detrás (caja, cinta, horno, máquina) y lo deja en lo que tiene delante, en el sentido de la flecha. De una cinta coge solo lo que la máquina de delante necesita. Mueve hasta <b>${fmtRate(throughput(e.type))} objetos/min</b>.</div>` + this.filterPicker(e); break;
      case 'belt': h += `<div class="help">Lleva hasta <b>${fmtRate(throughput(e.type))} objetos/min</b>. Puede recibir por los lados.</div>`; break;
      case 'splitter':
        h += `<div class="help">Lo que entra por detrás sale por delante, izquierda y derecha, por turnos.</div>`;
        h += `<div class="row"><button class="btn ${e.prio ? 'active' : ''}" data-prio="1">${e.prio ? '★ Prioridad delante: sí' : '☆ Prioridad delante: no'}</button></div>`;
        h += `<div class="help">Con prioridad, todo va delante y solo sobra a los lados cuando delante está lleno. Con filtro, ese objeto va solo delante y el resto a los lados.</div>`;
        h += this.filterPicker(e);
        break;
      case 'underground':
        h += `<div class="help">${e.mode === 'in' ? (e.pair ? `Entrada unida a su salida (${e.len} casillas). Dentro: ${e.it.length}` : '<span class="bad">Entrada sin salida: pon otra cinta subterránea delante, en la misma dirección, a 5 casillas o menos.</span>') : (e.pair ? 'Salida unida a su entrada.' : '<span class="bad">Salida sin entrada.</span>')}</div>`;
        break;
    }
    const canCollect = ((e.kind === 'chest' || e.kind === 'port') && e.total) || (e.kind === 'furnace' && e.outCount) || (e.kind === 'crafter' && e.outCount);
    h += `<div class="row">${canCollect ? '<button class="btn primary" data-act="collect">Recoger</button>' : ''}
      <button class="btn" data-act="rotate">⟳ Girar</button><button class="btn" data-act="move">✥ Mover</button><button class="btn" data-act="delete">✖ Quitar</button></div>`;
    const body = $('sheetBody');
    if (body.innerHTML !== h) body.innerHTML = h;
    $('sheet').classList.remove('hidden');
    document.body.classList.add('sheet-open');
    body.onclick = (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.mode) e.mode = b.dataset.mode;
      if (b.dataset.prio) e.prio = !e.prio;
      if (b.dataset.limit !== undefined) e.limit = +b.dataset.limit || null;
      if (b.dataset.filter !== undefined) e.filter = b.dataset.filter || null;
      if (b.dataset.ch) e.ch = +b.dataset.ch;
      if (b.dataset.recipe) { this.game.setRecipe(e, b.dataset.recipe); this.invDirty = true; }
      const act = b.dataset.act;
      if (act === 'collect') {
        const before = { ...this.game.inv };
        if (e.kind === 'chest' || e.kind === 'port') { for (const k in e.store) this.game.inv[k] += e.store[k]; e.store = {}; e.total = 0; }
        else if (e.kind === 'furnace') { this.game.inv[e.outType] += e.outCount; e.outCount = 0; }
        else if (e.kind === 'crafter') { this.game.inv[RECIPES[e.recipe].out] += e.outCount; e.outCount = 0; }
        const got = ITEM_IDS.reduce((a, k) => a + this.game.inv[k] - before[k], 0);
        this.toast(`Recogidos ${got} objetos`);
        this.invDirty = true;
      }
      if (act === 'rotate') this.rotateEntity(e, 1);
      if (act === 'delete') { this.game.remove(e); this.closeSheet(); return; }
      if (act === 'move') {
        const type = e.type, dir = e.dir;
        this.game.remove(e);
        this.closeSheet();
        this.selectTool(type);
        this.state.dir = dir;
        this.moving = type;
        this.toast('Toca donde quieras ponerlo');
        return;
      }
      this.renderSheet();
    };
  }

  closeSheet() {
    this.state.selected = null;
    const s = $('sheet');
    if (s) s.classList.add('hidden');
    document.body.classList.remove('sheet-open');
  }

  // ---------- Objetivos ----------
  refreshTask() {
    const g = this.game;
    const task = TASKS[g.task];
    if (!task) {
      $('taskText').textContent = '🎯 Objetivos completados · queda la Catapulta orbital';
      $('taskBar').style.width = '100%';
      $('taskCount').textContent = '';
      return;
    }
    const cur = g.stats.delivered[task.item] || 0;
    if (cur >= task.n) {
      g.refund(task.reward);
      const rw = Object.entries(task.reward).map(([k, v]) => `${v} ${ITEMS[k].name}`).join(', ');
      this.toast(`✔ Objetivo cumplido${rw ? ' · Recompensa: ' + rw : ''}`);
      g.task++;
      sfx('task');
      // el siguiente objetivo cuenta desde cero
      g.stats.delivered = {};
      $('task').classList.remove('done'); void $('task').offsetWidth; $('task').classList.add('done');
      this.invDirty = true;
      if (!this.bench) saveLocal(g);
      this.refreshTask();
      return;
    }
    const text = `Entrega ${task.n} ${ITEMS[task.item].name} en la Baliza`;
    if (this._taskText !== text) {
      this._taskText = text;
      $('task').title = `Objetivo ${g.task + 1} de ${TASKS.length}: ${text}. Llévalo por cinta a la Baliza.`;
      $('taskText').innerHTML = `<span class="tnum">${g.task + 1}/${TASKS.length}</span><img src="${this.itemImg[task.item]}" alt=""><span class="ttext">Entrega <b>${task.n}</b> ${ITEMS[task.item].name}</span>`;
    }
    $('taskBar').style.width = `${Math.min(100, (cur / task.n) * 100)}%`;
    $('taskCount').textContent = `${cur} / ${task.n}`;
  }

  // ---------- Textos de ayuda ----------
  // Coste en fichas: icono, nombre, tienes/necesitas (rojo si falta).
  costHtml(cost) {
    const st = this.game.stock();
    const parts = Object.entries(cost).map(([k, v]) => {
      const have = st[k] || 0;
      const ok = have >= v;
      return `<span class="cchip ${ok ? 'ok' : 'no'}" title="${ITEMS[k].name}"><img src="${this.itemImg[k]}" alt=""><span class="cname">${ITEMS[k].name}</span><b>${v}</b><small>${ok ? '✔' : ''} tienes ${fmtNum(have)}</small></span>`;
    });
    return parts.join('') || '<span class="cchip ok">Gratis</span>';
  }

  renderBuildCard() {
    const id = this.state.tool;
    const card = $('buildcard');
    if (!id) { card.classList.add('hidden'); this._card = ''; return; }
    const d = BUILDINGS[id], g = this.game;
    const can = g.canAfford(d.cost);
    const plan = can ? null : g.planCraft(d.cost);
    let rates = '';
    if (d.kind === 'belt' || d.kind === 'underground' || d.kind === 'inserter') rates = `<div class="rates"><div class="rline"><span class="rchip"><b>${fmtRate(throughput(id))}</b><small> objetos/min</small></span></div></div>`;
    else if (d.output) rates = `<div class="rates"><div class="rline"><span class="rchip">⚡ <b>${fmtKw(d.output)}</b></span></div></div>`;
    if (d.kind === 'miner' || d.kind === 'furnace' || d.kind === 'crafter' || d.kind === 'boiler' || d.kind === 'fuelgen' || d.kind === 'reactor') {
      const lines = buildingRates(id);
      rates = this.ratesHtml(d.kind === 'furnace' ? lines.slice(0, 2) : lines, null, true);
    }
    const power = d.power ? `<span class="pw">⚡ ${fmtKw(d.power)}</span>` : '';
    let foot;
    if (can) foot = `<div class="cfoot ok">✔ Toca el mapa para colocarlo${d.kind === 'belt' || d.kind === 'pipe' ? ' (arrastra para trazar)' : ''}</div>`;
    else if (plan) {
      const what = plan.crafts.filter(([k]) => d.cost[k]).map(([k, n]) => `${n * RECIPES[k].n} ${ITEMS[k].name}`).join(', ') || 'las piezas';
      foot = `<button class="btn primary cfoot" data-craftfor="${id}">🛠 Fabricar a mano lo que falta (${what})</button>`;
    } else foot = `<div class="cfoot no">Te faltan materiales (cuentan tu inventario y tus cajas)</div>`;
    const h = `<div class="chead"><img src="${this.toolImg[id]}" alt=""><div><b>${d.name}</b>${power}<div class="cdesc">${d.desc}</div></div></div>${rates}<div class="costs">${this.costHtml(d.cost)}</div>${foot}`;
    if (h !== this._card) {
      this._card = h;
      card.innerHTML = h;
      const b = card.querySelector('[data-craftfor]');
      if (b) b.onclick = () => { if (g.craft(BUILDINGS[b.dataset.craftfor].cost)) { this.toast('Fabricando a mano… mira el 🎒'); sfx('click'); } this.renderBuildCard(); };
    }
    card.classList.remove('hidden');
  }

  hoverInfo() {
    const s = this.state;
    if (s.erase) { this.hintHtml('Modo quitar: toca o arrastra sobre edificios. Recuperas todo el material.'); return; }
    if (s.tool) { this.hintHtml(''); return; }
    if (!s.hover) { this.hintHtml(''); return; }
    const w = this.game.world;
    if (w.inside(s.hover.x, s.hover.y)) {
      const k = w.idx(s.hover.x, s.hover.y);
      if (!w.explored[k]) { this.hintHtml('Zona sin explorar'); return; }
      const e = this.game.entityAt(s.hover.x, s.hover.y);
      if (e) { this.hintHtml(`<b>${BUILDINGS[e.type].name}</b> · toca para ver detalles`); return; }
      const r = w.resource[k];
      if (r) { this.hintHtml(`<b>${RESOURCES[r].name}</b> · quedan ${w.amount[k]} · mantén pulsado para extraer o pon un taladro`); return; }
    }
    this.hintHtml('');
  }

  hintHtml(h) { if (this._hint !== h) { $('hint').innerHTML = h; this._hint = h; } }
  hintMsg(text, bad) { this.hintHtml(bad ? `<span class="bad">${text}</span>` : text); clearTimeout(this._ht); this._ht = setTimeout(() => this.hoverInfo(), 1800); }

  toast(text) {
    const d = document.createElement('div');
    d.textContent = text;
    $('toast').appendChild(d);
    while ($('toast').children.length > 3) $('toast').firstChild.remove();
    setTimeout(() => d.remove(), 3000);
  }

  // ---------- HUD ----------
  bindUI() {
    $('btnRotate').onclick = () => this.rotate(1);
    $('btnErase').onclick = () => this.toggleErase();
    $('btnCancel').onclick = () => { this.moving = null; this.selectTool(null); };
    $('btnMilestones').onclick = () => this.openMilestones();
    $('btnMenu').onclick = () => this.openMenu();
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    $('btnStats').onclick = () => this.openStats();
    $('btnMarks').onclick = () => this.openMarkers();
    $('btnPower').onclick = () => this.togglePowerView();
    $('btnCenter').onclick = () => { this.freeCam = false; };
    $('panelClose').onclick = () => this.closePanel();
    $('sheetClose').onclick = () => this.closeSheet();
    $('btnInv').onclick = () => this.toggleInventory();
    $('task').onclick = () => this.toast(`${$('task').title}`);
    $('panel').addEventListener('pointerdown', (e) => { if (e.target.id === 'panel') this.closePanel(); });
    $('importFile').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        const data = await readFile(f);
        this.setGame(Game.load(data));
        saveLocal(this.game);
        this.buildToolbar();
        this.closePanel();
        this.toast('Partida importada');
      } catch {
        this.toast('Ese archivo no es una partida válida');
      }
      e.target.value = '';
    });
  }

  bindJoystick() {
    const pad = $('joy'), knob = $('joyKnob');
    let id = null;
    const set = (e) => {
      const r = pad.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      let dx = e.clientX - cx, dy = e.clientY - cy;
      const max = r.width / 2 - 10;
      const l = Math.hypot(dx, dy);
      if (l > max) { dx = (dx / l) * max; dy = (dy / l) * max; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const nx = dx / max, ny = dy / max;
      const dead = Math.hypot(nx, ny) < 0.15;
      this.joy.x = dead ? 0 : nx; this.joy.y = dead ? 0 : ny;
    };
    pad.addEventListener('pointerdown', (e) => { id = e.pointerId; pad.setPointerCapture(id); set(e); e.preventDefault(); });
    pad.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    const end = (e) => { if (e.pointerId !== id) return; id = null; this.joy.x = this.joy.y = 0; knob.style.transform = ''; };
    pad.addEventListener('pointerup', end);
    pad.addEventListener('pointercancel', end);
  }

  bindMinimap() {
    const mm = $('minimap');
    const go = (e) => {
      const r = mm.getBoundingClientRect();
      const v = this.renderer.miniView || { x0: 0, y0: 0, size: this.game.world.w };
      this.renderer.cam.x = (v.x0 + ((e.clientX - r.left) / r.width) * v.size) * TILE;
      this.renderer.cam.y = (v.y0 + ((e.clientY - r.top) / r.height) * v.size) * TILE;
      this.freeCam = true;
    };
    let down = false;
    mm.addEventListener('pointerdown', (e) => { down = true; mm.setPointerCapture(e.pointerId); go(e); });
    mm.addEventListener('pointermove', (e) => { if (down) go(e); });
    mm.addEventListener('pointerup', () => { down = false; });
  }

  buildToolbar(fresh = []) {
    this.fresh = new Set([...(this.fresh || []), ...fresh]);
    if (fresh.length) this.cat = catOf(fresh[0]);
    const cats = $('cats');
    cats.innerHTML = '';
    for (const [cid, name, kinds] of CATS) {
      const ids = Object.keys(BUILDINGS).filter((id) => !BUILDINGS[id].hidden && this.game.unlocked.has(id) && kinds.includes(BUILDINGS[id].kind));
      if (!ids.length) continue;
      const b = document.createElement('button');
      b.className = 'cat' + (this.cat === cid ? ' active' : '') + (ids.some((id) => this.fresh.has(id)) ? ' new' : '');
      b.textContent = name;
      b.onclick = () => { this.cat = cid; this.buildToolbar(); };
      cats.appendChild(b);
    }
    const tb = $('toolbar');
    tb.innerHTML = '';
    const kinds = CATS.find((c) => c[0] === this.cat)[2];
    for (const [id, d] of Object.entries(BUILDINGS)) {
      if (d.hidden || !this.game.unlocked.has(id) || !kinds.includes(d.kind)) continue;
      const b = document.createElement('button');
      b.className = 'btn tool' + (this.fresh.has(id) ? ' new' : '');
      b.dataset.id = id;
      b.title = `${d.name}${d.key ? ` (${d.key})` : ''}`;
      b.innerHTML = `${d.key ? `<span class="key">${d.key}</span>` : ''}<img src="${this.toolImg[id]}" alt=""><span class="tname">${SHORT[id] || d.name}</span>`;
      b.onclick = () => { this.fresh.delete(id); b.classList.remove('new'); this.moving = null; this.selectTool(this.state.tool === id ? null : id); };
      tb.appendChild(b);
    }
    this.syncButtons();
  }

  syncButtons() {
    const g = this.game;
    for (const b of $('toolbar').children) {
      const cost = BUILDINGS[b.dataset.id].cost;
      const can = g.canAfford(cost);
      b.classList.toggle('active', b.dataset.id === this.state.tool);
      b.classList.toggle('poor', !can && !g.planCraft(cost));
      b.classList.toggle('craftable', !can && !!g.planCraft(cost));
    }
    $('btnErase').classList.toggle('active', this.state.erase);
    const next = g.nextMilestone();
    $('btnMilestones').classList.toggle('ready', !!(next && next.cost && g.canAfford(next.cost)));
  }

  refreshInv() {
    const g = this.game;
    const q = g.craftQ[0];
    const ring = $('craftRing');
    if (q) {
      const pct = (q.t / (RECIPES[q.r].time)) * 100;
      ring.style.background = `conic-gradient(var(--teal) ${pct}%, transparent 0)`;
      ring.className = 'on';
      ring.dataset.n = g.craftQ.reduce((a, c) => a + c.n, 0);
    } else ring.className = '';
    this.syncButtons();
    this.renderBuildCard();
    if (this.panelKind === 'milestones') this.openMilestones();
    if (this.panelKind === 'inv') this.openInventory();
  }

  flashInv() {
    const b = $('btnInv');
    b.classList.add('flash');
    clearTimeout(this._fl);
    this._fl = setTimeout(() => b.classList.remove('flash'), 200);
  }

  // ---------- Inventario ----------
  toggleInventory() {
    if (this.panelKind === 'inv') this.closePanel(); else { this.invTab = this.invTab || 'inv'; this.openInventory(); }
  }

  openInventory(tab) {
    if (tab) this.invTab = tab;
    const g = this.game, st = g.stock();
    let body = `<h2>🎒 Inventario</h2>
      <div class="row tabs">${[['inv', 'Objetos'], ['craft', '🛠 Fabricar a mano']].map(([t, n]) => `<button class="btn ${this.invTab === t ? 'active' : ''}" data-tab="${t}">${n}</button>`).join('')}</div>`;
    if (g.craftQ.length) {
      body += '<div class="queue">';
      g.craftQ.forEach((q, i) => {
        const pct = i === 0 ? (q.t / RECIPES[q.r].time) * 100 : 0;
        body += `<button class="qitem" data-cancel="1" title="Toca para cancelar"><img src="${this.itemImg[q.r]}" alt=""><b>${q.n}</b><i style="width:${pct}%"></i></button>`;
      });
      body += '<button class="btn" data-cancel="1">✕ Cancelar</button></div>';
    }
    if (this.invTab !== 'craft') {
      const ids = ITEM_IDS.filter((k) => (st[k] || 0) > 0);
      body += `<p class="help">Lo que llevas en el dron. Al construir se gasta de aquí y, si falta, de tus cajas. Lo que minas a mano y lo que llega a la Baliza viene aquí.</p><div class="igrid">`;
      for (const k of ids) {
        const inCh = st[k] - (g.inv[k] || 0);
        body += `<div class="icell" title="${ITEMS[k].name}"><img src="${this.itemImg[k]}" alt=""><b>${fmtNum(g.inv[k] || 0)}</b>${inCh ? `<small>+${fmtNum(inCh)} 📦</small>` : ''}<span>${ITEMS[k].name}</span></div>`;
      }
      body += `</div>${ids.length ? '<p class="help">📦 = guardado en cajas (también cuenta para construir).</p>' : '<p class="help">Vacío. Mantén pulsado sobre un recurso cerca del dron para extraerlo.</p>'}`;
    } else {
      body += `<p class="help">Fabrica piezas con lo que tienes, sin máquina (más lento). Si faltan piezas intermedias, también las fabrica.</p><div class="crafts">`;
      for (const rid of HAND_RECIPES) {
        const r = RECIPES[rid];
        const can1 = !!g.planCraft({ [rid]: r.n }, true);
        const ins = Object.entries(r.in).map(([k, v]) => `<span class="cchip ${(st[k] || 0) >= v ? 'ok' : can1 ? 'mid' : 'no'}"><img src="${this.itemImg[k]}" alt="">${v}</span>`).join('');
        const btns = [1, 5, 20].map((n) => `<button class="btn" data-craft="${rid}" data-n="${n}" ${g.planCraft({ [rid]: r.n * n }, true) ? '' : 'disabled'}>+${n * r.n}</button>`).join('');
        body += `<div class="crow"><img src="${this.itemImg[rid]}" alt=""><div class="cinfo"><b>${ITEMS[rid].name}</b> <small>tienes ${fmtNum(st[rid] || 0)} · ${String(r.time).replace('.', ',')} s</small><div>${ins}</div></div><div class="cbtns">${btns}</div></div>`;
      }
      body += '</div><p class="help">Los lingotes, el acero y el coque solo se hacen en hornos.</p>';
    }
    const box = document.querySelector('.panel-box');
    const scroll = this.panelKind === 'inv' ? box.scrollTop : 0;
    if (this.panelKind !== 'inv' || this._invBody !== body) {
      this._invBody = body;
      this.showPanel('inv', body);
      box.scrollTop = scroll;
    }
    $('panelBody').onclick = (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.tab) { this.openInventory(b.dataset.tab); return; }
      if (b.dataset.cancel) { g.cancelCraft(); this.openInventory(); return; }
      if (b.dataset.craft) {
        const r = RECIPES[b.dataset.craft];
        if (g.craft({ [b.dataset.craft]: r.n * +b.dataset.n }, true)) sfx('click');
        this.openInventory();
      }
    };
  }

  // ---------- Paneles ----------
  showPanel(kind, html) {
    this.panelKind = kind;
    $('panelBody').innerHTML = html;
    $('panel').classList.remove('hidden');
  }

  closePanel() { $('panel').classList.add('hidden'); this.panelKind = null; this._invBody = null; $('panelBody').onclick = null; }

  openWelcome() {
    const touch = matchMedia('(pointer: coarse)').matches;
    this.showPanel('welcome', `<h2>Has aterrizado en Veyra</h2>
      <p>Eres un dron constructor. Tu misión: extraer los recursos del planeta y montar una fábrica cada vez más grande.</p>
      <div class="help">
        <p><b>Moverte:</b> ${touch ? 'joystick abajo a la izquierda · arrastra el mapa para mirar · dos dedos para zoom' : 'WASD o flechas · arrastra el mapa para mirar · rueda para zoom'}.</p>
        <p><b>Extraer a mano:</b> acércate a un recurso y mantén pulsado encima. Va a tu inventario 🎒.</p>
        <p><b>Construir:</b> elige un edificio abajo (Logística, Producción, Energía) y toca el mapa. La tarjeta te dice cuánto cuesta (en rojo lo que falta) y cuánto produce por minuto. Se paga de tu inventario y de tus cajas, estés donde estés.</p>
        <p><b>Fabricar a mano:</b> en el 🎒 puedes hacer placas, engranajes y otras piezas sin máquina. Si a un edificio le faltan piezas, la tarjeta te ofrece fabricarlas.</p>
        <p><b>Máquinas:</b> sacan lo que producen por la flecha naranja: pon delante una cinta u otra máquina. Si una se para, verás encima qué le falta.</p>
        <p><b>Energía:</b> taladros, hornos y fábricas necesitan electricidad. Al principio la Baliza da un poco a su alrededor; con postes la llevas más lejos. Después tendrás que montar tu central de vapor con carbón y agua.</p>
        <p><b>La niebla</b> esconde lo que aún no has explorado. Los yacimientos se agotan: tendrás que buscar más.</p>
        <p><b>Objetivo:</b> arriba a la izquierda verás qué entregar en la Baliza. Cómo lo consigas es cosa tuya.</p>
      </div>
      <button class="btn primary" id="wGo" style="margin-top:10px;width:100%">¡A trabajar!</button>`);
    $('wGo').onclick = () => this.closePanel();
  }

  openMilestones() {
    const g = this.game;
    const next = g.nextMilestone();
    const done = MILESTONES.slice(0, g.milestone + 1).map((m) => `<li>${m.name}</li>`).join('');
    let body = '';
    if (next && next.cost) {
      const rows = Object.entries(next.cost).map(([k, v]) => {
        const have = Math.min(v, g.stock()[k] || 0);
        return `<div class="req"><img src="${this.itemImg[k]}" alt=""><div>${ITEMS[k].name}<div class="bar"><i style="width:${(have / v) * 100}%"></i></div></div><b>${have}/${v}</b></div>`;
      }).join('');
      const unl = next.unlocks.map((u) => BUILDINGS[u].name).join(', ');
      body = `<h2>Hito ${g.milestone + 1}: ${next.name}</h2><p>${next.text}</p>${rows}
        <p>Desbloquea: <b>${unl}</b></p>
        <button class="btn primary" id="btnDeliver" ${g.canAfford(next.cost) ? '' : 'disabled'}>Entregar y desbloquear</button>`;
    } else if (next) {
      body = `<h2>${next.name}</h2><p>${next.text}</p>`;
    }
    if (ROADMAP.length) body += `<b>Próximamente</b><ul class="help">${ROADMAP.map((r) => `<li>${r}</li>`).join('')}</ul>`;
    if (g.unlocked.has('catapulta')) {
      const need = LAUNCHES[g.launches];
      body += `<h2>Catapulta orbital</h2><p>Lanzamientos: <b>${g.launches} de ${LAUNCHES.length}</b>${need ? ` · el siguiente necesita ${need} Módulos orbitales` : ' · ¡completado!'}</p>`;
    } else if (!next) body += '<p class="help">Has desbloqueado todo.</p>';
    body += `<p class="help">Los materiales salen de tu inventario 🎒 y de tus cajas. Lo que llega a la Baliza por cinta va a tu inventario.</p><b>Completados</b><ul class="done-list">${done}</ul>`;
    const box = document.querySelector('.panel-box');
    const scroll = $('panel').classList.contains('hidden') ? 0 : box.scrollTop;
    this.showPanel('milestones', body);
    box.scrollTop = scroll;
    const btn = $('btnDeliver');
    if (btn) btn.onclick = () => { if (g.completeMilestone()) { saveLocal(g); this.openMilestones(); } };
  }

  openLaunch(n) {
    const total = LAUNCHES.length;
    if (n >= total) {
      this.showPanel('launch', `<h2>¡Proyecto final completado!</h2>
        <p>Los ${total} cargamentos de Módulos orbitales ya están en órbita. Tu fábrica en Veyra ha cumplido su misión.</p>
        <p class="help">Tiempo de juego: ${Math.floor(this.game.tick / UPS / 3600)} h ${Math.floor((this.game.tick / UPS / 60) % 60)} min. Puedes seguir jugando y ampliando la fábrica.</p>
        <button class="btn primary" id="lGo" style="width:100%">Seguir jugando</button>`);
    } else {
      this.showPanel('launch', `<h2>Lanzamiento ${n} de ${total}</h2>
        <p>¡Cargamento en órbita! El siguiente necesita <b>${LAUNCHES[n]} Módulos orbitales</b>.</p>
        <button class="btn primary" id="lGo" style="width:100%">Seguir</button>`);
    }
    $('lGo').onclick = () => this.closePanel();
  }

  togglePowerView() {
    this.state.showPower = !this.state.showPower;
    $('btnPower').classList.toggle('active', this.state.showPower);
    this.toast(this.state.showPower ? 'Vista de red: cada color es una red; en rojo, redes sin energía suficiente o máquinas sin conectar' : 'Vista de red desactivada');
  }

  // ---------- Marcadores ----------
  openMarkers() {
    const g = this.game;
    const cols = ['#4fd1bd', '#f2c14a', '#ff7a5a', '#b48cff', '#7ad04a', '#5aa0ff'];
    this.markColor = this.markColor || cols[0];
    const list = g.markers.map((m, i) => `<div class="mrow"><span class="dot" style="background:${m.color}"></span><span class="mname">${escapeHtml(m.name || 'Sin nombre')}</span><small>${m.x}, ${m.y}</small>
      <button class="btn" data-go="${i}">Ir</button><button class="btn" data-del="${i}">✖</button></div>`).join('');
    this.showPanel('markers', `<h2>Marcadores</h2>
      <p class="help">Pon una marca donde estás mirando (el centro de la pantalla) para encontrarla luego. Sale en el mapa y en el minimapa.</p>
      <div class="row"><input id="mkName" maxlength="24" placeholder="Nombre (p. ej. Uranio)" class="txt"></div>
      <div class="row">${cols.map((c) => `<button class="btn colbtn ${c === this.markColor ? 'active' : ''}" data-col="${c}" style="background:${c}"></button>`).join('')}</div>
      <button class="btn primary" id="mkAdd" style="width:100%">📍 Marcar aquí</button>
      <div class="mlist">${list || '<p class="help">Aún no tienes marcadores.</p>'}</div>`);
    $('panelBody').onclick = (ev) => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.col) { this.markColor = b.dataset.col; const n = $('mkName').value; this.openMarkers(); $('mkName').value = n; return; }
      if (b.id === 'mkAdd') {
        const c = this.renderer.cam;
        g.markers.push({ x: Math.floor(c.x / TILE), y: Math.floor(c.y / TILE), name: $('mkName').value.trim().slice(0, 24), color: this.markColor });
        saveLocal(g); this.openMarkers(); return;
      }
      if (b.dataset.go) { const m = g.markers[+b.dataset.go]; this.renderer.cam.x = (m.x + 0.5) * TILE; this.renderer.cam.y = (m.y + 0.5) * TILE; this.freeCam = true; this.closePanel(); return; }
      if (b.dataset.del) { g.markers.splice(+b.dataset.del, 1); saveLocal(g); this.openMarkers(); }
    };
  }

  // ---------- Estadísticas ----------
  openStats(span) {
    if (span) this.statSpan = span;
    const buckets = this.statSpan || 6;
    const g = this.game;
    const r = g.rates(buckets);
    const fmt = (v) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2).replace(/\.?0+$/, '') || '0');
    let rows = '';
    let maxV = 1;
    ITEM_IDS.forEach((id, i) => { maxV = Math.max(maxV, r.p[i], r.c[i]); });
    ITEM_IDS.forEach((id, i) => {
      const p = r.p[i], c = r.c[i];
      if (p < 0.01 && c < 0.01) return;
      const net = p - c;
      rows += `<div class="srow ${this.statItem === id ? 'open' : ''}" data-item="${id}"><img src="${this.itemImg[id]}" alt=""><span class="sname">${ITEMS[id].name}</span>
        <span class="sbars"><i class="sp" style="width:${(p / maxV) * 100}%"></i><i class="sc" style="width:${(c / maxV) * 100}%"></i></span>
        <span class="good">+${fmt(p)}</span><span class="bad">−${fmt(c)}</span><b class="${net < -0.01 ? 'bad' : ''}">${net >= 0 ? '+' : '−'}${fmt(Math.abs(net))}</b></div>`;
      if (this.statItem === id) rows += this.itemChart(i);
    });
    const hist = g.hist.slice(-60);
    const maxKw = Math.max(1, ...hist.map((h) => Math.max(h.kw, h.cap)));
    const bars = hist.map((h, i) => {
      const x = (i / Math.max(1, hist.length)) * 300, w = 300 / Math.max(1, hist.length) - 1;
      return `<rect x="${x}" y="${60 - (h.cap / maxKw) * 58}" width="${w}" height="${(h.cap / maxKw) * 58}" fill="rgba(90,160,255,0.25)"/><rect x="${x}" y="${60 - (h.kw / maxKw) * 58}" width="${w}" height="${(h.kw / maxKw) * 58}" fill="${h.kw > h.cap + 1 ? '#ff5a4a' : '#f2c14a'}"/>`;
    }).join('');
    const last = hist[hist.length - 1];
    const body = `<h2>Estadísticas</h2>
      <div class="row">${[[6, 'Último minuto'], [60, 'Últimos 10 min']].map(([b, t]) => `<button class="btn ${buckets === b ? 'active' : ''}" data-span="${b}">${t}</button>`).join('')}</div>
      <b>Energía</b>
      <div class="help">${last ? `Consumo <b>${last.kw.toFixed(0)} kW</b> de <b>${last.cap.toFixed(0)} kW</b> disponibles` : 'Aún no hay datos'}</div>
      <svg class="spark" viewBox="0 0 300 60" preserveAspectRatio="none">${bars}</svg>
      ${this.bottlenecks()}
      <b>Objetos por minuto</b> <span class="help">(producido · consumido · balance · toca uno para ver su gráfica)</span>
      <div class="stats">${rows || '<p class="help">Aún no hay producción. Los datos se recogen cada 10 segundos.</p>'}</div>
      <p class="help">Un balance en rojo significa que gastas más de lo que fabricas: añade más máquinas antes en la cadena.</p>`;
    const box = document.querySelector('.panel-box');
    const scroll = this.panelKind === 'stats' ? box.scrollTop : 0;
    this.showPanel('stats', body);
    box.scrollTop = scroll;
    $('panelBody').onclick = (ev) => {
      const b = ev.target.closest('[data-span]');
      if (b) { this.openStats(+b.dataset.span); return; }
      const r2 = ev.target.closest('[data-item]');
      if (r2) { this.statItem = this.statItem === r2.dataset.item ? null : r2.dataset.item; this.openStats(); }
    };
    clearTimeout(this.statTimer);
    this.statTimer = setTimeout(() => { if (this.panelKind === 'stats') this.openStats(); }, 2000);
  }

  // Gráfica de los últimos 10 min de un objeto (producido en verde, consumido en rojo).
  itemChart(i) {
    const hist = this.game.hist.slice(-60);
    if (hist.length < 2) return '<div class="help">Hacen falta unos segundos más de datos.</div>';
    const P = hist.map((h) => h.p[i] * 6), C = hist.map((h) => h.c[i] * 6);
    const mx = Math.max(1, ...P, ...C);
    const line = (arr) => arr.map((v, k) => `${((k / (arr.length - 1)) * 300).toFixed(1)},${(58 - (v / mx) * 54).toFixed(1)}`).join(' ');
    return `<svg class="spark chart" viewBox="0 0 300 60" preserveAspectRatio="none">
      <polyline points="${line(C)}" fill="none" stroke="#ff7a5a" stroke-width="2" vector-effect="non-scaling-stroke"/>
      <polyline points="${line(P)}" fill="none" stroke="#5fe08a" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <div class="help">Máximo ${mx.toFixed(0)}/min · últimos ${Math.round(hist.length / 6)} min</div>`;
  }

  // Cuellos de botella: qué máquinas están paradas y por qué.
  bottlenecks() {
    const miss = {}, counts = { idle: 0, full: 0, nopower: 0, empty: 0, nowater: 0, nofuel: 0 };
    let total = 0;
    for (const e of this.game.machines) {
      if (!['crafter', 'furnace', 'miner', 'boiler', 'reactor', 'fuelgen'].includes(e.kind)) continue;
      total++;
      if (counts[e.status] !== undefined) counts[e.status]++;
      if (e.kind === 'crafter' && e.status === 'idle' && e.recipe) {
        const r = RECIPES[e.recipe];
        for (const k in r.in) if ((e.inb[k] || 0) < r.in[k]) miss[k] = (miss[k] || 0) + 1;
      }
    }
    if (!total) return '';
    const parts = [];
    const lack = Object.entries(miss).sort((a, b) => b[1] - a[1]).slice(0, 4);
    if (lack.length) parts.push('Les falta: ' + lack.map(([k, n]) => `<span class="chip-inline"><img src="${this.itemImg[k]}" alt="">${ITEMS[k].name} (${n})</span>`).join(' '));
    if (counts.full) parts.push(`<span class="bad">${counts.full} con la salida atascada</span>`);
    if (counts.nopower) parts.push(`<span class="bad">${counts.nopower} sin energía</span>`);
    if (counts.empty) parts.push(`${counts.empty} taladros con el yacimiento agotado`);
    if (counts.nowater + counts.nofuel) parts.push(`${counts.nowater + counts.nofuel} generadores sin agua o combustible`);
    return `<b>Cuellos de botella</b><div class="help">${parts.length ? parts.join('<br>') : 'Todo funciona: ninguna máquina parada.'}</div>`;
  }

  openMenu() {
    this.showPanel('menu', `<h2>Factorium</h2>
      <p>La partida se guarda sola cada 30 segundos y al cerrar.</p>
      <div class="menu-grid">
        <button class="btn" id="mStats">📊 Estadísticas</button>
        <button class="btn" id="mMarks">📍 Marcadores</button>
        <button class="btn" id="mPower">⚡ Vista de red: ${this.state.showPower ? 'sí' : 'no'}</button>
        <button class="btn" id="mHelp">Cómo se juega</button>
        <button class="btn" id="mSave">Guardar ahora</button>
        <button class="btn" id="mExport">Exportar partida (archivo)</button>
        <button class="btn" id="mImport">Importar partida</button>
        <button class="btn" id="mSound">${isMuted() ? '🔇 Sonido: no' : '🔊 Sonido: sí'}</button>
        <button class="btn" id="mNew">Nueva partida</button>
      </div>
      <h2 style="margin-top:16px">Controles</h2>
      <div class="help">
        <p><b>PC:</b> WASD mueve el dron (Mayús = rápido) · arrastrar mira el mapa · C vuelve al dron · rueda zoom · 1–9 edificios · clic coloca · arrastra para trazar cintas · <b>R</b> girar · clic derecho o <b>X</b> quitar · <b>Q</b> sobre un edificio copia su tipo (Q/Esc suelta) · arrastra cintas para hacer curvas solas · <b>H</b> hitos · <b>E</b> estadísticas · 📍 marcadores · ⚡ vista de red · F3 rendimiento.</p>
        <p><b>Móvil y tablet:</b> joystick mueve el dron · un dedo mira el mapa · dos dedos zoom · elige edificio y toca para colocar · arrastra para trazar cintas · ⟳ girar, ✖ quitar, ✋ soltar.</p>
      </div>`);
    $('mHelp').onclick = () => this.openWelcome();
    $('mStats').onclick = () => this.openStats();
    $('mMarks').onclick = () => this.openMarkers();
    $('mPower').onclick = () => { this.togglePowerView(); this.closePanel(); };
    $('mSound').onclick = (ev) => { setMuted(!isMuted()); ev.currentTarget.textContent = isMuted() ? '🔇 Sonido: no' : '🔊 Sonido: sí'; sfx('click'); };
    $('mSave').onclick = () => { this.toast(saveLocal(this.game) ? 'Partida guardada' : 'No se pudo guardar'); };
    $('mExport').onclick = () => exportFile(this.game);
    $('mImport').onclick = () => $('importFile').click();
    $('mNew').onclick = (ev) => {
      const b = ev.currentTarget;
      if (b.dataset.confirm) {
        clearLocal();
        this.setGame(new Game());
        this.buildToolbar();
        this.refreshInv();
        this.refreshTask();
        saveLocal(this.game);
        this.closePanel();
        this.openWelcome();
      } else {
        b.dataset.confirm = '1';
        b.textContent = '¿Seguro? Se perderá la partida actual. Toca otra vez.';
        b.classList.add('active');
      }
    };
  }

  // ---------- Prueba de rendimiento (?bench=N cintas) ----------
  buildBench(n) {
    const g = this.game;
    for (const k of Object.keys(BUILDINGS)) g.unlocked.add(k);
    const w = g.world;
    w.terrain.fill(0);
    w.explored.fill(1);
    this.renderer.fogDirty = true;
    let placed = 0;
    const LW = 24, LH = 6;
    outer:
    for (let y = 2; y + LH < w.h - 2; y += LH + 1) {
      for (let x = 2; x + LW < w.w - 2; x += LW + 1) {
        if (Math.abs(x - g.hub.x) < LW + 4 && Math.abs(y - g.hub.y) < LH + 4) continue;
        const cells = [];
        for (let i = 0; i < LW; i++) cells.push([x + i, y, 0]);
        for (let j = 0; j < LH; j++) cells.push([x + LW, y + j, 1]);
        for (let i = LW; i > 0; i--) cells.push([x + i, y + LH, 2]);
        for (let j = LH; j > 0; j--) cells.push([x, y + j, 3]);
        for (const [cx, cy, d] of cells) {
          const e = g.place((placed & 1) ? 'cinta2' : 'cinta', cx, cy, d, true);
          if (e) {
            e.it.push(placed % ITEM_IDS.length, (placed + 1) % ITEM_IDS.length);
            e.ip.push(0.6, 0.1);
            placed++;
          }
          if (placed >= n) break outer;
        }
      }
    }
    this.renderer.chunks.clear();
    this.renderer.ground.clear();
    $('debug').classList.remove('hidden');
  }
}

new App();
