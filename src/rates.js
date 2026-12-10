// Ritmos nominales (a plena energía) de cada edificio, en objetos por minuto.
import { BUILDINGS, FURNACE_RECIPES, RECIPES, FUEL } from './config.js';

const BELT_PER_TILE = 4;

// Una "línea" de ritmo: entradas y salidas [objeto, por minuto]. item null = mineral del suelo.
// Devuelve una lista de líneas (un horno tiene varias recetas posibles).
export function buildingRates(type, opts = {}) {
  const d = BUILDINGS[type];
  const sp = d.speed || 1;
  switch (d.kind) {
    case 'miner':
      return [{ ins: [], outs: [[opts.item || null, d.rate * 60]] }];
    case 'furnace': {
      const list = opts.inType ? [opts.inType] : Object.keys(FURNACE_RECIPES);
      return list.filter((k) => FURNACE_RECIPES[k]).map((k) => {
        const r = FURNACE_RECIPES[k];
        const per = (60 / r.time) * sp;
        return { ins: [[k, per * r.inCount]], outs: [[r.out, per]] };
      });
    }
    case 'crafter': {
      const r = RECIPES[opts.recipe || d.defaultRecipe];
      if (!r) return [];
      return [recipeRate(r, sp)];
    }
    case 'boiler': {
      const kw = BUILDINGS.generador.output * 2;
      return [{ ins: [['musgo', (kw / FUEL.musgo) * 60]], outs: [], note: `o ${fmtRate((kw / FUEL.pastilla) * 60)} coque/min · alimenta 2 generadores (1,8 MW)` }];
    }
    case 'fuelgen':
      return [{ ins: [['combustible', (d.output / FUEL.combustible) * 60]], outs: [], note: `da ${fmtKw(d.output)}` }];
    case 'reactor':
      return [{ ins: [['celda', (d.output / FUEL.celda) * 60]], outs: [], note: `da ${fmtKw(d.output)} · 1 celda cada ${Math.round(FUEL.celda / d.output / 60)} min` }];
    default: return [];
  }
}

export function recipeRate(r, speed = 1) {
  const per = (60 / r.time) * speed;
  return { ins: Object.entries(r.in).map(([k, v]) => [k, v * per]), outs: [[r.out, r.n * per]] };
}

// Capacidad de transporte (objetos/min) para cintas y brazos.
export function throughput(type) {
  const d = BUILDINGS[type];
  if (d.kind === 'belt' || d.kind === 'underground') return d.speed * BELT_PER_TILE * 60;
  if (d.kind === 'inserter') return d.rate * 60;
  return 0;
}

export function fmtRate(v) {
  if (v >= 100) return Math.round(v).toString();
  if (v >= 10) return (Math.round(v * 10) / 10).toString().replace('.', ',');
  return (Math.round(v * 100) / 100).toString().replace('.', ',');
}

export function fmtKw(kw) {
  return kw >= 1000 ? `${(kw / 1000).toString().replace('.', ',')} MW` : `${kw} kW`;
}
