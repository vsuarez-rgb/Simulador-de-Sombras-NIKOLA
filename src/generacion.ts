// Paso de la simulación de generación a la de sombras: el proyecto recibe lo que comparten las dos.
import { CIUDADES } from './ciudades';
import { PANEL_DEFAULT, panelById, panelSpec } from './engine/catalog';
import type { Project, Weather } from './engine/project';
import { PERDIDAS_RAPIDA, type Generacion } from './engine/rapida';
import { goStep, useStore } from './store';

/** Archivo de clima elegido en la simulación de generación (el proyecto lo recibe al pasar a sombras). */
export const archivoGen: { id?: string; w: Weather | null } = { w: null };

/** Con 1 kWp la producción es directamente el rendimiento (kWh/kWp), como en los informes de Solargis. */
export function generacionInicial(p: Project): Generacion {
  const s = p.site, P = PERDIDAS_RAPIDA;
  return { v: 1, origen: 'pvgis', out: null, f: { coord: `${s.lat}, ${s.lon}`, kwp: 1, panel: PANEL_DEFAULT, montaje: 'techoInclinada', az: 0, tilt: 20, optima: false, dc: 100 * P.perdDc, inv: 100 * P.etaInv, ac: 100 * P.perdAc, disp: 100 * P.disponibilidad } };
}

function pasar() {
  const st = useStore.getState(), p = st.project, g = p.generacion, o = g?.out; if (!g || !o) return;
  const { lat, lon } = o.e, s = p.site, otro = Math.abs(s.lat - lat) > 5e-4 || Math.abs(s.lon - lon) > 5e-4;
  if (otro) st.setSite({ nombre: CIUDADES.find(c => c[1] === lat && c[2] === lon)?.[0] ?? '', lat, lon, horizonte: o.horizonte });
  else if (o.horizonte && !s.horizonte) st.setSite({ horizonte: o.horizonte });
  // el panel solo se cambia mientras no haya campos: después movería los módulos ya puestos
  if (!p.fields.length) st.setModulo(panelSpec(panelById(o.f.panel)!, p.modulo.gap));
  if (g.origen === 'archivo' && archivoGen.id === p.id && archivoGen.w) st.setClimaData(archivoGen.w);
  st.setGeneracion({ ...g, pasado: true });
}
/** Abre la simulación de sombras. Un proyecto sin nada dibujado parte con los datos de la generación (una sola vez). */
export function irASombras() {
  const { project: p, tab } = useStore.getState(), vacio = !p.volumes.length && !p.fields.length;
  if (vacio && p.generacion?.out && !p.generacion.pasado) pasar();
  goStep(vacio ? 'casa' : tab);
}
/** Botón «Continuar» de la generación: pasa los datos aunque el proyecto ya tenga algo dibujado. */
export function continuarASombras() {
  const p = useStore.getState().project, o = p.generacion?.out; if (!o) return;
  const otro = Math.abs(p.site.lat - o.e.lat) > 5e-4 || Math.abs(p.site.lon - o.e.lon) > 5e-4;
  if (otro && p.fields.length && !confirm('El proyecto ya tiene paneles en otra ubicación. ¿Cambiarla por la de esta simulación?')) return;
  pasar(); goStep(p.volumes.length || p.fields.length ? useStore.getState().tab : 'casa');
}
