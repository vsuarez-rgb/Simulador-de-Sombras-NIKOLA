// Maqueta del informe: ReportData → PDF A4 (jsPDF + autotable; gráficos y carta solar vectoriales con svg2pdf).
// Corre en el hilo principal porque svg2pdf necesita DOM, que no existe en un Web Worker: entre secciones cede el
// control al navegador para que la barra de progreso avance y la página no se trabe.
import { GState, jsPDF } from 'jspdf';
import autoTable, { type CellDef, type RowInput } from 'jspdf-autotable';
import 'svg2pdf.js';
import { escalaSvg, mapaPerdidaSvg, plantaSvg, topeEscala, vistaCampo, vistaGeneral, type Vista } from './charts/planta';
import { perdidaMensualSvg, produccionSvg } from './charts/mensual';
import { cartaSolarSvg } from './charts/solar';
import { C } from './charts/svg';
import { isoDia, MESES, num, pct, rumbo } from './fmt';
import { LOGO_AZUL } from './logo';
import type { Dato, Fila, Paso, ReportData, Serie } from './types';
import type { Nivel } from './veredicto';
import montserratSemi from './fonts/Montserrat-SemiBold.ttf?url';
import montserratBold from './fonts/Montserrat-Bold.ttf?url';
import poppins from './fonts/Poppins-Regular.ttf?url';
import poppinsSemi from './fonts/Poppins-SemiBold.ttf?url';

/** Texto de contacto que cierra el informe. */
export const CONTACTO = 'Nikola Chile. Ante cualquier duda sobre este informe, contacta a tu ejecutivo de proyecto e indica el número de informe.';
export const TITULO = 'Informe de simulación FV y sombras';
const W = 595.28, H = 841.89, MX = 42.64, CW = 510, TOP = 74, BOT = H - 52;
/** Fondos de celda: supuesto del usuario y no modelado. */
const SUP = '#FDF5DF', NOM = '#ECEFF2';
/** Fondo y borde del recuadro de la conclusión. */
const COLOR: Record<Nivel, [string, string]> = { bien: ['#E6F3EA', '#2E8B57'], optimizador: ['#FDF5DF', '#FAB704'], evaluar: ['#FDEBDD', '#E07B2A'], sacar: ['#FBE4E1', '#C8402F'] };

// Fuentes recortadas a los caracteres latinos (ASCII, Latin-1, Latin Extended-A, griego, puntuación, flechas y ≈ ≤ ≥ −),
// sin variantes tipográficas: 166 KB en vez de 1,2 MB que se descargaban y procesaban en cada informe. Para recortar
// otra fuente: subset-font (npm) con noLayoutClosure: true. Un carácter fuera de esos rangos sale en blanco en el PDF.
const FUENTES: [string, string, 'normal' | 'bold'][] = [[montserratSemi, 'Montserrat', 'normal'], [montserratBold, 'Montserrat', 'bold'], [poppins, 'Poppins', 'normal'], [poppinsSemi, 'Poppins', 'bold']];
async function base64(url: string): Promise<string> {
  const r = await fetch(url); if (!r.ok) throw new Error(`No se pudo cargar una fuente del informe (${r.status}).`);
  const b = new Uint8Array(await r.arrayBuffer()); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Registra Montserrat y Poppins en el documento. */
export async function cargarFuentes(doc: jsPDF) {
  const b64 = await Promise.all(FUENTES.map(f => base64(f[0])));
  FUENTES.forEach(([, fam, st], k) => { const n = `${fam}-${st}.ttf`; doc.addFileToVFS(n, b64[k]); doc.addFont(n, fam, st); });
}

export interface RenderOpts {
  onProgress?: (f: number) => void;
  /** captura en planta del 3D para el mapa de pérdida (una imagen por vista); sin ella se dibuja en vectores */
  capturas?: (vistas: Vista[], perd: number[], max: number) => string[] | null;
}

export async function renderPdf(d: ReportData, o: RenderOpts = {}): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  await cargarFuentes(doc);
  doc.setProperties({ title: `${TITULO} · ${d.proyecto}`, author: 'Nikola Chile', subject: d.numero, creator: `Simulador Nikola v${d.version}` });

  // ---------- piezas de la maqueta ----------
  let y = TOP, sec = 0;
  const font = (fam: 'Montserrat' | 'Poppins', st: 'normal' | 'bold', size: number, color: string) => { doc.setFont(fam, st); doc.setFontSize(size); doc.setTextColor(color); };
  const partir = (t: string, w: number) => doc.splitTextToSize(t, w) as string[];
  const pagina = () => { doc.addPage(); y = TOP; };
  const cabe = (h: number) => { if (y + h > BOT) pagina(); };
  const alto = (s: string) => Number(s.match(/height="([\d.]+)"/)![1]);
  const dibuja = async (s: string, x = MX, y0 = y, w?: number) => {
    const el = new DOMParser().parseFromString(s, 'image/svg+xml').documentElement, w0 = Number(el.getAttribute('width')), h0 = Number(el.getAttribute('height')), k = (w ?? w0) / w0;
    doc.setFont('Poppins', 'normal'); // svg2pdf hereda la fuente activa
    await doc.svg(el, { x, y: y0, width: w0 * k, height: h0 * k });
  };
  const grafico = async (s: string) => { const h = alto(s); cabe(h); await dibuja(s); y += h + 10; };
  const parrafo = (t: string, size = 8, color = C.gris, esp = 6) => {
    font('Poppins', 'normal', size, color);
    const ls = partir(t, CW), lh = size * 1.45; cabe(ls.length * lh);
    for (const l of ls) { doc.text(l, MX, y + size); y += lh; }
    y += esp;
  };
  const lista = (xs: string[]) => {
    for (const t of xs) {
      font('Poppins', 'normal', 8, C.azul); const ls = partir(t, CW - 12); cabe(ls.length * 11.6);
      doc.setFillColor(C.am); doc.rect(MX, y + 3.2, 3.5, 3.5, 'F');
      for (const l of ls) { doc.text(l, MX + 12, y + 8); y += 11.6; }
      y += 2.5;
    }
    y += 6;
  };
  /** Título numerado; `min` reserva espacio para que no quede solo al pie de la página. */
  const seccion = (t: string, min = 120) => {
    if (y > TOP) y += 10;
    cabe(min + 26); sec++;
    doc.setFillColor(C.am); doc.rect(MX, y, 4, 15, 'F');
    font('Montserrat', 'bold', 12, C.oscuro); doc.text(`${sec}. ${t.toUpperCase()}`, MX + 11, y + 12); y += 25;
  };
  const sub = (t: string, min = 60) => { cabe(min + 16); font('Montserrat', 'normal', 9, C.azul); doc.text(t, MX, y + 9); y += 16; };
  const vacio = (t: string) => {
    font('Poppins', 'normal', 8.5, C.azul); const ls = partir(t, CW - 24), h = ls.length * 12 + 12; cabe(h);
    doc.setFillColor(NOM); doc.rect(MX, y, CW, h, 'F'); ls.forEach((l, i) => doc.text(l, MX + 12, y + 14.5 + i * 12)); y += h + 10;
  };
  const tabla = (head: string[], body: RowInput[], q: { x?: number; w?: number; izq?: number[]; anchos?: Record<number, number>; size?: number } = {}) => {
    const izq = new Set(q.izq ?? [0]), size = q.size ?? 8;
    autoTable(doc, {
      startY: y, head: [head], body, theme: 'plain', tableWidth: q.w ?? CW, margin: { left: q.x ?? MX, right: MX, top: TOP, bottom: H - BOT }, rowPageBreak: 'avoid', showHead: 'everyPage',
      styles: { font: 'Poppins', fontSize: size, textColor: C.azul, cellPadding: { top: 3, bottom: 3, left: 5, right: 5 }, valign: 'middle', lineColor: C.linea, lineWidth: { bottom: 0.4 } },
      headStyles: { font: 'Montserrat', fontStyle: 'bold', fillColor: C.am, textColor: C.oscuro, lineWidth: 0, fontSize: size - 0.5 },
      columnStyles: Object.fromEntries(head.map((_, i) => [i, { halign: izq.has(i) ? 'left' : 'right', ...(q.anchos?.[i] ? { cellWidth: q.anchos[i] } : {}) }])),
      didParseCell: c => { if (c.section === 'head') c.cell.styles.halign = izq.has(c.column.index) ? 'left' : 'right'; },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  };
  const NM = (t = 'No modelado', extra: Partial<CellDef> = {}): CellDef => ({ content: t, styles: { fillColor: NOM, textColor: C.gris, halign: extra.colSpan ? 'left' : undefined }, ...extra });
  const destacada = (xs: string[]): CellDef[] => xs.map(content => ({ content, styles: { fontStyle: 'bold', fillColor: C.fondo } }));
  /** Tabla con los 12 meses y el año: [símbolo, leyenda, serie, decimales, factor]. Una serie no modelada ocupa su columna sin números. */
  const mensual = (cols: [string, string, Dato<Serie>, number, number?][], leyenda?: string) => {
    const fila = (i: number): CellDef[] => cols.map(([, , s, dec, k = 1]) => (s.tipo === 'no_modelado' ? NM() : { content: num(k * (i < 12 ? s.valor.mes[i] : s.valor.anual), dec), styles: i === 12 ? { fontStyle: 'bold', fillColor: C.fondo } : {} }));
    tabla(['Mes', ...cols.map(c => c[0])], [...MESES, 'Año'].map((m, i) => [i === 12 ? destacada([m])[0] : m, ...fila(i)]), { size: cols.length > 8 ? 6.6 : 8 });
    parrafo(leyenda ?? cols.map(([s, l, x]) => `${s}: ${l}${x.tipo === 'no_modelado' ? `. No modelado: ${x.motivo}` : ''}`).join('.  ') + '.', 7);
  };
  const paso = async (f: number) => { o.onProgress?.(f); await new Promise(r => setTimeout(r)); };
  await paso(0.1);

  // ---------- portada / resumen ----------
  font('Montserrat', 'bold', 19, C.oscuro); doc.text(TITULO, MX, y + 14); y += 24;
  font('Montserrat', 'normal', 11, C.azul);
  for (const l of partir(d.proyecto, CW)) { doc.text(l, MX, y + 10); y += 14; }
  font('Poppins', 'normal', 8, C.gris); doc.text(`Informe ${d.numero} · ${isoDia(d.fecha)} · Simulador Nikola v${d.version} (${d.commit})`, MX, y + 10); y += 22;
  for (const a of d.avisos) {
    font('Poppins', 'bold', 9, C.oscuro); const ls = partir(a, CW - 28), h = ls.length * 13 + 11;
    doc.setFillColor(C.am2); doc.rect(MX, y, CW, h, 'F'); doc.setFillColor(C.am); doc.rect(MX, y, 5, h, 'F');
    ls.forEach((l, i) => doc.text(l, MX + 16, y + 15.5 + i * 13)); y += h + 6;
  }
  y += 2;
  const kw = (CW - 24) / 4, kh = 58;
  const resumenKpis = () => { d.kpis.forEach((k, i) => {
    const x = MX + (i % 4) * (kw + 8), y0 = y + Math.floor(i / 4) * (kh + 8), osc = i < 4;
    doc.setFillColor(osc ? C.oscuro : C.fondo); doc.rect(x, y0, kw, kh, 'F');
    font('Montserrat', 'normal', 6.4, osc ? C.am : C.gris); doc.text(k.etiqueta, x + 8, y0 + 13);
    if (k.dato.tipo === 'no_modelado') { font('Poppins', 'bold', 10, osc ? C.blanco : C.gris); doc.text('No modelado', x + 8, y0 + 33); }
    else {
      font('Montserrat', 'bold', 15, osc ? C.blanco : C.oscuro); const t = num(k.dato.valor, k.dec); doc.text(t, x + 8, y0 + 33); const w = doc.getTextWidth(t);
      font('Poppins', 'normal', 7.5, osc ? C.blanco : C.azul); doc.text(k.unidad, x + 11 + w, y0 + 33);
    }
    font('Poppins', 'normal', 5.8, osc ? C.linea : C.gris); doc.text(partir(k.dato.tipo === 'no_modelado' ? k.dato.motivo : k.nota, kw - 14), x + 8, y0 + 43, { lineHeightFactor: 1.25 });
  });
  y += Math.ceil(d.kpis.length / 4) * (kh + 8) + 4; };

  // ---------- 1: la decisión ----------
  const D = d.decision;
  if (D) {
    parrafo('¿La sombra está limitando este sistema? ¿Conviene dejarlo así, agregar optimizadores o sacar un panel?', 11, C.azul, 10);
    const [fondo, borde] = COLOR[D.nivel];
    font('Montserrat', 'bold', 15, C.oscuro); const lt = partir(D.titulo, CW - 40);
    font('Poppins', 'normal', 10, C.azul); const lm = partir(D.motivo, CW - 40), hb = lt.length * 20 + lm.length * 15 + 26;
    doc.setFillColor(fondo); doc.rect(MX, y, CW, hb, 'F'); doc.setFillColor(borde); doc.rect(MX, y, 7, hb, 'F');
    font('Montserrat', 'bold', 15, C.oscuro); lt.forEach((l, i) => doc.text(l, MX + 22, y + 26 + i * 20));
    font('Poppins', 'normal', 10, C.azul); lm.forEach((l, i) => doc.text(l, MX + 22, y + 24 + lt.length * 20 + i * 15)); y += hb + 12;
    const cw = (CW - 20) / 3, ch = 74;
    ([['Producción anual', num(D.acActual), 'kWh/año', 'energía AC con sombra y pérdidas del sistema'], ['Pérdida por sombra', num(100 * D.perdida, 1), '%', 'de la energía que daría sin ninguna sombra'],
      ['Mejora posible', D.mejora > 0 ? `+${num(D.mejora)}` : '0', 'kWh/año', D.mejoraNombre]] as const).forEach(([a, b, c, n], i) => {
      const x = MX + i * (cw + 10); doc.setFillColor(C.oscuro); doc.rect(x, y, cw, ch, 'F');
      font('Montserrat', 'normal', 8.5, C.am); doc.text(a, x + 11, y + 17);
      font('Montserrat', 'bold', 21, C.blanco); doc.text(b, x + 11, y + 41); const w = doc.getTextWidth(b);
      font('Poppins', 'normal', 9, C.blanco); doc.text(c, x + 15 + w, y + 41);
      font('Poppins', 'normal', 7.2, C.linea); doc.text(partir(n, cw - 20).slice(0, 2), x + 11, y + 54, { lineHeightFactor: 1.3 });
    });
    y += ch + 14;
    const dato = (fs: Fila[], e: string) => { const f = fs.find(q => q.etiqueta === e)?.dato; return f && f.tipo !== 'no_modelado' ? f.valor : 'Sin dato'; };
    tabla(['El sistema evaluado', ''], [['Sitio', d.site.nombre], ...['Potencia instalada', 'Módulo', 'Inversor', 'Optimizadores'].map(e => [e, dato(d.sistema, e)]), ['Strings', d.strings?.map(q => `${q.nombre}: ${q.modulos} paneles`).join(' · ') || 'Sin dato'], ['Clima', `${d.clima.fuente}. Período: ${d.clima.periodo}`]], { izq: [0, 1], anchos: { 0: 120 } });
    parrafo('Este informe compara escenarios del mismo sistema bajo el mismo clima. No garantiza la producción: los kWh dependen del clima real y de que la casa, los árboles y los vecinos estén bien medidos.', 8);
  } else resumenKpis();
  await paso(0.2);

  if (D) pagina();
  // ---------- mapa de pérdida ----------
  const SIN_MODULOS = 'Estos datos no incluyen resultados por módulo: la sección se completa con una simulación del proyecto.';
  const ids = d.perdidaModulo ? [...new Set(d.planta?.modulos.map(m => m.campo))].sort((a, b) => a - b) : [], vs = ids.map(i => vistaCampo(d.planta!, i));
  seccion('Pérdida por sombra de cada panel', vs.length ? vs[0].h + 90 : 60); // la escala queda junto al primer mapa
  if (d.planta && d.perdidaModulo) {
    const max = topeEscala(d.perdidaModulo), nombres = nombresCampos(d);
    parrafo('Parte de su energía anual que pierde cada panel por la sombra. Más oscuro es más pérdida.', 8.5, C.azul);
    const esc = escalaSvg(max); await dibuja(esc); y += alto(esc) + 8;
    const imgs = o.capturas?.(vs, d.perdidaModulo, max) ?? null;
    for (const [k, i] of ids.entries()) {
      const v = vs[k]; sub(nombres[i], v.h);
      if (imgs) doc.addImage(imgs[k], 'JPEG', MX, y, v.w, v.h);
      await grafico(mapaPerdidaSvg(d.planta, v, d.perdidaModulo, max, i, !!imgs)); await paso(0.72);
    }
  } else vacio(SIN_MODULOS);
  await paso(0.8);

  // ---------- escenarios ----------
  if (D) {
    seccion('Qué pasa si cambiamos algo', 40 + 18 * D.filas.length);
    tabla(['Escenario', 'kWh/año', 'Frente a la actual'], D.filas.map((f): RowInput => {
      const t = f.nombre + (f.nota ? `\n${f.nota}` : '');
      if (f.ac == null) return [f.nombre, NM(f.nota, { colSpan: 2 })];
      const c = [t, num(f.ac), f.dif == null ? '—' : `${Math.round(f.dif) > 0 ? '+' : ''}${num(f.dif)}`];
      return f.tipo === 'actual' ? destacada(c) : f.tipo === 'mejor' ? c.map(content => ({ content, styles: { fontStyle: 'bold' as const, fillColor: SUP } })) : c;
    }), { anchos: { 0: 310 } });
    parrafo(`Energía AC anual de todo el sistema, con el recorte del inversor y las pérdidas del sistema. Sacar un panel deja los demás en sus mismos strings.${D.nivel === 'sacar' ? ' Primero se decide si sacar el panel, sin optimizadores; las filas con optimizador ya parten sin él.' : ''}${D.nivel === 'sacar' || D.nivel === 'optimizador' ? ' En amarillo, el cambio recomendado.' : ''}`, 7);
    if (!D.optimizadores) parrafo('No se evaluaron optimizadores: se eligió no considerarlos en este informe.', 7.5, C.azul);
    else if (D.porPanel.length) {
      // cuántos optimizadores y en qué paneles: los que valen la pena, en orden, y los que no
      const conPago = D.porPanel.some(p => p.anios != null);
      sub('Optimizador panel por panel', 40 + 16 * D.porPanel.length);
      tabla(['Panel', 'Pérdida por sombra', 'Recupera [kWh/año]', 'Acumulado [kWh/año]', ...(conPago ? ['Se paga en'] : []), '¿Vale la pena?'],
        D.porPanel.map((p): RowInput => {
          const c = [p.panel, pct(p.perdida), num(p.gain), num(p.acum), ...(conPago ? [p.anios == null ? '—' : `${num(p.anios, 1)} años`] : []), p.vale ? (D.hipotetico ? 'Sí, con uno compatible' : 'Sí') : 'No'];
          return p.vale ? c.map(content => ({ content, styles: { fillColor: SUP } })) : c;
        }), { izq: [0], size: 7.6 });
      parrafo(`${D.porPanel.some(p => p.vale) ? 'Primero, los paneles donde el optimizador vale la pena, en el orden en que conviene agregarlos: cada uno recupera lo indicado además de los anteriores. Después, l' : 'L'}os que no llegan al mínimo de ${num(D.umbral)} kWh/año por equipo, con lo que recuperaría cada uno si se agregara${D.porPanel.some(p => p.vale) ? ' a los recomendados' : ''}. Valores estimados con la búsqueda de optimizadores; el total recomendado se confirma en la tabla de escenarios.${conPago ? ' Se paga en: precio del equipo, sin instalación, dividido por lo que recupera al año a la tarifa indicada.' : ''}`, 7);
    }
  }

  // ---------- pérdida mensual ----------
  seccion('Pérdida mensual por sombra', 190);
  if (d.perdidaMensual) {
    await grafico(perdidaMensualSvg(d.perdidaMensual));
    parrafo('Porcentaje de la energía DC sin sombra de cada mes. El número sobre la barra es la pérdida total del mes.', 7);
  } else vacio('Estos datos no separan la pérdida por sombra mes a mes.');

  // ---------- conclusión ----------
  if (D) {
    seccion('Conclusión', 150); sub(D.titulo, 60); lista(D.puntos);
    sub('Lo que supone este resultado', 50);
    lista([...d.avisos, `Clima: ${d.clima.fuente}.`, 'El resultado depende de que las medidas de la casa y de los objetos correspondan a la realidad. Los métodos y todos los supuestos están en el anexo.']);
  }

  // ---------- anexo técnico ----------
  pagina(); font('Montserrat', 'bold', 16, C.oscuro); doc.text('Anexo técnico', MX, y + 13); y += 22;
  parrafo('Datos, tablas y métodos que respaldan la conclusión.', 8.5, C.gris, 8);
  if (D) resumenKpis();

  seccion('Emplazamiento y sistema FV');
  const ficha = (fs: Fila[]): RowInput[] => fs.map(f => [f.etiqueta, f.dato.tipo === 'no_modelado' ? NM(/^No se calc/.test(f.dato.motivo) ? 'No modelado' : 'Sin dato en el proyecto')
    : f.dato.tipo === 'supuesto' ? { content: `Supuesto del usuario: ${f.dato.valor}${f.dato.nota ? ` (${f.dato.nota})` : ''}`, styles: { fillColor: SUP } } : f.dato.valor]);
  const y0 = y, media = (CW - 12) / 2;
  tabla(['Emplazamiento', ''], ficha(d.emplazamiento), { w: media, izq: [0, 1], anchos: { 0: 88 }, size: 7.3 }); const yA = y; y = y0;
  tabla(['Sistema FV', ''], ficha(d.sistema), { x: MX + media + 12, w: media, izq: [0, 1], anchos: { 0: 88 }, size: 7.3 }); y = Math.max(y, yA);
  const porString = d.agrupado === 'string';
  if (d.campos.length) tabla([porString ? 'String' : 'Campo', 'Módulos', 'kWp', 'Inclinación', 'Azimut', 'Montaje'], d.campos.map(c => [c.nombre, num(c.modulos), num(c.kwp, 2), `${num(c.tilt, 1)}°`, rumbo(c.azim), c.montaje]), { izq: [0, 5], size: 7.3 });
  parrafo('Fondo amarillo: supuesto del usuario. Fondo gris: el simulador no lo calcula o el proyecto no lo tiene. El resto sale de la simulación o de los datos del proyecto.', 7);
  await paso(0.2);

  // ---------- localización ----------
  seccion('Localización', 300);
  parrafo(`${d.site.nombre}. Latitud ${num(d.site.lat, 4)}°, longitud ${num(d.site.lon, 4)}°.`, 8.5, C.azul);
  if (d.planta?.modulos.length) {
    await grafico(plantaSvg(d.planta, vistaGeneral(d.planta), nombresCampos(d)));
    parrafo('Vista en planta del modelo simulado, con el norte arriba. Muros en línea punteada; alturas de los objetos sobre su base.', 7);
  } else vacio('Sin vista en planta: estos datos no tienen un modelo 3D asociado.');
  await paso(0.3);

  // ---------- carta solar ----------
  // una sola carta: la del campo (o string) con más pérdida por sombra cercana; las de los demás cambian poco y alargaban el anexo
  seccion('Horizonte y trayectoria solar', 230);
  const hi = d.horizontes.length > 1 ? masSombreado(d) : 0, h = d.horizontes[hi];
  if (h) {
    sub(h.mask ? `${h.campo} · visto desde el módulo ${h.modulo} (centro del ${porString ? 'string' : 'campo'})` : `${h.campo} · sin perfil de obstáculos`, 200);
    await grafico(cartaSolarSvg(d.site, d.anio, h.mask)); await paso(0.35);
    if (h.mask) parrafo(d.notaHorizonte, 7);
    if (d.horizontes.length > 1) parrafo(`Se muestra el ${porString ? 'string' : 'campo'} con más pérdida por sombra cercana. La trayectoria del sol es la misma para todos; cambian los obstáculos que ve cada uno.`, 7);
  }
  await paso(0.42);

  // ---------- clima ----------
  seccion('Irradiación global horizontal y temperatura', 290);
  parrafo(`Fuente: ${d.clima.fuente}. Período: ${d.clima.periodo}.`, 8.5, C.azul);
  mensual([
    ['Ghm', 'irradiación global horizontal mensual (kWh/m²)', d.clima.Ghm, 0], ['Ghd', 'global horizontal diaria media (kWh/m²)', d.clima.Ghd, 2],
    ['Dhd', 'difusa horizontal diaria media (kWh/m²)', d.clima.Dhd, 2], ['T24', 'temperatura media de 24 h (°C)', d.clima.T24, 1],
  ]);

  // ---------- plano inclinado ----------
  seccion('Irradiación en el plano de los módulos', 300);
  const txtSh = d.marcaAgua ? 'pérdida por sombra topográfica (%)' : 'pérdida de irradiación por sombra cercana: casa, objetos y otros campos; no es topográfica (%)';
  if (d.inclinado.length === 1) {
    const t = d.inclinado[0];
    sub(`${t.campo} · inclinación ${num(t.tilt, 1)}°, azimut ${rumbo(t.azim)}`, 280);
    mensual([
      ['Gim', 'irradiación global mensual en el plano, ya descontada la sombra (kWh/m²)', t.Gim, 0], ['Gid', 'global diaria media (kWh/m²)', t.Gid, 2],
      ['Did', 'difusa diaria media, incluye circunsolar (kWh/m²)', t.Did, 2], ['Rid', 'reflejada por el suelo, diaria media (kWh/m²)', t.Rid, 2],
      ['Shloss', txtSh, t.Shloss, 1, 100],
    ]);
  } else {
    // varios campos o strings: una sola tabla con lo esencial de cada uno (Gim y Shloss), en vez de una tabla por cada uno
    parrafo(d.inclinado.map((t, i) => `${i + 1}: ${t.campo}, inclinación ${num(t.tilt, 1)}°, azimut ${rumbo(t.azim)}`).join(' · ') + '.', 7.5, C.azul);
    const nm = d.inclinado.filter(t => t.Gim.tipo === 'no_modelado' || t.Shloss.tipo === 'no_modelado').map(t => t.campo);
    mensual(d.inclinado.flatMap((t, i): [string, string, Dato<Serie>, number, number?][] => [[`Gim ${i + 1}`, '', t.Gim, 0], [`Shloss ${i + 1}`, '', t.Shloss, 1, 100]]),
      `Gim: irradiación global mensual en el plano, ya descontada la sombra (kWh/m²). Shloss: ${txtSh}. El número indica el ${porString ? 'string' : 'campo'}.${nm.length ? ` No modelado en ${nm.join(', ')}.` : ''}`);
  }
  await paso(0.55);

  // ---------- producción ----------
  seccion('Producción de energía', 300);
  if (d.produccion) {
    if (!d.marcaAgua) parrafo('Energía AC: con sombra, IAM, temperatura, inversor y las pérdidas del sistema (supuestos a calibrar con la producción real).', 8.5, C.azul);
    const p = d.produccion;
    mensual([
      ['Esm', 'producción específica mensual (kWh/kWp)', p.Esm, 1], ['Esd', 'específica diaria media (kWh/kWp)', p.Esd, 2], ['Etm', 'producción total mensual (kWh)', p.Etm, 0], ['Eshare', 'parte de la producción anual (%)', p.Eshare, 1, 100],
      ['PR', 'rendimiento, Esm dividido por la irradiación en el plano sin sombra, es decir Gim / (1 − Shloss) (%)', p.PR, 1, 100],
    ]);
    if (p.Esm.tipo !== 'no_modelado' && p.PR.tipo !== 'no_modelado') await grafico(produccionSvg(p.Esm.valor, p.PR.valor));
  } else vacio('No modelado: los módulos no están asignados a strings y el simulador no calculó energía.');
  await paso(0.62);

  // ---------- árbol de pérdidas ----------
  seccion('Pérdidas del sistema y rendimiento', 300);
  const filaPaso = (p: Paso, i: number): RowInput => {
    if (p.dato.tipo === 'no_modelado') return [NM(p.nombre), NM(`No modelado. ${p.dato.motivo}`, { colSpan: 5 })];
    const v = p.dato.valor, sup = p.dato.tipo === 'supuesto', neg = (x: number) => (i ? num(-x, 1) : '—');
    return [p.nombre + (sup && p.dato.nota ? `\n${p.dato.nota}` : ''), num(v.energia), neg(v.perdida), neg(100 * v.pct), num(100 * (1 - v.pct), 1), num(100 * v.acum, 1)].map(content => ({ content, styles: sup ? { fillColor: SUP } : {} }));
  };
  const conValor = d.arbol.flatMap(p => (p.dato.tipo === 'no_modelado' ? [] : [p.dato.valor])), ini = conValor[0], fin = conValor[conValor.length - 1];
  tabla(['Paso', 'Energía [kWh/kWp]', 'Pérdida [kWh/kWp]', 'Pérdida [%]', 'PR parcial [%]', 'PR acum. [%]'],
    [...d.arbol.map(filaPaso), destacada(['Total', num(fin.energia), num(fin.energia - ini.energia, 1), num(100 * (fin.acum - 1), 1), num(100 * fin.acum, 1), num(100 * fin.acum, 1)])], { anchos: { 0: 190 }, size: 7.6 });
  parrafo('Cada porcentaje se calcula sobre el paso anterior. Una irradiación de 1 kWh/m² equivale a 1 kWh/kWp en condiciones estándar.', 7);
  await paso(0.7);

  // ---------- tabla por módulo ----------
  seccion('Resultados por módulo', 120);
  if (d.modulos) {
    // agrupado por string, la columna «Campo» repetiría la del string
    const conCampo = !porString, vistos = d.modulos.length > MAX_MODULOS ? d.modulos.slice(0, MAX_MODULOS) : d.modulos, resto = d.modulos.slice(vistos.length);
    tabla(['Módulo', ...(conCampo ? ['Campo'] : []), 'String', 'MPPT', 'Optim.', 'kWh/año', 'Sombra directa', 'Pérd. irrad.', 'Pérd. eléctrica'],
      vistos.map(m => [m.id, ...(conCampo ? [m.campo] : []), m.string ?? 'sin string', m.mppt ? num(m.mppt) : '—', m.opt ? 'Sí' : 'No', m.kwh == null ? '—' : num(m.kwh), pct(m.sombra), pct(m.irr), { content: pct(m.elec), styles: { fontStyle: 'bold' } }]), { izq: conCampo ? [0, 1, 2] : [0, 1], size: 7.3 });
    if (resto.length) parrafo(`Se listan los ${vistos.length} módulos con más pérdida. Los otros ${resto.length} pierden ${pct(resto[0].elec)} o menos (el mapa de pérdida los muestra todos).`, 7.5, C.azul, 3);
    parrafo('Ordenados de mayor a menor pérdida eléctrica. kWh/año: energía DC del módulo en su propio punto de máxima potencia, antes del mismatch del string y de las pérdidas del sistema; por eso la suma es mayor que la producción. Sombra directa: parte de la luz directa anual tapada. Pérdida eléctrica: total del módulo, incluye la de irradiancia.', 7);
  } else vacio(SIN_MODULOS);
  await paso(0.86);

  // ---------- comparación ----------
  if (d.comparacion) {
    seccion('Comparación con referencia externa', 300); parrafo(`Referencia: ${d.comparacion.nombre}.`, 8.5, C.azul);
    const fs = d.comparacion.filas, dif = (a: number, b: number) => (b > 0 ? (a >= b ? '+' : '') + pct(a / b - 1) : '—');
    tabla(['Mes', ...fs.flatMap(f => [`${f.titulo} [${f.unidad}]`, 'Referencia', 'Diferencia'])], [...MESES, 'Año'].map((m, i) => {
      const f = [m, ...fs.flatMap(q => { const a = i < 12 ? q.nikola.mes[i] : q.nikola.anual, b = i < 12 ? q.ref.mes[i] : q.ref.anual; return [num(a), num(b), dif(a, b)]; })];
      return i === 12 ? destacada(f) : f;
    }));
    d.comparacion.notas.forEach(n => parrafo(n, 7, C.gris, 3));
  }

  // ---------- strings ----------
  seccion('Strings', 120);
  if (d.strings?.length) {
    tabla(['String', 'Mód.', 'MPPT', 'Vmp 25 °C', 'Voc en frío', 'Vmp pico', 'kWh/año', 'Pérdida', 'Ventana MPPT'], d.strings.map(s => [s.nombre, num(s.modulos), num(s.mppt), `${num(s.vmp)} V`, `${num(s.vocFrio)} V`, `${num(s.vmpPico)} V`, num(s.kwh), pct(s.perdida),
      s.avisos.length ? { content: s.avisos.join('. '), styles: { fillColor: C.am2 } } : 'Dentro de rango']), { izq: [0, 8], anchos: { 8: 130 }, size: 7.3 });
    if (d.avisosElec.length) lista(d.avisosElec);
    parrafo('Voc en frío a −5 °C de celda. Vmp pico: voltaje en el instante de mayor potencia del año, a temperatura de celda. Pérdida frente a la energía del string sin sombra.', 7);
  } else vacio(SIN_MODULOS);
  await paso(0.9);

  // ---------- métodos ----------
  seccion('Métodos y supuestos', 120);
  sub('Métodos'); lista(d.metodos); sub('Supuestos'); lista(d.supuestos); sub('Limitaciones conocidas'); lista(d.limitaciones);
  sub('Responsabilidad', 50);
  parrafo('Este informe entrega una estimación obtenida por simulación. La producción real depende del clima de cada año, de la instalación y mantención, y de que el entorno coincida con el modelado; no constituye una garantía de generación.', 8, C.azul);
  sub('Contacto', 30); parrafo(CONTACTO, 8, C.azul);
  await paso(0.95);

  // ---------- encabezado, pie y marca de agua ----------
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); await dibuja(LOGO_AZUL, MX - 2, 22, 84);
    font('Montserrat', 'normal', 8, C.gris); doc.text(TITULO, W - MX, 39, { align: 'right' });
    doc.setDrawColor(C.am); doc.setLineWidth(1.2); doc.line(MX, 56, W - MX, 56);
    doc.setDrawColor(C.linea); doc.setLineWidth(0.5); doc.line(MX, H - 38, W - MX, H - 38);
    font('Poppins', 'normal', 7, C.gris); doc.text(`© Nikola Chile · ${d.numero} · ${isoDia(d.fecha)} · página ${i} de ${n}`, W / 2, H - 25, { align: 'center' });
    if (d.marcaAgua) {
      doc.saveGraphicsState(); doc.setGState(new GState({ opacity: 0.16 })); font('Montserrat', 'bold', 30, C.azul);
      const a = 52, r = (a * Math.PI) / 180, w = doc.getTextWidth(d.marcaAgua);
      doc.text(d.marcaAgua, W / 2 - (w / 2) * Math.cos(r), H / 2 + (w / 2) * Math.sin(r), { angle: a }); doc.restoreGraphicsState();
    }
  }
  await paso(1);
  return doc;
}

/** Nombre por índice de grupo: `planta.modulos[].campo` es el índice en `campos` (campo o string, según `agrupado`). */
const nombresCampos = (d: ReportData): string[] => d.campos.map(c => c.nombre);
/** Filas de la tabla por módulo: con más módulos se listan los de mayor pérdida (el mapa los muestra todos). */
export const MAX_MODULOS = 24;
/** Índice del grupo (campo o string) con más pérdida anual de irradiación por sombra cercana. */
export function masSombreado(d: ReportData): number {
  let best = 0, max = -1;
  d.inclinado.forEach((t, i) => { const v = t.Shloss.tipo === 'no_modelado' ? -1 : t.Shloss.valor.anual; if (v > max) { max = v; best = i; } });
  return best;
}
