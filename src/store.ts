import { create } from 'zustand';
import { campoModelo, figuraDesde, figuraMundo, frenteSugerido, type LadoTecho, assignToString, buildLayout, defaultProject, fillStrings, stringsOf, type StringCfg, exampleProject, fieldVolume, insideBlock, rangoDe, keepOnRoof, pitchedFace, freePitch, tableSize, fieldOrientation, structureOnRoof, volumeAt, migrate, optCompat, roofSpot, toWorld, uid, VOL_TEMPLATES, TILT_MAX, type ElecConfig, type ElecTool, type PerdidasSistema, type Field, type ModuleSpec, type Obstacle, type ObsType, type Project, type Site, type Volume, type VolTipo, type Weather, type Cable, restack, stackedOn, supportFor, editado, LADERA_PEND, type FotoFondo } from './engine/project';
import type { Generacion } from './engine/rapida';
import { guardarEnLista, listarProyectos } from './proyectos';
import type { RecResult } from './engine/recommend';
import type { DayResult, YearResult } from './engine/sim';

export type Sel = { kind: 'vol'; id: string } | { kind: 'field'; id: string } | { kind: 'obs'; id: string } | null;
export type Mode = 'instante' | 'dia' | 'anio';
export type Tab = 'sitio' | 'casa' | 'paneles' | 'objetos' | 'simular' | 'electrico';
/** Pasos del asistente, en orden: primero se diseña la casa. Los cuatro primeros son de diseño (sin resultados en pantalla). */
export const STEPS: Tab[] = ['casa', 'sitio', 'objetos', 'paneles', 'electrico', 'simular'];
export const DESIGN_STEPS: Tab[] = STEPS.slice(0, 4);
export type Clima = 'despejado' | 'archivo' | 'pvgis';
export type ColorBy = 'celda' | 'panel' | 'propia' | 'costo';

/** Herramientas del plano: mover, rectángulo o figura. */
export type PlanTool = 'sel' | 'rect' | 'poly';

const KEY = 'nikola-sombras-v2', KEY_FECHA = 'nikola-sombras-v2-fecha', MAX_UNDO = 100;
/** Tamaño (px) de la barra lateral y del panel de resultados: límites y valor original. */
export const PANEL_SIZE = { side: { min: 240, max: 640, def: 280 }, res: { min: 110, max: 900, def: 230 } };
type PanelKind = keyof typeof PANEL_SIZE;
const sizeKey = (k: PanelKind) => `nikola-sombras-${k}`;
function loadSize(k: PanelKind): number {
  const { min, max, def } = PANEL_SIZE[k];
  try { const v = Number(localStorage.getItem(sizeKey(k))); return v >= min && v <= max ? v : def; } catch { return def; }
}
/** UUID al azar. `crypto.randomUUID` no existe al abrir la app por http desde otro equipo de la red. */
export function nuevoId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}
function load(): Project { const p = leerLocal(); return p.id ? p : { ...p, id: nuevoId() }; }
function leerLocal(): Project {
  try { const s = localStorage.getItem(KEY); if (s) { const p = JSON.parse(s); if (p.version === 2) return migrate(p); } } catch { /* sin almacenamiento */ }
  return defaultProject();
}
/** Un proyecto recién creado que nadie ha tocado: no se guarda en la lista. */
export const sinNada = (p: Project) => p.nombre === 'Proyecto nuevo' && !p.generacion && !p.volumes.length && !p.fields.length && !p.obstacles.length;
const year = new Date().getFullYear();

interface State {
  project: Project;
  sel: Sel; tab: Tab; mode: Mode;
  /** el modo Instante muestra resultados solo después de «Simular instante» (se vuelve a pedir al salir de Simulación) */
  instanteVisto: boolean;
  fecha: string; hora: number; sub: number; clima: Clima; tool: ElecTool; activeString: string | null;
  showLabels: boolean; showDims: boolean; showSunPath: boolean; selModule: number;
  hideSide: boolean; hideRes: boolean;
  /** Ancho de la barra lateral y alto de los resultados (px); se recuerdan en este navegador. */
  sideW: number; resH: number;
  setPanelSize: (k: PanelKind, px: number) => void;
  /** Pantalla de bienvenida (se muestra la primera vez). */
  intro: boolean;
  /** Mapa de calor de Día/Año: detalle por celda, o un color por panel (pérdida eléctrica, pérdida propia o costo en el string). */
  colorBy: ColorBy;
  /** Los resultados de Día/Año ya no corresponden a la geometría/configuración actual. */
  stale: boolean;
  day: DayResult | null; yearRes: YearResult | null; busy: number | null; error: string | null;
  /** recomendación de optimizadores (con las claves de los módulos) y si quedó desactualizada */
  rec: (RecResult & { keys: string[] }) | null; recStale: boolean;
  pvgisCache: { key: string; w: Weather } | null;
  /** Ventana «Importar plano» abierta. */
  importar: boolean;
  /** Pantalla: lista de proyectos, elección dentro de un proyecto, simulación de generación o de sombras. */
  vista: Vista;
  /** Deshacer / rehacer: hasta 100 cambios; una edición continua (arrastre, escribir) cuenta como uno. */
  past: Project[]; future: Project[]; undo: () => void; redo: () => void;
  /** Da por bueno un supuesto del plano importado. */
  confirmar: (id: string) => void;
  /** Da vuelta 180° hacia dónde baja un techo de un agua o hacia dónde mira un campo, sin mover los módulos ni cambiarlos de string. */
  invertir: (sel: { kind: 'vol' | 'field'; id: string }) => void;
  setFoto: (f: Partial<FotoFondo>) => void;
  /** Reemplaza el proyecto. Sin `id` queda como uno nuevo, salvo que el actual no tenga nada dibujado: ahí se completa ese. */
  setProject: (p: Project, id?: string) => void;
  /** Abre un proyecto de la lista (o uno nuevo) desde cero: sin resultados ni historial del anterior. */
  abrirProyecto: (p: Project) => void;
  /** Descarta el proyecto en pantalla (se eliminó de la lista). */
  olvidarProyecto: () => void;
  /** Guarda sin esperar; false si el navegador no permite guardar en la lista. */
  guardarAhora: () => Promise<boolean>;
  setGeneracion: (g: Generacion) => void;
  setNombre: (nombre: string) => void;
  setSite: (s: Partial<Site>) => void;
  setModulo: (m: Partial<ModuleSpec>) => void;
  setElec: (e: Partial<ElecConfig>) => void;
  /** pérdidas del sistema: cambian el resultado, hay que volver a simular */
  setPerdidas: (q: Partial<PerdidasSistema>) => void;
  /** margen de la cifra conservadora: se aplica sin volver a simular */
  setMargen: (v: number) => void;
  setClimaData: (w: Weather | null) => void;
  clickModuleElec: (key: string) => void;
  /** Cambia un módulo de string (id, 'nuevo' o null = sin string). Parte de la asignación vigente, automática o manual. */
  assignString: (key: string, to: string | 'nuevo' | null) => void;
  /** Edita los strings; si estaban en automático, quedan fijos (manual) con ese cambio. */
  editStrings: (fn: (s: StringCfg[]) => StringCfg[], extra?: Partial<ElecConfig>) => void;
  /** Reparte automáticamente los módulos que quedaron sin string, sin mover los demás. */
  fillStrings: () => void;
  /** Cambia medidas/techo de un volumen (los campos montados sobre él se reubican solos al recalcular). */
  setVol: (id: string, v: Partial<Volume>) => void;
  /** Nueva planta de una figura (contorno en planta, X Este / Y Norte) y, si cambió el número de lados, su techo por lados. Con giro (grados, horario) el frente del techo gira con la figura. */
  setVolPoly: (id: string, mundo: [number, number][], lados?: LadoTecho[], giro?: number) => void;
  /** Gira el techo de una figura (azimut hacia donde mira su frente) sin moverla. */
  orientarTecho: (id: string, az: number) => void;
  /** Pasa un cuerpo rectangular a figura (mismas esquinas) para editar sus lados y vértices. */
  aFigura: (id: string) => void;
  /** Agrega un cuerpo apilado sobre el volumen. */
  addVolSobre: (id: string) => void;
  /** Volumen cuyas medidas se editan en el plano (doble clic), o null. */
  editVol: string | null;
  addVol: (t: VolTipo) => void;
  /** Volumen dibujado en el plano: rectángulo con centro, giro (azimut del frente) y medidas. */
  addVolRect: (t: VolTipo, r: { x: number; y: number; rot: number; ancho: number; fondo: number }) => void;
  /** Figura dibujada en el plano: polígono en planta (X Este, Y Norte), extruida a 2,5 m. */
  addVolPoly: (pts: [number, number][]) => void;
  /** Mueve un volumen (con lo que tiene encima: cuerpos apilados, campos y chimeneas). */
  moveVol: (id: string, dx: number, dy: number) => void;
  /** Al soltar un volumen arrastrado: queda apilado sobre el volumen que quedó bajo su centro (o en el suelo). */
  dropVol: (id: string) => void;
  /** Paneles: arrastrar campos, o quitar y poner módulos con un clic. */
  panelTool: 'mover' | 'modulos';
  /** Dónde se agrega el próximo campo: id de un volumen o 'suelo' (con el punto clicado); se elige con un clic en el 3D o en la lista. */
  panelTarget: string; groundPoint: [number, number] | null;
  toggleModulo: (fieldId: string, key: string) => void;
  /** Cables entre postes. */
  addCable: (a: string, b: string) => void;
  setCable: (id: string, c: Partial<Cable>) => void;
  removeCable: (id: string) => void;
  /** Carga el proyecto de ejemplo. */
  loadExample: () => void;
  /** En el paso Casa: plano 2D para dibujar o vista 3D. */
  casaView: 'plano' | '3d';
  /** Herramienta del plano: mover, rectángulo (Cuerpo o Bloque) o figura poligonal. */
  planTool: PlanTool; planTipo: 'casa' | 'bloque';
  removeVol: (id: string) => void;
  dupVol: (id: string) => void;
  /** Cambia un campo; si va en un techo, su posición se limita a ese techo. */
  setField: (id: string, f: Partial<Field>) => void;
  /** Pegado al techo o con estructura; en un techo ajusta inclinación, orientación, filas y altura. */
  setMontaje: (id: string, montaje: Field['montaje']) => void;
  /** Campo nuevo sobre el techo de un volumen (en el faldón que mira al ecuador) o en el suelo. */
  /** `cara`: techo de un modelo 3D donde se pone (sin él, el que recibe más sol). Devuelve false, sin agregar nada, si ahí no cabe ni un módulo. */
  addField: (where: 'techo' | 'suelo', volId?: string, at?: [number, number], cara?: number) => boolean;
  /** Agrega casas 3D importadas y selecciona la primera. */
  addModelos: (vs: Omit<Volume, 'id'>[]) => void;
  /** Monta un campo existente sobre otro volumen (o en el suelo) y lo centra en el mejor faldón. */
  mountField: (id: string, volId: string | null) => void;
  removeField: (id: string) => void;
  setObs: (id: string, o: Partial<Obstacle>) => void;
  addObs: (t: ObsType) => void;
  /** Pone los vecinos del mapa. Reemplaza los traídos antes que sigan por confirmar; los ya revisados se conservan. */
  ponerVecinos: (nuevos: Obstacle[]) => void;
  /** Mueve juntos todos los vecinos traídos del mapa, para calzarlos con la casa. */
  moverVecinos: (dx: number, dy: number) => void;
  quitarVecinos: () => void;
  confirmarAlto: (id: string) => void;
  /** Selecciona el siguiente vecino con el alto por confirmar (parten por el más cercano). */
  siguienteVecino: () => void;
  /** Al soltar un campo del suelo sobre un techo, queda montado en él. Uno ya montado no cambia de techo al arrastrarlo. */
  dropField: (id: string) => void;
  /**
   * Arrastre con el mouse: el campo sigue al puntero y cambia de techo o pasa al suelo según lo que tenga
   * debajo. `montaje` es el que tenía al empezar a arrastrar (se recupera al volver a un faldón).
   */
  dragField: (id: string, x: number, y: number, montaje?: Field['montaje']) => void;
  removeObs: (id: string) => void;
  /** Tamaño del paso de los botones mover/girar: 0 fino, 1 normal, 2 grande. */
  nudge: 0 | 1 | 2;
  /** Mueve el objeto seleccionado dx metros al Este y dy al Norte (un volumen arrastra lo que está sobre su techo). */
  moveSel: (dx: number, dy: number) => void;
  /** Gira el objeto seleccionado d grados en sentido horario visto desde arriba. */
  rotateSel: (d: number) => void;
  set: (s: Partial<State>) => void;
}

/** Tamaño de un campo nuevo: 4 módulos por fila y 2 filas (en un techo, menos si no caben). */
export const FIELD_NEW = { mods: 4, filas: 2 };
export const NUDGE: [number, number][] = [[0.1, 1], [0.5, 5], [1, 15]];
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Cambios de un campo que obligan a revisar que siga dentro de su techo. */
const FIELD_GEOM: (keyof Field)[] = ['x', 'y', 'filas', 'mods', 'enAlto', 'orient', 'montaje', 'tilt', 'azim', 'pitch'];
const norm360 = (a: number) => r2(((a % 360) + 360) % 360);
const norm180 = (a: number) => { const v = norm360(a); return v > 180 ? r2(v - 360) : v; };

const OBS_NEW: Record<ObsType, Omit<Obstacle, 'id'>> = {
  arbol: { tipo: 'arbol', x: -8, y: 10, alto: 7, ancho: 0, largo: 0, rot: 0, copa: 4 },
  poste: { tipo: 'poste', x: 6, y: 9, alto: 8, ancho: 0.3, largo: 0.3, rot: 0, copa: 0 },
  edificio: { tipo: 'edificio', x: 0, y: 16, alto: 7, ancho: 8, largo: 6, rot: 0, copa: 0 },
  muro: { tipo: 'muro', x: 0, y: 9, alto: 2.5, ancho: 10, largo: 0.2, rot: 0, copa: 0 },
  chimenea: { tipo: 'chimenea', x: 0, y: 0, alto: 1.2, ancho: 0.6, largo: 0.6, rot: 0, copa: 0 },
  ladera: { tipo: 'ladera', x: 0, y: 12, alto: 6, ancho: 40, largo: 0, rot: 0, copa: 0, pend: LADERA_PEND },
};

/** Dónde aparece un volumen nuevo respecto del volumen de referencia (pegado al costado, quincho separado detrás). */
function placeVol(p: Project, t: VolTipo, base: Volume | undefined): { x: number; y: number; rot: number } {
  const tpl = VOL_TEMPLATES[t];
  if (!base) return { x: 0, y: 0, rot: 0 };
  const at = (lx: number, lz: number) => { const w = toWorld(base, lx, 0, lz); return { x: r2(w[0]), y: r2(-w[2]), rot: base.rot }; };
  switch (t) {
    case 'ampliacion': return at(base.ancho / 2 + tpl.ancho / 2, base.fondo / 2 - tpl.fondo / 2);
    case 'garage': return at(-(base.ancho / 2 + tpl.ancho / 2), base.fondo / 2 - tpl.fondo / 2);
    case 'quincho': return at(0, base.fondo / 2 + 4 + tpl.fondo / 2);
    case 'bloque': case 'figura': case 'modelo': return at(base.ancho / 2 + 2 + tpl.ancho / 2, 0);
    case 'casa': {
      const maxX = Math.max(...p.volumes.map(v => v.x + Math.max(v.ancho, v.fondo) / 2));
      return { x: r2(maxX + 3 + tpl.ancho / 2), y: base.y, rot: base.rot };
    }
  }
}

/** Lo que se mueve con un volumen: los cuerpos apilados sobre él y lo que va sobre cualquiera de ellos. */
function ridesGroup(p: Project, id: string) {
  const ids = stackedOn(p.volumes, id); ids.add(id);
  const vs = p.volumes.filter(v => ids.has(v.id));
  return {
    vol: (v: Volume) => ids.has(v.id),
    field: (f: Field) => (f.vol ? ids.has(f.vol) : vs.some(v => insideBlock(v, f.x, f.y))),
    obs: (o: Obstacle) => vs.some(v => insideBlock(v, o.x, o.y)),
  };
}

export const useStore = create<State>((set, get) => {
  // Guardado diferido: al escribir en los campos el proyecto cambia muy seguido y serializarlo
  // (con el archivo de clima incluido) cada vez trabaría la interfaz.
  let saveT: ReturnType<typeof setTimeout> | undefined;
  // El proyecto en pantalla va a localStorage (es inmediato, también al cerrar la pestaña) y a la lista de proyectos.
  const save = async () => {
    clearTimeout(saveT); saveT = undefined; const p = get().project, t = Date.now();
    try { localStorage.setItem(KEY, JSON.stringify(p)); localStorage.setItem(KEY_FECHA, String(t)); } catch { /* */ }
    return sinNada(p) || guardarEnLista(p, t);
  };
  if (typeof window !== 'undefined') window.addEventListener('beforeunload', () => { if (saveT) void save(); });
  // Los resultados de Día/Año se conservan (y el visor mantiene su mapa de color) hasta que se vuelva
  // a analizar; si la geometría o la configuración cambia quedan marcados como desactualizados.
  /** La recomendación depende de todo menos de qué optimizadores asignó el usuario. */
  const recInputsChanged = (a: Project, b: Project) => a.elec.optimizados !== b.elec.optimizados
    ? JSON.stringify({ ...a, elec: { ...a.elec, optimizados: [] } }) !== JSON.stringify({ ...b, elec: { ...b.elec, optimizados: [] } })
    : a !== b;
  let ultimo = 0;
  /** Guarda el estado actual para deshacer; los cambios seguidos (< 500 ms) se juntan en uno. */
  const anotar = (nuevo = false) => {
    const t = Date.now(), st = get(), seguido = !nuevo && t - ultimo < 500 && st.past.length > 0; ultimo = nuevo ? 0 : t;
    if (!seguido) set({ past: [...st.past, st.project].slice(-MAX_UNDO), future: [] });
    else if (st.future.length) set({ future: [] });
  };
  const volverA = (project0: Project, past: Project[], future: Project[]) => {
    // deshacer es del diseño: no toca la simulación de generación del mismo proyecto
    const act = get().project, project = act.id === project0.id && act.generacion !== project0.generacion ? { ...project0, generacion: act.generacion } : project0;
    ultimo = 0; clearTimeout(saveT); saveT = setTimeout(save, 400);
    const st = get(), sel = st.sel, existe = !sel || (sel.kind === 'vol' ? project.volumes : sel.kind === 'field' ? project.fields : project.obstacles).some(x => x.id === sel.id);
    set({ project, past, future, sel: existe ? sel : null, selModule: -1, stale: st.stale || !!(st.day || st.yearRes), recStale: st.recStale || !!st.rec });
  };
  const touch = (project0: Project, clear = false) => {
    if (project0 === get().project) return;
    anotar(clear);
    const vols = restack(project0.volumes), project = vols === project0.volumes ? project0 : { ...project0, volumes: vols };
    clearTimeout(saveT); saveT = setTimeout(save, 400);
    const st = get();
    if (clear) set({ project, day: null, yearRes: null, stale: false, rec: null, recStale: false });
    else set({ project, stale: st.stale || !!(st.day || st.yearRes), recStale: st.recStale || (!!st.rec && recInputsChanged(st.project, project)) });
  };

  /** Cambios que no tocan la geometría (confirmar un supuesto): se pueden deshacer y no dejan los resultados desactualizados. */
  const anotarPlano = (project: Project) => { anotar(true); clearTimeout(saveT); saveT = setTimeout(save, 400); set({ project }); };

  return {
    project: load(), past: [], future: [], importar: false, vista: 'inicio',
    undo: () => { const { past, future, project } = get(); if (past.length) volverA(past[past.length - 1], past.slice(0, -1), [project, ...future]); },
    redo: () => { const { past, future, project } = get(); if (future.length) volverA(future[0], [...past, project], future.slice(1)); },
    confirmar: id => { const p = get().project, x = p.plano?.pendientes.find(q => q.id === id); if (x) anotarPlano({ ...p, plano: { ...editado(p, x.claves).plano!, pendientes: p.plano!.pendientes.filter(q => q.id !== id) } }); },
    invertir: ({ kind, id }) => {
      const p = get().project, fs = p.fields.filter(f => (kind === 'field' ? f.id === id : f.vol === id && f.montaje === 'coplanar'));
      // al dar vuelta un campo, el motor numera sus módulos desde el otro extremo: se renombran para que cada uno siga siendo el mismo
      const de = new Map(fs.map(f => [f.id, f])), k2 = (k: string) => { const [fi, i, a, c] = k.split('|'), f = de.get(fi); return f ? `${fi}|${f.filas - 1 - +i}|${f.enAlto - 1 - +a}|${f.mods - 1 - +c}` : k; };
      const e = p.elec;
      touch(editado({
        ...p, volumes: kind === 'vol' ? p.volumes.map(v => (v.id === id ? { ...v, rot: norm360(v.rot + 180) } : v)) : p.volumes,
        fields: p.fields.map(f => (de.has(f.id) ? { ...f, azim: norm180(f.azim + 180), ...(f.quitados ? { quitados: f.quitados.map(k2) } : {}) } : f)),
        elec: { ...e, strings: e.strings.map(s => ({ ...s, mods: s.mods.map(k2) })), optimizados: e.optimizados.map(k2), excluidos: e.excluidos.map(k2) },
      }, [`${id}.${kind === 'vol' ? 'rot' : 'azim'}`]));
    },
    setFoto: f => { const p = get().project; if (p.plano?.foto) { set({ project: { ...p, plano: { ...p.plano, foto: { ...p.plano.foto, ...f } } } }); clearTimeout(saveT); saveT = setTimeout(save, 400); } },
    sel: null, tab: 'casa', mode: 'instante', instanteVisto: false,
    fecha: `${year}-06-21`, hora: 15, sub: 2, clima: 'despejado', tool: 'string', activeString: null,
    showLabels: true, showDims: true, showSunPath: (() => { try { return localStorage.getItem('nikola-sombras-sol') === '1'; } catch { return false; } })(), selModule: -1,
    sideW: loadSize('side'), resH: loadSize('res'),
    setPanelSize: (k, px) => { set(k === 'side' ? { sideW: px } : { resH: px }); try { localStorage.setItem(sizeKey(k), String(px)); } catch { /* */ } },
    hideSide: false, hideRes: false, intro: (() => { try { return !localStorage.getItem('nikola-sombras-intro'); } catch { return false; } })(), colorBy: 'celda', stale: false, rec: null, recStale: false,
    day: null, yearRes: null, busy: null, error: null, pvgisCache: null,
    setProject: (p, id) => {
      if (saveT) void save(); // lo último del proyecto que se deja
      const a = get().project, seguir = !id && !a.volumes.length && !a.fields.length, m = migrate(p);
      touch({ ...m, id: id ?? (seguir ? a.id : nuevoId()), ...(seguir && !m.generacion && a.generacion ? { generacion: a.generacion } : {}) }, true);
      set({ vista: 'sombras', sel: null, selModule: -1, activeString: null });
    },
    abrirProyecto: p => {
      if (saveT) void save();
      ultimo = 0;
      set({ project: { ...migrate(p), id: p.id ?? nuevoId() }, past: [], future: [], vista: 'proyecto', tab: 'casa', mode: 'instante', instanteVisto: false, sel: null, selModule: -1, activeString: null, groundPoint: null, panelTarget: '',
        day: null, yearRes: null, stale: false, rec: null, recStale: false, error: null, clima: p.clima ? 'archivo' : 'despejado' });
      void save();
    },
    olvidarProyecto: () => {
      clearTimeout(saveT); saveT = undefined; try { localStorage.removeItem(KEY); localStorage.removeItem(KEY_FECHA); } catch { /* */ }
      set({ project: { ...defaultProject(), id: nuevoId() }, past: [], future: [], sel: null, selModule: -1, activeString: null, day: null, yearRes: null, stale: false, rec: null, recStale: false });
    },
    guardarAhora: save,
    setGeneracion: generacion => { clearTimeout(saveT); saveT = setTimeout(save, 400); set({ project: { ...get().project, generacion } }); },
    setNombre: nombre => { clearTimeout(saveT); saveT = setTimeout(save, 400); set({ project: { ...get().project, nombre } }); },
    setSite: s => touch(editado({ ...get().project, site: { ...get().project.site, ...s } }, ['site'])),
    setModulo: m => touch(editado({ ...get().project, modulo: { ...get().project.modulo, ...m } }, ['modulo'])),
    setPerdidas: q => { const p = get().project; touch(editado({ ...p, elec: { ...p.elec, perdidas: { ...p.elec.perdidas, ...q } } }, ['elec.perdidas'])); },
    setMargen: v => { const p = get().project; set({ project: { ...p, elec: { ...p.elec, perdidas: { ...p.elec.perdidas, margen: v } } } }); clearTimeout(saveT); saveT = setTimeout(save, 400); },
    setElec: e => touch(editado({ ...get().project, elec: { ...get().project.elec, ...e } }, Object.keys(e).map(k => `elec.${k}`))),
    setClimaData: w => { touch({ ...get().project, clima: w }); set({ clima: w ? 'archivo' : 'despejado' }); },
    clickModuleElec: key => {
      const st = get(), e = st.project.elec, toggle = (arr: string[]) => (arr.includes(key) ? arr.filter(k => k !== key) : [...arr, key]);
      if (st.tool === 'optimizador') {
        // con un optimizador incompatible (bloqueado) no se puede asignar; sí se puede quitar
        if (!e.optimizados.includes(key) && optCompat(st.project).nivel === 'bloqueado') return;
        return st.setElec({ optimizados: toggle(e.optimizados) });
      }
      if (st.tool === 'excluir') return st.setElec({ excluidos: toggle(e.excluidos) });
      // herramienta string: sin string activo el clic solo selecciona el módulo; con uno activo, lo pasa a él o lo saca
      const act = stringsOf(st.project, buildLayout(st.project).lay).find(s => s.id === st.activeString);
      if (act) st.assignString(key, act.mods.includes(key) && !e.excluidos.includes(key) ? null : act.id);
    },
    assignString: (key, to) => {
      const st = get(), e = st.project.elec;
      // asignar un módulo excluido lo vuelve a incluir
      const excluidos = to != null && e.excluidos.includes(key) ? e.excluidos.filter(k => k !== key) : e.excluidos;
      st.editStrings(ss => assignToString(ss, key, to, e.nMppt), { excluidos });
    },
    editStrings: (fn, extra) => {
      const st = get(), p = st.project;
      st.setElec({ ...extra, modo: 'manual', strings: fn(stringsOf(p, buildLayout(p).lay)) });
    },
    fillStrings: () => { const st = get(), p = st.project; st.setElec({ modo: 'manual', strings: fillStrings(p, buildLayout(p).lay) }); },
    setVol: (id, v) => {
      const p = get().project, old = p.volumes.find(x => x.id === id); if (!old) return;
      const nv = { ...old, ...v };
      // una figura que deja de tener techo plano: el frente queda perpendicular a su lado más largo, mirando al ecuador
      if (nv.poly && v.techo && old.techo === 'plano' && v.techo !== 'plano' && v.rot === undefined) {
        Object.assign(nv, figuraDesde(figuraMundo(nv), frenteSugerido(nv, p.site.lat)));
        if (nv.pendiente <= 5) nv.pendiente = 20;
      }
      // si cambia la forma del techo, los campos montados se vuelven a centrar en el mejor faldón
      const reroof = v.techo !== undefined && v.techo !== old.techo;
      touch(editado({
        ...p, volumes: p.volumes.map(x => (x.id === id ? nv : x)),
        fields: reroof ? p.fields.map(f => (f.vol === id ? { ...f, ...clean(spotFor(nv, p.site.lat, p.modulo, f.orient)) } : f)) : p.fields,
      }, Object.keys(v).map(k => `${id}.${k}`)));
    },
    setVolPoly: (id, mundo, lados, giro = 0) => {
      const v = get().project.volumes.find(x => x.id === id); if (!v || v.malla || mundo.length < 3) return;
      get().setVol(id, { ...figuraDesde(mundo, v.rot + giro), ...(lados ? { lados } : {}) });
    },
    orientarTecho: (id, az) => {
      const v = get().project.volumes.find(x => x.id === id); if (!v?.poly) return;
      get().setVol(id, figuraDesde(figuraMundo(v), az));
    },
    aFigura: id => {
      const v = get().project.volumes.find(x => x.id === id); if (!v || v.poly) return;
      const W = v.ancho / 2, D = v.fondo / 2, mundo = ([[-W, -D], [W, -D], [W, D], [-W, D]] as const).map(([lx, lz]) => { const w = toWorld(v, lx, 0, lz); return [w[0], -w[2]] as [number, number]; });
      // una figura no tiene alero ni pisos: se conserva la altura de los muros
      get().setVol(id, { ...figuraDesde(mundo, v.rot), pisos: 1, altoPiso: r2(v.pisos * v.altoPiso), alero: 0 });
    },
    addVolSobre: id => {
      const p = get().project, b = p.volumes.find(x => x.id === id); if (!b) return;
      const t = VOL_TEMPLATES.casa, n = p.volumes.filter(v => v.tipo === 'casa').length;
      const c = insideBlock(b, b.x, b.y) ? { x: b.x, y: b.y } : (() => { const m = figuraMundo(b); return { x: r2(m.reduce((s, q) => s + q[0], 0) / m.length), y: r2(m.reduce((s, q) => s + q[1], 0) / m.length) }; })();
      const v: Volume = { ...t, id: uid(), nombre: n ? `${t.nombre} ${n + 1}` : t.nombre, ...c, rot: b.rot, pisos: 1, ancho: r2(Math.max(2, b.ancho * 0.6)), fondo: r2(Math.max(2, b.fondo * 0.6)), sobre: b.id };
      touch({ ...p, volumes: restack([...p.volumes, v]) }); set({ sel: { kind: 'vol', id: v.id } });
    },
    editVol: null,
    casaView: 'plano', planTool: 'sel', planTipo: 'casa',
    loadExample: () => { const st = get(); st.setProject(exampleProject(), nuevoId()); goStep('casa'); },
    addVolRect: (t, r) => {
      const p = get().project, n = p.volumes.filter(v => v.tipo === t).length;
      const v: Volume = { ...VOL_TEMPLATES[t], id: uid(), x: r2(r.x), y: r2(r.y), rot: norm360(r.rot), ancho: r2(r.ancho), fondo: r2(r.fondo) };
      if (n > 0) v.nombre = `${v.nombre} ${n + 1}`;
      v.sobre = supportFor(p.volumes, v);
      touch({ ...p, volumes: [...p.volumes, v] }); set({ sel: { kind: 'vol', id: v.id } });
    },
    addVol: t => {
      const p = get().project, st = get();
      const base = (st.sel?.kind === 'vol' && p.volumes.find(v => v.id === st.sel!.id)) || p.volumes[0];
      const n = p.volumes.filter(v => v.tipo === t).length;
      const v: Volume = { ...VOL_TEMPLATES[t], id: uid(), ...placeVol(p, t, base) };
      if (n > 0) v.nombre = `${v.nombre} ${n + 1}`;
      touch({ ...p, volumes: [...p.volumes, v] }); set({ sel: { kind: 'vol', id: v.id }, tab: 'casa' });
    },
    removeVol: id => {
      const p = get().project;
      // los campos que iban sobre el volumen quedan sin volumen (en el suelo)
      touch({ ...p, volumes: p.volumes.filter(v => v.id !== id), fields: p.fields.map(f => (f.vol === id ? { ...f, vol: undefined } : f)) });
      set({ sel: null });
    },
    dupVol: id => {
      const p = get().project, o = p.volumes.find(v => v.id === id); if (!o) return;
      const w = toWorld(o, o.ancho + 2, 0, 0);
      const v: Volume = { ...o, id: uid(), nombre: `${o.nombre} (copia)`, x: r2(w[0]), y: r2(-w[2]) };
      v.sobre = supportFor(p.volumes, v);
      touch({ ...p, volumes: [...p.volumes, v] }); set({ sel: { kind: 'vol', id: v.id } });
    },
    addVolPoly: pts => {
      const p = get().project; if (pts.length < 3) return;
      const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
      const cx = r2((Math.min(...xs) + Math.max(...xs)) / 2), cy = r2((Math.min(...ys) + Math.max(...ys)) / 2);
      const n = p.volumes.filter(v => v.tipo === 'figura').length;
      const v: Volume = {
        ...VOL_TEMPLATES.figura, id: uid(), nombre: n ? `Figura ${n + 1}` : 'Figura', x: cx, y: cy, rot: 0,
        ancho: r2(Math.max(...xs) - Math.min(...xs)), fondo: r2(Math.max(...ys) - Math.min(...ys)),
        poly: pts.map(q => [r2(q[0] - cx), r2(q[1] - cy)] as [number, number]),
      };
      v.sobre = supportFor(p.volumes, v);
      touch({ ...p, volumes: [...p.volumes, v] }); set({ sel: { kind: 'vol', id: v.id } });
    },
    moveVol: (id, dx, dy) => {
      const p = get().project; if (!p.volumes.some(v => v.id === id)) return;
      const r = ridesGroup(p, id), mv = <T extends { x: number; y: number }>(o: T): T => ({ ...o, x: r2(o.x + dx), y: r2(o.y + dy) });
      touch({
        ...p, volumes: p.volumes.map(x => (r.vol(x) ? mv(x) : x)),
        fields: p.fields.map(f => (r.field(f) ? mv(f) : f)),
        obstacles: p.obstacles.map(o => (r.obs(o) ? mv(o) : o)),
      });
    },
    dropVol: id => {
      const p = get().project, v = p.volumes.find(x => x.id === id); if (!v) return;
      const sobre = supportFor(p.volumes, v);
      if (sobre !== v.sobre) touch({ ...p, volumes: p.volumes.map(x => (x.id === id ? { ...x, sobre } : x)) });
    },
    panelTool: 'mover', panelTarget: '', groundPoint: null,
    toggleModulo: (fieldId, key) => {
      const p = get().project;
      touch({ ...p, fields: p.fields.map(f => { if (f.id !== fieldId) return f; const q = f.quitados ?? []; return { ...f, quitados: q.includes(key) ? q.filter(k => k !== key) : [...q, key] }; }) });
    },
    addCable: (a, b) => {
      const p = get().project; if (a === b || p.cables.some(c => (c.a === a && c.b === b) || (c.a === b && c.b === a))) return;
      touch({ ...p, cables: [...p.cables, { id: uid(), a, b, flecha: 0.5, diam: 0.03 }] });
    },
    setCable: (id, c) => touch({ ...get().project, cables: get().project.cables.map(x => (x.id === id ? { ...x, ...c } : x)) }),
    removeCable: id => touch({ ...get().project, cables: get().project.cables.filter(x => x.id !== id) }),
    setField: (id, f) => {
      const p = get().project, mueve = FIELD_GEOM.some(k => k in f);
      touch(editado({ ...p, fields: p.fields.map(x => {
        if (x.id !== id) return x;
        const { x: nx = x.x, y: ny = x.y, ...rest } = f, n = { ...x, ...rest };
        if (!mueve) return n;
        const pos = keepOnRoof(p, n, nx, ny);
        // con estructura, al pasar a otro faldón se gira junto con él
        const a = pitchedFace(p, x), b = pitchedFace(p, { ...n, ...pos });
        if (n.montaje !== 'inclinada' || f.azim !== undefined || !a || !b || a.azim === b.azim) return { ...n, ...pos };
        const g = { ...n, azim: norm180(n.azim + b.azim - a.azim) };
        return { ...g, ...keepOnRoof(p, g, nx, ny) };
      }) }, Object.keys(f).map(k => `${id}.${k}`)));
    },
    setMontaje: (id, montaje) => {
      const p = get().project;
      touch({ ...p, fields: p.fields.map(f => {
        if (f.id !== id || f.montaje === montaje) return f;
        const n: Field = { ...f, montaje, ...(montaje === 'inclinada' ? structureOnRoof(p, f) : fieldVolume(p, f) ? { altura: 0.12 } : {}) };
        return { ...n, ...keepOnRoof(p, n) };
      }) });
    },
    addModelos: nuevos => {
      const p = get().project, vs = nuevos.map(v => ({ ...v, id: uid() })); if (!vs.length) return;
      touch({ ...p, volumes: [...p.volumes, ...vs] }); set({ sel: { kind: 'vol', id: vs[0].id }, tab: 'casa', editVol: null, planTool: 'sel' });
    },
    addField: (where, volId, at, cara) => {
      const p = get().project, st = get();
      const v = where === 'techo'
        ? p.volumes.find(x => x.id === volId) ?? (st.sel?.kind === 'vol' ? p.volumes.find(x => x.id === (st.sel as { id: string }).id) : undefined) ?? biggest(p.volumes)
        : undefined;
      const ground = at ? { x: r2(at[0]), y: r2(at[1]) } : { x: r2((p.volumes[0]?.x ?? 0)), y: r2((p.volumes[0]?.y ?? 0) + (p.volumes[0] ? p.volumes[0].fondo / 2 + 6 : 0)) };
      const lugar = v && spotFor(v, p.site.lat, p.modulo, undefined, cara == null ? FIELD_NEW : undefined, cara);
      if (cara != null && !lugar?.fits) return false;
      const f: Field = {
        id: uid(), nombre: `Campo ${p.fields.length + 1}`,
        ...ground, montaje: 'inclinada', rango: '15-30', tilt: 20, azim: p.site.lat < 0 ? 0 : 180,
        filas: FIELD_NEW.filas, mods: FIELD_NEW.mods, enAlto: 1, orient: 'V', pitch: 4.5, altura: 0.6,
        ...(v && lugar ? { vol: v.id, ...clean(lugar) } : {}),
      };
      // inclinación de la simulación de generación (en el suelo, también la orientación; en un techo plano se conserva la del edificio)
      const gen = p.generacion?.out?.f;
      if (gen && gen.montaje !== 'coplanar' && f.montaje === 'inclinada' && !pitchedFace(p, f)) {
        f.tilt = Math.min(TILT_MAX, Math.round(gen.tilt)); f.rango = rangoDe(f.tilt);
        if (!v) f.azim = norm180(gen.az);
        const { L } = tableSize(p, f), pitch = Math.ceil(freePitch(L, f.tilt, f.azim) * 100) / 100;
        if (v) { f.pitch = pitch; f.filas = Math.max(1, Math.min(f.filas, Math.floor((v.fondo - 0.6 - L * Math.cos((f.tilt * Math.PI) / 180)) / pitch) + 1)); Object.assign(f, keepOnRoof(p, f)); } else f.pitch = Math.max(f.pitch, pitch);
      }
      touch({ ...p, fields: [...p.fields, f] }); set({ sel: { kind: 'field', id: f.id }, tab: 'paneles' });
      return true;
    },
    mountField: (id, volId) => {
      const p = get().project, v = volId ? p.volumes.find(x => x.id === volId) : undefined;
      touch({
        ...p, fields: p.fields.map(f => {
          if (f.id !== id) return f;
          if (!v) { const g = p.volumes[0]; return { ...f, vol: undefined, montaje: 'inclinada', altura: 0.6, x: r2(g ? g.x : 0), y: r2(g ? g.y + g.fondo / 2 + 6 : 0) }; }
          const n: Field = { ...f, vol: v.id, ...clean(spotFor(v, p.site.lat, p.modulo)) };
          // «Ajustar al techo» conserva la estructura si el campo la tenía
          if (f.vol !== v.id || f.montaje !== 'inclinada' || n.montaje === 'inclinada') return n;
          const e: Field = { ...n, ...structureOnRoof(p, n), montaje: 'inclinada' };
          return { ...e, ...keepOnRoof(p, e) };
        }),
      });
    },
    removeField: id => { touch({ ...get().project, fields: get().project.fields.filter(x => x.id !== id) }); set({ sel: null, selModule: -1 }); },
    setObs: (id, o) => touch({ ...get().project, obstacles: get().project.obstacles.map(x => (x.id === id ? { ...x, ...o, ...(o.alto != null && x.porConfirmar ? { porConfirmar: undefined } : {}) } : x)) }),
    ponerVecinos: nuevos => {
      const p = get().project, { lat, lon } = p.site;
      touch(editado({ ...p, vecinos: { lat, lon }, obstacles: [...p.obstacles.filter(o => !(o.mapa && o.porConfirmar)), ...nuevos] }, nuevos.length ? ['obstacles'] : [])); set({ sel: null });
    },
    moverVecinos: (dx, dy) => { const p = get().project; touch({ ...p, obstacles: p.obstacles.map(o => (o.mapa ? { ...o, x: r2(o.x + dx), y: r2(o.y + dy) } : o)) }); },
    quitarVecinos: () => { const p = get().project; touch({ ...p, vecinos: undefined, obstacles: p.obstacles.filter(o => !o.mapa) }); set({ sel: null }); },
    confirmarAlto: id => { const p = get().project; anotarPlano({ ...p, obstacles: p.obstacles.map(o => (o.id === id ? { ...o, porConfirmar: undefined } : o)) }); },
    siguienteVecino: () => {
      const { sel, project: { obstacles: os } } = get(), i = sel?.kind === 'obs' ? os.findIndex(o => o.id === sel.id) : -1, o = [...os.slice(i + 1), ...os.slice(0, i + 1)].find(x => x.porConfirmar);
      if (o) set({ sel: { kind: 'obs', id: o.id }, tab: 'objetos' });
    },
    addObs: t => {
      const p = get().project, o: Obstacle = { ...OBS_NEW[t], id: uid() };
      // aparece alrededor de la casa (nunca encima), separado de los que ya hay del mismo tipo
      const cs = p.volumes.flatMap(v => [toWorld(v, -v.ancho / 2, 0, -v.fondo / 2), toWorld(v, v.ancho / 2, 0, v.fondo / 2), toWorld(v, -v.ancho / 2, 0, v.fondo / 2), toWorld(v, v.ancho / 2, 0, -v.fondo / 2)].map(w => [w[0], -w[2]]));
      const x0 = cs.length ? Math.min(...cs.map(c => c[0])) : -5, x1 = cs.length ? Math.max(...cs.map(c => c[0])) : 5;
      const y0 = cs.length ? Math.min(...cs.map(c => c[1])) : -4, y1 = cs.length ? Math.max(...cs.map(c => c[1])) : 4;
      const k = p.obstacles.filter(x => x.tipo === t).length * 3, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const at: Record<ObsType, [number, number]> = {
        arbol: [x0 - 3 - o.copa / 2 + k, y1 + 3 + o.copa / 2],     // al noroeste: el sol en Chile viene del norte
        poste: [x1 + 3 + k, y1 + 4],
        edificio: [x1 + 4 + o.ancho / 2 + k, cy],                   // vecino al oriente
        muro: [cx + k, y0 - 3],                                     // deslinde al sur
        chimenea: [0, 0],
        ladera: [cx, y1 + 5 + k],                                   // el pie al norte de la casa, subiendo hacia el norte
      };
      [o.x, o.y] = at[t].map(r2) as [number, number];
      if (t === 'chimenea') {
        const v = (get().sel?.kind === 'vol' && p.volumes.find(x => x.id === (get().sel as { id: string }).id)) || biggest(p.volumes);
        if (v) { const w = toWorld(v, v.ancho / 4 - k / 3, 0, v.fondo / 4); o.x = r2(w[0]); o.y = r2(-w[2]); } else { o.x = 0; o.y = 0; }
      }
      touch(editado({ ...p, obstacles: [...p.obstacles, o] }, ['obstacles'])); set({ sel: { kind: 'obs', id: o.id }, tab: 'objetos' });
    },
    dropField: id => {
      const p = get().project, f = p.fields.find(x => x.id === id); if (!f) return;
      if (fieldVolume(p, f)) return;
      const v = volumeAt(p, f.x, f.y); if (!v) return;
      const n: Field = { ...f, vol: v.id, montaje: v.techo === 'plano' ? 'inclinada' : f.montaje };
      if (n.montaje === 'inclinada' && pitchedFace(p, n)) Object.assign(n, structureOnRoof(p, n));
      touch({ ...p, fields: p.fields.map(x => (x.id === id ? { ...n, ...keepOnRoof(p, n) } : x)) });
    },
    dragField: (id, x, y, montaje) => {
      const p = get().project, f = p.fields.find(q => q.id === id); if (!f) return;
      const v = volumeAt(p, x, y), x2 = r2(x), y2 = r2(y);
      // mismo techo (o sigue en el suelo): se mueve dentro de él
      if ((v && v.id === f.vol) || (!v && !fieldVolume(p, f))) { get().setField(id, { x: x2, y: y2 }); return; }
      let n: Field;
      if (v) {
        // otro techo: queda montado en él, con el montaje que tenía al empezar (estructura en techo plano)
        const m = v.techo === 'plano' ? 'inclinada' : montaje ?? f.montaje;
        n = { ...f, x: x2, y: y2, vol: v.id, montaje: m, altura: m === 'coplanar' ? 0.12 : f.altura };
        if (m === 'inclinada') Object.assign(n, structureOnRoof(p, n));
        n = { ...n, ...keepOnRoof(p, n) };
      } else {
        // fuera de todo techo: pasa al suelo con estructura, mirando hacia donde miraba
        const o = fieldOrientation(p, f), cop = f.montaje === 'coplanar', tilt = cop ? 20 : f.tilt, azim = cop ? norm180(o.azim) : f.azim;
        n = { ...f, x: x2, y: y2, vol: undefined, montaje: 'inclinada', altura: 0.6, tilt, azim, rango: rangoDe(tilt) };
        n.pitch = Math.ceil(freePitch(tableSize(p, n).L, tilt, azim) * 100) / 100;
      }
      touch({ ...p, fields: p.fields.map(q => (q.id === id ? n : q)) });
    },
    removeObs: id => { const p = get().project; touch({ ...p, obstacles: p.obstacles.filter(x => x.id !== id), cables: p.cables.filter(c => c.a !== id && c.b !== id) }); set({ sel: null }); },
    nudge: 1,
    moveSel: (dx, dy) => {
      const { sel, project: p } = get(); if (!sel) return;
      const mv = <T extends { x: number; y: number }>(o: T): T => ({ ...o, x: r2(o.x + dx), y: r2(o.y + dy) });
      if (sel.kind === 'vol') get().moveVol(sel.id, dx, dy);
      else if (sel.kind === 'field') { const f = p.fields.find(q => q.id === sel.id); if (f) get().setField(f.id, { x: r2(f.x + dx), y: r2(f.y + dy) }); }
      else touch({ ...p, obstacles: p.obstacles.map(o => (o.id === sel.id ? mv(o) : o)) });
    },
    rotateSel: d => {
      const { sel, project: p } = get(); if (!sel) return;
      if (sel.kind === 'vol') {
        const v = p.volumes.find(x => x.id === sel.id); if (!v) return;
        // gira en sentido horario alrededor de su centro, junto con lo que está sobre su techo
        const t = d * Math.PI / 180, c = Math.cos(t), s = Math.sin(t), r = ridesGroup(p, v.id);
        const rot = <T extends { x: number; y: number }>(o: T): T => {
          const ex = o.x - v.x, ny = o.y - v.y;
          return { ...o, x: r2(v.x + ex * c + ny * s), y: r2(v.y - ex * s + ny * c) };
        };
        touch(editado({
          ...p, volumes: p.volumes.map(x => (r.vol(x) ? { ...rot(x), rot: norm360(x.rot + d) } : x)),
          fields: p.fields.map(f => (r.field(f) ? { ...rot(f), azim: f.montaje === 'inclinada' ? norm180(f.azim + d) : f.azim } : f)),
          obstacles: p.obstacles.map(o => (r.obs(o) ? { ...rot(o), rot: norm360(o.rot + d) } : o)),
        }, [`${v.id}.rot`]));
      } else if (sel.kind === 'field') { const f = p.fields.find(q => q.id === sel.id); if (f) get().setField(f.id, { azim: norm180(f.azim + d) }); }
      else touch({ ...p, obstacles: p.obstacles.map(o => (o.id === sel.id ? { ...o, rot: norm360(o.rot + d) } : o)) });
    },
    set: s => set(s as Partial<State>),
  };
});

const biggest = (vs: Volume[]) => vs.reduce<Volume | undefined>((a, b) => (!a || b.ancho * b.fondo > a.ancho * a.fondo ? b : a), undefined);
/** Destino efectivo del próximo campo: el volumen elegido, 'suelo', o el techo más grande si no se eligió nada. */
export function panelTargetOf(vs: Volume[], t: string): string {
  if (t === 'suelo') return 'suelo';
  return (vs.find(v => v.id === t) ?? biggest(vs))?.id ?? 'suelo';
}
/** Posición y montaje de un campo sobre un volumen: centrado en el faldón que mira al ecuador. */
const clean = ({ fits: _f, ...rest }: Partial<Field> & { fits?: boolean }) => rest; // eslint-disable-line @typescript-eslint/no-unused-vars
function spotFor(v: Volume, lat: number, m: ModuleSpec, orient?: 'V' | 'H', max = { filas: 10, mods: 30 }, cara?: number): Partial<Field> & { fits?: boolean } {
  // sin orientación pedida, se prueba vertical y horizontal y se queda con la que entra más módulos
  if (!orient) {
    const V = spotFor(v, lat, m, 'V', max, cara), H = spotFor(v, lat, m, 'H', max, cara);
    const n = (x: Partial<Field> & { fits?: boolean }) => (x.fits ? (x.filas ?? 0) * (x.mods ?? 0) : 0);
    const best = n(H) > n(V) ? H : V;
    return best;
  }
  if (v.malla) {
    const c = campoModelo(v, lat, (orient === 'V' ? m.ancho : m.largo) + m.gap, (orient === 'V' ? m.largo : m.ancho) + 0.05, max, cara), q = roofSpot(v, lat), az = c?.azim ?? q.azim;
    return { x: r2(c?.x ?? q.x), y: r2(c?.y ?? q.y), montaje: 'coplanar', azim: az > 180 ? r2(az - 360) : az, altura: 0.12, mods: c?.mods ?? 1, filas: c?.filas ?? 1, orient, fits: !!c };
  }
  const s = roofSpot(v, lat), D = Math.PI / 180;
  const mw = (orient === 'V' ? m.ancho : m.largo) + m.gap, ml = orient === 'V' ? m.largo : m.ancho;
  const fit = (len: number, size: number, max: number) => Math.max(1, Math.min(max, Math.floor(len / size)));
  if (s.plano) {
    // techo plano: estructura a 15° con distancia entre filas sin sombra a 25° de altura solar
    const pitch = r2(ml * Math.cos(15 * D) + (ml * Math.sin(15 * D)) / Math.tan(25 * D));
    const filas = fit(v.fondo - 0.6 - ml * Math.cos(15 * D) + pitch, pitch, max.filas), mods = fit(v.ancho - 0.6, mw, max.mods);
    const fits = v.fondo - 0.6 >= ml * Math.cos(15 * D) && v.ancho - 0.6 >= mw;
    return { x: s.x, y: s.y, montaje: 'inclinada', tilt: 15, rango: '10-15', azim: s.azim > 180 ? s.azim - 360 : s.azim, altura: 0.3, pitch, filas, mods, orient, fits };
  }
  // faldón: largo a lo largo de la cumbrera y largo en pendiente, con margen al borde
  const lateral = Math.abs(((s.azim - v.rot + 540) % 360) - 180) % 180 > 45;
  const al = v.alero, cosP = Math.cos(v.pendiente * D), margin = 0.2;
  const along = (lateral ? v.fondo : v.ancho) * (v.techo === 'cuatro_aguas' ? 0.7 : 1) + 2 * al;
  const slope = ((v.techo === 'una_agua' ? (lateral ? v.ancho : v.fondo) : (lateral ? v.ancho : v.fondo) / 2) + al) / cosP;
  const filas = fit(slope - 2 * margin + 0.05, ml + 0.05, max.filas), mods = fit(along - 0.6, mw, max.mods);
  const fits = slope - 2 * margin >= ml && along - 0.6 >= mw;
  // el campo parte un poco sobre el alero y sube por el faldón: su centro queda a esa distancia + media profundidad
  const depth = ((filas - 1) * (ml + 0.05) + ml) * cosP;
  const az = s.azim * D, n = [Math.sin(az), Math.cos(az)]; // dirección "hacia abajo" del faldón en planta (E, N)
  const toEave = (lateral ? v.ancho : v.fondo) / 2 + al; // del centro del volumen al borde del alero
  const back = toEave - margin * cosP - depth / 2;
  return {
    x: r2(v.x + n[0] * back), y: r2(v.y + n[1] * back), montaje: 'coplanar', azim: s.azim > 180 ? s.azim - 360 : s.azim, altura: 0.12,
    mods, filas, orient, fits,
  };
}

// la preferencia de mostrar la trayectoria del sol se recuerda entre sesiones
useStore.subscribe((s, prev) => { if (s.showSunPath !== prev.showSunPath) try { localStorage.setItem('nikola-sombras-sol', s.showSunPath ? '1' : '0'); } catch { /* */ } });

/**
 * Al partir, el proyecto de localStorage pasa a la lista si no está en ella o si es más nuevo (la pestaña se cerró antes de
 * que la lista terminara de guardar). Así entra también el proyecto guardado antes de que existiera la lista.
 */
let inicio: Promise<void> | undefined;
export const guardadoInicial = () => (inicio ??= (async () => {
  const p = useStore.getState().project; if (sinNada(p)) return;
  let t = 0; try { t = Number(localStorage.getItem(KEY_FECHA)) || 0; } catch { /* */ }
  const f = (await listarProyectos())?.find(x => x.id === p.id);
  if (!f || f.editado < t) await guardarEnLista(p, t || Date.now());
  // un proyecto antiguo no traía id: se deja escrito para que la próxima vez sea el mismo
  try { localStorage.setItem(KEY, JSON.stringify(p)); if (!t) localStorage.setItem(KEY_FECHA, String(Date.now())); } catch { /* */ }
})());

export type Vista = 'inicio' | 'proyecto' | 'estimar' | 'sombras';
/** Navegar a un paso: al entrar a Paneles se selecciona el primer campo si no hay uno elegido. */
export function goStep(t: Tab) {
  const st = useStore.getState(), p = st.project;
  const patch: Partial<State> = { tab: t, vista: 'sombras' };
  if (t === 'paneles' && st.sel?.kind !== 'field' && p.fields[0]) patch.sel = { kind: 'field', id: p.fields[0].id };
  if (t === 'objetos' && st.sel?.kind !== 'obs') patch.sel = p.obstacles[0] ? { kind: 'obs', id: p.obstacles[0].id } : null;
  if (t === 'casa' && st.sel?.kind !== 'vol') patch.sel = p.volumes[0] ? { kind: 'vol', id: p.volumes[0].id } : null;
  if (t === 'sitio' || t === 'simular' || t === 'electrico') patch.sel = null;
  st.set(patch);
}
