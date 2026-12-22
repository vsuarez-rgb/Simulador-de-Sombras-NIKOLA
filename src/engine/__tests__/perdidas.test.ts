// Pérdidas físicas fuera de la sombra: IAM, temperatura por montaje, inversor y recorte, pérdidas del sistema, horizonte
// lejano, y el control contra PVGIS PVcalc.
import { describe, expect, it } from 'vitest';
import { elecSetup } from '../../sim/useSim';
import { stepThermal } from '../electrical';
import { computeStep, difusaMes, diffuseShading, horizonEl, iamAshrae, iamDiffuse, sunVector, type Horizonte } from '../engine';
import { buildLayout, defaultProject, exampleProject, PERDIDAS_DEFAULT, ucDefault, uid, type Field, type Project } from '../project';
import { cadenaAC, cadenaCompleta, prMensual, simulateYearClear, simulateYearWeather } from '../sim';
import { parseWeather } from '../weather';
import tmy from './fixtures/pvgis-tmy-era5-providencia.json';
import hzPvgis from './fixtures/pvgis-horizonte-providencia.json';

const D2R = Math.PI / 180;
/** Perfil de PVGIS (A: 0 = sur, −90 = este) con azimut 0 = norte, horario: az = A + 180 (lo mismo que hace /api/horizon). */
const HORIZONTE: Horizonte = { az: hzPvgis.horizon_profile.map(x => x.A + 180), el: hzPvgis.horizon_profile.map(x => x.H_hor) };

describe('IAM (ASHRAE, b0 = 0,05)', () => {
  it('IAM(0°) = 1 e IAM(60°) = 0,95', () => {
    expect(iamAshrae(Math.cos(0))).toBe(1);
    expect(iamAshrae(Math.cos(60 * D2R))).toBeCloseTo(0.95, 12);
  });
  it('se recorta a [0, 1]: cero en incidencia rasante o por detrás', () => {
    expect(iamAshrae(Math.cos(89 * D2R))).toBe(0); expect(iamAshrae(-0.5)).toBe(0); expect(iamAshrae(Math.cos(30 * D2R))).toBeLessThan(1);
  });
  it('difusa: factor integrado sobre el hemisferio, entre 0,9 y 1 para el cielo; el suelo visto de un plano poco inclinado, mucho menos', () => {
    for (const t of [0, 15, 30, 60]) { const k = iamDiffuse(t); expect(k.sky).toBeGreaterThan(0.9); expect(k.sky).toBeLessThan(1); }
    expect(iamDiffuse(15).gnd).toBeLessThan(iamDiffuse(60).gnd);
  });
  it('Gref incluye el IAM: la pérdida por sombra no absorbe la de reflexión', () => {
    const p = exampleProject(), { lay } = buildLayout(p), fd = lay.modules.map(() => 0), irr = { dni: 800, ghi: 700, dhi: 120 };
    const sv = sunVector(30, 60), con = computeStep(lay, sv, irr, fd, { doy: 172, el: 30 }), sin = computeStep(lay, sv, irr, fd, { doy: 172, el: 30, iam: false });
    expect(con[0].Gref).toBeLessThan(sin[0].Gref);
    expect(con[0].G0).toBeCloseTo(sin[0].Gref, 9); // G0 es la irradiancia sin IAM
    expect(con[0].Gtot).toBe(con[0].Gref);
  });
});

describe('temperatura por montaje (PVsyst)', () => {
  const f = (montaje: Field['montaje'], vol?: string) => ({ montaje, vol });
  it('Uc por defecto: 15 pegado, 20 con estructura en un techo, 29 con estructura en el suelo', () => {
    expect(ucDefault(f('coplanar', 'casa'))).toBe(15); expect(ucDefault(f('inclinada', 'casa'))).toBe(20); expect(ucDefault(f('inclinada'))).toBe(29);
  });
  it('con más Uc la celda queda más fría; cada módulo usa su propia irradiancia', () => {
    const p = exampleProject(), { lay } = buildLayout(p), { es } = elecSetup(p, lay);
    const res = computeStep(lay, sunVector(60, 0), { dni: 900, ghi: 1000, dhi: 100 }, lay.modules.map(() => 0), { doy: 15, el: 60 });
    const pegado = stepThermal({ ...es, uc: es.uc!.map(() => 15) }, 25, res), suelo = stepThermal({ ...es, uc: es.uc!.map(() => 29) }, 25, res);
    expect(pegado.tc).toBeGreaterThan(suelo.tc); expect(pegado.tf).toBeLessThan(suelo.tf);
    // Tc = Ta + 0,9·G·(1 − η)/Uc con la irradiancia que recibe el módulo
    const g = res[0].Gbc * (1 - res[0].geom) + res[0].Gdu;
    expect(stepThermal({ ...es, uc: es.uc!.map(() => 29) }, 25, [res[0]]).tc).toBeCloseTo(25 + (0.9 * g * (1 - es.etaMod!)) / 29, 9);
  });
});

describe('inversor y pérdidas del sistema (cadenaAC)', () => {
  const sis = { invEta: 0.975, invPmax: 5000, mismatch: 0, lid: 0, disponibilidad: 0, cablesDc: 0, cablesAc: 0, pstc: 7020 };
  it('recorte: con P_DC · η sobre la potencia AC máxima, sale exactamente la potencia AC máxima', () => {
    const r = cadenaAC(6500, sis);
    expect(r.inv).toBeCloseTo(6500 * 0.975, 9); expect(r.clip).toBe(5000); expect(r.ac).toBe(5000);
    expect(cadenaAC(6500, { ...sis, cablesDc: 0.015, mismatch: 0.015, lid: 0.01 }).clip).toBe(5000);
  });
  it('bajo la potencia máxima no recorta: P_AC = P_DC · η', () => {
    const r = cadenaAC(3000, sis); expect(r.clip).toBeCloseTo(3000 * 0.975, 9); expect(r.ac).toBe(r.clip);
  });
  it('cables: el % indicado a potencia STC, y la pérdida escala con (P / P_STC)²', () => {
    const s = { ...sis, invEta: 1, invPmax: Infinity, cablesDc: 0.015 };
    expect(1 - cadenaAC(7020, s).cdc / 7020).toBeCloseTo(0.015, 12);
    const perdida = (p: number) => p - cadenaAC(p, s).cdc;
    expect(perdida(3510) / perdida(7020)).toBeCloseTo(0.25, 12);
  });
  it('mismatch, LID y disponibilidad son fracciones constantes de la potencia', () => {
    const r = cadenaAC(4000, { ...sis, mismatch: 0.015, lid: 0.01, disponibilidad: 0.01 });
    expect(r.mm).toBeCloseTo(4000 * 0.985, 9); expect(r.lid).toBeCloseTo(4000 * 0.985 * 0.99, 9); expect(r.ac).toBeCloseTo(r.cac * 0.99, 9);
  });
});

describe('cadena completa en un año simulado', () => {
  const p = exampleProject(), { lay } = buildLayout(p), fdiff = diffuseShading(lay), { es } = elecSetup(p, lay);
  const sp = { lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, albedo: p.site.albedo, sub: 1, soil: PERDIDAS_DEFAULT.suciedad };
  const r = simulateYearClear(lay, fdiff, sp, es, 2026), c = cadenaCompleta(r.elec!);
  it('la suma de las pérdidas de cada fila es E_ref − E_AC (< 0,1 %)', () => {
    let ant = c.ini, suma = 0;
    for (const f of c.filas) { suma += ant - f.kwh; ant = f.kwh; }
    expect(Math.abs(suma - (c.ini - c.fin)) / (c.ini - c.fin)).toBeLessThan(0.001);
    expect(c.fin).toBeCloseTo(r.elec!.sis.ac, 9); expect(c.fin).toBeCloseTo(r.months.reduce((a, m) => a + m.ac, 0), 6);
  });
  it('cada pérdida es positiva (salvo la temperatura, que en frío puede ser ganancia)', () => {
    let ant = c.ini;
    for (const f of c.filas) { if (f.k !== 'temp') expect(ant - f.kwh).toBeGreaterThanOrEqual(-1e-9); ant = f.kwh; }
  });
  it('las 4 filas de sombra son las de la cadena de sombra, sin cambios', () => {
    const e = r.elec!, k = (x: string) => c.filas.find(f => f.k === x)!.kwh;
    expect([k('irr'), k('mod'), k('str'), k('win')]).toEqual([e.irr, e.modMpp, e.free, e.actual]);
    expect(k('temp')).toBe(e.ref);
  });
  it('la suciedad del 3 % quita ≈ 3 % de la energía; el IAM, unos pocos %', () => {
    const k = (x: string) => c.filas.find(f => f.k === x)!.kwh, iam = 1 - k('iam') / c.ini, soil = 1 - k('soil') / k('iam');
    expect(soil).toBeGreaterThan(0.025); expect(soil).toBeLessThan(0.035);
    expect(iam).toBeGreaterThan(0.01); expect(iam).toBeLessThan(0.06);
  });
});

describe('horizonte lejano', () => {
  it('interpola el perfil y es periódico en el norte', () => {
    const h: Horizonte = { az: [0, 90, 180, 270], el: [2, 10, 4, 6] };
    expect(horizonEl(h, 45)).toBeCloseTo(6, 12); expect(horizonEl(h, 315)).toBeCloseTo(4, 12); expect(horizonEl(h, 360)).toBeCloseTo(2, 12);
  });
  it('PVGIS: el cerro San Cristóbal al oeste de Providencia queda más alto que la cordillera vista al este', () => {
    expect(horizonEl(HORIZONTE, 270)).toBeGreaterThan(horizonEl(HORIZONTE, 90));
  });
  it('con el sol bajo el horizonte no hay directa ni circunsolar, y G0nh conserva la de sin horizonte', () => {
    const p = exampleProject(), { lay } = buildLayout(p), fd = lay.modules.map(() => 0), sv = sunVector(8, 280), irr = { dni: 500, ghi: 150, dhi: 80 };
    const tras = computeStep(lay, sv, irr, fd, { doy: 172, el: 8, horizon: { az: [0, 180], el: [20, 20] } })[0];
    const libre = computeStep(lay, sv, irr, fd, { doy: 172, el: 8 })[0];
    expect(tras.Gb).toBe(0); expect(tras.Gb0).toBe(0); expect(tras.Gbc).toBe(0); expect(tras.G0nh).toBeCloseTo(libre.G0, 9);
  });
  it('el cielo bajo el horizonte se suma a la difusa bloqueada', () => {
    const { lay } = buildLayout(exampleProject());
    const sin = diffuseShading(lay), con = diffuseShading(lay, HORIZONTE);
    sin.forEach((_, i) => expect(difusaMes(con, i, 1)).toBeGreaterThan(difusaMes(sin, i, 1)));
  });
});

/**
 * Control contra PVGIS PVcalc v5.3 (ERA5, 16-dic-2026): 12 176 kWh/año, irradiación en el plano 2249 kWh/m², pérdida por
 * ángulo de incidencia 2,4 %, temperatura y baja irradiancia 8,29 %, sistema 14 %.
 * Este simulador no busca estimar la producción como PVGIS, sino la sombra y su efecto en la generación con las pérdidas
 * por string; por eso se controla lo comparable componente a componente, y el total solo se informa. Diferencia conocida
 * (22-dic-2026): el total da ≈ +1,1 % (era +5,8 % con la directa de PVGIS a deshora): ≈ 4 puntos más por temperatura y
 * baja irradiancia (PVGIS usa un c-Si genérico, aquí el γ = −0,29 %/°C de la ficha Jinko y la curva I-V ajustada) y
 * ≈ 2,5 % menos de irradiación en el plano.
 */
describe('control contra PVGIS PVcalc', () => {
  /** TMY de PVGIS de la fixture, por el mismo camino que la app (JSON con «hours» → parseWeather). */
  function clima() {
    const hours = tmy.ghi.map((_, i) => ({ m: +tmy.mdh[i].slice(0, 2), d: +tmy.mdh[i].slice(2, 4), h: +tmy.mdh[i].slice(4, 6) + tmy.min / 60, ghi: tmy.ghi[i], dni: tmy.dni[i], dhi: tmy.dhi[i], ta: tmy.ta[i] }));
    return parseWeather(JSON.stringify({ hours }), 'PVGIS', { lat: tmy.lat, lon: tmy.lon, tz: -3 });
  }
  it('12 × Jinko 585 a 45° NE y 15°, sin obstáculos, pérdidas como PVGIS (14 % + IAM): irradiación en el plano e IAM como PVGIS', () => {
    const p0 = defaultProject();
    // estructura elevada en el suelo (Uc 29, como el montaje libre de PVGIS), una fila: sin sombra entre filas
    const p: Project = {
      ...p0, site: { ...p0.site, lat: tmy.lat, lon: tmy.lon, horizonte: { ...HORIZONTE, fuente: 'PVGIS', lat: tmy.lat, lon: tmy.lon } },
      fields: [{ id: uid(), nombre: 'Control', x: 0, y: 0, montaje: 'inclinada', rango: '10-15', tilt: 15, azim: 45, filas: 1, mods: 12, enAlto: 1, orient: 'V', pitch: 5, altura: 0.5 }],
      // pérdidas equivalentes a PVGIS: sus 14 % de sistema como una sola fracción constante; sin recorte, inversor dentro de esos 14 %
      elec: { ...p0.elec, modsPorString: 6, nMppt: 2, invKw: 0, invEta: 1,
        perdidas: { ...PERDIDAS_DEFAULT, suciedad: Array(12).fill(0), mismatch: 0.14, lid: 0, degAnual: 0, cablesDc: 0, cablesAc: 0, disponibilidad: 0 } },
    };
    const { lay } = buildLayout(p), { es, rs } = elecSetup(p, lay);
    expect(lay.modules.length).toBe(12); expect(rs.strings.map(s => s.mods.length)).toEqual([6, 6]);
    const sp = { lat: p.site.lat, lon: p.site.lon, tz: -3, albedo: 0.2, sub: 1, soil: p.elec.perdidas.suciedad, horizon: p.site.horizonte };
    const r = simulateYearWeather(lay, diffuseShading(lay, p.site.horizonte), sp, es, clima());
    const e = r.elec!, s = e.sis, anual = s.ac;
    // irradiación anual en el plano (sin sombra ni IAM, con horizonte), promedio de los módulos
    const H = r.irr.reduce((a, m) => a + m.ref.reduce((x, y) => x + y, 0), 0) / r.irr.length, iam = 1 - s.iam / s.nom;
    // el total y las demás partes quedan en la salida del test para seguirlos entre versiones (no se exigen)
    console.log(`control PVGIS: ${anual.toFixed(0)} kWh/año (PVGIS 12 176; ${(100 * (anual / 12176 - 1)).toFixed(2)} %) · H plano ${H.toFixed(0)} kWh/m² (PVGIS 2249) · IAM ${(100 * iam).toFixed(2)} % (PVGIS 2,4) · temperatura y baja irradiancia ${(100 * (1 - (e.ref / s.c25) * (s.nom / (H * 7.02)))).toFixed(2)} % (PVGIS 8,29) · PR ${(100 * prMensual(r, rs.strings.flatMap(x => x.mods), 0.585).anual).toFixed(1)} %`);
    expect(Math.abs(H / 2249.44 - 1)).toBeLessThan(0.03);
    expect(Math.abs(iam - 0.024)).toBeLessThan(0.005);
    // los 14 % de sistema se aplican tal cual
    expect(1 - s.ac / e.actual).toBeCloseTo(0.14, 9);
  }, 300_000);
});
