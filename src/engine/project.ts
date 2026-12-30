// Modelo del proyecto y conversión a geometría de cálculo.
import { compatibilidad, ETA_INV_SUPUESTA, INV_DEFAULT, invById, vocCold, OPT_DEFAULT, OPTIMIZADORES, PANEL_DEFAULT, panelById, panelSpec, type Compat, type OptimizerSpec } from './catalog';
import { CELDAS_VALIDAS, type Celdas, type TipoCelda } from './electrical';
import { add, boxPrim, D2R, mul, sub, triPrim, type Horizonte, type Layout, type Module, type Prim, type Table, type V3 } from './engine';
import { campoEnTecho, techoEn, techosDe, type Malla, type PlanoCara } from './malla';
import type { Generacion } from './rapida';

export type RoofType = 'plano' | 'una_agua' | 'dos_aguas' | 'cuatro_aguas';
/** Geometría de un cuerpo rectangular con techo (casa, ampliación, quincho…). */
export interface Block {
  x: number; y: number;          // centro en planta (X Este, Y Norte), m
  rot: number;                   // azimut del frente (0 = Norte)
  ancho: number; fondo: number;  // ancho a lo largo del frente, fondo perpendicular
  pisos: number; altoPiso: number;
  techo: RoofType; pendiente: number; alero: number; parapeto: number;
  /** cota de la base (m): 0 en el suelo; si el volumen está apilado, la altura de los muros del de abajo */
  z0?: number;
  /** figura: planta poligonal (coordenadas locales [x, −z], m; x e y del volumen son el centro de su caja) extruida a la
   * altura de los muros. Su techo: plano, 1 o 2 aguas (el frente mira al azimut rot) o 4 aguas si la planta es convexa. Sin alero. */
  poly?: [number, number][];
  /** figura con techo por lados (4 aguas): cada lado de poly (del vértice i al i+1) es alero con su pendiente (por defecto la
   * del volumen) o hastial (sin faldón: el muro sube hasta el techo) */
  lados?: LadoTecho[];
  /** modelo 3D importado: techos de cualquier forma. `poly` es entonces su contorno en planta y no se usan techo, pendiente ni alero */
  malla?: Malla;
}
export interface LadoTecho { hastial?: boolean; pendiente?: number }
export type VolTipo = 'casa' | 'ampliacion' | 'quincho' | 'garage' | 'bloque' | 'figura' | 'modelo';
/** Un volumen del diseño: la casa se arma con uno o varios (dos pisos + un piso, quincho separado, etc.). */
export interface Volume extends Block {
  id: string; nombre: string; tipo: VolTipo;
  /** volumen sobre el que está apilado (su cota z0 se calcula sola) */
  sobre?: string;
}
/** Formato anterior (una sola casa, con alas opcionales); solo se usa para migrar proyectos guardados. */
export interface House extends Block {
  enabled: boolean;
  forma?: 'rect' | 'L' | 'T' | 'U'; alaAncho?: number; alaLargo?: number; alaLado?: 1 | -1; alaSentido?: 1 | -1;
}
export type Mount = 'coplanar' | 'inclinada';
export type TiltRange = '10-15' | '15-30' | '30-60';
export const TILT_RANGES: Record<TiltRange, [number, number]> = { '10-15': [10, 15], '15-30': [15, 30], '30-60': [30, 60] };
/** Inclinación permitida de una estructura (°), igual con módulos verticales u horizontales. */
export const TILT_MIN = 0, TILT_MAX = 30;
/** Rango de la estructura que corresponde a una inclinación (dato guardado por compatibilidad). */
export const rangoDe = (t: number): TiltRange => (t <= 15 ? '10-15' : t <= 30 ? '15-30' : '30-60');
export interface Field {
  id: string; nombre: string;
  x: number; y: number;          // centro del campo en planta
  montaje: Mount; rango: TiltRange; tilt: number; azim: number;
  filas: number; mods: number; enAlto: number; orient: 'V' | 'H';
  /** módulos quitados a mano (claves de módulo): su lugar queda vacío */
  quitados?: string[];
  pitch: number; altura: number; // pitch (planta) entre filas para bases inclinadas; altura del borde inferior sobre la superficie
  /** Volumen sobre cuyo techo va montado el campo (si no, va en el suelo o donde caiga). */
  vol?: string;
  /** coeficiente térmico Uc (W/m²·K) del modelo PVsyst; sin valor se usa el del montaje (ucDefault) */
  uc?: number;
}
/** Uc (W/m²·K) del modelo térmico de PVsyst por montaje: supuestos a calibrar con datos reales. */
export const UC_MONTAJE = { suelo: 29, techoInclinada: 20, coplanar: 15 } as const;
/** Uc por defecto del campo: pegado a la superficie 15, estructura sobre un techo 20, estructura elevada en el suelo 29. */
export const ucDefault = (f: Pick<Field, 'montaje' | 'vol'>) => (f.montaje === 'coplanar' ? UC_MONTAJE.coplanar : f.vol ? UC_MONTAJE.techoInclinada : UC_MONTAJE.suelo);
/** Uc que se usa en el cálculo: el editado o el del montaje. */
export const ucOf = (f: Pick<Field, 'montaje' | 'vol' | 'uc'>) => (f.uc != null && f.uc > 0 ? f.uc : ucDefault(f));
export type ObsType = 'arbol' | 'poste' | 'edificio' | 'muro' | 'chimenea' | 'ladera';
export interface Obstacle {
  id: string; tipo: ObsType; x: number; y: number; alto: number; ancho: number; largo: number; rot: number; copa: number;
  /** solo ladera: inclinación del terreno (°). En la ladera, x e y son el centro del pie y rot el azimut hacia donde sube (0 = norte, horario) */
  pend?: number;
  /** solo árbol: fracción de la luz que atraviesa la copa cada mes (12 valores 0..1, enero primero); sin ella, copa opaca todo el año */
  trans?: number[];
  /** traído con «Traer vecinos»: de dónde sale el alto, y si el contorno real no es un rectángulo (el puesto lo encierra completo) */
  mapa?: { alto: 'mapa' | 'pisos' | 'supuesto'; irregular?: boolean };
  /** el alto es un borrador que nadie ha revisado */
  porConfirmar?: boolean;
}
/**
 * Punto de partida EDITABLE de un árbol caduco. Sin hojas pasa cerca del 50 % de la directa (52 % medido en promedio en castaño
 * de Indias, tilo y abedul) y con hojas entre 5 y 15 % (Larsson 2009, SLU, stud.epsilon.slu.se/3175). Son especies y clima de
 * Suecia: no hay fuente para especies chilenas. Los meses de brotación y caída, y el valor intermedio, son un supuesto.
 */
export const LUZ_CADUCO = { conHojas: 0.1, cambio: 0.3, sinHojas: 0.5 };
/** Los 12 valores de partida (enero primero): hojas de noviembre a abril, cambio en mayo y octubre; medio año corrido en el hemisferio norte. */
export function transCaduco(lat: number): number[] {
  const { conHojas: h, cambio: c, sinHojas: s } = LUZ_CADUCO, sur = [h, h, h, h, c, s, s, s, s, c, h, h];
  return lat > 0 ? sur.map((_, i) => sur[(i + 6) % 12]) : sur;
}
/** Transmitancia usable de una copa: 12 valores entre 0 y 1; undefined si es opaca (o el dato guardado no sirve). */
export const transDe = (o: Pick<Obstacle, 'trans'>) =>
  (o.trans?.length === 12 && o.trans.every(Number.isFinite) && o.trans.some(t => t > 0) ? o.trans.map(t => Math.max(0, Math.min(1, t))) : undefined);
export const LADERA_PEND = 30;
/** Avance horizontal de la ladera, del pie a la cima (m). */
export const laderaFondo = (o: Pick<Obstacle, 'alto' | 'pend'>) => o.alto / Math.tan(Math.min(89, Math.max(1, o.pend ?? LADERA_PEND)) * D2R);
/** Contorno en planta (X Este, Y Norte) de un objeto con lados, con `m` metros de holgura; null en los redondos (árbol y poste). */
export function obstacleOutline(o: Obstacle, m = 0): [number, number][] | null {
  if (o.tipo === 'arbol' || o.tipo === 'poste') return null;
  const lad = o.tipo === 'ladera';
  return franja(o, o.ancho / 2 + m, (lad ? -laderaFondo(o) : -o.largo / 2) - m, (lad ? 0 : o.largo / 2) + m);
}
/** Rectángulo en ejes locales del objeto → planta. Misma rotación que boxPrim: con rot = 0, b negativo es el norte. */
function franja(o: Obstacle, W: number, b0: number, b1: number): [number, number][] {
  const c = Math.cos(o.rot * D2R), s = Math.sin(o.rot * D2R);
  return ([[-W, b0], [W, b0], [W, b1], [-W, b1]] as [number, number][]).map(([a, b]) => [o.x + a * c - b * s, o.y - a * s - b * c]);
}
export interface ModuleSpec {
  largo: number; ancho: number; gap: number;
  pmax: number; voc: number; isc: number; vmp: number; imp: number; gammaP: number; noct: number;
  /** celdas enteras (60/72) o half-cut (96–144, cuenta medias celdas). Grilla: 6 × celdas/6. */
  tipo: TipoCelda; celdas: Celdas;
  /** coeficiente de Voc (%/°C) y bifacialidad (0 = monofacial; por ahora solo se guarda) */
  betaVoc: number; bifacial: number;
  /** id del catálogo, 'custom' (datos a mano) o 'legacy' (proyecto antiguo sin tipo de celda) */
  modelo: string;
}
export type ElecTool = 'string' | 'optimizador' | 'excluir';
export interface StringCfg { id: string; nombre: string; mppt: number; mods: string[] }
export interface ElecConfig {
  mpptMin: number; mpptMax: number; nMppt: number; optEff: number;
  /** inversor del catálogo EMAT o 'custom' (datos a mano); Vdc máx., Isc máx. y strings en paralelo por MPPT */
  invModelo: string; vdcMax: number; iscMppt: number; cadenasPorMppt: number;
  /** potencia AC nominal del inversor (kW; 0 = sin límite, no se calcula recorte) y su eficiencia (0–1, europea de la ficha) */
  invKw: number; invEta: number;
  /** pérdidas físicas del sistema fuera de la sombra (supuestos a calibrar) */
  perdidas: PerdidasSistema;
  modo: 'auto' | 'manual'; modsPorString: number;
  strings: StringCfg[]; optimizados: string[]; excluidos: string[];
  /** optimizador del catálogo y datos editables del «Genérico» */
  optModelo: string; optGen: { pnom: number; iscMax: number; vinMax: number };
  /** búsqueda global del MPP en el inversor (si no: máximo local desde el MPP sin sombra) */
  mpptGlobal: boolean;
  /** umbral de la recomendación: automático (3 % de la energía anual sin sombra de un módulo), kWh/año por optimizador, o económico */
  umbral: Umbral;
}
export interface Umbral { modo: 'auto' | 'kwh' | 'economico'; kwh: number; costo: number; tarifa: number; anios: number }
/**
 * Pérdidas del sistema que no son sombra (fracciones 0–1). Todas son supuestos a calibrar con la producción real.
 * La suciedad se descuenta de la irradiancia antes del modelo eléctrico; las demás, de la potencia después del MPPT.
 */
export interface PerdidasSistema {
  /** suciedad de cada mes (12 valores, enero a diciembre) */
  suciedad: number[];
  /** mismatch de fabricación entre módulos (tolerancia de potencia) */
  mismatch: number;
  /** LID (primer año) y degradación anual; el año de operación 1 lleva solo el LID */
  lid: number; degAnual: number; anio: number;
  /** cables DC y AC: pérdida a potencia STC; escala con (P / P_STC)² */
  cablesDc: number; cablesAc: number;
  /** horas sin producir por fallas o mantención */
  disponibilidad: number;
  /** margen de incertidumbre de la cifra conservadora (no es una pérdida física) */
  margen: number;
}
export const PERDIDAS_DEFAULT: PerdidasSistema = {
  suciedad: Array<number>(12).fill(0.03), mismatch: 0.015, lid: 0.01, degAnual: 0.004, anio: 1, cablesDc: 0.015, cablesAc: 0.005, disponibilidad: 0.01, margen: 0.2,
};
/** LID + degradación del año de operación (fracción). */
export const lidTotal = (q: PerdidasSistema) => Math.min(1, q.lid + q.degAnual * Math.max(0, Math.round(q.anio) - 1));
/** Pérdidas guardadas: completa lo que falte y deja la suciedad en 12 valores. */
export function migratePerdidas(q: Partial<PerdidasSistema> | undefined): PerdidasSistema {
  const out = { ...PERDIDAS_DEFAULT, ...(q ?? {}) };
  const s = Array.isArray(q?.suciedad) ? q.suciedad : PERDIDAS_DEFAULT.suciedad;
  return { ...out, suciedad: Array.from({ length: 12 }, (_, i) => (Number.isFinite(s[i]) ? s[i] : s.length ? s[s.length - 1] : PERDIDAS_DEFAULT.suciedad[i])) };
}
export interface Weather {
  nombre: string; fuente: string; tz: number; offset: number; lat?: number; lon?: number;
  /** años de los datos, p. ej. «2005–2016» (en un TMY cada mes puede venir de un año distinto); falta en proyectos guardados antes */
  periodo?: string;
  // horas UTC del año: mes, día, hora UTC decimal (centro del intervalo), irradiancias W/m², temperatura °C
  m: number[]; d: number[]; h: number[]; ghi: number[]; dni: number[]; dhi: number[]; ta: number[];
}
export interface Site {
  nombre: string; lat: number; lon: number; tz: number; albedo: number;
  /** perfil de horizonte lejano (montañas, cerros) descargado de PVGIS para lat/lon; null o ausente = sin horizonte */
  horizonte?: PerfilHorizonte | null;
}
/** Horizonte lejano con su origen y el punto para el que se calculó. */
export interface PerfilHorizonte extends Horizonte { fuente: string; lat: number; lon: number }
export interface Project {
  /** identifica al proyecto en la nube; lo pone el estado de la app, no viene en los archivos exportados */
  id?: string;
  version: 2; nombre: string; site: Site; modulo: ModuleSpec;
  volumes: Volume[];
  /** @deprecated formato anterior, se convierte a `volumes` al cargar. */
  house?: House;
  fields: Field[]; obstacles: Obstacle[]; elec: ElecConfig; clima?: Weather | null;
  /** punto para el que se trajeron los edificios vecinos del mapa */
  vecinos?: { lat: number; lon: number };
  /** cables entre postes */
  cables: Cable[];
  /** proyecto creado desde un plano: origen de cada dato, supuestos por confirmar y foto de fondo */
  plano?: PlanoInfo;
  /** simulación de generación: previa a la distribución de paneles y sin sombras */
  generacion?: Generacion;
}
/** De dónde sale un dato: leído del plano, deducido del dibujo, estándar supuesto o puesto por el usuario. */
export type Origen = 'plano' | 'calculado' | 'supuesto' | 'usuario';
/** Supuesto por confirmar. `claves` («id.campo») son los datos que lo resuelven al editarlos; `sel`, dónde se cambian. */
export interface Pendiente { id: string; texto: string; claves: string[]; sel?: { kind: 'vol' | 'field'; id: string }; paso: 'casa' | 'paneles' | 'sitio' | 'electrico' | 'objetos' }
/** Foto de fondo en metros (centro, ancho, alto y giro horario). La imagen se guarda aparte, en IndexedDB. */
export interface FotoFondo { key: string; x: number; y: number; w: number; h: number; rot: number; opacidad: number; visible: boolean; /** solo al exportar con la foto */ data?: string }
/** Hoja del PDF guardada como imagen (en IndexedDB, como la foto): hoja (1 = primera) y tamaño de la imagen en píxeles. */
export interface HojaGuardada { key: string; hoja: number; w: number; h: number; /** solo al exportar con la imagen */ data?: string }
export interface PlanoInfo { origen: Record<string, Origen>; pendientes: Pendiente[]; notas: string[]; foto?: FotoFondo; /** campos del mismo grupo de módulos del plano: comparten inclinación y azimut */ grupos?: string[][]; /** hoja del unilineal */ unilineal?: HojaGuardada }
/** Campos que salieron de un plano importado (uno por fila continua de módulos): la interfaz no los separa por fila. */
export const filasDelPlano = (p: Pick<Project, 'plano'>): Set<string> => new Set(p.plano?.grupos?.flat() ?? []);
/** Punto cardinal abreviado de un azimut (O = Oeste). */
export const rumboCorto = (az: number) => ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round((((az % 360) + 360) % 360) / 45) % 8];
/** Marca datos como editados por el usuario y quita los supuestos que dependían de ellos. */
export function editado(p: Project, claves: string[]): Project {
  const pl = p.plano; if (!pl) return p;
  const cambia = claves.filter(k => pl.origen[k] && pl.origen[k] !== 'usuario'), quedan = pl.pendientes.filter(x => !x.claves.some(k => claves.includes(k)));
  if (!cambia.length && quedan.length === pl.pendientes.length) return p;
  return { ...p, plano: { ...pl, origen: { ...pl.origen, ...Object.fromEntries(cambia.map(k => [k, 'usuario' as Origen])) }, pendientes: quedan } };
}
/** Cable colgado entre las puntas de dos postes, con comba (flecha) en metros. */
export interface Cable { id: string; a: string; b: string; flecha: number; diam: number }

/** Módulo por defecto: Jinko 585 (half-cut 144) del catálogo. */
export const DEFAULT_MODULE: ModuleSpec = panelSpec(panelById(PANEL_DEFAULT)!, 0.02);
export const DEFAULT_ELEC: ElecConfig = {
  mpptMin: 90, mpptMax: 560, nMppt: 2, invModelo: INV_DEFAULT, vdcMax: 600, iscMppt: 18, cadenasPorMppt: 1, perdidas: PERDIDAS_DEFAULT,
  invKw: invById(INV_DEFAULT)?.kw ?? 0, invEta: invById(INV_DEFAULT)?.etaEuro ?? ETA_INV_SUPUESTA, optEff: 0.99, modo: 'auto', modsPorString: 10, strings: [], optimizados: [], excluidos: [],
  optModelo: OPT_DEFAULT, optGen: { pnom: 600, iscMax: 15, vinMax: 80 }, mpptGlobal: true,
  umbral: { modo: 'auto', kwh: 20, costo: 60000, tarifa: 150, anios: 15 },
};
/** Optimizador elegido (el «Genérico» toma los datos editados; la eficiencia es la del proyecto). */
export function optimizerOf(e: ElecConfig): OptimizerSpec {
  const o = OPTIMIZADORES.find(x => x.id === e.optModelo) ?? OPTIMIZADORES[0];
  return { ...o, ...(o.id === 'generico' ? e.optGen : {}), eta: e.optEff };
}
/** Compatibilidad del módulo del proyecto con el optimizador elegido. */
export function optCompat(p: Project): Compat {
  return compatibilidad(p.modulo, optimizerOf(p.elec), { inclinada: p.fields.some(f => f.montaje === 'inclinada') });
}
/** Umbral de la recomendación en kWh/año por optimizador (refMod: energía anual sin sombra de un módulo). */
export function umbralKwh(u: Umbral, refMod: number) {
  if (u.modo === 'kwh') return u.kwh;
  if (u.modo === 'economico') return u.tarifa > 0 && u.anios > 0 ? u.costo / (u.tarifa * u.anios) : Infinity;
  return 0.03 * refMod;
}
export const uid = () => Math.random().toString(36).slice(2, 8);

/** Plantillas para agregar volúmenes en el diseñador. */
export const VOL_TEMPLATES: Record<VolTipo, Omit<Volume, 'id' | 'x' | 'y' | 'rot'>> = {
  casa: { nombre: 'Casa', tipo: 'casa', ancho: 12, fondo: 8, pisos: 2, altoPiso: 2.6, techo: 'dos_aguas', pendiente: 25, alero: 0.5, parapeto: 0.8 },
  ampliacion: { nombre: 'Ampliación', tipo: 'ampliacion', ancho: 5, fondo: 5, pisos: 1, altoPiso: 2.5, techo: 'una_agua', pendiente: 12, alero: 0.3, parapeto: 0.5 },
  quincho: { nombre: 'Quincho', tipo: 'quincho', ancho: 5, fondo: 4, pisos: 1, altoPiso: 2.6, techo: 'dos_aguas', pendiente: 20, alero: 0.4, parapeto: 0.5 },
  garage: { nombre: 'Garage / bodega', tipo: 'garage', ancho: 6, fondo: 3.5, pisos: 1, altoPiso: 2.6, techo: 'plano', pendiente: 5, alero: 0, parapeto: 0.3 },
  bloque: { nombre: 'Bloque', tipo: 'bloque', ancho: 2, fondo: 2, pisos: 1, altoPiso: 2, techo: 'plano', pendiente: 5, alero: 0, parapeto: 0 },
  figura: { nombre: 'Figura', tipo: 'figura', ancho: 4, fondo: 4, pisos: 1, altoPiso: 2.5, techo: 'plano', pendiente: 5, alero: 0, parapeto: 0 },
  modelo: { nombre: 'Casa 3D', tipo: 'modelo', ancho: 10, fondo: 8, pisos: 1, altoPiso: 2.5, techo: 'una_agua', pendiente: 0, alero: 0, parapeto: 0 },
};
/** Tipos cuyo techo es siempre plano y cuya altura se edita como un solo valor. */
export const isSimple = (t: VolTipo) => t === 'bloque' || t === 'figura';

/** Completa proyectos guardados con versiones anteriores (la casa única con alas pasa a volúmenes). */
export function migrate(p: Project): Project {
  let volumes = p.volumes;
  if (!Array.isArray(volumes)) {
    const h = p.house;
    volumes = h ? legacyBlocks(h).map((b, i) => ({ ...b, id: uid(), nombre: i === 0 ? 'Casa' : `Ala ${i}`, tipo: (i === 0 ? 'casa' : 'ampliacion') as VolTipo })) : [];
  }
  const { house: _old, ...rest } = p; // eslint-disable-line @typescript-eslint/no-unused-vars
  return { ...rest, volumes: restack(volumes), cables: p.cables ?? [], modulo: migrateModule(p.modulo), elec: migrateElec(p.elec), clima: p.clima ?? null };
}
/**
 * Configuración eléctrica guardada: completa con los valores por defecto lo que no traía. El antiguo `perdOtras` (un
 * porcentaje único de «otras pérdidas») se descarta: lo reemplazan las pérdidas separadas y la eficiencia del inversor.
 */
function migrateElec(e0: (Partial<ElecConfig> & { perdOtras?: number }) | undefined): ElecConfig {
  const { perdOtras: _viejo, ...e1 } = e0 ?? {}; // eslint-disable-line @typescript-eslint/no-unused-vars
  const e: ElecConfig = { ...DEFAULT_ELEC, ...e1, ...(e0 && !e0.invModelo ? { invModelo: 'custom', vdcMax: (e0.mpptMax ?? 0) > 600 ? 1100 : 600, cadenasPorMppt: 2, iscMppt: 30 } : {}),
    umbral: { ...DEFAULT_ELEC.umbral, ...(e0?.umbral ?? {}) }, optGen: { ...DEFAULT_ELEC.optGen, ...(e0?.optGen ?? {}) }, perdidas: migratePerdidas(e0?.perdidas) };
  // inversor sin potencia AC guardada: la del modelo del catálogo; uno personalizado queda sin límite hasta que se ingrese
  if (e0 && e0.invKw == null) e.invKw = invById(e.invModelo)?.kw ?? 0;
  if (e0 && e0.invEta == null) e.invEta = invById(e.invModelo)?.etaEuro ?? ETA_INV_SUPUESTA;
  return e;
}

/** Módulo guardado: sin `tipo` (proyectos antiguos) se carga como celda entera; celdas inválidas se corrigen. */
export function migrateModule(m: Partial<ModuleSpec> | undefined): ModuleSpec {
  if (!m) return DEFAULT_MODULE;
  const out: ModuleSpec = { ...DEFAULT_MODULE, ...m, tipo: m.tipo ?? 'entera', modelo: m.modelo ?? (m.tipo ? 'custom' : 'legacy') };
  return { ...out, celdas: validCeldas(out.tipo, out.celdas) };
}
/** Celdas válidas para el tipo: si no calza, usa la equivalente (72 ↔ 144, 60 ↔ 120) o la más cercana. */
export function validCeldas(tipo: TipoCelda, celdas: number): Celdas {
  const ok = CELDAS_VALIDAS[tipo];
  if ((ok as number[]).includes(celdas)) return celdas as Celdas;
  const eq = tipo === 'half' ? celdas * 2 : celdas / 2;
  if ((ok as number[]).includes(eq)) return eq as Celdas;
  return ok.reduce((a, b) => (Math.abs(b - celdas) < Math.abs(a - celdas) ? b : a));
}

/** Proyecto nuevo: vacío, para dibujar la casa desde cero (sin volúmenes, paneles ni obstáculos). */
export function defaultProject(): Project {
  return {
    version: 2, nombre: 'Proyecto nuevo',
    site: { nombre: 'Santiago', lat: -33.45, lon: -70.66, tz: -3, albedo: 0.2 },
    modulo: DEFAULT_MODULE,
    elec: DEFAULT_ELEC, clima: null,
    volumes: [], fields: [], obstacles: [], cables: [],
  };
}

/** Proyecto de ejemplo: casa de 2 pisos con un campo en el faldón norte, un árbol, un edificio vecino y una chimenea. */
export function exampleProject(): Project {
  const casa: Volume = { ...VOL_TEMPLATES.casa, id: uid(), x: 0, y: 0, rot: 0 };
  return {
    ...defaultProject(), nombre: 'Proyecto de ejemplo',
    volumes: [casa],
    fields: [
      { id: uid(), nombre: 'Techo norte', x: 0, y: 2.2, montaje: 'coplanar', rango: '10-15', tilt: 12, azim: 0, filas: 2, mods: 5, enAlto: 1, orient: 'V', pitch: 3, altura: 0.12, vol: casa.id },
    ],
    obstacles: [
      { id: uid(), tipo: 'arbol', x: -11, y: 6, alto: 9, ancho: 0, largo: 0, rot: 0, copa: 5 },
      { id: uid(), tipo: 'edificio', x: 14, y: 3, alto: 9, ancho: 6, largo: 10, rot: 0, copa: 0 },
      { id: uid(), tipo: 'chimenea', x: 3.5, y: 1, alto: 1.2, ancho: 0.6, largo: 0.6, rot: 0, copa: 0 },
    ],
  };
}

// ---------- Volúmenes (casa, ampliaciones, quincho…) ----------
export const eaveHeight = (h: Block) => h.pisos * h.altoPiso;
/** Cota de la base y de lo alto de los muros (absolutas). */
export const baseOf = (h: Block) => h.z0 ?? 0;
export const wallTop = (h: Block) => baseOf(h) + eaveHeight(h);

/** Recalcula la cota z0 de cada volumen según la cadena «sobre» (ignora ciclos y apoyos que ya no existen). */
export function restack(vs: Volume[]): Volume[] {
  const byId = new Map(vs.map(v => [v.id, v])), memo = new Map<string, number>();
  const z = (v: Volume, seen: Set<string>): number => {
    if (memo.has(v.id)) return memo.get(v.id)!;
    const sup = v.sobre ? byId.get(v.sobre) : undefined;
    const r = sup && !seen.has(sup.id) ? z(sup, new Set([...seen, v.id])) + eaveHeight(sup) : 0;
    memo.set(v.id, r); return r;
  };
  let changed = false;
  const out = vs.map(v => { const z0 = Math.round(z(v, new Set([v.id])) * 1000) / 1000, sobre = v.sobre && byId.has(v.sobre) ? v.sobre : undefined; if (z0 !== (v.z0 ?? 0) || sobre !== v.sobre) changed = true; return z0 !== (v.z0 ?? 0) || sobre !== v.sobre ? { ...v, z0, sobre } : v; });
  return changed ? out : vs;
}
/** Volúmenes apilados (directa o indirectamente) sobre v. */
export function stackedOn(vs: Volume[], id: string): Set<string> {
  const out = new Set<string>(); let grew = true;
  while (grew) { grew = false; for (const v of vs) if (v.sobre && (v.sobre === id || out.has(v.sobre)) && !out.has(v.id)) { out.add(v.id); grew = true; } }
  return out;
}
/** Apoyo para un volumen según dónde quedó su centro: el volumen más alto que lo contiene (sin contar los que van sobre él). */
export function supportFor(vs: Volume[], v: Volume): string | undefined {
  const above = stackedOn(vs, v.id);
  let best: Volume | undefined;
  for (const o of vs) if (o.id !== v.id && !above.has(o.id) && insideBlock(o, v.x, v.y) && (!best || wallTop(o) > wallTop(best))) best = o;
  return best?.id;
}
/** Planta local de una figura: polígono en sentido antihorario. */
function polyOf(h: Block): [number, number][] | null {
  if (!h.poly || h.poly.length < 3) return null;
  let a = 0; for (let i = 0; i < h.poly.length; i++) { const p = h.poly[i], q = h.poly[(i + 1) % h.poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a >= 0 ? h.poly : [...h.poly].reverse();
}
function inPoly(poly: [number, number][], x: number, y: number) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
/** Triangulación por recorte de orejas de un polígono simple antihorario (índices). */
export function triangulate(poly: [number, number][]): [number, number, number][] {
  const idx = poly.map((_, i) => i), out: [number, number, number][] = [];
  const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = 0;
  while (idx.length > 3 && guard++ < 1000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = poly[i0], b = poly[i1], c = poly[i2];
      if (cross(a, b, c) <= 1e-12) continue;
      if (idx.some(j => j !== i0 && j !== i1 && j !== i2 && cross(a, b, poly[j]) >= 0 && cross(b, c, poly[j]) >= 0 && cross(c, a, poly[j]) >= 0)) continue;
      out.push([i0, i1, i2]); idx.splice(k, 1); cut = true; break;
    }
    if (!cut) break; // polígono degenerado: se corta en abanico lo que queda
  }
  for (let k = 1; k + 1 < idx.length; k++) out.push([idx[0], idx[k], idx[k + 1]]);
  return out;
}
function houseAxes(h: Block) {
  const r = h.rot * D2R;
  // el frente mira al azimut rot. Local x: a lo largo del frente; local z: hacia atrás.
  const ex: V3 = [Math.cos(r), 0, Math.sin(r)], ez: V3 = [-Math.sin(r), 0, Math.cos(r)];
  const c: V3 = [h.x, 0, -h.y];
  return { ex, ez, c };
}
export function toLocal(h: Block, x: number, yN: number) {
  const { ex, ez, c } = houseAxes(h);
  const d: V3 = [x - c[0], 0, -yN - c[2]];
  return { lx: d[0] * ex[0] + d[2] * ex[2], lz: d[0] * ez[0] + d[2] * ez[2] };
}
export function toWorld(h: Block, lx: number, y: number, lz: number): V3 {
  const { ex, ez, c } = houseAxes(h);
  return add(add([c[0], y, c[2]], mul(ex, lx)), mul(ez, lz));
}
const halfDims = (h: Block) => {
  const o = h.techo === 'plano' || polyOf(h) ? 0 : h.alero;
  return { Wh: h.ancho / 2 + o, Dh: h.fondo / 2 + o, o };
};
/** Casa del formato anterior (con alas L/T/U) como bloques rectangulares. */
function legacyBlocks(h: House): Block[] {
  if (!h.enabled) return [];
  const { enabled: _e, forma = 'rect', alaAncho = 5, alaLargo = 5, alaLado = 1, alaSentido = 1, ...main } = h; // eslint-disable-line @typescript-eslint/no-unused-vars
  if (forma === 'rect') return [main];
  const a = Math.max(1, Math.min(alaAncho, h.ancho)), l = Math.max(0.5, alaLargo);
  const len = h.fondo / 2 + l, lz = alaSentido * len / 2;
  const xs = forma === 'T' ? [0] : forma === 'U' ? [-1, 1].map(s => s * (h.ancho / 2 - a / 2)) : [alaLado * (h.ancho / 2 - a / 2)];
  return [main, ...xs.map(lx => {
    const w = toWorld(h, lx, 0, lz);
    return { ...main, x: w[0], y: -w[2], rot: (((h.rot + 90 * alaSentido) % 360) + 360) % 360, ancho: len, fondo: a };
  })];
}

/** ¿El punto de planta cae dentro de los muros del volumen? */
export function insideBlock(b: Block, x: number, yN: number, margin = 0) {
  const { lx, lz } = toLocal(b, x, yN), pl = polyOf(b);
  if (pl) return inPoly(pl, lx, -lz);
  return Math.abs(lx) <= b.ancho / 2 - margin && Math.abs(lz) <= b.fondo / 2 - margin;
}
/** Altura del techo de un volumen en un punto de planta; null si el punto no está sobre ese techo. */
export function blockRoofHeight(h: Block, x: number, yN: number): number | null {
  const { lx, lz } = toLocal(h, x, yN), { Wh, Dh, o } = halfDims(h);
  if (h.malla) { const t = techoEn(h.malla, lx, -lz); return t ? baseOf(h) + t.z : null; }
  if (Math.abs(lx) > Wh || Math.abs(lz) > Dh) return null;
  const pl = polyOf(h);
  if (pl) return inPoly(pl, lx, -lz) ? wallTop(h) + envolvente(figuraPlanos(h), lx, lz).v : null;
  const z0 = baseOf(h), H = z0 + eaveHeight(h), tp = Math.tan(h.pendiente * D2R), H0 = H - o * tp;
  switch (h.techo) {
    case 'plano': return H;
    case 'una_agua': return H0 + (lz + Dh) * tp;
    case 'dos_aguas': return H0 + (Dh - Math.abs(lz)) * tp;
    case 'cuatro_aguas': return H0 + Math.min(Dh - Math.abs(lz), Wh - Math.abs(lx)) * tp;
  }
}
/** Volumen cuyo techo es el más alto en el punto (la superficie visible de la unión). */
function topBlock(vs: Block[], x: number, yN: number): { b: Block; y: number; i: number } | null {
  let best: { b: Block; y: number; i: number } | null = null;
  vs.forEach((b, i) => { const y = blockRoofHeight(b, x, yN); if (y != null && (!best || y > best.y)) best = { b, y, i }; });
  return best;
}
/** Altura del techo en un punto de planta; null si el punto no está sobre ningún techo. */
export function roofHeightAt(vs: Block[], x: number, yN: number): number | null {
  return topBlock(vs, x, yN)?.y ?? null;
}
/** Faldón del techo en un punto (el más alto si hay varios volúmenes). */
export function roofFaceAt(vs: Volume[], x: number, yN: number): { tilt: number; azim: number; nombre: string } | null {
  const t = topBlock(vs, x, yN); if (!t) return null;
  return volumeFace(vs[t.i], x, yN, vs.length > 1);
}
/** Faldón de un volumen concreto en un punto; con `named` antepone el nombre del volumen. */
export function volumeFace(v: Volume, x: number, yN: number, named = true) {
  const f = blockFace(v, x, yN);
  return named ? { ...f, nombre: `${v.nombre}: ${f.nombre}` } : f;
}
/** Inclinación, azimut en el mundo y nombre (único en su volumen) de un techo de un modelo 3D. */
export function caraMundo(h: Block, f: PlanoCara) {
  const r1 = (x: number) => Math.round(x * 10) / 10, tilt = r1(f.tilt), azim = tilt ? r1((((f.baja + h.rot) % 360) + 360) % 360) % 360 : h.rot;
  return { tilt, azim, nombre: `${f.cara.nombre ?? `techo ${f.k + 1}`} (${tilt < 1 ? 'plano' : rumboCorto(azim)})` };
}
/** Techos de un modelo 3D, con inclinación, azimut y superficie (m²). */
export const techosModelo = (h: Block) => (h.malla ? techosDe(h.malla).map(f => ({ ...caraMundo(h, f), k: f.k, area: f.area })) : []);
/**
 * Mejor campo pegado a un techo de un modelo 3D: en el techo k o, sin él, en el que recibe más sol (superficie donde cabe, según
 * hacia dónde mira y cuánto se inclina). mw, ml: módulo a lo largo del alero y subiendo por el techo, con su separación.
 */
export function campoModelo(h: Block, lat: number, mw: number, ml: number, max: { filas: number; mods: number }, k?: number) {
  if (!h.malla) return null;
  const eq = lat < 0 ? 0 : 180, sol = (f: PlanoCara) => {
    const c = caraMundo(h, f), a = Math.abs(lat) * D2R, t = c.tilt * D2R; // sol del mediodía en equinoccio sobre el plano
    return f.area * Math.max(0, Math.cos(t) * Math.cos(a) + Math.sin(t) * Math.sin(a) * Math.cos((c.azim - eq) * D2R));
  };
  const fs = techosDe(h.malla).filter(f => k == null || f.k === k).sort((a, b) => sol(b) - sol(a)).slice(0, 6);
  for (const f of fs) {
    const c = campoEnTecho(h.malla, f, mw, ml, max); if (!c) continue;
    const w = toWorld(h, c.x, 0, -c.y); return { x: w[0], y: -w[2], filas: c.filas, mods: c.mods, azim: caraMundo(h, f).azim };
  }
  return null;
}
function blockFace(h: Block, x: number, yN: number): { tilt: number; azim: number; nombre: string } {
  const { lx, lz } = toLocal(h, x, yN), { Wh, Dh } = halfDims(h), az = (d: number) => ((h.rot + d) % 360 + 360) % 360;
  if (h.malla) { const t = techoEn(h.malla, lx, -lz); return t ? caraMundo(h, t.f) : { tilt: 0, azim: h.rot, nombre: 'techo plano' }; }
  const pl = polyOf(h);
  if (pl) {
    const P = figuraPlanos(h); if (!P.length) return { tilt: 0, azim: h.rot, nombre: 'techo plano' };
    const { k } = envolvente(P, lx, lz), [a, b] = P[k], tilt = Math.round(Math.atan(Math.hypot(a, b)) / D2R * 10) / 10;
    if (!tilt) return { tilt: 0, azim: h.rot, nombre: 'techo plano' };
    // el faldón mira hacia donde baja: −(a, b) en planta local, pasado a azimut
    const { ex, ez } = houseAxes(h), X = -(ex[0] * a + ez[0] * b), Z = -(ex[2] * a + ez[2] * b), azim = ((Math.atan2(X, -Z) / D2R) % 360 + 360) % 360;
    const nombre = h.techo === 'una_agua' ? 'faldón único' : h.techo === 'dos_aguas' ? (k === 0 ? 'faldón frontal' : 'faldón trasero') : `faldón ${rumboCorto(azim)}`;
    return { tilt, azim: Math.round(azim * 10) / 10, nombre };
  }
  switch (h.techo) {
    case 'plano': return { tilt: 0, azim: h.rot, nombre: 'techo plano' };
    case 'una_agua': return { tilt: h.pendiente, azim: az(0), nombre: 'faldón único' };
    case 'dos_aguas': return lz < 0 ? { tilt: h.pendiente, azim: az(0), nombre: 'faldón frontal' } : { tilt: h.pendiente, azim: az(180), nombre: 'faldón trasero' };
    case 'cuatro_aguas':
      if (Wh - Math.abs(lx) < Dh - Math.abs(lz)) return lx > 0 ? { tilt: h.pendiente, azim: az(90), nombre: 'faldón lateral der.' } : { tilt: h.pendiente, azim: az(270), nombre: 'faldón lateral izq.' };
      return lz < 0 ? { tilt: h.pendiente, azim: az(0), nombre: 'faldón frontal' } : { tilt: h.pendiente, azim: az(180), nombre: 'faldón trasero' };
  }
}
export const surfaceHeight = (p: Project, x: number, yN: number) => roofHeightAt(p.volumes, x, yN) ?? 0;

/**
 * Mejor lugar para un campo de paneles sobre un volumen: el centro del faldón que mira hacia el
 * ecuador (Norte en Chile). En techo plano devuelve el centro y la orientación sugerida.
 */
export function roofSpot(v: Block, lat: number): { x: number; y: number; azim: number; plano: boolean } {
  const eq = lat < 0 ? 0 : 180, diff = (a: number) => Math.abs(((a - eq + 540) % 360) - 180);
  const at = (lx: number, lz: number) => { const w = toWorld(v, lx, 0, lz); return { x: Math.round(w[0] * 100) / 100, y: Math.round(-w[2] * 100) / 100 }; };
  if (polyOf(v) || v.malla) {
    // figura: se muestrea la planta y se elige el faldón que mira más al ecuador; el lugar es el punto de ese faldón más cerca de su centro
    const n = 16, ps: { x: number; y: number; az: number; tilt: number }[] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const q = at(-v.ancho / 2 + v.ancho * (i + 0.5) / n, -v.fondo / 2 + v.fondo * (j + 0.5) / n);
      if (insideBlock(v, q.x, q.y)) { const f = blockFace(v, q.x, q.y); ps.push({ ...q, az: f.azim, tilt: f.tilt }); }
    }
    if (!ps.length) return { ...at(0, 0), azim: eq === 0 ? 0 : 180, plano: v.techo === 'plano' };
    const plano = ps.every(p => p.tilt === 0), azim = plano ? eq : ps.reduce((a, b) => (diff(b.az) < diff(a.az) ? b : a)).az;
    const mios = plano ? ps : ps.filter(p => Math.abs(((p.az - azim + 540) % 360) - 180) < 1);
    const cx = mios.reduce((s, p) => s + p.x, 0) / mios.length, cy = mios.reduce((s, p) => s + p.y, 0) / mios.length;
    const best = mios.reduce((a, b) => (Math.hypot(b.x - cx, b.y - cy) < Math.hypot(a.x - cx, a.y - cy) ? b : a));
    return { x: best.x, y: best.y, azim: plano ? (eq === 0 ? 0 : 180) : Math.round(azim), plano };
  }
  if (v.techo === 'plano') return { ...at(0, 0), azim: eq === 0 ? 0 : 180, plano: true };
  if (v.techo === 'una_agua') return { ...at(0, 0), azim: v.rot, plano: false };
  const cands: [number, number, number][] = [[0, -v.fondo / 4, v.rot], [0, v.fondo / 4, v.rot + 180]];
  if (v.techo === 'cuatro_aguas' && v.ancho < v.fondo) cands.push([v.ancho / 4, 0, v.rot + 90], [-v.ancho / 4, 0, v.rot + 270]);
  const best = cands.reduce((a, b) => (diff(b[2]) < diff(a[2]) ? b : a));
  return { ...at(best[0], best[1]), azim: ((best[2] % 360) + 360) % 360, plano: false };
}

/** Triángulos del techo (y muros piñón) + cajas de muros de todos los volúmenes. Se usan para el cálculo. */
export function housePrims(vs: Block[]): Prim[] {
  return vs.flatMap((b, i) => volumePrims(b, vs.filter((_, j) => j !== i)));
}
/** ¿El punto de planta cae dentro de los muros de alguno de los volúmenes? */
const insideAny = (bs: Block[], x: number, yN: number) => bs.some(b => insideBlock(b, x, yN, 0.05));

/** Geometría de un volumen; `others` sirve para no dibujar parapetos dentro de un volumen vecino. */
export function volumePrims(h: Block, others: Block[] = []): Prim[] {
  if (h.malla) {
    const y0 = baseOf(h), W = (p: [number, number, number]) => toWorld(h, p[0], y0 + p[2], -p[1]);
    return h.malla.caras.flatMap(c => c.t.map(([i, j, k]) => triPrim(W(c.p[i]), W(c.p[j]), W(c.p[k]), c.tipo === 'techo' ? 'techo' : c.tipo === 'muro' ? 'muros' : 'otro')));
  }
  const z0 = baseOf(h), pl = polyOf(h);
  if (pl) return figuraPrims(h, pl);
  return z0 ? flatPrims(h, others).map(p => shiftPrim(p, z0)) : flatPrims(h, others);
}
// ---------- techo de una figura ----------
/** Plano del techo de una figura en planta local: f = a·lx + b·lz + c es lo que sube sobre los muros (m). */
type PlanoTecho = [number, number, number];
/** ¿La planta es convexa? (solo entonces admite 4 aguas) */
function convexa(pl: [number, number][]) {
  const n = pl.length;
  for (let i = 0; i < n; i++) {
    const a = pl[i], b = pl[(i + 1) % n], c = pl[(i + 2) % n];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -1e-9) return false;
  }
  return true;
}
export const figuraConvexa = (h: Block) => { const pl = polyOf(h); return !!pl && convexa(pl); };
/**
 * Planos del techo de una figura (vacío si es plano). 1 agua: sube desde el frente hacia atrás; 2 aguas: cumbrera a lo
 * largo del frente, a media profundidad. Por lados (4 aguas, solo planta convexa): un faldón por cada lado que es alero,
 * con su pendiente, que sube desde ese lado hacia adentro; los lados hastial no tienen faldón (el muro sube hasta el techo).
 */
function figuraPlanos(h: Block): PlanoTecho[] {
  const pl = h.poly; if (!pl || pl.length < 3 || h.techo === 'plano') return [];
  const t = Math.tan(h.pendiente * D2R), lzs = pl.map(q => -q[1]), z0 = Math.min(...lzs), z1 = Math.max(...lzs);
  if (h.techo === 'una_agua') return [[0, t, -t * z0]];
  if (h.techo === 'dos_aguas') return [[0, t, -t * z0], [0, -t, t * z1]];
  if (!convexa(polyOf(h)!)) return [];
  // sentido del dibujo: en antihorario el interior queda a la izquierda de cada lado
  let area = 0; for (let i = 0; i < pl.length; i++) { const p = pl[i], q = pl[(i + 1) % pl.length]; area += p[0] * q[1] - q[0] * p[1]; }
  const s = area >= 0 ? 1 : -1;
  return pl.flatMap((p, i) => {
    const lado = h.lados?.[i]; if (lado?.hastial) return [];
    const q = pl[(i + 1) % pl.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, nx = -s * (q[1] - p[1]) / L, ny = s * (q[0] - p[0]) / L;
    const tk = Math.tan((lado?.pendiente ?? h.pendiente) * D2R);
    return [[tk * nx, -tk * ny, -tk * (nx * p[0] + ny * p[1])] as PlanoTecho];
  });
}
const evalPlano = (P: PlanoTecho, lx: number, lz: number) => P[0] * lx + P[1] * lz + P[2];
/** Plano más bajo en un punto (el techo es la envolvente inferior) y su valor. */
function envolvente(P: PlanoTecho[], lx: number, lz: number) {
  let k = 0, v = Infinity;
  P.forEach((q, i) => { const f = evalPlano(q, lx, lz); if (f < v - 1e-9) { v = f; k = i; } });
  return { k, v: P.length ? Math.max(0, v) : 0 };
}
/** Recorta un polígono convexo (planta local [lx, lz]) al semiplano g ≤ 0 (Sutherland–Hodgman). */
function recortar(ps: [number, number][], g: (p: [number, number]) => number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i], b = ps[(i + 1) % ps.length], ga = g(a), gb = g(b);
    if (ga <= 0) out.push(a);
    if ((ga < 0 && gb > 0) || (ga > 0 && gb < 0)) { const t = ga / (ga - gb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
/** Prisma de una figura: muros hasta el techo y el techo (plano: kind «losa»; inclinado: «techo»), como triángulos. */
function figuraPrims(h: Block, pl: [number, number][]): Prim[] {
  const y0 = baseOf(h), H = wallTop(h), P0 = figuraPlanos(h), tp = P0.length > 0, P = tp ? P0 : [[0, 0, 0] as PlanoTecho], out: Prim[] = [];
  const W = (p: [number, number], y: number) => toWorld(h, p[0], y, p[1]); // p en planta local [lx, lz]
  const alto = (p: [number, number]) => H + envolvente(P, p[0], p[1]).v;
  const loc = pl.map(q => [q[0], -q[1]] as [number, number]);
  // muros: cada lado se corta donde cambia el plano que manda, así el borde superior sigue al techo
  for (let i = 0; i < loc.length; i++) {
    const a = loc[i], b = loc[(i + 1) % loc.length], at = (t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const ts = [0, 1];
    for (let j = 0; j < P.length; j++) for (let k = j + 1; k < P.length; k++) {
      const ga = evalPlano(P[j], ...a) - evalPlano(P[k], ...a), gb = evalPlano(P[j], ...b) - evalPlano(P[k], ...b);
      if (ga * gb < 0) ts.push(ga / (ga - gb));
    }
    ts.sort((x, y) => x - y);
    for (let s = 0; s + 1 < ts.length; s++) {
      const p = at(ts[s]), q = at(ts[s + 1]); if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6) continue;
      const hp = alto(p), hq = alto(q);
      out.push(triPrim(W(p, y0), W(q, y0), W(q, hq), 'muros'), triPrim(W(p, y0), W(q, hq), W(p, hp), 'muros'));
    }
  }
  // techo: cada triángulo de la planta se reparte entre los planos (donde cada uno es el más bajo)
  const kind = tp ? 'techo' : 'losa';
  for (const [i, j, k] of triangulate(pl)) {
    for (let m = 0; m < P.length; m++) {
      let poly: [number, number][] = [loc[i], loc[j], loc[k]];
      for (let n = 0; n < P.length && poly.length >= 3; n++) if (n !== m) poly = recortar(poly, p => evalPlano(P[m], ...p) - evalPlano(P[n], ...p));
      if (poly.length < 3) continue;
      const Y = (p: [number, number]) => H + Math.max(0, evalPlano(P[m], ...p));
      for (let t = 1; t + 1 < poly.length; t++) {
        const A = poly[0], B = poly[t], C = poly[t + 1];
        if (Math.abs((B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])) < 1e-9) continue;
        out.push(triPrim(W(A, Y(A)), W(B, Y(B)), W(C, Y(C)), kind));
      }
    }
  }
  return out;
}
/** Contorno de una figura en planta (X Este, Y Norte), en el orden en que se dibujó. */
export function figuraMundo(h: Block): [number, number][] {
  return (h.poly ?? []).map(q => { const w = toWorld(h, q[0], 0, -q[1]); return [w[0], -w[2]]; });
}
/**
 * Figura a partir de su contorno en planta y del azimut del frente: centro en el medio de su caja (en ese giro), medidas
 * de la caja y vértices locales. Cambiar solo rot reorienta el techo sin mover la figura.
 */
export function figuraDesde(mundo: [number, number][], rot: number): Pick<Block, 'x' | 'y' | 'rot' | 'ancho' | 'fondo' | 'poly'> {
  const r3 = (x: number) => Math.round(x * 1e5) / 1e5, b0: Block = { x: 0, y: 0, rot, ancho: 0, fondo: 0, pisos: 1, altoPiso: 1, techo: 'plano', pendiente: 0, alero: 0, parapeto: 0 };
  const loc = mundo.map(([x, y]) => toLocal(b0, x, y)), xs = loc.map(l => l.lx), zs = loc.map(l => l.lz);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2, c = toWorld(b0, cx, 0, cz);
  return {
    x: r3(c[0]), y: r3(-c[2]), rot: ((rot % 360) + 360) % 360, ancho: r3(Math.max(...xs) - Math.min(...xs)), fondo: r3(Math.max(...zs) - Math.min(...zs)),
    poly: loc.map(l => [r3(l.lx - cx), r3(-(l.lz - cz))] as [number, number]),
  };
}
/** Frente sugerido para el techo de una figura: perpendicular a su lado más largo, del lado que mira más al ecuador. */
export function frenteSugerido(h: Block, lat: number): number {
  const m = figuraMundo(h); if (m.length < 2) return h.rot;
  let best = 0, az = h.rot;
  m.forEach((p, i) => { const q = m[(i + 1) % m.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L > best + 1e-6) { best = L; az = Math.atan2(q[0] - p[0], q[1] - p[1]) / D2R; } });
  const eq = lat < 0 ? 0 : 180, dif = (a: number) => Math.abs(((a - eq + 540) % 360) - 180), a1 = ((az + 90) % 360 + 360) % 360, a2 = (a1 + 180) % 360;
  return Math.round(dif(a1) <= dif(a2) ? a1 : a2);
}
/** Sube una primitiva dy metros. */
function shiftPrim(p: Prim, dy: number): Prim {
  switch (p.type) {
    case 'box': return { ...p, c: [p.c[0], p.c[1] + dy, p.c[2]] };
    case 'tri': return { ...p, a: [p.a[0], p.a[1] + dy, p.a[2]], min: [p.min[0], p.min[1] + dy, p.min[2]], max: [p.max[0], p.max[1] + dy, p.max[2]] };
    case 'sph': return { ...p, c: [p.c[0], p.c[1] + dy, p.c[2]] };
    case 'cyl': return { ...p, y0: p.y0 + dy, y1: p.y1 + dy };
    case 'seg': return { ...p, a: [p.a[0], p.a[1] + dy, p.a[2]], b: [p.b[0], p.b[1] + dy, p.b[2]] };
  }
}
function flatPrims(h: Block, others: Block[]): Prim[] {
  const H = eaveHeight(h), tp = Math.tan(h.pendiente * D2R), { Wh, Dh, o } = halfDims(h), H0 = H - o * tp;
  const W2 = h.ancho / 2, D2 = h.fondo / 2;
  const P = (lx: number, y: number, lz: number) => toWorld(h, lx, y, lz);
  const out: Prim[] = [boxPrim(toWorld(h, 0, H / 2, 0), [W2, H / 2, D2], h.rot, 'muros')];
  const T = (a: V3, b: V3, c: V3, k = 'techo') => out.push(triPrim(a, b, c, k));
  const Q = (a: V3, b: V3, c: V3, d: V3, k = 'techo') => { T(a, b, c, k); T(a, c, d, k); };
  if (h.techo === 'plano') {
    if (h.parapeto > 0) {
      // tramos de ~0,5 m; se omiten los que caen dentro de otro bloque (unión de alas)
      const t = 0.1, py = H + h.parapeto / 2, hy = h.parapeto / 2;
      const run = (len: number, at: (s: number) => [number, number], along: 'x' | 'z') => {
        const n = Math.max(1, Math.round(len / 0.5)), seg = len / n;
        for (let k = 0; k < n; k++) {
          const s = -len / 2 + seg * (k + 0.5), [lx, lz] = at(s), w = toWorld(h, lx, 0, lz);
          if (insideAny(others, w[0], -w[2])) continue;
          out.push(boxPrim(toWorld(h, lx, py, lz), along === 'x' ? [seg / 2, hy, t] : [t, hy, seg / 2], h.rot, 'parapeto'));
        }
      };
      run(2 * W2, s => [s, -(D2 - t)], 'x'); run(2 * W2, s => [s, D2 - t], 'x');
      run(2 * D2, s => [-(W2 - t), s], 'z'); run(2 * D2, s => [W2 - t, s], 'z');
    }
  } else if (h.techo === 'una_agua') {
    const yb = H0 + 2 * Dh * tp, yw = H0 + (D2 + Dh) * tp; // cumbrera (con alero) y altura en muro trasero
    Q(P(-Wh, H0, -Dh), P(Wh, H0, -Dh), P(Wh, yb, Dh), P(-Wh, yb, Dh));
    for (const s of [-1, 1]) T(P(s * W2, H, -D2), P(s * W2, H, D2), P(s * W2, yw, D2), 'muros');
    Q(P(-W2, H, D2), P(W2, H, D2), P(W2, yw, D2), P(-W2, yw, D2), 'muros');
  } else if (h.techo === 'dos_aguas') {
    const yr = H0 + Dh * tp;
    Q(P(-Wh, H0, -Dh), P(Wh, H0, -Dh), P(Wh, yr, 0), P(-Wh, yr, 0));
    Q(P(-Wh, H0, Dh), P(Wh, H0, Dh), P(Wh, yr, 0), P(-Wh, yr, 0));
    for (const s of [-1, 1]) T(P(s * W2, H, -D2), P(s * W2, H, D2), P(s * W2, yr, 0), 'muros');
  } else {
    // cuatro aguas: cumbrera a lo largo del lado más largo
    if (Wh >= Dh) {
      const yr = H0 + Dh * tp, rx = Wh - Dh;
      Q(P(-Wh, H0, -Dh), P(Wh, H0, -Dh), P(rx, yr, 0), P(-rx, yr, 0));
      Q(P(-Wh, H0, Dh), P(Wh, H0, Dh), P(rx, yr, 0), P(-rx, yr, 0));
      T(P(Wh, H0, -Dh), P(Wh, H0, Dh), P(rx, yr, 0)); T(P(-Wh, H0, -Dh), P(-Wh, H0, Dh), P(-rx, yr, 0));
    } else {
      const yr = H0 + Wh * tp, rz = Dh - Wh;
      Q(P(-Wh, H0, -Dh), P(-Wh, H0, Dh), P(0, yr, rz), P(0, yr, -rz));
      Q(P(Wh, H0, -Dh), P(Wh, H0, Dh), P(0, yr, rz), P(0, yr, -rz));
      T(P(-Wh, H0, -Dh), P(Wh, H0, -Dh), P(0, yr, -rz)); T(P(-Wh, H0, Dh), P(Wh, H0, Dh), P(0, yr, rz));
    }
  }
  return out;
}

// ---------- Campos de paneles ----------
/** Volumen sobre el que va montado el campo (si existe). */
export const fieldVolume = (p: Project, f: Field) => (f.vol ? p.volumes.find(v => v.id === f.vol) : undefined);
/** Superficie bajo un punto para un campo: el techo de su volumen si lo tiene; si no, la más alta. */
function fieldSurface(p: Project, v: Volume | undefined, x: number, yN: number) {
  return (v ? blockRoofHeight(v, x, yN) : null) ?? surfaceHeight(p, x, yN);
}
/** Inclinación y azimut efectivos del campo (coplanar toma los del faldón de su volumen bajo su centro). */
export function fieldOrientation(p: Project, f: Field) {
  const v = fieldVolume(p, f);
  const face = v ? (blockRoofHeight(v, f.x, f.y) != null ? volumeFace(v, f.x, f.y, p.volumes.length > 1) : null) : roofFaceAt(p.volumes, f.x, f.y);
  if (f.montaje === 'coplanar') {
    if (face && face.tilt > 0) return { tilt: face.tilt, azim: face.azim, superficie: face.nombre };
    return { tilt: 0, azim: f.azim, superficie: face ? face.nombre : 'suelo' };
  }
  return { tilt: f.tilt, azim: f.azim, superficie: face ? face.nombre : 'suelo' };
}

/** Límites en planta local (x a lo largo del frente, z hacia atrás) del faldón que baja hacia el azimut dado. */
function faceBounds(v: Block, azim: number) {
  const { Wh, Dh } = halfDims(v), b = { x0: -Wh, x1: Wh, z0: -Dh, z1: Dh };
  if (v.techo !== 'dos_aguas' && (polyOf(v) || v.techo !== 'cuatro_aguas')) return b;
  const lado = Math.round((((azim - v.rot) % 360) + 360) % 360 / 90) % 4; // 0 frontal, 1 derecho, 2 trasero, 3 izquierdo
  if (lado === 0) b.z1 = 0; else if (lado === 2) b.z0 = 0; else if (lado === 1) b.x0 = 0; else b.x1 = 0;
  return b;
}
/** Medidas de una mesa del campo: ancho W y largo L en el plano de los módulos. */
export function tableSize(p: Project, f: Field) {
  const { largo, ancho, gap } = p.modulo, mw = f.orient === 'V' ? ancho : largo, ml = f.orient === 'V' ? largo : ancho;
  return { W: f.mods * mw + (f.mods - 1) * gap, L: f.enAlto * ml + (f.enAlto - 1) * gap };
}
/**
 * Distancia en planta entre filas sin sombra con el sol a 25°. Si el techo sube detrás de la fila
 * (estructura que mira hacia donde baja el faldón) las filas pueden ir más juntas; si baja, más separadas.
 */
export function freePitch(L: number, tilt: number, azim: number, face?: { tilt: number; azim: number } | null) {
  const b = tilt * D2R, T = Math.tan(25 * D2R), s = face ? Math.tan(face.tilt * D2R) * Math.cos((face.azim - azim) * D2R) : 0;
  return Math.max(L * Math.cos(b) + 0.05, (L * (Math.sin(b) + Math.cos(b) * T)) / Math.max(0.05, T + s));
}
/** Faldón inclinado bajo el centro de un campo montado en un techo; null en techo plano o en el suelo. */
export function pitchedFace(p: Project, f: Field) {
  const v = fieldVolume(p, f), face = v ? volumeFace(v, f.x, f.y) : null;
  return face && face.tilt > 0 ? face : null;
}
/**
 * Ajustes de un campo al ponerle estructura en un techo: en un faldón, mira hacia donde baja, con 10° más
 * que el techo, filas sin sombra entre sí y solo las que caben.
 */
export function structureOnRoof(p: Project, f: Field): Partial<Field> {
  const v = fieldVolume(p, f); if (!v) return {};
  const face = pitchedFace(p, f), { L } = tableSize(p, f), up = (x: number) => Math.ceil(x * 100) / 100;
  if (!face) return { altura: 0.3, pitch: up(freePitch(L, f.tilt, f.azim)) };
  const tilt = Math.min(TILT_MAX, Math.max(15, Math.round(face.tilt + 10))), azim = face.azim > 180 ? face.azim - 360 : face.azim;
  const pitch = up(freePitch(L, tilt, azim, face)), b = faceBounds(v, face.azim);
  const run = Math.abs(Math.sin((face.azim - v.rot) * D2R)) > 0.7 ? b.x1 - b.x0 : b.z1 - b.z0;
  const caben = Math.floor((run - 0.05 - L * Math.cos(tilt * D2R)) / pitch) + 1;
  return { tilt, azim, pitch, altura: 0.15, rango: rangoDe(tilt), filas: Math.max(1, Math.min(f.filas, caben)) };
}

/**
 * Posición permitida más cercana a (x, yN) para un campo montado en un techo: no puede salir de él ni
 * cruzar la cumbrera (el faldón es el que queda bajo el punto pedido, así que al
 * arrastrarlo más allá de la cumbrera pasa entero al otro). Si el campo es más grande que el faldón,
 * queda centrado en ese sentido. Los campos en el suelo no se limitan.
 */
export function keepOnRoof(p: Project, f: Field, x = f.x, yN = f.y): { x: number; y: number } {
  const v = fieldVolume(p, f); if (!v) return { x, y: yN };
  const M = 0.02; // holgura al borde (m), mayor que el redondeo de la posición
  const { Wh, Dh } = halfDims(v), clamp = (a: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, a)));
  const plan = (lx: number, lz: number) => { const w = toWorld(v, lx, 0, lz); return { x: Math.round(w[0] * 100) / 100, y: Math.round(-w[2] * 100) / 100 }; };
  const want = toLocal(v, x, yN), lx = clamp(want.lx, M - Wh, Wh - M), lz = clamp(want.lz, M - Dh, Dh - M), c0 = plan(lx, lz);
  // medidas del campo en planta, con la orientación que toma en ese faldón
  const o = fieldOrientation(p, { ...f, ...c0 }), cosB = Math.cos(o.tilt * D2R), { W, L } = tableSize(p, f);
  const depth = (f.filas - 1) * (f.montaje === 'coplanar' ? (L + 0.05) * cosB : f.pitch) + L * cosB;
  const d = (o.azim - v.rot) * D2R, C = Math.abs(Math.cos(d)), S = Math.abs(Math.sin(d));
  const hx = (C * W + S * depth) / 2 + M, hz = (S * W + C * depth) / 2 + M;
  const { x0, x1, z0, z1 } = faceBounds(v, volumeFace(v, c0.x, c0.y).azim);
  // modelo 3D: no se corrige la posición; los módulos que no caben en ese techo quedan en gris
  if (v.malla) return blockRoofHeight(v, x, yN) != null ? { x: Math.round(x * 100) / 100, y: Math.round(yN * 100) / 100 } : { x: f.x, y: f.y };
  const to = plan(clamp(lx, x0 + hx, x1 - hx), clamp(lz, z0 + hz, z1 - hz)), pl = polyOf(v);
  if (!pl) return to;
  // planta irregular: las esquinas del campo deben quedar dentro; si no, se desliza por un solo eje
  const ux = [Math.cos(o.azim * D2R), -Math.sin(o.azim * D2R)], uy = [-ux[1], ux[0]];
  const fits = (q: { x: number; y: number }) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([a, b]) =>
    blockRoofHeight(v, q.x + (a * W * ux[0] + b * depth * uy[0]) / 2, q.y + (a * W * ux[1] + b * depth * uy[1]) / 2) != null);
  const cur = { x: f.x, y: f.y };
  if (fits(cur)) return [to, { x: to.x, y: cur.y }, { x: cur.x, y: to.y }].find(fits) ?? cur;
  return blockRoofHeight(v, to.x, to.y) != null ? to : cur;
}

export interface FieldInfo {
  id: string; superficie: string; tilt: number; azim: number; avisos: string[]; corners: V3[];
  /** lugares de módulos quitados a mano: clave y sus 4 esquinas (para volver a ponerlos) */
  vacios: { key: string; corners: V3[] }[];
  /** lugares donde un módulo no cabe (fuera del techo, cruza la cumbrera, choca con un objeto u otro volumen): se ven en gris y no se calculan */
  bloqueados: { key: string; corners: V3[]; motivo: string }[];
}

/** Zona de exclusión de un objeto: polígono en planta (X Este, Y Norte) y rango de alturas. */
interface Keepout { poly: [number, number][]; y0: number; y1: number }
function keepoutsOf(p: Project): Keepout[] {
  const circle = (x: number, y: number, r: number): [number, number][] => Array.from({ length: 12 }, (_, i) => [x + r * Math.cos(i * Math.PI / 6), y + r * Math.sin(i * Math.PI / 6)]);
  // chimeneas, colectores y otros objetos de un modelo 3D: cada cara, si no es vertical, tapa lo que tiene debajo
  const enModelo = p.volumes.flatMap(v => (v.malla?.caras ?? []).filter(c => c.tipo === 'otro').flatMap(c => c.t.flatMap((t): Keepout[] => {
    const poly = t.map(i => { const w = toWorld(v, c.p[i][0], 0, -c.p[i][1]); return [w[0], -w[2]] as [number, number]; }), [a, b, d] = poly;
    return Math.abs((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])) < 1e-4 ? [] : [{ poly, y0: baseOf(v), y1: 1e4 }];
  })));
  return [...enModelo, ...p.obstacles.flatMap((o): Keepout[] => {
    const y0 = obstacleBase(p, o), m = 0.1; // 10 cm de holgura alrededor del objeto
    if (o.tipo === 'arbol') { const r = o.copa / 2, cy = y0 + o.alto - r; return [{ poly: circle(o.x, o.y, r + m), y0: cy - r, y1: cy + r }, { poly: circle(o.x, o.y, 0.15 + m), y0, y1: cy }]; }
    if (o.tipo === 'poste') return [{ poly: circle(o.x, o.y, Math.max(0.05, o.ancho / 2) + m), y0, y1: y0 + o.alto }];
    // la ladera sube de a poco: se parte en franjas para no bloquear lo que pasa por encima de su parte baja
    if (o.tipo === 'ladera') { const n = 12, F = laderaFondo(o); return Array.from({ length: n }, (_, i) => ({ poly: franja(o, o.ancho / 2 + m, (-F * (i + 1)) / n, (-F * i) / n), y0, y1: y0 + (o.alto * (i + 1)) / n })); }
    return [{ poly: obstacleOutline(o, m)!, y0, y1: y0 + o.alto }];
  })];
}
/** ¿El módulo (4 esquinas 3D) se cruza con la zona del objeto? Separación de ejes en planta + traslape en altura. */
function moduleHits(mc: V3[], ko: Keepout): boolean {
  const ys = mc.map(c => c[1]);
  if (Math.max(...ys) < ko.y0 || Math.min(...ys) > ko.y1) return false;
  const A = mc.map(c => [c[0], -c[2]] as [number, number]), B = ko.poly;
  for (const poly of [A, B]) for (let i = 0; i < poly.length; i++) {
    const p1 = poly[i], p2 = poly[(i + 1) % poly.length], ax = -(p2[1] - p1[1]), ay = p2[0] - p1[0];
    const pa = A.map(q => q[0] * ax + q[1] * ay), pb = B.map(q => q[0] * ax + q[1] * ay);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
  }
  return true;
}

/** Volumen cuyo techo está más alto en un punto de planta (para montar un campo donde se suelta). */
export function volumeAt(p: Project, x: number, yN: number): Volume | undefined {
  const t = topBlock(p.volumes, x, yN); return t ? p.volumes[t.i] : undefined;
}

export function buildLayout(p: Project): { lay: Layout; fieldInfo: FieldInfo[] } {
  const keepouts = keepoutsOf(p);
  const tables: Table[] = [], modules: Module[] = [], fieldInfo: FieldInfo[] = [];
  const { largo, ancho, gap } = p.modulo;
  p.fields.forEach((f, fi) => {
    const o = fieldOrientation(p, f), beta = o.tilt * D2R, gam = o.azim * D2R, fv = fieldVolume(p, f);
    const onIt = (x: number, yN: number) => (fv ? blockRoofHeight(fv, x, yN) : roofHeightAt(p.volumes, x, yN)) != null;
    const fdir: V3 = [Math.sin(gam), 0, -Math.cos(gam)], u: V3 = [Math.cos(gam), 0, Math.sin(gam)];
    const v: V3 = add(mul(fdir, -Math.cos(beta)), [0, Math.sin(beta), 0]);
    const n: V3 = add(mul(fdir, Math.sin(beta)), [0, Math.cos(beta), 0]);
    const portrait = f.orient === 'V', mw = portrait ? ancho : largo, ml = portrait ? largo : ancho;
    const nLong = (p.modulo.celdas ?? 72) / 6;
    const nu = portrait ? 6 : nLong, nv = portrait ? nLong : 6;
    const W = f.mods * mw + (f.mods - 1) * gap, L = f.enAlto * ml + (f.enAlto - 1) * gap;
    const coplanar = f.montaje === 'coplanar';
    const pitch = coplanar ? (L + 0.05) * Math.cos(beta) : f.pitch;
    const depth = (f.filas - 1) * pitch + L * Math.cos(beta);
    const center: V3 = [f.x, 0, -f.y];
    const avisos: string[] = [], corners: V3[] = [], vacios: FieldInfo['vacios'] = [], bloqueados: FieldInfo['bloqueados'] = [], quitados = new Set(f.quitados ?? []);
    const faceName = (x: number, yN: number) => (fv ? volumeFace(fv, x, yN).nombre : null);
    const ownFace = fv && blockRoofHeight(fv, f.x, f.y) != null ? faceName(f.x, f.y) : null;
    const others = p.volumes.filter(v => v !== fv);
    /** Motivo por el que el módulo no cabe (null si cabe). Se revisan esquinas (1 cm hacia adentro), centros de borde y centro. */
    const blocked = (mc: V3[]): string | null => {
      if (keepouts.some(ko => moduleHits(mc, ko))) return 'choca con un objeto';
      const c = mul(add(add(mc[0], mc[1]), add(mc[2], mc[3])), 0.25);
      const pts = [...mc.map(q => add(q, mul(sub(c, q), 0.01 / Math.max(0.01, Math.hypot(...sub(c, q)))))), ...mc.map((q, i) => mul(add(q, mc[(i + 1) % 4]), 0.5)), c];
      for (const q of pts) {
        const x = q[0], yN = -q[2];
        if (fv && blockRoofHeight(fv, x, yN) == null) return `fuera del techo de ${fv.nombre}`;
        if (ownFace && faceName(x, yN) !== ownFace) return 'cruza la cumbrera / otro faldón';
        for (const v of others) {
          if (!insideBlock(v, x, yN)) continue;
          const top = blockRoofHeight(v, x, yN) ?? wallTop(v);
          if (q[1] >= baseOf(v) - 0.05 && q[1] < top) return `choca con ${v.nombre}`;
        }
      }
      return null;
    };
    const motivos = new Map<string, number>();
    let onRoof = 0, offRoof = 0;
    for (let i = 0; i < f.filas; i++) {
      const lc = add(center, mul(fdir, depth / 2 - i * pitch));
      // altura: superficie bajo el borde inferior (coplanar: bajo el centro de la mesa, ajustado a la pendiente)
      let y: number;
      if (coplanar) {
        const mid = add(lc, mul(fdir, -L * Math.cos(beta) / 2));
        y = fieldSurface(p, fv, mid[0], -mid[2]) - (L / 2) * Math.sin(beta) + f.altura;
      } else y = fieldSurface(p, fv, lc[0], -lc[2]) + f.altura;
      const P = sub([lc[0], y, lc[2]], mul(u, W / 2));
      const hc = !coplanar && fv ? blockRoofHeight(fv, f.x, f.y) : null;
      if (hc != null && fv) {
        // la mesa completa queda al menos a `altura` sobre el techo: si el faldón sube más que la mesa
        // (o va de lado), se levanta con patas más largas en vez de meterse en el techo. Se compara con el
        // plano del faldón prolongado, que nunca queda bajo el techo real, así basta con las 4 esquinas
        const face = volumeFace(fv, f.x, f.y), ta = Math.tan(face.tilt * D2R), sa = Math.sin(face.azim * D2R), ca = Math.cos(face.azim * D2R);
        let sube = -Infinity;
        for (const [a, b] of [[0, 0], [W, 0], [W, L], [0, L]]) {
          const c = add(add(P, mul(u, a)), mul(v, b)), h = hc - ta * ((c[0] - f.x) * sa + (-c[2] - f.y) * ca);
          sube = Math.max(sube, h + f.altura - c[1]);
        }
        P[1] += sube;
      }
      const id = tables.length;
      tables.push({ id, field: fi, P, u, v, n, W, L });
      for (const [a, b] of [[0, 0], [W, 0], [W, L], [0, L]]) {
        const c = add(add(P, mul(u, a)), mul(v, b)); corners.push(c);
        if (onIt(c[0], -c[2])) onRoof++; else offRoof++;
      }
      for (let k = 0; k < f.enAlto; k++) for (let c = 0; c < f.mods; c++) {
        const a0 = c * (mw + gap), b0 = k * (ml + gap);
        const mc = [[a0, b0], [a0 + mw, b0], [a0 + mw, b0 + ml], [a0, b0 + ml]].map(([a, b]) => add(add(P, mul(u, a)), mul(v, b)));
        const key = `${f.id}|${i}|${k}|${c}`, motivo = blocked(mc);
        if (motivo) { bloqueados.push({ key, corners: mc, motivo }); motivos.set(motivo, (motivos.get(motivo) ?? 0) + 1); continue; }
        if (quitados.has(key)) { vacios.push({ key, corners: mc }); continue; }
        modules.push({
          id: `${fi + 1}.${i + 1}${f.enAlto > 1 ? String.fromCharCode(97 + k) : ''}.${c + 1}`,
          key,
          field: fi, table: id, a0: c * (mw + gap), b0: k * (ml + gap), mw, ml, nu, nv, portrait, half: p.modulo.tipo === 'half',
        });
      }
    }
    for (const [m, n] of motivos) avisos.push(`${n} módulo(s) en gris, no se calculan: ${m}`);
    if (onRoof && offRoof && !motivos.size) avisos.push('La estructura sobresale del borde del techo');
    if (f.montaje === 'inclinada') {
      if (f.tilt < TILT_MIN || f.tilt > TILT_MAX) avisos.push(`Inclinación fuera del rango de la estructura (${TILT_MIN}–${TILT_MAX}°)`);
      const face = pitchedFace(p, f), shadowFree = freePitch(L, f.tilt, f.azim, face);
      if (face && f.tilt < face.tilt && Math.cos((face.azim - f.azim) * D2R) > 0.7) avisos.push(`La estructura tiene menos inclinación que el techo (${face.tilt.toFixed(0)}°): queda levantada por abajo`);
      if (f.filas > 1 && f.pitch < L * Math.cos(beta) + 0.05) avisos.push('Pitch menor que la proyección de la mesa (filas se traslapan)');
      else if (f.filas > 1 && f.pitch < shadowFree * 0.8) avisos.push('Pitch corto: habrá sombra entre filas en invierno');
    }
    if (vacios.length) avisos.push(`${vacios.length} módulo(s) quitado(s) a mano`);
    fieldInfo.push({ id: f.id, superficie: o.superficie, tilt: o.tilt, azim: o.azim, avisos, corners, vacios, bloqueados });
  });

  const prims: Prim[] = [...housePrims(p.volumes)];
  for (const ob of p.obstacles) prims.push(...obstaclePrims(p, ob));
  for (const c of p.cables ?? []) prims.push(...cablePrims(p, c));
  return { lay: { tables, modules, prims }, fieldInfo };
}

export function obstacleBase(p: Project, ob: Obstacle) { return ob.tipo === 'chimenea' ? surfaceHeight(p, ob.x, ob.y) : 0; }
export function obstaclePrims(p: Project, ob: Obstacle): Prim[] {
  const x = ob.x, z = -ob.y, y0 = obstacleBase(p, ob);
  switch (ob.tipo) {
    case 'edificio': case 'muro': case 'chimenea':
      return [boxPrim([x, y0 + ob.alto / 2, z], [ob.ancho / 2, ob.alto / 2, ob.largo / 2], ob.rot, ob.tipo)];
    case 'ladera': {
      // cuña cerrada: plano inclinado del pie a la cima, cara posterior vertical y los dos costados
      const [b0, b1, a1, a0] = obstacleOutline(ob)!, P = (q: [number, number], y: number): V3 => [q[0], y, -q[1]], h = y0 + ob.alto;
      const A0 = P(a0, y0), A1 = P(a1, y0), B0 = P(b0, y0), B1 = P(b1, y0), C0 = P(b0, h), C1 = P(b1, h), t = (a: V3, b: V3, c: V3) => triPrim(a, b, c, 'ladera');
      return [t(A0, A1, C1), t(A0, C1, C0), t(B1, B0, C0), t(B1, C0, C1), t(A0, C0, B0), t(A1, B1, C1)];
    }
    case 'arbol': {
      const r = ob.copa / 2, cy = y0 + ob.alto - r, trans = transDe(ob);
      return [{ type: 'sph', c: [x, cy, z], r, kind: 'copa', ...(trans ? { trans } : {}) }, { type: 'cyl', c: [x, z], r: 0.15, y0, y1: Math.max(y0 + 0.1, cy - r * 0.5), kind: 'tronco' }];
    }
    case 'poste':
      return [{ type: 'cyl', c: [x, z], r: Math.max(0.05, ob.ancho / 2), y0, y1: y0 + ob.alto, kind: 'poste' }];
  }
}

/** Puntos del cable (parábola entre las puntas de los postes, flecha f al medio). */
export function cablePoints(p: Project, c: Cable, n = 12): V3[] | null {
  const A = p.obstacles.find(o => o.id === c.a), B = p.obstacles.find(o => o.id === c.b);
  if (!A || !B || A.id === B.id) return null;
  const ya = obstacleBase(p, A) + A.alto, yb = obstacleBase(p, B) + B.alto, out: V3[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    out.push([A.x + (B.x - A.x) * t, ya + (yb - ya) * t - 4 * c.flecha * t * (1 - t), -(A.y + (B.y - A.y) * t)]);
  }
  return out;
}
/** Cable como segmentos cilíndricos (para la sombra). */
export function cablePrims(p: Project, c: Cable): Prim[] {
  const pts = cablePoints(p, c); if (!pts) return [];
  const r = Math.max(0.002, c.diam / 2);
  return pts.slice(1).map((b, i) => ({ type: 'seg', a: pts[i], b, r, kind: 'cable' }));
}

// ---------- Distancias (planta) ----------
/** Distancia horizontal borde a borde entre un obstáculo y los muros de la casa, con los puntos más cercanos. */
export function distanceToHouse(p: Project, ob: Obstacle): { d: number; a: [number, number]; b: [number, number]; inside: boolean } | null {
  let best: ReturnType<typeof blockDistance> = null;
  for (const b of p.volumes) {
    const r = blockDistance(b, ob);
    if (r && (!best || (r.inside && !best.inside) || (!best.inside && r.d < best.d))) best = r;
  }
  return best;
}
function blockDistance(h: Block, ob: Obstacle): { d: number; a: [number, number]; b: [number, number]; inside: boolean } | null {
  if (ob.tipo === 'ladera') return polyDistance(obstacleOutline(ob)!, ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => { const w = toWorld(h, (i * h.ancho) / 2, 0, (j * h.fondo) / 2); return [w[0], -w[2]]; }));
  const { lx, lz } = toLocal(h, ob.x, ob.y), W2 = h.ancho / 2, D2 = h.fondo / 2;
  const cx = Math.max(-W2, Math.min(W2, lx)), cz = Math.max(-D2, Math.min(D2, lz));
  const inside = Math.abs(lx) <= W2 && Math.abs(lz) <= D2;
  const rad = ob.tipo === 'arbol' ? ob.copa / 2 : ob.tipo === 'poste' ? ob.ancho / 2 : Math.hypot(ob.ancho, ob.largo) / 2 * 0.75;
  const dc = Math.hypot(lx - cx, lz - cz);
  const w = toWorld(h, cx, 0, cz);
  return { d: inside ? 0 : Math.max(0, dc - rad), a: [ob.x, ob.y], b: [w[0], -w[2]], inside };
}
/** Distancia exacta entre dos polígonos convexos en planta, con el punto más cercano de cada uno. */
function polyDistance(A: [number, number][], B: [number, number][]): { d: number; a: [number, number]; b: [number, number]; inside: boolean } {
  const separados = [A, B].some(q => q.some((p1, i) => {
    const p2 = q[(i + 1) % q.length], nx = p1[1] - p2[1], ny = p2[0] - p1[0], pa = A.map(v => v[0] * nx + v[1] * ny), pb = B.map(v => v[0] * nx + v[1] * ny);
    return Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa);
  }));
  if (!separados) return { d: 0, a: A[0], b: A[0], inside: true };
  let best = { d: Infinity, a: A[0], b: B[0], inside: false };
  const prueba = (V: [number, number][], Q: [number, number][], alReves: boolean) => V.forEach(v => Q.forEach((p1, i) => {
    const p2 = Q[(i + 1) % Q.length], dx = p2[0] - p1[0], dy = p2[1] - p1[1], t = Math.max(0, Math.min(1, ((v[0] - p1[0]) * dx + (v[1] - p1[1]) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
    const c: [number, number] = [p1[0] + t * dx, p1[1] + t * dy], d = Math.hypot(v[0] - c[0], v[1] - c[1]);
    if (d < best.d) best = { d, a: alReves ? c : v, b: alReves ? v : c, inside: false };
  }));
  prueba(A, B, false); prueba(B, A, true);
  return best;
}
/** Pie de la ladera movido en la dirección en que sube hasta quedar a `d` metros de la casa; null si así no se llega. */
export function laderaA(p: Project, o: Obstacle, d: number): { x: number; y: number } | null {
  const ux = Math.sin(o.rot * D2R), uy = Math.cos(o.rot * D2R), en = (s: number) => distanceToHouse(p, { ...o, x: o.x + ux * s, y: o.y + uy * s });
  // desde muy adentro hacia afuera la distancia solo crece: bisección
  let lo = -500, hi = 1000; if (!en(hi) || en(hi)!.d < d) return null;
  while (lo < hi && en(lo)!.d > d) { lo += 5; if (lo >= hi) return null; }
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (en(m)!.d < d) lo = m; else hi = m; }
  return { x: Math.round((o.x + ux * hi) * 1000) / 1000, y: Math.round((o.y + uy * hi) * 1000) / 1000 };
}

// ---------- Strings ----------
export interface ResolvedStrings {
  strings: { id: string; name: string; mppt: number; mods: number[] }[]; optimized: number[]; excluded: number[]; avisos: string[]; stringOf: number[];
  /** compatibilidad panel–optimizador (si está bloqueado, los optimizadores asignados no se simulan) */
  compat: Compat;
}
/** Claves de los módulos de un campo en orden de cableado: en serpentina, fila por fila (sin los de `skip`). */
function wiringOrder(lay: Layout, fi: number, skip: Set<string>): string[] {
  const rows = new Map<string, Layout['modules']>();
  for (const m of lay.modules) if (m.field === fi && !skip.has(m.key)) { const k = `${m.table}|${m.b0}`; if (!rows.has(k)) rows.set(k, []); rows.get(k)!.push(m); }
  return [...rows.values()].flatMap((r, ri) => { r.sort((a, b) => a.a0 - b.a0); if (ri % 2) r.reverse(); return r.map(m => m.key); });
}
const porString = (e: ElecConfig) => Math.max(1, Math.round(e.modsPorString));
/** Strings del proyecto: los asignados a mano o, en automático, por campo y repartidos entre los MPPT. */
export function stringsOf(p: Project, lay: Layout): StringCfg[] {
  const e = p.elec; if (e.modo === 'manual') return e.strings;
  const n = porString(e), skip = new Set(e.excluidos), out: StringCfg[] = [];
  p.fields.forEach((_, fi) => {
    const order = wiringOrder(lay, fi, skip);
    for (let s = 0; s < order.length; s += n) out.push({ id: `auto-${out.length + 1}`, nombre: `S${out.length + 1}`, mppt: out.length % Math.max(1, e.nMppt), mods: order.slice(s, s + n) });
  });
  return out;
}
/** String vacío con el primer nombre «S…» libre, en el MPPT con menos strings. */
export function newString(strings: StringCfg[], nMppt: number): StringCfg {
  let k = 1; while (strings.some(s => s.nombre === `S${k}`)) k++;
  const uso = Array.from({ length: Math.max(1, nMppt) }, (_, i) => strings.filter(s => s.mppt === i).length);
  return { id: uid(), nombre: `S${k}`, mppt: uso.indexOf(Math.min(...uso)), mods: [] };
}
/** Cambia un módulo de string: a uno existente (id), a uno 'nuevo', o a ninguno (null). Un módulo está en un solo string. */
export function assignToString(strings: StringCfg[], key: string, to: string | 'nuevo' | null, nMppt: number): StringCfg[] {
  const list = to === 'nuevo' ? [...strings, newString(strings, nMppt)] : strings, id = to === 'nuevo' ? list[list.length - 1].id : to;
  return list.map(s => {
    if (s.id === id) return s.mods.includes(key) ? s : { ...s, mods: [...s.mods, key] };
    return s.mods.includes(key) ? { ...s, mods: s.mods.filter(k => k !== key) } : s;
  });
}
/** Reparte los módulos sin string: completa los strings de su campo hasta `modsPorString` y, si no caben, crea otros. */
export function fillStrings(p: Project, lay: Layout): StringCfg[] {
  const e = p.elec, n = porString(e), fieldOf = new Map(lay.modules.map(m => [m.key, m.field]));
  // se descartan las claves de módulos que ya no existen, para que no ocupen lugar
  const list = stringsOf(p, lay).map(s => ({ ...s, mods: s.mods.filter(k => fieldOf.has(k)) })), skip = new Set([...e.excluidos, ...list.flatMap(s => s.mods)]);
  p.fields.forEach((_, fi) => {
    for (const k of wiringOrder(lay, fi, skip)) {
      let s = list.find(x => x.mods.length > 0 && x.mods.length < n && x.mods.every(q => fieldOf.get(q) === fi));
      if (!s) { s = newString(list, e.nMppt); list.push(s); }
      s.mods.push(k);
    }
  });
  return list;
}
/** Convierte la configuración eléctrica (auto o manual) en índices de módulos. */
export function resolveStrings(p: Project, lay: Layout): ResolvedStrings {
  const e = p.elec, idx = new Map(lay.modules.map((m, i) => [m.key, i]));
  const excluded = e.excluidos.map(k => idx.get(k)).filter((i): i is number => i != null);
  const exSet = new Set(excluded);
  const compat = optCompat(p);
  const optimized = compat.nivel === 'bloqueado' ? [] : e.optimizados.map(k => idx.get(k)).filter((i): i is number => i != null && !exSet.has(i));
  const strings: ResolvedStrings['strings'] = [], avisos: string[] = [];
  for (const sc of stringsOf(p, lay)) {
    const mods = sc.mods.map(k => idx.get(k)).filter((i): i is number => i != null && !exSet.has(i));
    if (mods.length) strings.push({ id: sc.id, name: sc.nombre, mppt: Math.min(sc.mppt, e.nMppt - 1), mods });
  }
  const stringOf = lay.modules.map(() => -1);
  strings.forEach((s, si) => s.mods.forEach(mi => { stringOf[mi] = si; }));
  const sinString = lay.modules.filter((_, i) => stringOf[i] < 0 && !exSet.has(i)).length;
  if (sinString) avisos.push(`${sinString} módulo(s) sin string asignado: no se cuentan en la energía`);
  const vmp = p.modulo.vmp, voc = vocCold(p.modulo);
  for (const s of strings) {
    const n = s.mods.length;
    if (n * vmp < e.mpptMin) avisos.push(`${s.name}: Vmp ≈ ${(n * vmp).toFixed(0)} V bajo el mínimo MPPT (${e.mpptMin} V)`);
    if (n * voc > e.vdcMax) avisos.push(`${s.name}: Voc en frío ≈ ${(n * voc).toFixed(0)} V sobre el máximo DC del inversor (${e.vdcMax} V)`);
    else if (n * vmp > e.mpptMax) avisos.push(`${s.name}: Vmp ≈ ${(n * vmp).toFixed(0)} V sobre el máximo MPPT (${e.mpptMax} V)`);
  }
  const byM = new Map<number, number[]>();
  strings.forEach(s => { if (!byM.has(s.mppt)) byM.set(s.mppt, []); byM.get(s.mppt)!.push(s.mods.length); });
  for (const [mp, ls] of byM) {
    if (new Set(ls).size > 1) avisos.push(`MPPT ${mp + 1}: strings en paralelo con distinto número de módulos`);
    if (ls.length > e.cadenasPorMppt) avisos.push(`MPPT ${mp + 1}: ${ls.length} strings en paralelo, el inversor admite ${e.cadenasPorMppt}`);
    else if (ls.length * p.modulo.isc > e.iscMppt) avisos.push(`MPPT ${mp + 1}: Isc ≈ ${(ls.length * p.modulo.isc).toFixed(1)} A sobre el máximo del inversor (${e.iscMppt} A)`);
  }
  if (compat.nivel === 'bloqueado' && e.optimizados.length) avisos.push(`Optimizadores asignados sin efecto: ${compat.motivos.join('; ')}`);
  return { strings, optimized, excluded, avisos, stringOf, compat };
}
