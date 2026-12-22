// SOLO DESARROLLO: informe de prueba con los números de Solargis del ON 536, para revisar la maqueta del PDF.
// Cada informe Solargis simula los 7,02 kWp en una sola orientación: se dibuja uno a la vez, nunca la suma.
import { cuotas } from '../buildReportData';
import { DIAS, dms, num } from '../fmt';
import { calc, entrada, noModelado, supuesto, type Fila, type ReportData, type Serie } from '../types';
import fx from './on536-solargis.json';

export type InformeSolargis = keyof typeof fx.informes;

export function datosPrueba(id: InformeSolargis, fecha: Date, version: string, commit: string): ReportData {
  const c = fx.comun, s = fx.informes[id], NO = noModelado('no viene en los datos transcritos de Solargis'), NS = noModelado('Solargis no la calcula');
  const dia = (x: Serie): Serie => ({ mes: x.mes.map((v, i) => v / DIAS[i]), anual: x.anual / 365 });
  const por = (x: Serie, k: number): Serie => ({ mes: x.mes.map(v => v * k), anual: x.anual * k });
  const F = (etiqueta: string, v: string, sup = false): Fila => ({ etiqueta, dato: sup ? supuesto(v) : entrada(v) });
  return {
    marcaAgua: 'DATOS DE PRUEBA – SOLARGIS ON 536', numero: `PRUEBA-${id}`, fecha, version, commit, proyecto: `${c.on} · Solargis ${s.numero}`,
    avisos: [`Datos de prueba para revisar la maqueta. Los números son de Solargis (${s.numero}), no del simulador Nikola.`],
    decision: null,
    site: { nombre: c.sitio, lat: c.lat, lon: c.lon, tz: -3, albedo: 0.2 }, anio: 2026,
    emplazamiento: [
      F('Sitio', c.sitio), F('Latitud', `${num(c.lat, 4)}° · ${dms(c.lat, 'N', 'S')}`), F('Longitud', `${num(c.lon, 4)}° · ${dms(c.lon, 'E', 'O')}`), F('Elevación', `${c.elevacion_m} m`),
      { etiqueta: 'Pendiente del terreno', dato: NO }, { etiqueta: 'Orientación del terreno', dato: NO },
    ],
    sistema: [
      F('Potencia instalada', `${num(c.kWp, 2)} kWp`), F('Tecnología', c.tecnologia), F('Estructura', c.estructura), F('Eficiencia del inversor', `${num(c.inversor_pct, 1)} % (Euro)`, true),
      F('Pérdidas DC / AC', `${num(c.perdidas_dc_pct, 1)} % / ${num(c.perdidas_ac_pct, 1)} %`, true), F('Disponibilidad', `${c.disponibilidad_pct} %`, true),
    ],
    agrupado: 'campo', campos: [],
    kpis: [
      { etiqueta: 'Producción anual', dato: calc(s.produccion_MWh * 1000), unidad: 'kWh/año', dec: 0, nota: 'Solargis' },
      { etiqueta: 'Producción específica', dato: calc(s.Esm.anual), unidad: 'kWh/kWp', dec: 0, nota: 'Solargis' },
      { etiqueta: 'Rendimiento (PR)', dato: calc(s.PR.anual), unidad: '%', dec: 1, nota: 'Solargis' },
      { etiqueta: 'Sombra topográfica', dato: calc(s.Shloss.anual), unidad: '%', dec: 1, nota: 'no es sombra cercana' },
      { etiqueta: 'Pérdida eléctrica por mismatch', dato: NS, unidad: '%', dec: 1, nota: '' },
      { etiqueta: 'Pérdida total por sombra', dato: NS, unidad: '%', dec: 1, nota: '' },
      { etiqueta: 'Irradiación anual en el plano', dato: calc(s.Gim.anual), unidad: 'kWh/m²', dec: 0, nota: 'Solargis' },
      { etiqueta: 'Temperatura media', dato: entrada(c.T24.anual), unidad: '°C', dec: 1, nota: '24 h' },
    ],
    planta: null, notaHorizonte: '', horizontes: [{ campo: `Azimut ${s.azimut}°, inclinación ${s.inclinacion}°`, modulo: '', mask: null }],
    clima: {
      fuente: c.fuente, periodo: 'no transcrito', Ghm: entrada(c.Ghm), Ghd: entrada(dia(c.Ghm)),
      Dhd: entrada({ mes: c.Dhd.mes, anual: c.Dhd.mes.reduce((a, x, i) => a + x * DIAS[i], 0) / 365 }), T24: entrada(c.T24),
    },
    inclinado: [{ campo: 'Orientación única', tilt: s.inclinacion, azim: s.azimut, Gim: calc(s.Gim), Gid: calc(dia(s.Gim)), Did: NO, Rid: NO, Shloss: calc(por(s.Shloss, 0.01)) }],
    produccion: { Esm: calc(s.Esm), Esd: calc(dia(s.Esm)), Etm: calc(por(s.Esm, c.kWp)), Eshare: calc({ mes: cuotas(s.Esm.mes), anual: 1 }), PR: calc(por(s.PR, 0.01)) },
    arbol: s.arbol.map((p, i) => {
      const ant = i ? s.arbol[i - 1].energia : p.energia, v = { energia: p.energia, perdida: ant - p.energia, pct: (p.perdida ?? 0) / 100, acum: p.energia / s.arbol[0].energia };
      return { nombre: p.nombre, dato: i > 3 ? supuesto(v, 'Parámetro ingresado en Solargis') : calc(v) };
    }),
    modulos: null, perdidaModulo: null, strings: null, avisosElec: [], perdidaMensual: null, comparacion: null,
    metodos: ['Datos transcritos de Solargis pvPlanner. Este documento solo prueba la maqueta del informe.'],
    supuestos: ['Ver el informe Solargis original.'],
    limitaciones: ['Solargis no modela sombra cercana ni pérdida eléctrica por panel.'],
  };
}
