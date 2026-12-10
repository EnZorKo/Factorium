// Datos del juego: objetos, edificios, recetas, hitos y tutorial.
// Todo el contenido es original de Factorium (planeta Veyra).

export const TILE = 32; // píxeles por casilla a zoom 1
export const MAP_W = 512; // partidas nuevas (las antiguas guardan su tamaño)
export const MAP_H = 512;
export const UPS = 60; // ticks de simulación por segundo
export const REVEAL_R = 11; // radio que descubre el dron (casillas)
export const MINE_RANGE = 6; // distancia máxima para extraer a mano

// Objetos. color = color del icono, shape = forma del icono.
export const ITEMS = {
  ferrita:      { name: 'Mineral de hierro',   color: '#b0624a', dark: '#5e2c20', shape: 'ore' },
  cobalina:     { name: 'Mineral de cobre',    color: '#d0813f', dark: '#3d7a62', shape: 'ore' },
  musgo:        { name: 'Carbón',              color: '#3a3a3e', dark: '#141416', shape: 'ore' },
  lingFerrico:  { name: 'Lingote de hierro',     color: '#b4b8be', dark: '#5b6067', shape: 'ingot' },
  lingCobalina: { name: 'Lingote de cobre',    color: '#e0884a', dark: '#8a4a22', shape: 'ingot' },
  uranio:       { name: 'Mineral de uranio',   color: '#7adc4a', dark: '#2a4a1a', shape: 'ore' },
  u235:         { name: 'Uranio enriquecido',  color: '#9cff5a', dark: '#2a5a14', shape: 'pellet' },
  celda:        { name: 'Celda de combustible nuclear', color: '#7adc4a', dark: '#3a3d42', shape: 'cell' },
  crudo:        { name: 'Barril de crudo',     color: '#2a2a30', dark: '#0c0c0e', shape: 'barrel' },
  combustible:  { name: 'Combustible',         color: '#d8503a', dark: '#6a1e14', shape: 'canister' },
  plastico:     { name: 'Plástico',            color: '#e8e4dc', dark: '#8a867e', shape: 'sheet' },
  circuito:     { name: 'Circuito',            color: '#3fae5a', dark: '#1d4a2a', shape: 'board' },
  acero:        { name: 'Acero',               color: '#7d8a99', dark: '#3a424c', shape: 'ingot' },
  pastilla:     { name: 'Coque',               color: '#5a5a60', dark: '#1e1e22', shape: 'pellet' },
  chapa:        { name: 'Placa de hierro',   color: '#9ea4ab', dark: '#4d5258', shape: 'plate' },
  eje:          { name: 'Varilla de hierro', color: '#c3c7cc', dark: '#5f646a', shape: 'rod' },
  hilo:         { name: 'Cable de cobre',      color: '#e0884a', dark: '#8a4a22', shape: 'wire' },
  engranaje:    { name: 'Engranaje',           color: '#b7bcc2', dark: '#55595f', shape: 'gear' },
  bobina:       { name: 'Bobina',              color: '#3fa0d8', dark: '#3a3d42', shape: 'coil' },
  bastidor:     { name: 'Bastidor',            color: '#8f969d', dark: '#3f4349', shape: 'frame' },
  actuador:     { name: 'Actuador',            color: '#e08a3c', dark: '#4a4e53', shape: 'actuator' },
  traccion:     { name: 'Unidad de tracción',  color: '#4fd1bd', dark: '#2b2e31', shape: 'drive' },
  // (los objetos nuevos van siempre al final para no romper partidas guardadas)
  compuesto:    { name: 'Placa compuesta',     color: '#5f8f9a', dark: '#24393e', shape: 'composite' },
  nucleo:       { name: 'Núcleo de control',   color: '#ffd27a', dark: '#2b2e31', shape: 'core' },
  modulo:       { name: 'Módulo orbital',      color: '#e8ecef', dark: '#3a3d42', shape: 'module' },
};
export const ITEM_IDS = Object.keys(ITEMS);

// Recursos del terreno -> objeto que se extrae.
export const RESOURCES = {
  1: { item: 'ferrita',  name: 'Hierro', color: '#c06a50' },
  2: { item: 'cobalina', name: 'Cobre',  color: '#d0813f' },
  3: { item: 'musgo',    name: 'Carbón', color: '#2a2a2e' },
  4: { item: 'crudo',    name: 'Petróleo', color: '#14141a' },
  5: { item: 'uranio',   name: 'Uranio', color: '#7adc4a' },
};

// Recetas de horno (se eligen solas según lo que entra).
export const FURNACE_RECIPES = {
  ferrita:  { out: 'lingFerrico',  inCount: 1, time: 1.6 },
  cobalina: { out: 'lingCobalina', inCount: 1, time: 1.6 },
  musgo:    { out: 'pastilla',     inCount: 2, time: 2.0 },
  lingFerrico: { out: 'acero',     inCount: 3, time: 5.0 },
};

// Recetas de fábrica (se eligen tocando la máquina).
export const RECIPES = {
  chapa:     { machine: 'prensa',       in: { lingFerrico: 2 },          out: 'chapa',     n: 1, time: 1.5 },
  eje:       { machine: 'prensa',       in: { lingFerrico: 1 },          out: 'eje',       n: 1, time: 1.0 },
  hilo:      { machine: 'prensa',       in: { lingCobalina: 1 },         out: 'hilo',      n: 2, time: 1.0 },
  engranaje: { machine: 'ensambladora', in: { chapa: 2, eje: 1 },        out: 'engranaje', n: 1, time: 3.0 },
  bobina:    { machine: 'ensambladora', in: { hilo: 3, eje: 1 },         out: 'bobina',    n: 1, time: 3.0 },
  bastidor:  { machine: 'ensambladora', in: { chapa: 4, eje: 6 },        out: 'bastidor',  n: 1, time: 5.0 },
  actuador:  { machine: 'ensambladora', in: { engranaje: 2, bobina: 2 }, out: 'actuador',  n: 1, time: 6.0 },
  combustible: { machine: 'refineria',  in: { crudo: 3 },               out: 'combustible', n: 2, time: 4.0 },
  plastico:  { machine: 'refineria',    in: { crudo: 2, musgo: 1 },      out: 'plastico',  n: 2, time: 4.0 },
  circuito:  { machine: 'ensambladora', in: { plastico: 2, hilo: 3 },    out: 'circuito',  n: 1, time: 4.0 },
  u235:      { machine: 'centrifugadora', in: { uranio: 10 },          out: 'u235',      n: 1, time: 10.0 },
  celda:     { machine: 'ensambladora', in: { u235: 1, acero: 5, circuito: 2 }, out: 'celda', n: 1, time: 8.0 },
  traccion:  { machine: 'ensambladora', in: { bastidor: 1, actuador: 2, hilo: 10 }, out: 'traccion', n: 1, time: 12.0 },
  compuesto: { machine: 'ensambladora', in: { acero: 2, plastico: 2 },  out: 'compuesto', n: 1, time: 4.0 },
  nucleo:    { machine: 'ensambladora', in: { circuito: 3, bobina: 2, compuesto: 1 }, out: 'nucleo', n: 1, time: 8.0 },
  modulo:    { machine: 'ensambladora', in: { compuesto: 4, nucleo: 2, traccion: 1, celda: 1 }, out: 'modulo', n: 1, time: 20.0 },
};

// Edificios. size en casillas; cost en objetos del inventario.
// speed de cinta en casillas por segundo.
export const BUILDINGS = {
  cinta:        { name: 'Cinta',        kind: 'belt',     size: 1, speed: 1.875, cost: { lingFerrico: 1 }, key: '1',
                  desc: 'Mueve objetos. Arrastra para trazar una línea.' },
  taladro:      { name: 'Taladro',      kind: 'miner',    size: 2, rate: 0.5, power: 90, cost: { lingFerrico: 6, lingCobalina: 4 }, key: '2',
                  desc: 'Ponlo sobre un recurso. Saca el mineral por la flecha. Necesita energía.' },
  horno:        { name: 'Horno eléctrico', kind: 'furnace', size: 2, power: 90, cost: { ferrita: 12 }, key: '3',
                  desc: 'Funde mineral en lingotes. Recibe por cualquier lado y saca por la flecha. Necesita energía.' },
  caja:         { name: 'Caja',         kind: 'chest',    size: 1, capacity: 200, cost: { lingFerrico: 4 }, key: '4',
                  desc: 'Guarda objetos. Tócala para recogerlos.' },
  poste:        { name: 'Poste eléctrico', kind: 'pole',  size: 1, supply: 3, wire: 9, cost: { lingFerrico: 2, lingCobalina: 1 }, key: '5',
                  desc: 'Da energía a las máquinas de su zona (7×7) y se une por cable a postes cercanos.' },
  divisor:      { name: 'Divisor',      kind: 'splitter', size: 1, cost: { lingFerrico: 2, lingCobalina: 2 }, key: '6',
                  desc: 'Reparte lo que entra por detrás entre delante, izquierda y derecha. Tócalo para poner filtro o prioridad.' },
  cinta2:       { name: 'Cinta Mk2',    kind: 'belt',     size: 1, speed: 3.75, tier: 2, cost: { lingFerrico: 2, lingCobalina: 1 }, key: '7', upgradeOf: 'cinta',
                  desc: 'El doble de rápida. Ponla encima de una cinta para mejorarla.' },
  prensa:       { name: 'Constructor',  kind: 'crafter',  size: 2, power: 75, cost: { lingFerrico: 15, lingCobalina: 5 }, key: '8', defaultRecipe: 'chapa',
                  desc: 'Máquina de una entrada: convierte lingotes en Placas, Varillas o Cable. Tócalo para elegir qué fabrica. Necesita energía.' },
  cinta3:       { name: 'Cinta Mk3',    kind: 'belt',     size: 1, speed: 7.5, tier: 3, cost: { acero: 1, engranaje: 1, lingCobalina: 1 }, upgradeOf: ['cinta', 'cinta2'],
                  desc: 'El doble que la Mk2. Ponla encima de otra cinta para mejorarla.' },
  tunel:        { name: 'Cinta subterránea', kind: 'underground', size: 1, speed: 7.5, reach: 5, cost: { lingFerrico: 8, lingCobalina: 2 }, key: 't',
                  desc: 'Pon una entrada y luego la salida en la misma dirección (hasta 4 casillas de hueco). Pasa por debajo de lo que haya.' },
  brazo2:       { name: 'Brazo rápido', kind: 'inserter', size: 1, rate: 3.0, power: 40, cost: { lingFerrico: 4, hilo: 6, engranaje: 2 }, key: 'v',
                  desc: 'Como el brazo cargador pero mucho más rápido.' },
  brazoL:       { name: 'Brazo largo', kind: 'inserter', size: 1, rate: 1.4, reach: 2, power: 20, cost: { lingFerrico: 4, engranaje: 1, hilo: 4 },
                  desc: 'Coge a 2 casillas detrás y deja a 2 casillas delante: salta por encima de una cinta.' },
  caja2:        { name: 'Caja grande',  kind: 'chest',    size: 2, capacity: 1600, cost: { acero: 10, chapa: 6 },
                  desc: 'Guarda muchísimo (1600). Tócala para recoger o para poner un límite de llenado.' },
  horno2:       { name: 'Horno de arco', kind: 'furnace', size: 2, speed: 2, power: 180, cost: { acero: 10, circuito: 4, lingCobalina: 10 }, upgradeOf: 'horno',
                  desc: 'Funde el doble de rápido. Ponlo encima de un horno eléctrico para mejorarlo.' },
  ensambladora2: { name: 'Ensambladora Mk2', kind: 'crafter', size: 3, speed: 1.75, power: 300, recipesOf: 'ensambladora', cost: { acero: 20, circuito: 10, actuador: 4 }, upgradeOf: 'ensambladora', defaultRecipe: 'engranaje',
                  desc: 'Hace lo mismo que la ensambladora, un 75% más rápido. Ponla encima de una ensambladora para mejorarla.' },
  torre:        { name: 'Torre de alta tensión', kind: 'pole', size: 2, supply: 1, wire: 30, cost: { acero: 10, hilo: 20 },
                  desc: 'Lleva la energía muy lejos: se une por cable a torres y postes a 30 casillas. Casi no da energía alrededor.' },
  lampara:      { name: 'Lámpara',      kind: 'lamp',     size: 1, power: 5, cost: { lingFerrico: 1, hilo: 3 },
                  desc: 'Ilumina la fábrica por la noche. Necesita energía.' },
  brazo:        { name: 'Brazo cargador', kind: 'inserter', size: 1, rate: 1.2, power: 13, cost: { lingFerrico: 3, lingCobalina: 2 }, key: 'i',
                  desc: 'Coge objetos de lo que tiene detrás (caja, cinta, máquina) y los deja delante. Sirve para sacar cosas de las cajas.' },
  ensambladora: { name: 'Ensambladora', kind: 'crafter',  size: 3, power: 150, cost: { chapa: 20, eje: 20, hilo: 20 }, key: '9', defaultRecipe: 'engranaje',
                  desc: 'Une varias piezas en una más compleja. Tócala para elegir receta. Necesita energía.' },
  taladro2:     { name: 'Taladro Mk2',  kind: 'miner',    size: 2, rate: 1.0, power: 180, cost: { lingFerrico: 10, lingCobalina: 8, pastilla: 4 }, key: '0', upgradeOf: 'taladro',
                  desc: 'Extrae el doble de rápido. Ponlo encima de un taladro para mejorarlo.' },
  bomba:        { name: 'Bomba de agua', kind: 'pump',    size: 1, cost: { lingFerrico: 8, lingCobalina: 2 }, key: 'b',
                  desc: 'Ponla en la orilla, tocando el agua. Abastece hasta 4 calderas por tubería.' },
  tuberia:      { name: 'Tubería',      kind: 'pipe',     size: 1, cost: { lingFerrico: 1 }, key: 'p',
                  desc: 'Lleva agua de la bomba a las calderas. Arrastra para trazar.' },
  caldera:      { name: 'Caldera',      kind: 'boiler',   size: 2, cost: { lingFerrico: 20, ferrita: 10 }, key: 'k',
                  desc: 'Quema carbón o coque y calienta agua. Pon generadores tocándola (hasta 2).' },
  generador:    { name: 'Generador de vapor', kind: 'generator', size: 3, output: 900, cost: { lingFerrico: 30, lingCobalina: 15 }, key: 'g',
                  desc: 'Da 900 kW con el vapor de una caldera que lo toque. Conéctalo a un poste.' },
  solar:        { name: 'Panel solar',  kind: 'solar',    size: 3, output: 60, cost: { acero: 5, chapa: 10, hilo: 15 }, key: 'l',
                  desc: 'Da hasta 60 kW de día y nada de noche. Conéctalo a un poste.' },
  acumulador:   { name: 'Acumulador',   kind: 'battery',  size: 2, capacity: 5000, rate: 300, cost: { acero: 4, hilo: 10, lingCobalina: 10 }, key: 'u',
                  desc: 'Guarda 5 MJ cuando sobra energía y la devuelve cuando falta (hasta 300 kW).' },
  pozo:         { name: 'Pozo de petróleo', kind: 'miner', size: 2, rate: 0.5, power: 120, res: [4], cost: { acero: 20, actuador: 5, chapa: 20 }, key: 'o',
                  desc: 'Ponlo encima de un charco de petróleo. Saca barriles de crudo por la flecha.' },
  refineria:    { name: 'Refinería',    kind: 'crafter',  size: 3, power: 300, cost: { acero: 40, chapa: 40, bastidor: 10 }, key: 'f', defaultRecipe: 'combustible',
                  desc: 'Convierte crudo en Combustible o Plástico. Tócala para elegir receta.' },
  genComb:      { name: 'Generador de combustible', kind: 'fuelgen', size: 2, output: 1500, fuels: ['combustible'], cost: { acero: 30, actuador: 10, hilo: 40 }, key: 'm',
                  desc: 'Quema combustible y da 1,5 MW. No necesita agua. Conéctalo a un poste.' },
  centrifugadora: { name: 'Centrifugadora', kind: 'crafter', size: 3, power: 350, cost: { acero: 50, circuito: 20, actuador: 10 }, key: 'z', defaultRecipe: 'u235',
                  desc: 'Enriquece el mineral de uranio: 10 → 1 Uranio enriquecido.' },
  reactor:      { name: 'Reactor nuclear', kind: 'reactor', size: 4, output: 10000, fuels: ['celda'], cost: { acero: 200, circuito: 100, bastidor: 40, traccion: 10 }, key: 'n',
                  desc: 'Da 10 MW quemando celdas nucleares. Necesita mucha agua: conéctalo con tuberías a bombas (cuenta como 3 calderas).' },
  puerto:       { name: 'Puerto de drones', kind: 'port', size: 2, capacity: 400, load: 50, speed: 12, power: 120, cost: { acero: 30, circuito: 10, actuador: 6 }, key: 'y',
                  desc: 'Un dron de carga lleva lo que le entra por cinta a otro puerto del mismo canal en modo Recibir, esté donde esté. Gasta energía mientras vuela.' },
  catapulta:    { name: 'Catapulta orbital', kind: 'launcher', size: 5, power: 2500, cost: { acero: 800, compuesto: 300, nucleo: 100, traccion: 50 }, key: 'j',
                  desc: 'El proyecto final. Llénala de Módulos orbitales por cinta y los lanza al espacio cargando 30 s con 2,5 MW. Son 4 lanzamientos.' },
  baliza:       { name: 'Baliza de aterrizaje', kind: 'hub', size: 3, supply: 6, wire: 9, output: 180, cost: {}, hidden: true,
                  desc: 'Tu base. Todo lo que entra va a tu inventario. Da 180 kW de energía de emergencia a su alrededor.' },
};

export const FUEL = { musgo: 4000, pastilla: 9000, combustible: 40000, celda: 8000000 }; // kJ por unidad
export const DAY_LEN = 300; // segundos que dura un día completo
export const PUMP_BOILERS = 4;
export const BOILER_GENS = 2;

// Hitos: el primero viene desbloqueado.
export const MILESTONES = [
  { id: 'aterrizaje', name: 'Aterrizaje', cost: {},
    unlocks: ['cinta', 'taladro', 'horno', 'caja', 'poste', 'prensa', 'brazo'],
    text: 'La Baliza da algo de energía a su alrededor. Usa postes para llevarla más lejos.' },
  { id: 'vapor', name: 'Energía de vapor', cost: { lingFerrico: 50, lingCobalina: 25 },
    unlocks: ['bomba', 'tuberia', 'caldera', 'generador', 'lampara'],
    text: 'Bomba en el agua → tubería → caldera con carbón → generador tocando la caldera → poste.' },
  { id: 'reparto', name: 'Reparto', cost: { lingFerrico: 120, lingCobalina: 60 },
    unlocks: ['divisor', 'cinta2', 'tunel'],
    text: 'Divisores con filtro y prioridad, cintas el doble de rápidas y cintas subterráneas para cruzar líneas.' },
  { id: 'taller', name: 'Taller', cost: { lingFerrico: 200, lingCobalina: 100, pastilla: 30 },
    unlocks: ['taladro2'],
    text: 'Taladros Mk2: extraen el doble de rápido. Ponlos encima de los taladros que ya tienes.' },
  { id: 'ensamblaje', name: 'Ensamblaje', cost: { chapa: 100, eje: 100, hilo: 100 },
    unlocks: ['ensambladora', 'brazo2', 'brazoL'],
    text: 'La Ensambladora tiene varias entradas y une piezas: Engranaje, Bobina, Bastidor, Actuador y Unidad de tracción.' },
  { id: 'renovables', name: 'Renovables', cost: { acero: 100, chapa: 200, hilo: 300 },
    unlocks: ['solar', 'acumulador', 'caja2', 'torre'],
    text: 'Paneles solares (solo de día) y acumuladores para guardar la energía de sobra. El horno ya funde 3 lingotes de hierro en Acero.' },
  { id: 'petroleo', name: 'Petróleo', cost: { acero: 300, actuador: 60, bastidor: 60 },
    unlocks: ['pozo', 'refineria', 'genComb', 'cinta3', 'horno2', 'ensambladora2'],
    text: 'Pozos sobre los charcos negros, refinería para Combustible y Plástico, y generadores de combustible de 1,5 MW. La Ensambladora ya hace Circuitos con plástico.' },
  { id: 'logistica', name: 'Logística a distancia', cost: { circuito: 150, acero: 200, actuador: 100 },
    unlocks: ['puerto'],
    text: 'Puertos de drones: lo que entra en un puerto en modo Enviar vuela solo a otro puerto del mismo canal en modo Recibir. Ideal para traer uranio o petróleo de lejos.' },
  { id: 'nuclear', name: 'Nuclear', cost: { circuito: 300, acero: 500, traccion: 40 },
    unlocks: ['centrifugadora', 'reactor'],
    text: 'Mina el uranio (verde), enriquécelo en la Centrifugadora, haz Celdas en la Ensambladora y quémalas en un Reactor de 10 MW refrigerado con agua.' },
  { id: 'orbital', name: 'Proyecto final', cost: { compuesto: 400, nucleo: 150, celda: 30 },
    unlocks: ['catapulta'],
    text: 'Construye la Catapulta orbital y lanza 4 cargamentos de Módulos orbitales (20, 40, 60 y 100). Placa compuesta = acero + plástico; Núcleo de control = circuitos + bobinas + placa compuesta; Módulo = placas compuestas + núcleos + tracción + celda.' },
];

// Hoja de ruta de energía (se muestra en Hitos).
export const ROADMAP = [];
// Proyecto final: módulos que necesita cada uno de los 4 lanzamientos.
export const LAUNCHES = [20, 40, 60, 100];
export const LAUNCH_CHARGE = 30; // segundos de carga

// Objetivos: entregas en la Baliza, en orden. Cómo conseguirlo lo decide quien juega.
export const TASKS = [
  { item: 'chapa',     n: 150, reward: { lingCobalina: 40 } },
  { item: 'engranaje', n: 200, reward: { lingFerrico: 150 } },
  { item: 'bobina',    n: 200, reward: { lingFerrico: 150 } },
  { item: 'bastidor',  n: 150, reward: { lingCobalina: 150 } },
  { item: 'actuador',  n: 250, reward: { chapa: 200 } },
  { item: 'traccion',  n: 100, reward: { eje: 300 } },
  { item: 'actuador',  n: 800, reward: { hilo: 500 } },
  { item: 'traccion',  n: 400, reward: { acero: 500 } },
  { item: 'circuito',  n: 1000, reward: { plastico: 400 } },
  { item: 'compuesto', n: 1500, reward: { traccion: 50 } },
  { item: 'nucleo',    n: 600, reward: { celda: 20 } },
  { item: 'modulo',    n: 100, reward: {} },
];

// Lo que se puede fabricar a mano desde el inventario (más lento que una máquina).
export const HAND_RECIPES = ['chapa', 'eje', 'hilo', 'engranaje', 'bobina', 'bastidor', 'actuador', 'circuito', 'compuesto'];
export const HAND_SLOW = 1; // multiplicador del tiempo de receta al fabricar a mano

export const START_INVENTORY = { lingFerrico: 60, lingCobalina: 20, ferrita: 24 };
