// Informe PDF de la simulación rápida: los mismos datos que traía el informe pvPlanner de Solargis, en dos páginas.
import { jsPDF } from 'jspdf';
import autoTable, { type CellDef, type RowInput } from 'jspdf-autotable';
import 'svg2pdf.js';
import type { EntradaRapida, EtapaRapida, ResultadoRapido } from '../engine/rapida';
import { inclinacionSvg } from './charts/inclinacion';
import { produccionSvg } from './charts/mensual';
import { C } from './charts/svg';
import { DIAS, dms, isoDia, MESES, num, pct, rumbo } from './fmt';
import { LOGO_AZUL } from './logo';
import { cargarFuentes } from './renderPdf';

export interface DatosRapida { nombre: string; montaje: string; panel: string; e: EntradaRapida; r: ResultadoRapido; clima: string; horizonte: boolean; fecha: Date; version: string; commit: string }
export const NOMBRE_ETAPA: Record<EtapaRapida, string> = {
  horizonte: 'Horizonte lejano (cerros)', reflexion: 'Reflexión en el vidrio', modulo: 'Conversión en los módulos (temperatura y luz baja)', dc: 'Otras pérdidas DC (suciedad, mismatch, cables)',
  inversor: 'Inversor', ac: 'Cables y transformador AC', disponibilidad: 'Disponibilidad',
};
/** Lo que el resultado no considera. */
export const LIMITES = 'No incluye sombras cercanas (casa, árboles, vecinos, otras filas), recorte por potencia del inversor, ganancia bifacial ni degradación.';
const W = 595.28, H = 841.89, MX = 42.64, CW = 510;

export async function rapidaPdf(d: DatosRapida): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true }), { e, r } = d, A = r.anual;
  await cargarFuentes(doc);
  doc.setProperties({ title: `Simulación de generación · ${d.nombre}`, author: 'Nikola Chile', creator: `Simulador Nikola v${d.version}` });
  let y = 74;
  const font = (fam: 'Montserrat' | 'Poppins', st: 'normal' | 'bold', size: number, color: string) => { doc.setFont(fam, st); doc.setFontSize(size); doc.setTextColor(color); };
  const dibuja = async (s: string, x: number, y0: number, w?: number) => {
    const el = new DOMParser().parseFromString(s, 'image/svg+xml').documentElement, w0 = Number(el.getAttribute('width')), h0 = Number(el.getAttribute('height')), k = (w ?? w0) / w0;
    doc.setFont('Poppins', 'normal'); await doc.svg(el, { x, y: y0, width: w0 * k, height: h0 * k }); return h0 * k;
  };
  const titulo = (t: string) => { doc.setFillColor(C.am); doc.rect(MX, y, 4, 14, 'F'); font('Montserrat', 'bold', 11, C.oscuro); doc.text(t.toUpperCase(), MX + 11, y + 11); y += 21; };
  const parrafo = (t: string, size = 7.5) => { font('Poppins', 'normal', size, C.gris); for (const l of doc.splitTextToSize(t, CW) as string[]) { doc.text(l, MX, y + size); y += size * 1.45; } y += 5; };
  const fuerte = (xs: string[]): CellDef[] => xs.map(content => ({ content, styles: { fontStyle: 'bold', fillColor: C.fondo } }));
  const tabla = (head: string[] | null, body: RowInput[], x = MX, w = CW, izq = [0], size = 7.6) => {
    autoTable(doc, {
      startY: y, ...(head ? { head: [head] } : {}), body, theme: 'plain', tableWidth: w, margin: { left: x },
      styles: { font: 'Poppins', fontSize: size, textColor: C.azul, cellPadding: { top: 2.4, bottom: 2.4, left: 5, right: 5 }, lineColor: C.linea, lineWidth: { bottom: 0.4 } },
      headStyles: { font: 'Montserrat', fontStyle: 'bold', fillColor: C.am, textColor: C.oscuro, lineWidth: 0, fontSize: size - 0.5 },
      didParseCell: c => { c.cell.styles.halign = izq.includes(c.column.index) ? 'left' : 'right'; },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  };

  font('Montserrat', 'bold', 18, C.oscuro); doc.text('Simulación de generación FV', MX, y + 14); y += 24;
  font('Montserrat', 'normal', 11, C.azul); for (const l of doc.splitTextToSize(d.nombre, CW) as string[]) { doc.text(l, MX, y + 10); y += 14; }
  y += 6;
  const kw = (CW - 24) / 4;
  ([['Producción anual', num(A.kwh), 'kWh/año', 'primer año, sin sombras'], ['Rendimiento', num(A.esp), 'kWh/kWp', `PR ${pct(A.pr)}`], ['Irradiación en el plano', num(A.gti), 'kWh/m²', `horizontal: ${num(A.ghi)} kWh/m²`],
    ['Inclinación óptima', `${r.optimo.tilt}°`, '', `mirando a ${rumbo(e.az)}`]] as const).forEach(([a, b, c, n], i) => {
    const x = MX + i * (kw + 8); doc.setFillColor(C.oscuro); doc.rect(x, y, kw, 58, 'F');
    font('Montserrat', 'normal', 7, C.am); doc.text(a, x + 8, y + 14); font('Montserrat', 'bold', 16, C.blanco); doc.text(b, x + 8, y + 34); const w = doc.getTextWidth(b);
    font('Poppins', 'normal', 7.5, C.blanco); doc.text(c, x + 11 + w, y + 34); font('Poppins', 'normal', 6.5, C.linea); doc.text(n, x + 8, y + 48);
  });
  y += 70;
  const y0 = y, m = (CW - 12) / 2, i2 = [0, 1];
  tabla(['Emplazamiento', ''], [['Latitud', dms(e.lat, 'N', 'S')], ['Longitud', dms(e.lon, 'E', 'O')], ['Temperatura media', A.ta == null ? 'Sin dato' : `${num(A.ta, 1)} °C`], ['Horizonte lejano', d.horizonte ? 'PVGIS (modelo de elevación)' : 'No se pudo cargar'], ['Radiación', d.clima]], MX, m, i2); const yA = y; y = y0;
  tabla(['Sistema', ''], [['Potencia', `${num(e.kwp, 2)} kWp`], ['Panel', d.panel], ['Montaje', d.montaje], ['Orientación', rumbo(e.az)], ['Inclinación', `${num(e.tilt, e.tilt % 1 ? 1 : 0)}°`]], MX + m + 12, m, i2); y = Math.max(y, yA);
  titulo('Producción mes a mes');
  y += (await dibuja(produccionSvg({ mes: r.esp, anual: A.esp }, { mes: r.pr, anual: A.pr }), MX, y)) + 8;
  titulo('Inclinación óptima');
  y += (await dibuja(inclinacionSvg(r.optimo.curva, e.tilt, r.optimo.tilt), MX, y)) + 6;
  parrafo(`Para paneles que miran a ${rumbo(e.az)}, la mayor irradiación anual se logra con ${r.optimo.tilt}°. Entre ${r.optimo.rango[0]}° y ${r.optimo.rango[1]}° se pierde menos de 1 %. Si se pudiera elegir también la orientación, lo mejor sería ${rumbo(r.optimo.mejorAz)} con ${r.optimo.mejorTilt}°: ${num(r.optimo.mejorGti)} kWh/m² al año, ${pct(r.optimo.mejorGti / A.gti - 1)} más que la opción elegida.`);

  doc.addPage(); y = 74;
  titulo('Clima y energía por mes');
  tabla(['Mes', 'Global horizontal\n[kWh/m²]', 'Difusa horizontal\n[kWh/m²]', 'Temp.\n[°C]', 'En el plano\n[kWh/m²]', 'Rendimiento\n[kWh/kWp]', 'Energía\n[kWh]', 'Energía diaria\n[kWh]', 'PR\n[%]'],
    [...MESES.map((q, i) => [q, num(r.clima.ghi[i]), num(r.clima.dhi[i]), r.clima.ta ? num(r.clima.ta[i], 1) : '—', num(r.gti[i]), num(r.esp[i]), num(r.esp[i] * e.kwp), num((r.esp[i] * e.kwp) / DIAS[i], 1), num(100 * r.pr[i], 1)]),
      fuerte(['Año', num(A.ghi), num(r.clima.dhi.reduce((s, x) => s + x, 0)), A.ta == null ? '—' : num(A.ta, 1), num(A.gti), num(A.esp), num(A.kwh), num(A.kwh / 365, 1), num(100 * A.pr, 1)])]);
  titulo('Pérdidas del sistema');
  tabla(['Paso', 'Energía [kWh/kWp]', 'Pérdida [%]', 'Acumulado [%]'], [['Irradiación en el plano', num(r.entrada), '—', '100,0'], ...r.cadena.map(c => [NOMBRE_ETAPA[c.k], num(c.v), num(-100 * c.perd, 1), num((100 * c.v) / r.entrada, 1)]), fuerte(['Rendimiento total (PR)', num(A.esp), num(100 * (A.pr - 1), 1), num(100 * A.pr, 1)])]);
  titulo('Superficies de referencia');
  tabla(['Superficie', 'Irradiación anual [kWh/m²]', 'Frente a la óptima [%]'], ([['Horizontal', r.optimo.horizontal], [`Inclinación óptima (${r.optimo.tilt}°) con esta orientación`, r.optimo.gti], [`Mejor orientación: ${rumbo(r.optimo.mejorAz)}, ${r.optimo.mejorTilt}°`, r.optimo.mejorGti], ['Opción elegida', A.gti]] as [string, number][]).map(([a, v]) => [a, num(v), num((100 * v) / r.optimo.gti, 1)]));
  titulo('Cómo se calculó');
  parrafo(`Radiación y temperatura horarias: ${d.clima}, © Unión Europea, Comisión Europea, Joint Research Centre. Irradiancia en el plano con el modelo de Pérez, reflexión ASHRAE, curva de la celda y temperatura según el montaje. Las otras pérdidas DC, el inversor, las pérdidas AC y la disponibilidad son valores ingresados por el usuario.`);
  parrafo(LIMITES);
  parrafo('Es una estimación por simulación: la producción real varía con el clima de cada año, la instalación y la mantención. No constituye una garantía de generación.');
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); await dibuja(LOGO_AZUL, MX - 2, 22, 84); font('Montserrat', 'normal', 8, C.gris); doc.text('Simulación de generación', W - MX, 39, { align: 'right' });
    doc.setDrawColor(C.am); doc.setLineWidth(1.2); doc.line(MX, 56, W - MX, 56);
    font('Poppins', 'normal', 7, C.gris); doc.text(`© Nikola Chile · ${isoDia(d.fecha)} · Simulador v${d.version} (${d.commit}) · página ${i} de ${n}`, W / 2, H - 25, { align: 'center' });
  }
  return doc;
}
