// Dibujo con Canvas 2D: terreno en bloques cacheados, cintas y edificios con
// recorte a lo visible y nivel de detalle según el zoom.
import { TILE, BUILDINGS, UPS, RECIPES, MINE_RANGE } from './config.js';
import { T_RUST, T_MARSH, T_WATER, T_SOIL } from './world.js';
import { S, BELT_FRAMES, buildDoodads } from './sprites.js';

// Altura aparente de cada tipo (px a zoom 1) para su sombra proyectada.
const HEIGHT = { miner: 12, furnace: 16, crafter: 18, chest: 7, splitter: 6, pump: 9, boiler: 16, generator: 20, solar: 5, battery: 13,
  refinery: 30, fuelgen: 14, reactor: 34, hub: 26, port: 8, launcher: 24, underground: 6, inserter: 5 };
const CACHE_MAX = 48;
import { fbm, hash2 } from './noise.js';
import { DX, DY } from './sim.js';

const CH = 32;   // casillas por bloque de terreno
const TP = 16;   // píxeles por casilla en la caché de terreno

export const PORT_CH = ['A', 'B', 'C', 'D', 'E', 'F'];
export const PORT_COLORS = ['#4fd1bd', '#f2c14a', '#ff7a5a', '#b48cff', '#7ad04a', '#5aa0ff'];

export class Renderer {
  constructor(canvas, game, sprites) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.game = game;
    this.sp = sprites;
    this.cam = { x: 0, y: 0, z: 1 };
    this.chunks = new Map();
    this.ground = new Map();
    this.doodads = new Map();
    this.dd = buildDoodads();
    this.particles = [];
    this.floaters = [];
    this.fogCanvas = document.createElement('canvas');
    this.fogDirty = true;
    this.frame = 0;
    this.dpr = 1;
    this.resize();
  }

  setGame(game) { this.game = game; this.fogRect = null; this.miniRect = null; this.chunks.clear(); this.ground.clear(); this.doodads.clear(); this.fogDirty = true; this.miniDirty = true; this.particles = []; this.floaters = []; }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.vw = w; this.vh = h;
  }

  // pantalla (CSS px) -> casilla
  screenToTile(sx, sy) {
    const z = this.cam.z;
    const wx = (sx - this.vw / 2) / z + this.cam.x;
    const wy = (sy - this.vh / 2) / z + this.cam.y;
    return { x: Math.floor(wx / TILE), y: Math.floor(wy / TILE), fx: wx / TILE, fy: wy / TILE };
  }

  zoomAt(sx, sy, factor) {
    const before = this.screenToTile(sx, sy);
    this.cam.z = Math.max(0.2, Math.min(2.6, this.cam.z * factor));
    const after = this.screenToTile(sx, sy);
    this.cam.x += (before.fx - after.fx) * TILE;
    this.cam.y += (before.fy - after.fy) * TILE;
    this.clampCam();
  }

  clampCam() {
    const w = this.game.world.w * TILE, h = this.game.world.h * TILE;
    this.cam.x = Math.max(0, Math.min(w, this.cam.x));
    this.cam.y = Math.max(0, Math.min(h, this.cam.y));
  }

  // ---------- Terreno ----------
  groundChunk(cx, cy) {
    const key = cy * 1000 + cx;
    let c = this.ground.get(key);
    if (c) { this.ground.delete(key); this.ground.set(key, c); return c; }
    if (this.ground.size >= CACHE_MAX) this.ground.delete(this.ground.keys().next().value);
    if (this.budget <= 0) return null; // se genera en un frame posterior
    this.budget--;
    c = document.createElement('canvas');
    c.width = c.height = CH * TP;
    const x = c.getContext('2d');
    const world = this.game.world;
    const img = x.createImageData(CH * TP, CH * TP);
    const d = img.data;
    const seed = world.seed;
    const rowJ = new Float32Array((CH * TP / 2) * 6);
    const N = CH * TP;
    let jx = 0, jy = 0, n1 = 0, crack = 0;
    for (let py = 0; py < N; py++) {
      for (let px = 0; px < N; px++) {
        const gx = cx * CH + px / TP, gy = cy * CH + py / TP;
        // ruido caro en bloques de 2x2 px (cacheado por fila de bloques)
        const bi = px >> 1;
        if ((py & 1) === 0 && (px & 1) === 0) {
          const bx = cx * CH + (px + 1) / TP, by = cy * CH + (py + 1) / TP;
          const o6 = bi * 6;
          rowJ[o6] = bx + (fbm(bx / 2.5, by / 2.5, seed + 3, 2) - 0.5) * 1.4;
          rowJ[o6 + 1] = by + (fbm(bx / 2.5, by / 2.5, seed + 9, 2) - 0.5) * 1.4;
          rowJ[o6 + 2] = fbm(bx / 6, by / 6, seed + 50, 3);
          rowJ[o6 + 3] = fbm(bx / 1.3, by / 1.3, seed + 77, 2);
          // relieve: luz desde arriba a la izquierda sobre un campo de alturas suave
          const hA = fbm((bx - 0.8) / 9, (by - 0.8) / 9, seed + 200, 3), hB = fbm((bx + 0.8) / 9, (by + 0.8) / 9, seed + 200, 3);
          rowJ[o6 + 4] = Math.max(-0.13, Math.min(0.13, (hB - hA) * 3.2));
          // orilla: ¿hay tierra y agua cerca?
          const jxx = rowJ[o6], jyy = rowJ[o6 + 1];
          let land = 0, wat = 0;
          for (const [ox, oy] of [[-0.9, 0], [0.9, 0], [0, -0.9], [0, 0.9]]) {
            const qx = Math.max(0, Math.min(world.w - 1, Math.floor(jxx + ox))), qy = Math.max(0, Math.min(world.h - 1, Math.floor(jyy + oy)));
            if (world.terrain[qy * world.w + qx] === T_WATER) wat++; else land++;
          }
          rowJ[o6 + 5] = land * 5 + wat;
        }
        const o6 = bi * 6;
        jx = rowJ[o6]; jy = rowJ[o6 + 1]; n1 = rowJ[o6 + 2]; crack = rowJ[o6 + 3];
        const relief = rowJ[o6 + 4], nb = rowJ[o6 + 5], landN = (nb / 5) | 0, watN = nb % 5;
        const tx = Math.max(0, Math.min(world.w - 1, Math.floor(jx)));
        const ty = Math.max(0, Math.min(world.h - 1, Math.floor(jy)));
        const t = world.terrain[ty * world.w + tx];
        const n2 = hash2(cx * N + px, cy * N + py, seed);
        let r, g, b;
        if (t === T_WATER) {
          const ripple = Math.sin((gx + gy) * 2.2 + n1 * 8) * 0.5 + 0.5;
          const deep = landN ? 1 : 0.7;
          r = (14 + ripple * 8) * deep; g = (34 + ripple * 14 + n1 * 18) * deep; b = (46 + ripple * 18 + n1 * 20) * deep;
          if (landN) { const foam = 0.12 + ripple * 0.12 + (n2 - 0.5) * 0.1; r += 70 * foam; g += 90 * foam; b += 90 * foam; }
        } else {
          if (t === T_RUST) { r = 86; g = 58; b = 46; }
          else if (t === T_MARSH) { r = 44; g = 60; b = 62; }
          else { r = 62; g = 58; b = 54; }
          const v = (n1 - 0.5) * 56 + (n2 - 0.5) * 12;
          r += v; g += v * 0.95; b += v * 0.9;
          if (crack > 0.48 && crack < 0.495) { r *= 0.8; g *= 0.8; b *= 0.8; }
          const lit = 1 + relief;
          r *= lit; g *= lit; b *= lit;
          if (watN) { r *= 0.82; g *= 0.84; b *= 0.86; } // tierra húmeda junto al agua
        }
        const i = (py * N + px) * 4;
        d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
    // decoración: piedras y flora luminosa
    for (let ty = 0; ty < CH; ty++) for (let tx = 0; tx < CH; tx++) {
      const gx = cx * CH + tx, gy = cy * CH + ty;
      if (!world.inside(gx, gy)) continue;
      const i = world.idx(gx, gy);
      const t = world.terrain[i];
      if (t === T_WATER) continue;
      const h = hash2(gx, gy, seed + 5);
      const px = tx * TP + hash2(gx, gy, 1) * TP, py = ty * TP + hash2(gx, gy, 2) * TP;
      if (world.resource[i]) {
        x.fillStyle = 'rgba(0,0,0,0.18)';
        x.fillRect(tx * TP, ty * TP, TP, TP);
      } else if (h < 0.08) {
        x.fillStyle = 'rgba(20,18,16,0.55)';
        x.beginPath(); x.ellipse(px + 1, py + 1.5, 2.6, 1.8, 0, 0, 7); x.fill();
        x.fillStyle = t === T_RUST ? '#7a5141' : '#6a6560';
        x.beginPath(); x.ellipse(px, py, 2.4, 1.6, 0, 0, 7); x.fill();
      } else if (h < 0.11 && t !== T_RUST) {
        x.fillStyle = t === T_MARSH ? 'rgba(90,220,210,0.7)' : 'rgba(170,120,230,0.6)';
        for (let k = 0; k < 3; k++) {
          x.beginPath(); x.arc(px + (k - 1) * 2.2, py + (k % 2) * 1.5, 0.9, 0, 7); x.fill();
        }
      }
    }
    this.ground.set(key, c);
    return c;
  }

  // Decoración con volumen de un bloque (rocas, cristales, hongos, árboles). Se calcula una vez.
  doodadList(cx, cy) {
    const key = cy * 1000 + cx;
    let list = this.doodads.get(key);
    if (list) return list;
    list = [];
    const w = this.game.world, seed = w.seed, dd = this.dd, sp = w.spawn;
    for (let ty = 0; ty < CH; ty++) for (let tx = 0; tx < CH; tx++) {
      const gx = cx * CH + tx, gy = cy * CH + ty;
      if (!w.inside(gx, gy)) continue;
      const k = w.idx(gx, gy), t = w.terrain[k];
      if (t === T_WATER || w.resource[k]) continue;
      if (Math.abs(gx - sp.x - 1) < 6 && Math.abs(gy - sp.y - 1) < 6) continue;
      const h = hash2(gx, gy, seed + 911);
      const v = (hash2(gx, gy, seed + 912) * 4) | 0;
      const jx = gx + 0.2 + hash2(gx, gy, 3) * 0.6, jy = gy + 0.2 + hash2(gx, gy, 4) * 0.6;
      let img = null, sz = 1;
      if ((t === T_MARSH && h < 0.022) || (t === T_SOIL && h < 0.005)) { img = dd.tree[v % 3]; sz = 2.6 + hash2(gx, gy, 7) * 1.2; }
      else if (h < 0.05) { img = (t === T_RUST ? dd.rockRust : dd.rock)[v]; sz = 0.8 + hash2(gx, gy, 5) * 0.7; }
      else if (h < 0.085) {
        img = t === T_MARSH ? dd.fungusMarsh[v] : t === T_RUST ? dd.crystalRust[v] : (h < 0.065 ? dd.crystal[v] : dd.fungus[v]);
        sz = 0.9 + hash2(gx, gy, 6) * 0.5;
      }
      if (img) list.push({ k, x: jx, y: jy, img, sz });
    }
    list.sort((a, b) => a.y - b.y);
    this.doodads.set(key, list);
    if (this.doodads.size > 400) this.doodads.delete(this.doodads.keys().next().value);
    return list;
  }

  // Bloque final = suelo + yacimientos (se recompone barato cuando uno se agota).
  chunk(cx, cy) {
    const key = cy * 1000 + cx;
    let c = this.chunks.get(key);
    if (c) { this.chunks.delete(key); this.chunks.set(key, c); return c; }
    if (this.chunks.size >= CACHE_MAX) this.chunks.delete(this.chunks.keys().next().value);
    const g = this.groundChunk(cx, cy);
    if (!g) return null;
    c = document.createElement('canvas');
    c.width = c.height = CH * TP;
    const x = c.getContext('2d');
    x.drawImage(g, 0, 0);
    const world = this.game.world;
    for (let ty = 0; ty < CH; ty++) for (let tx = 0; tx < CH; tx++) {
      const gx = cx * CH + tx, gy = cy * CH + ty;
      if (!world.inside(gx, gy)) continue;
      const i = world.idx(gx, gy);
      const res = world.resource[i];
      if (!res) continue;
      x.globalAlpha = world.amount[i] < 120 ? 0.55 : 1;
      x.drawImage(this.sp.res[res][(hash2(gx, gy, world.seed + 5) * 8) | 0], tx * TP, ty * TP, TP, TP);
    }
    x.globalAlpha = 1;
    this.chunks.set(key, c);
    return c;
  }

  invalidateTile(k) {
    const w = this.game.world;
    const x = k % w.w, y = (k / w.w) | 0;
    this.chunks.delete(((y / CH) | 0) * 1000 + ((x / CH) | 0));
    this.markDirty(x, y, x, y, false);
  }

  // Marca una zona de casillas para redibujar en niebla y minimapa (sin rehacer todo el mapa).
  markDirty(x0, y0, x1, y1, fog = true) {
    const w = this.game.world;
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(w.w - 1, Math.ceil(x1)); y1 = Math.min(w.h - 1, Math.ceil(y1));
    const add = (r) => r ? { x0: Math.min(r.x0, x0), y0: Math.min(r.y0, y0), x1: Math.max(r.x1, x1), y1: Math.max(r.y1, y1) } : { x0, y0, x1, y1 };
    if (fog) this.fogRect = add(this.fogRect);
    this.miniRect = add(this.miniRect);
  }

  // ---------- Niebla ----------
  updateFog() {
    const w = this.game.world;
    const c = this.fogCanvas;
    const x = c.getContext('2d');
    let r = this.fogRect;
    if (this.fogDirty || !this.fogImg || c.width !== w.w || c.height !== w.h) {
      if (c.width !== w.w || c.height !== w.h) { c.width = w.w; c.height = w.h; }
      this.fogImg = x.createImageData(w.w, w.h);
      const d = this.fogImg.data;
      for (let i = 0; i < d.length; i += 4) { d[i] = 9; d[i + 1] = 11; d[i + 2] = 14; }
      r = { x0: 0, y0: 0, x1: w.w - 1, y1: w.h - 1 };
    }
    this.fogDirty = false;
    this.fogRect = null;
    if (!r) return;
    const d = this.fogImg.data;
    for (let y = r.y0; y <= r.y1; y++) for (let xx = r.x0; xx <= r.x1; xx++) {
      const i = y * w.w + xx;
      d[i * 4 + 3] = w.explored[i] ? 0 : 244;
    }
    x.putImageData(this.fogImg, 0, 0, r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
  }

  // ---------- Efectos ----------
  puff(x, y, kind) {
    if (this.particles.length > 400) return;
    const r = Math.random;
    if (kind === 'smoke') this.particles.push({ x, y, vx: (r() - 0.5) * 6, vy: -10 - r() * 8, life: 1.6, max: 1.6, size: 5 + r() * 4, color: '120,115,110' });
    else if (kind === 'dust') this.particles.push({ x, y, vx: (r() - 0.5) * 30, vy: (r() - 0.5) * 30, life: 0.6, max: 0.6, size: 2 + r() * 2, color: this.dustColor || '150,110,90' });
    else if (kind === 'spark') this.particles.push({ x, y, vx: (r() - 0.5) * 70, vy: (r() - 0.5) * 70, life: 0.35, max: 0.35, size: 1.5, color: '255,200,110' });
    else if (kind === 'beam') this.particles.push({ x, y, vx: (r() - 0.5) * 40, vy: -20 - r() * 30, life: 0.5, max: 0.5, size: 2.5, color: '120,240,220' });
  }

  floater(item, x, y) {
    if (this.floaters.length > 30) return;
    this.floaters.push({ item, x, y, t: 0 });
  }

  // ---------- Frame ----------
  draw(state, dt) {
    const { ctx, cam, game, sp } = this;
    const z = cam.z * this.dpr;
    this.frame++;
    this.budget = this.ground.size < 4 ? 4 : 1;
    const W = this.canvas.width, H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#090b0e';
    ctx.fillRect(0, 0, W, H);
    const ox = W / 2 - cam.x * z, oy = H / 2 - cam.y * z;
    ctx.setTransform(z, 0, 0, z, ox, oy);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = cam.z < 0.6 ? 'low' : 'medium';

    const world = game.world;
    const x0 = Math.max(0, Math.floor((-ox / z) / TILE) - 1);
    const y0 = Math.max(0, Math.floor((-oy / z) / TILE) - 1);
    const x1 = Math.min(world.w - 1, Math.ceil(((W - ox) / z) / TILE) + 1);
    const y1 = Math.min(world.h - 1, Math.ceil(((H - oy) / z) / TILE) + 1);

    // terreno
    const cs = CH * TILE;
    for (let cy = Math.floor(y0 / CH); cy <= Math.floor(y1 / CH); cy++) {
      for (let cx = Math.floor(x0 / CH); cx <= Math.floor(x1 / CH); cx++) {
        const ch = this.chunk(cx, cy);
        if (ch) ctx.drawImage(ch, cx * cs, cy * cs, cs + 0.5, cs + 0.5);
        else { ctx.fillStyle = '#3a3633'; ctx.fillRect(cx * cs, cy * cs, cs, cs); }
      }
    }
    const detail = cam.z >= 0.55;
    if (cam.z >= 0.9) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const k = y * world.w + x;
        const r = world.resource[k];
        if (!r || game.grid[k] >= 0 || !world.explored[k]) continue;
        if (world.amount[k] < 120) ctx.globalAlpha = 0.55;
        ctx.drawImage(sp.res[r][(hash2(x, y, world.seed + 5) * 8) | 0], x * TILE, y * TILE, TILE, TILE);
        ctx.globalAlpha = 1;
      }
    }

    // decoración con volumen
    if (detail) {
      const grid0 = game.grid, ex = world.explored;
      for (let cy = Math.floor(y0 / CH); cy <= Math.floor(y1 / CH); cy++) {
        for (let cx = Math.floor(x0 / CH); cx <= Math.floor(x1 / CH); cx++) {
          for (const o of this.doodadList(cx, cy)) {
            if (o.x < x0 - 2 || o.x > x1 + 2 || o.y < y0 - 2 || o.y > y1 + 2) continue;
            if (grid0[o.k] >= 0 || !ex[o.k]) continue;
            if (o.sz > 2) {
              // árbol grande: no lo dibujes si toca un edificio
              let hit = false;
              const tx0 = Math.floor(o.x), ty0 = Math.floor(o.y);
              for (let j = -1; j <= 1 && !hit; j++) for (let i = -1; i <= 1; i++) { const q = grid0[(ty0 + j) * world.w + tx0 + i]; if (q >= 0) { hit = true; break; } }
              if (hit) continue;
            }
            const s2 = o.sz * TILE * 1.5;
            ctx.drawImage(o.img, o.x * TILE - s2 * 0.44, o.y * TILE - s2 * 0.44, s2, s2);
          }
        }
      }
    }

    // guía del tutorial sobre el terreno
    if (state.guide) {
      const g = state.guide;
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 250);
      ctx.strokeStyle = `rgba(79,209,189,${0.5 + 0.5 * pulse})`;
      ctx.lineWidth = 3 / cam.z;
      const r = (1.2 + pulse * 0.4) * TILE;
      ctx.beginPath(); ctx.arc((g.x + 0.5) * TILE, (g.y + 0.5) * TILE, r, 0, 7); ctx.stroke();
    }

    if (state.tool && cam.z >= 0.7) {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 1 / cam.z;
      ctx.beginPath();
      for (let x = x0; x <= x1 + 1; x++) { ctx.moveTo(x * TILE, y0 * TILE); ctx.lineTo(x * TILE, (y1 + 1) * TILE); }
      for (let y = y0; y <= y1 + 1; y++) { ctx.moveTo(x0 * TILE, y * TILE); ctx.lineTo((x1 + 1) * TILE, y * TILE); }
      ctx.stroke();
    }

    const t = game.tick / UPS;
    const grid = game.grid, ents = game.ents, gw = world.w;
    const stamp = this.frame;
    const big = [];
    let beltCount = 0;
    for (let y = y0; y <= y1; y++) {
      const row = y * gw;
      for (let x = x0; x <= x1; x++) {
        const id = grid[row + x];
        if (id < 0) continue;
        const e = ents[id];
        if (e.kind !== 'belt') {
          if (e._s !== stamp) { e._s = stamp; big.push(e); }
          continue;
        }
        beltCount++;
        const tier = e.def.tier || 1;
        if (detail) {
          const f = ((t * e.def.speed * 4 * BELT_FRAMES) | 0) % BELT_FRAMES;
          const img = e.curveIn >= 0 ? sp.curve[tier][e.dir][((e.curveIn - e.dir + 4) % 4) === 1 ? 0 : 1][f] : sp.belt[tier][e.dir][f];
          ctx.drawImage(img, x * TILE, y * TILE, TILE, TILE);
        } else {
          ctx.fillStyle = '#2f3235';
          ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
          ctx.fillStyle = tier === 3 ? '#a8402e' : tier === 2 ? '#6d4aa8' : '#2f8478';
          if (e.dir & 1) ctx.fillRect(x * TILE + 13, y * TILE, 6, TILE);
          else ctx.fillRect(x * TILE, y * TILE + 13, TILE, 6);
        }
      }
    }
    const isz = TILE * 0.5;
    for (let y = y0; y <= y1; y++) {
      const row = y * gw;
      for (let x = x0; x <= x1; x++) {
        const id = grid[row + x];
        if (id < 0) continue;
        const e = ents[id];
        if (e.kind !== 'belt' || e.it.length === 0) continue;
        const dx = DX[e.dir], dy = DY[e.dir];
        const ci = e.curveIn;
        for (let i = 0; i < e.it.length; i++) {
          const p = e.ip[i] - 0.5;
          let cx, cy;
          if (ci >= 0) {
            // arco de un cuarto de vuelta alrededor de la esquina interior
            const ix = DX[ci], iy = DY[ci];
            const kx = x + 0.5 + (dx - ix) * 0.5, ky = y + 0.5 + (dy - iy) * 0.5;
            const th = e.ip[i] * Math.PI / 2, co = Math.cos(th), si = Math.sin(th);
            cx = (kx + 0.5 * (-dx * co + ix * si)) * TILE;
            cy = (ky + 0.5 * (-dy * co + iy * si)) * TILE;
          } else { cx = (x + 0.5 + dx * p) * TILE; cy = (y + 0.5 + dy * p) * TILE; }
          if (detail) ctx.drawImage(sp.itemByIndex[e.it[i]], cx - isz / 2, cy - isz / 2, isz, isz);
          else { ctx.fillStyle = sp.itemColor[e.it[i]]; ctx.fillRect(cx - 6, cy - 6, 12, 12); }
        }
      }
    }
    // edificios
    const now = performance.now() / 1000;
    // tuberías primero (por debajo)
    for (const e of big) if (e.kind === 'pipe') this.drawPipe(e);
    // zonas de energía al colocar algo eléctrico
    const tdef = state.tool && BUILDINGS[state.tool];
    const sel0 = state.selected;
    if (state.showPower || (tdef && (tdef.power || tdef.output || tdef.kind === 'pole' || tdef.kind === 'battery')) || (sel0 && (sel0.kind === 'pole' || sel0.def.power))) {
      ctx.lineWidth = 1 / cam.z;
      for (const e of game.machines) {
        if (e.kind !== 'pole' && e.kind !== 'hub') continue;
        const r = e.def.supply;
        const ax = (e.x - r) * TILE, ay = (e.y - r) * TILE, sz = (e.size + 2 * r) * TILE;
        if (ax > (x1 + 1) * TILE || ay > (y1 + 1) * TILE || ax + sz < x0 * TILE || ay + sz < y0 * TILE) continue;
        // en la vista de red, cada red tiene su color
        const hue = state.showPower && e.net ? (200 + e.net.id * 67) % 360 : 215;
        const bad = state.showPower && e.net && e.net.ratio < 0.999;
        ctx.fillStyle = bad ? 'rgba(255,90,74,0.13)' : `hsla(${hue},80%,60%,0.11)`;
        ctx.strokeStyle = bad ? 'rgba(255,90,74,0.45)' : `hsla(${hue},80%,65%,0.4)`;
        ctx.fillRect(ax, ay, sz, sz);
        ctx.strokeRect(ax, ay, sz, sz);
      }
    }
    // sombras proyectadas (luz desde arriba a la izquierda), antes que los edificios
    big.sort((a, b) => (a.y + a.size) - (b.y + b.size));
    if (detail) {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      for (const e of big) {
        let h = HEIGHT[e.kind];
        if (e.type === 'torre') h = 46;
        if (!h) continue;
        const s = e.size * TILE - 4, px = e.x * TILE + 2, py = e.y * TILE + 2;
        const dx = h * 0.75, dy = h * 0.9;
        ctx.moveTo(px + s, py); ctx.lineTo(px + s + dx, py + dy); ctx.lineTo(px + s + dx, py + s + dy);
        ctx.lineTo(px + dx, py + s + dy); ctx.lineTo(px, py + s); ctx.lineTo(px + s, py + s); ctx.closePath();
      }
      ctx.fill();
    }
    for (const e of big) {
      if (e.kind === 'pipe') continue;
      const s = e.size * TILE;
      const px = e.x * TILE, py = e.y * TILE;
      if (e.kind === 'pole') { ctx.drawImage(e.type === 'torre' ? this.sp.tower : this.sp.pole, px, py, s, s); continue; }
      if (e.kind === 'lamp') { ctx.drawImage(this.sp.lamp, px, py, s, s); continue; }
      if (e.kind === 'inserter') { this.drawInserter(e, detail); this.filterIcon(e, detail); continue; }
      if (e.kind === 'underground') { this.drawTunnel(e, detail, state); continue; }
      if (e.kind === 'splitter') { ctx.drawImage(sp.splitter[e.dir], px, py, s, s); this.filterIcon(e, detail); if (e.prio && detail) { ctx.fillStyle = '#f2c14a'; ctx.beginPath(); ctx.arc(px + s / 2 + DX[e.dir] * 11, py + s / 2 + DY[e.dir] * 11, 3, 0, 7); ctx.fill(); } continue; }
      ctx.drawImage(this.buildingSprite(e, t), px, py, s, s);
      if (e.def.upgradeOf && detail) {
        // marca de mejora (Mk2)
        ctx.fillStyle = '#d8503a';
        ctx.beginPath(); ctx.moveTo(px + 4, py + 4); ctx.lineTo(px + 16, py + 4); ctx.lineTo(px + 4, py + 16); ctx.closePath(); ctx.fill();
      }
      // efectos de trabajo
      if (e.status === 'work' && Math.random() < dt * 6) {
        if (e.kind === 'furnace' || e.kind === 'boiler' || e.kind === 'fuelgen') this.puff(px + 14, py + 14, 'smoke');
        else if (e.kind === 'miner') { this.dustColor = e.res === 2 ? '200,130,70' : e.res === 3 ? '40,40,44' : '170,95,70'; this.puff(px + s / 2, py + s / 2 - 6, 'dust'); }
        else if (e.kind === 'crafter') this.puff(px + s / 2, py + s / 2, 'spark');
      }
      if (detail) {
        // qué produce
        let icon = null;
        if (e.kind === 'miner') icon = e.item;
        else if (e.kind === 'furnace') icon = e.outType || (e.inType && null);
        else if (e.kind === 'crafter' && e.recipe) icon = RECIPES[e.recipe].out;
        if (icon) {
          ctx.fillStyle = 'rgba(15,17,19,0.75)';
          ctx.beginPath(); ctx.arc(px + s - 12, py + 12, 10, 0, 7); ctx.fill();
          ctx.drawImage(sp.items[icon], px + s - 21, py + 3, 18, 18);
        }
        // luz de estado
        if (e.kind === 'miner' || e.kind === 'furnace' || e.kind === 'crafter' || e.kind === 'boiler' || e.kind === 'generator' || e.kind === 'battery' || e.kind === 'fuelgen' || e.kind === 'reactor' || e.kind === 'port' || e.kind === 'launcher') {
          const st = e.status;
          const col = st === 'discharge' ? '#4fd1bd' : st === 'work' ? '#5fe08a' : (st === 'full' || st === 'nowater') ? '#ff5a4a' : st === 'empty' ? '#8a8f95' : st === 'nopower' ? '#5aa0ff' : '#f2c14a';
          const blink = st === 'full' || st === 'empty' || st === 'nopower' || st === 'nowater' || st === 'nofuel' || st === 'nodest' ? (Math.sin(now * 6) > 0 ? 1 : 0.35) : 1;
          if (st === 'nopower') {
            ctx.globalAlpha = blink;
            ctx.fillStyle = 'rgba(15,17,19,0.8)';
            ctx.beginPath(); ctx.arc(px + s / 2, py + s / 2, 11, 0, 7); ctx.fill();
            ctx.fillStyle = '#ffd54a';
            const bx = px + s / 2, by = py + s / 2;
            ctx.beginPath(); ctx.moveTo(bx + 2, by - 8); ctx.lineTo(bx - 5, by + 1); ctx.lineTo(bx, by + 1); ctx.lineTo(bx - 2, by + 8); ctx.lineTo(bx + 5, by - 1); ctx.lineTo(bx, by - 1); ctx.closePath(); ctx.fill();
          }
          // aviso para novatos: qué le falta a una máquina parada
          if (detail && st === 'idle' && e.kind === 'crafter' && e.recipe) {
            const r = RECIPES[e.recipe];
            let lack = null;
            for (const k in r.in) if ((e.inb[k] || 0) < r.in[k]) { lack = k; break; }
            if (lack) {
              ctx.globalAlpha = 0.55 + 0.35 * Math.sin(now * 3);
              ctx.fillStyle = 'rgba(15,17,19,0.85)';
              ctx.beginPath(); ctx.arc(px + s / 2, py + s / 2, 13, 0, 7); ctx.fill();
              ctx.strokeStyle = '#f2c14a'; ctx.lineWidth = 2; ctx.stroke();
              ctx.drawImage(sp.items[lack], px + s / 2 - 10, py + s / 2 - 10, 20, 20);
            }
          } else if (detail && st === 'full' && (e.kind === 'crafter' || e.kind === 'furnace' || e.kind === 'miner')) {
            ctx.globalAlpha = blink;
            ctx.fillStyle = 'rgba(15,17,19,0.85)';
            ctx.beginPath(); ctx.arc(px + s / 2, py + s / 2, 11, 0, 7); ctx.fill();
            ctx.fillStyle = '#ff5a4a';
            ctx.font = 'bold 16px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('!', px + s / 2, py + s / 2 + 1);
            ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
          }
          ctx.globalAlpha = blink;
          ctx.fillStyle = '#111';
          ctx.beginPath(); ctx.arc(px + 9, py + s - 9, 5.5, 0, 7); ctx.fill();
          ctx.fillStyle = col;
          ctx.beginPath(); ctx.arc(px + 9, py + s - 9, 3.8, 0, 7); ctx.fill();
          ctx.globalAlpha = 1;
        }
      }
      if (e.kind === 'port' && detail) {
        ctx.fillStyle = 'rgba(15,17,19,0.8)';
        ctx.beginPath(); ctx.roundRect(px + s - 30, py + s - 22, 26, 18, 5); ctx.fill();
        ctx.fillStyle = PORT_COLORS[e.ch];
        ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText((e.mode === 'send' ? '▲' : '▼') + PORT_CH[e.ch], px + s - 17, py + s - 12.5);
      }
      if (e.kind === 'port' && e.mode === 'send') continue;
      if (!['launcher', 'hub', 'chest', 'splitter', 'pump', 'boiler', 'generator', 'solar', 'battery', 'fuelgen', 'reactor'].includes(e.kind) && (state.tool || cam.z >= 0.9)) {
        const [tx, ty] = game.outputTile(e);
        this.arrow(tx, ty, e.dir, state.tool ? 'rgba(255,170,60,0.85)' : 'rgba(255,170,60,0.45)');
      }
    }
    this.stats = { belts: beltCount, big: big.length };

    // vista de red: máquinas eléctricas sin conectar
    if (state.showPower) {
      ctx.strokeStyle = '#ff5a4a'; ctx.lineWidth = 3 / cam.z;
      for (const e of big) {
        if (!e.def.power || e.net) continue;
        ctx.strokeRect(e.x * TILE + 2, e.y * TILE + 2, e.size * TILE - 4, e.size * TILE - 4);
      }
    }

    // marcadores del mapa
    for (const m of game.markers || []) {
      if (m.x < x0 - 6 || m.x > x1 + 6 || m.y < y0 - 6 || m.y > y1 + 6) continue;
      const mx = (m.x + 0.5) * TILE, my = (m.y + 0.5) * TILE;
      const k = 1 / Math.max(0.5, cam.z);
      ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.beginPath(); ctx.ellipse(mx + 3 * k, my + 2 * k, 6 * k, 3 * k, 0, 0, 7); ctx.fill();
      ctx.fillStyle = m.color;
      ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(mx - 7 * k, my - 14 * k); ctx.arc(mx, my - 17 * k, 8 * k, Math.PI * 0.8, Math.PI * 0.2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(mx, my - 17 * k, 3 * k, 0, 7); ctx.fill();
      if (m.name) {
        ctx.font = `bold ${13 * k}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        const tw = ctx.measureText(m.name).width;
        ctx.fillStyle = 'rgba(15,17,19,0.8)'; ctx.fillRect(mx - tw / 2 - 4 * k, my - 46 * k, tw + 8 * k, 18 * k);
        ctx.fillStyle = m.color; ctx.fillText(m.name, mx, my - 30 * k);
      }
    }

    // cables entre postes
    ctx.lineWidth = 1.6;
    for (const [a, b] of game.wires) {
      const ax = (a.x + a.size / 2) * TILE, ay = (a.y + a.size / 2) * TILE;
      const bx = (b.x + b.size / 2) * TILE, by = (b.y + b.size / 2) * TILE;
      if (Math.max(ax, bx) < x0 * TILE || Math.min(ax, bx) > (x1 + 1) * TILE || Math.max(ay, by) < y0 * TILE || Math.min(ay, by) > (y1 + 1) * TILE) continue;
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.moveTo(ax + 4, ay + 6); ctx.quadraticCurveTo((ax + bx) / 2 + 4, (ay + by) / 2 + 14, bx + 4, by + 6); ctx.stroke();
      ctx.strokeStyle = '#b8743a';
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 + 8, bx, by); ctx.stroke();
    }

    // rutas del puerto seleccionado
    const selP = state.selected;
    if (selP && selP.kind === 'port') {
      ctx.setLineDash([10, 8]);
      ctx.lineWidth = 2 / cam.z;
      ctx.strokeStyle = PORT_COLORS[selP.ch];
      for (const p of game.machines) {
        if (p.kind !== 'port' || p === selP || p.ch !== selP.ch || p.mode === selP.mode) continue;
        ctx.beginPath(); ctx.moveTo((selP.x + 1) * TILE, (selP.y + 1) * TILE); ctx.lineTo((p.x + 1) * TILE, (p.y + 1) * TILE); ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // partículas
    ctx.globalCompositeOperation = 'source-over';
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt;
      const a = p.life / p.max;
      ctx.fillStyle = `rgba(${p.color},${a * 0.7})`;
      const sz = p.size * (p.color === '120,115,110' ? 2 - a : 1);
      ctx.beginPath(); ctx.arc(p.x, p.y, sz, 0, 7); ctx.fill();
    }

    // dron
    const d = game.drone;
    if (d) {
      const dxp = d.x * TILE, dyp = d.y * TILE;
      if (state.mining) {
        const m = state.mining;
        const mx = (m.x + 0.5) * TILE, my = (m.y + 0.5) * TILE;
        ctx.strokeStyle = 'rgba(79,209,189,0.25)'; ctx.lineWidth = 8;
        ctx.beginPath(); ctx.moveTo(dxp, dyp); ctx.lineTo(mx, my); ctx.stroke();
        ctx.strokeStyle = 'rgba(160,255,240,0.9)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(dxp, dyp); ctx.lineTo(mx + Math.sin(now * 40) * 3, my + Math.cos(now * 33) * 3); ctx.stroke();
        if (Math.random() < dt * 25) this.puff(mx, my, 'beam');
      }
      const bob = Math.sin(now * 3) * 2;
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.ellipse(dxp + 8, dyp + 14, 22, 16, 0, 0, 7); ctx.fill();
      ctx.save();
      ctx.translate(dxp, dyp + bob - 6);
      ctx.rotate(d.angle);
      ctx.drawImage(sp.drone[((now * 30) | 0) % 6], -24, -24, 48, 48);
      ctx.restore();
      // anillo de alcance de extracción mientras se busca recurso
      if (state.showRange) {
        ctx.strokeStyle = 'rgba(79,209,189,0.25)';
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1.5 / cam.z;
        ctx.beginPath(); ctx.arc(dxp, dyp, MINE_RANGE * TILE, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // drones de carga en vuelo
    for (const e of game.machines) {
      const f = e.fly;
      if (!f) continue;
      const k = Math.min(1, f.t / f.len);
      const ease = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
      const a = f.back ? 1 - ease : ease;
      const fx = (f.sx + (f.dx - f.sx) * a) * TILE, fy = (f.sy + (f.dy - f.sy) * a) * TILE;
      const lift = Math.sin(k * Math.PI);
      const hgt = 6 + Math.min(1, lift * 4) * 22;
      if (fx < (x0 - 2) * TILE || fx > (x1 + 2) * TILE || fy < (y0 - 2) * TILE || fy > (y1 + 3) * TILE) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath(); ctx.ellipse(fx + hgt * 0.5, fy + hgt * 0.7, 13, 9, 0, 0, 7); ctx.fill();
      ctx.save();
      ctx.translate(fx, fy - hgt);
      ctx.rotate(Math.atan2(f.dy - f.sy, f.dx - f.sx) + (f.back ? Math.PI : 0));
      if (f.n > 0) {
        ctx.fillStyle = '#2b2e31'; ctx.fillRect(-9, -9, 18, 18);
        ctx.drawImage(sp.items[f.item], -8, -8, 16, 16);
      }
      ctx.drawImage(sp.drone[((now * 30) | 0) % 6], -17, -17, 34, 34);
      ctx.restore();
    }

    // lanzamiento de la catapulta: cápsula que sube con estela
    for (const e of game.machines) {
      if (e.kind !== 'launcher' || !(e.fx > 0)) continue;
      const k = 1 - e.fx / 5; // 0 → 1
      const cx = (e.x + 2.5) * TILE, cy = (e.y + 2.5) * TILE;
      const rise = k * k * 2600;
      const scale = 1 + k * 1.6;
      ctx.globalCompositeOperation = 'lighter';
      const fl = ctx.createRadialGradient(cx, cy, 4, cx, cy, 120 * (1 - k) + 20);
      fl.addColorStop(0, `rgba(200,255,245,${0.9 * (1 - k)})`); fl.addColorStop(1, 'rgba(79,209,189,0)');
      ctx.fillStyle = fl; ctx.beginPath(); ctx.arc(cx, cy, 140, 0, 7); ctx.fill();
      const tr = ctx.createLinearGradient(cx, cy - rise, cx, cy);
      tr.addColorStop(0, 'rgba(255,240,200,0.9)'); tr.addColorStop(1, 'rgba(79,209,189,0)');
      ctx.fillStyle = tr;
      ctx.fillRect(cx - 6 * scale, cy - rise, 12 * scale, rise);
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(sp.items.modulo, cx - 16 * scale, cy - rise - 20 * scale, 32 * scale, 40 * scale);
      if (Math.random() < 0.6) this.puff(cx + (Math.random() - 0.5) * 40, cy + (Math.random() - 0.5) * 40, 'smoke');
    }

    // noche: oscurecer y encender luces
    const light = game.light ?? 1;
    if (light < 0.98) {
      ctx.fillStyle = `rgba(8,12,32,${(1 - light) * 0.62})`;
      ctx.fillRect(x0 * TILE, y0 * TILE, (x1 - x0 + 1) * TILE, (y1 - y0 + 1) * TILE);
      ctx.globalCompositeOperation = 'lighter';
      const a = (1 - light) * 0.5;
      for (const e of big) {
        if (e.kind === 'lamp' && e.status === 'work') {
          const cx = (e.x + 0.5) * TILE, cy = (e.y + 0.5) * TILE, r = 7 * TILE;
          const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
          g.addColorStop(0, `rgba(255,230,170,${a * 1.3})`); g.addColorStop(0.5, `rgba(255,210,140,${a * 0.5})`); g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
          continue;
        }
        const warm = (e.kind === 'furnace' || e.kind === 'boiler') && e.status === 'work';
        const lamp = e.kind === 'hub' || (e.status === 'work' && e.kind !== 'solar');
        if (!warm && !lamp) continue;
        const cx = (e.x + e.size / 2) * TILE, cy = (e.y + e.size / 2) * TILE;
        const r = (warm ? 2.2 : 1.4) * e.size * TILE * 0.6;
        const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
        g.addColorStop(0, warm ? `rgba(255,140,50,${a})` : `rgba(120,220,200,${a * 0.6})`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      if (d) {
        const cx = d.x * TILE, cy = d.y * TILE, r = 5 * TILE;
        const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
        g.addColorStop(0, `rgba(200,230,255,${a * 0.7})`); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
      ctx.globalCompositeOperation = 'source-over';
    }

    // niebla
    if (this.fogDirty || this.fogRect) this.updateFog();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';
    {
      const fx0 = Math.max(0, x0 - 1), fy0 = Math.max(0, y0 - 1);
      const fw = Math.min(world.w, x1 + 2) - fx0, fh = Math.min(world.h, y1 + 2) - fy0;
      if (fw > 0 && fh > 0) ctx.drawImage(this.fogCanvas, fx0, fy0, fw, fh, fx0 * TILE, fy0 * TILE, fw * TILE, fh * TILE);
    }

    // vista previa
    if (state.preview) for (const g of state.preview) this.ghost(g);
    if (state.hover && state.erase) {
      const e = game.entityAt(state.hover.x, state.hover.y);
      ctx.fillStyle = 'rgba(230,60,50,0.35)';
      if (e && e.kind !== 'hub') ctx.fillRect(e.x * TILE, e.y * TILE, e.size * TILE, e.size * TILE);
      else ctx.fillRect(state.hover.x * TILE, state.hover.y * TILE, TILE, TILE);
    }
    const sel = state.selected;
    if (sel && game.ents[sel.id] === sel) {
      ctx.strokeStyle = 'rgba(79,209,189,0.95)';
      ctx.lineWidth = 3 / cam.z;
      this.corners(sel.x * TILE, sel.y * TILE, sel.size * TILE);
    } else if (state.hover && !state.tool && !state.erase) {
      const e = game.entityAt(state.hover.x, state.hover.y);
      const hx = e ? e.x : state.hover.x, hy = e ? e.y : state.hover.y, hs = e ? e.size : 1;
      ctx.strokeStyle = 'rgba(255,200,90,0.9)';
      ctx.lineWidth = 2 / cam.z;
      this.corners(hx * TILE, hy * TILE, hs * TILE);
    }

    // +1 al entregar en la Baliza
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.t += dt;
      if (f.t > 1.2) { this.floaters.splice(i, 1); continue; }
      ctx.globalAlpha = 1 - f.t / 1.2;
      ctx.drawImage(sp.items[f.item], f.x - 9, f.y - 30 * f.t - 9, 18, 18);
      ctx.fillStyle = '#e4ded3';
      ctx.font = 'bold 12px system-ui';
      ctx.fillText('+1', f.x + 10, f.y - 30 * f.t + 4);
      ctx.globalAlpha = 1;
    }

    // flecha en pantalla hacia el objetivo si está fuera de vista
    if (state.guide) {
      const gx = (state.guide.x + 0.5) * TILE * z + ox, gy = (state.guide.y + 0.5) * TILE * z + oy;
      const m = 40 * this.dpr;
      if (gx < m || gy < m || gx > W - m || gy > H - m) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const cx = W / 2, cy = H / 2;
        const a = Math.atan2(gy - cy, gx - cx);
        const rx = W / 2 - m - 30 * this.dpr, ry = H / 2 - m - 70 * this.dpr;
        const k = Math.min(Math.abs(rx / Math.cos(a)), Math.abs(ry / Math.sin(a)));
        ctx.translate(cx + Math.cos(a) * k, cy + Math.sin(a) * k);
        ctx.rotate(a);
        ctx.scale(this.dpr, this.dpr);
        const pulse = 1 + 0.15 * Math.sin(now * 6);
        ctx.scale(pulse, pulse);
        ctx.fillStyle = 'rgba(79,209,189,0.95)';
        ctx.strokeStyle = '#0d0f10'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-10, -13); ctx.lineTo(-4, 0); ctx.lineTo(-10, 13); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
    }
  }

  drawPipe(e) {
    const { ctx, game } = this;
    const px = e.x * TILE, py = e.y * TILE, c = TILE / 2;
    const fluid = ['pipe', 'pump', 'boiler', 'reactor'];
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.arc(px + c + 3, py + c + 4, 8, 0, 7); ctx.fill();
    for (let d = 0; d < 4; d++) {
      const n = game.entityAt(e.x + DX[d], e.y + DY[d]);
      if (!n || !fluid.includes(n.kind)) continue;
      ctx.save();
      ctx.translate(px + c, py + c);
      ctx.rotate((d * Math.PI) / 2);
      ctx.fillStyle = '#4d5257'; ctx.fillRect(0, -6, c + 1, 12);
      ctx.fillStyle = '#8c9197'; ctx.fillRect(0, -4, c + 1, 3);
      ctx.restore();
    }
    ctx.fillStyle = '#5a5e63';
    ctx.beginPath(); ctx.arc(px + c, py + c, 8, 0, 7); ctx.fill();
    ctx.fillStyle = '#9aa0a7';
    ctx.beginPath(); ctx.arc(px + c - 2, py + c - 2, 3, 0, 7); ctx.fill();
  }

  filterIcon(e, detail) {
    if (!e.filter || !detail) return;
    const { ctx, sp } = this;
    const px = e.x * TILE, py = e.y * TILE;
    ctx.fillStyle = 'rgba(15,17,19,0.8)';
    ctx.beginPath(); ctx.arc(px + TILE - 7, py + 7, 7, 0, 7); ctx.fill();
    ctx.drawImage(sp.items[e.filter], px + TILE - 13, py + 1, 12, 12);
  }

  drawTunnel(e, detail, state) {
    const { ctx, sp } = this;
    const px = e.x * TILE, py = e.y * TILE;
    ctx.drawImage(sp.tunnel[e.mode][e.dir], px, py, TILE, TILE);
    if (e.mode === 'in' && detail) {
      const dx = DX[e.dir], dy = DY[e.dir];
      const isz = TILE * 0.5;
      for (let i = 0; i < e.it.length; i++) {
        const p = e.ip[i];
        if (p > 0.5 && !(e.pair && p >= e.len + 0.5)) continue;
        const cx = (e.x + 0.5 + dx * (p - 0.5)) * TILE, cy = (e.y + 0.5 + dy * (p - 0.5)) * TILE;
        ctx.drawImage(sp.itemByIndex[e.it[i]], cx - isz / 2, cy - isz / 2, isz, isz);
      }
    }
    // unión visible al colocar o seleccionar
    if (e.mode === 'in' && e.pair && (state.tool === 'tunel' || state.selected === e || state.selected === e.pair)) {
      const o = e.pair;
      ctx.strokeStyle = 'rgba(255,170,60,0.6)'; ctx.setLineDash([6, 6]); ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(px + TILE / 2, py + TILE / 2); ctx.lineTo(o.x * TILE + TILE / 2, o.y * TILE + TILE / 2); ctx.stroke();
      ctx.setLineDash([]);
    } else if (!e.pair && detail) {
      ctx.fillStyle = '#ff5a4a'; ctx.beginPath(); ctx.arc(px + 6, py + 6, 3, 0, 7); ctx.fill();
    }
  }

  drawInserter(e, detail) {
    const { ctx, sp } = this;
    const px = e.x * TILE, py = e.y * TILE;
    ctx.drawImage(sp.inserter[e.dir], px, py, TILE, TILE);
    const p = e.progress;
    const u = p < 0 ? p + 1 : 1 - p; // 0 = detrás (coger), 1 = delante (dejar)
    const ang = e.dir * Math.PI / 2 + Math.PI - Math.PI * u;
    const cx = px + TILE / 2, cy = py + TILE / 2;
    const hx = cx + Math.cos(ang) * TILE * 0.62, hy = cy + Math.sin(ang) * TILE * 0.62;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(cx + 3, cy + 4); ctx.lineTo(hx + 3, hy + 4); ctx.stroke();
    ctx.strokeStyle = '#e0a23c'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.fillStyle = '#2b2e31'; ctx.beginPath(); ctx.arc(hx, hy, 3.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#8c9197'; ctx.beginPath(); ctx.arc(cx, cy, 4, 0, 7); ctx.fill();
    if (p < 0 && e.held && detail) ctx.drawImage(sp.items[e.held], hx - 7, hy - 7, 14, 14);
    if (e.status === 'nopower' && detail) {
      ctx.fillStyle = '#5aa0ff'; ctx.beginPath(); ctx.arc(px + 5, py + TILE - 5, 3, 0, 7); ctx.fill();
    }
  }

  buildingSprite(e, t) {
    const sp = this.sp;
    const on = e.status === 'work';
    if (on) e._anim = (e._anim || 0) + 0.25;
    const a = (e._anim || 0) | 0;
    switch (e.kind) {
      case 'miner': return e.type === 'pozo' ? sp.pumpjack[e.dir][a % 8] : sp.miner[e.type === 'taladro2' ? 2 : 1][e.dir][a % 8];
      case 'furnace': return on ? sp.furnace.on[e.dir][((t * 8) | 0) % 6] : sp.furnace.off[e.dir];
      case 'crafter': return e.type === 'prensa' ? sp.press[e.dir][a % 8] : e.type === 'refineria' ? sp.refinery[e.dir][a % 6] : e.type === 'centrifugadora' ? sp.centrifuge[e.dir][a % 8] : sp.assembler[e.dir][a % 12];
      case 'reactor': return e.status === 'work' ? sp.reactor.on[((t * 6) | 0) % 6] : sp.reactor.off;
      case 'fuelgen': return sp.fuelgen[e.status === 'work' ? ((t * 10) | 0) % 2 : 0];
      case 'chest': return e.type === 'caja2' ? sp.chest2 : sp.chest;
      case 'lamp': return sp.lamp;
      case 'port': return sp.port;
      case 'inserter': return sp.inserter[e.dir];
      case 'underground': return sp.tunnel[e.mode || 'in'][e.dir];
      case 'launcher': return sp.launcher[e.status === 'work' ? Math.min(5, Math.round(e.charge * 5 + (Math.sin(t * 8) > 0 ? 0.4 : 0))) : e.mods > 0 ? 1 : 0];
      case 'splitter': return sp.splitter[e.dir];
      case 'pole': return e.type === 'torre' ? sp.tower : sp.pole;
      case 'pump': return sp.pump[e.status === 'idle' ? 0 : ((t * 12) | 0) % 8];
      case 'boiler': return e.status === 'work' ? sp.boiler.on[e.dir][((t * 8) | 0) % 6] : sp.boiler.off[e.dir];
      case 'generator': return sp.generator[e.status === 'work' ? ((t * 20) | 0) % 12 : 0];
      case 'solar': return sp.solar;
      case 'battery': return sp.battery[Math.round(((e.charge || 0) / e.def.capacity) * 5)];
      case 'hub': return sp.hub[((t * 6) | 0) % 12];
    }
    return sp.chest;
  }

  ghost(g) {
    const { ctx, sp } = this;
    const def = BUILDINGS[g.type];
    const s = def.size * TILE;
    ctx.globalAlpha = 0.6;
    const fake = { kind: def.kind, type: g.type, dir: g.dir, status: 'idle' };
    if (def.kind === 'pipe') { ctx.globalAlpha = 0.6; ctx.fillStyle = '#5a5e63'; ctx.beginPath(); ctx.arc((g.x + 0.5) * TILE, (g.y + 0.5) * TILE, 8, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
    const img = def.kind === 'pipe' ? null : def.kind === 'belt' ? sp.belt[def.tier || 1][g.dir][0] : this.buildingSprite(fake, 0);
    if (img) ctx.drawImage(img, g.x * TILE, g.y * TILE, s, s);
    ctx.globalAlpha = 1;
    ctx.fillStyle = g.ok ? 'rgba(80,220,150,0.25)' : 'rgba(240,70,60,0.35)';
    ctx.fillRect(g.x * TILE, g.y * TILE, s, s);
    if (!['belt', 'chest', 'pole', 'pipe', 'pump', 'boiler', 'generator', 'solar', 'battery', 'fuelgen', 'reactor', 'port', 'launcher', 'underground'].includes(def.kind)) {
      const m = (def.size - 1) >> 1, sz = def.size;
      const out = [[g.x + sz, g.y + m], [g.x + sz - 1 - m, g.y + sz], [g.x - 1, g.y + sz - 1 - m], [g.x + m, g.y - 1]][g.dir];
      this.arrow(out[0], out[1], g.dir, 'rgba(255,190,80,0.95)');
    }
  }

  arrow(tx, ty, dir, color) {
    const { ctx } = this;
    ctx.save();
    ctx.translate((tx + 0.5) * TILE, (ty + 0.5) * TILE);
    ctx.rotate((dir * Math.PI) / 2);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-8, -9); ctx.lineTo(6, 0); ctx.lineTo(-8, 9); ctx.lineTo(-4, 0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  corners(x, y, s) {
    const { ctx } = this;
    const k = Math.min(10, s / 3);
    ctx.beginPath();
    ctx.moveTo(x, y + k); ctx.lineTo(x, y); ctx.lineTo(x + k, y);
    ctx.moveTo(x + s - k, y); ctx.lineTo(x + s, y); ctx.lineTo(x + s, y + k);
    ctx.moveTo(x + s, y + s - k); ctx.lineTo(x + s, y + s); ctx.lineTo(x + s - k, y + s);
    ctx.moveTo(x + k, y + s); ctx.lineTo(x, y + s); ctx.lineTo(x, y + s - k);
    ctx.stroke();
  }

  // ---------- Minimapa ----------
  drawMinimap(mc, state) {
    const w = this.game.world, g = this.game;
    if (!this.miniBase || this.miniDirty || this.miniRect || this.miniBase.width !== w.w) {
      let r = this.miniRect;
      if (!this.miniBase || this.miniBase.width !== w.w || this.miniBase.height !== w.h) {
        this.miniBase = document.createElement('canvas'); this.miniBase.width = w.w; this.miniBase.height = w.h;
        this.miniImg = null;
      }
      const x = this.miniBase.getContext('2d');
      if (this.miniDirty || !this.miniImg) {
        this.miniImg = x.createImageData(w.w, w.h);
        r = { x0: 0, y0: 0, x1: w.w - 1, y1: w.h - 1 };
      }
      const d = this.miniImg.data;
      const cols = { 0: [70, 64, 58], 1: [98, 66, 52], 2: [48, 66, 68], 3: [18, 44, 60] };
      const rc = { 1: [192, 106, 80], 2: [208, 129, 63], 3: [20, 20, 24], 4: [110, 60, 160], 5: [122, 220, 74] };
      for (let yy = r.y0; yy <= r.y1; yy++) for (let xx = r.x0; xx <= r.x1; xx++) {
        const i = yy * w.w + xx;
        const o = i * 4;
        const c = w.explored[i] ? (w.resource[i] ? rc[w.resource[i]] : cols[w.terrain[i]]) : [12, 14, 17];
        d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
      }
      x.putImageData(this.miniImg, 0, 0, r.x0, r.y0, r.x1 - r.x0 + 1, r.y1 - r.y0 + 1);
      this.miniDirty = false;
      this.miniRect = null;
    }
    const x = mc.getContext('2d');
    // en mapas grandes el minimapa enseña una ventana alrededor del dron
    const V = Math.min(w.w, 160);
    const dr = g.drone;
    const ox = Math.max(0, Math.min(w.w - V, Math.round(dr.x - V / 2)));
    const oy = Math.max(0, Math.min(w.h - V, Math.round(dr.y - V / 2)));
    this.miniView = { x0: ox, y0: oy, size: V };
    if (mc.width !== V) { mc.width = V; mc.height = V; }
    x.imageSmoothingEnabled = false;
    x.fillStyle = '#0c0e11'; x.fillRect(0, 0, V, V);
    x.drawImage(this.miniBase, ox, oy, V, V, 0, 0, V, V);
    x.save();
    x.translate(-ox, -oy);
    for (const e of g.ents) {
      if (!e || e.x + e.size < ox || e.y + e.size < oy || e.x > ox + V || e.y > oy + V) continue;
      x.fillStyle = e.kind === 'belt' ? '#9aa0a7' : e.kind === 'hub' ? '#4fd1bd' : '#e08a3c';
      x.fillRect(e.x, e.y, e.size, e.size);
    }
    // vista actual
    const z = this.cam.z;
    const vw = this.vw / z / TILE, vh = this.vh / z / TILE;
    x.strokeStyle = 'rgba(255,255,255,0.8)'; x.lineWidth = 1;
    x.strokeRect(this.cam.x / TILE - vw / 2, this.cam.y / TILE - vh / 2, vw, vh);
    const d = g.drone;
    x.fillStyle = '#fff';
    x.beginPath(); x.arc(d.x, d.y, 2.5, 0, 7); x.fill();
    if (state.guide) { x.strokeStyle = '#4fd1bd'; x.beginPath(); x.arc(state.guide.x, state.guide.y, 4, 0, 7); x.stroke(); }
    for (const m of g.markers || []) { x.fillStyle = m.color; x.fillRect(m.x - 2, m.y - 2, 5, 5); }
    x.restore();
  }
}
