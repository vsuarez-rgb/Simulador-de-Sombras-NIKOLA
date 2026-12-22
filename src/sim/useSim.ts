import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { clearSky, computeStep, dayOfYear, diffuseShading, sunPosition, sunVector, type Difusa, type Layout, type ModStep } from '../engine/engine';
import { buildLayout, lidTotal, optimizerOf, resolveStrings, ucOf, type FieldInfo, type Project, type ResolvedStrings } from '../engine/project';
import { applyModuleLoss, fitCell, type ElecSetup, type SisSetup } from '../engine/electrical';
import { useStore } from '../store';

export interface SimCtx {
  lay: Layout; fieldInfo: FieldInfo[]; fdiff: Difusa;
  sun: { el: number; az: number; vec: [number, number, number]; dni: number; ghi: number };
  instant: ModStep[] | null;
  rs: ResolvedStrings; es: ElecSetup;
}
export const SimContext = createContext<SimCtx | null>(null);
export const useSim = () => useContext(SimContext)!;

export function parseFecha(f: string) { const [y, m, d] = f.split('-').map(Number); return { y, m, d }; }

export function useSimState(): SimCtx {
  const project = useStore(s => s.project), fecha = useStore(s => s.fecha), hora = useStore(s => s.hora), sub = useStore(s => s.sub);
  const { lay, fieldInfo } = useMemo(() => buildLayout(project), [project]);
  // El factor de difusa es caro: se recalcula con un pequeño retardo tras cada cambio
  const horizonte = project.site.horizonte ?? null;
  const [fdiff, setFdiff] = useState<Difusa>(() => diffuseShading(lay, horizonte));
  useEffect(() => {
    if (fdiff.length !== lay.modules.length) setFdiff(lay.modules.map(() => 0));
    const t = setTimeout(() => setFdiff(diffuseShading(lay, horizonte)), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lay, horizonte]);
  const sun = useMemo(() => {
    const { y, m, d } = parseFecha(fecha), s = project.site;
    const pos = sunPosition(s.lat, s.lon, s.tz, y, m, d, hora), irr = clearSky(pos.el);
    return { el: pos.el, az: pos.az, vec: sunVector(pos.el, pos.az), dni: irr.dni, ghi: irr.ghi, irr };
  }, [fecha, hora, project.site]);
  const instant = useMemo(() => {
    if (sun.el <= 0 || fdiff.length !== lay.modules.length) return null;
    const { y, m, d } = parseFecha(fecha);
    const res = computeStep(lay, sun.vec, sun.irr, fdiff, { albedo: project.site.albedo, sub, doy: dayOfYear(y, m, d), el: sun.el, soil: project.elec.perdidas.suciedad[m - 1], horizon: horizonte, mes: m });
    return applyModuleLoss(lay, res, fitCell(project.modulo));
  }, [lay, fdiff, sun, sub, project.site.albedo, project.modulo, project.elec.perdidas, horizonte, fecha]);
  const { rs, es } = useMemo(() => elecSetup(project, lay), [project, lay]);
  return { lay, fieldInfo, fdiff, sun, instant, rs, es };
}

/** Inversor y pérdidas después del MPPT; pstc = potencia STC de los módulos en strings (W). */
export function sisSetup(p: Project, pstc: number): SisSetup {
  const e = p.elec, q = e.perdidas;
  return { invEta: e.invEta, invPmax: e.invKw > 0 ? e.invKw * 1000 : Infinity, mismatch: q.mismatch, lid: lidTotal(q), disponibilidad: q.disponibilidad, cablesDc: q.cablesDc, cablesAc: q.cablesAc, pstc };
}
export function elecSetup(p: Project, lay: Layout): { rs: ResolvedStrings; es: ElecSetup } {
  const rs = resolveStrings(p, lay), e = p.elec, o = optimizerOf(e), m = p.modulo;
  return {
    rs,
    es: { cell: fitCell(m), strings: rs.strings, optimized: rs.optimized, mpptMin: e.mpptMin, mpptMax: e.mpptMax, optEff: e.optEff, gammaP: m.gammaP, noct: m.noct, betaVoc: m.betaVoc,
      mpptGlobal: e.mpptGlobal, optPmax: o.pnom * (1 + o.tolP),
      // temperatura de celda (PVsyst): Uc del campo de cada módulo y eficiencia del módulo
      uc: lay.modules.map(md => ucOf(p.fields[md.field] ?? { montaje: 'inclinada' })), etaMod: m.pmax / Math.max(0.01, m.largo * m.ancho * 1000),
      sis: sisSetup(p, rs.strings.reduce((n, s) => n + s.mods.length, 0) * m.pmax) },
  };
}
