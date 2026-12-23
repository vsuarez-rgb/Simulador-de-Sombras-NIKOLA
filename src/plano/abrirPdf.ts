// Apertura del plano en el navegador: pdf.js y OCR se cargan recién al importar y el PDF nunca sale del computador.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { leerDatos, type DatosPlano } from './datosPlano';
import { leerHojas, type Caja, type Lectura } from './leerPlano';

export interface PlanoAbierto { doc: PDFDocumentProxy; lectura: Lectura; datos: DatosPlano; /** cómo se leyó el texto */ fuente: 'texto' | 'ocr' | 'nada'; textos: string[]; hojas: (capa?: string) => Promise<Lectura>;
  /** texto de cada hoja (índice 0 = hoja 1) y hoja del unilineal, si alguna lo dice (null si no se encontró) */
  textoHoja: string[]; unilineal: number | null }
type Avance = (texto: string, frac: number) => void;

export async function abrirPlano(file: File, avance: Avance, senal: AbortSignal): Promise<PlanoAbierto> {
  const parar = () => { if (senal.aborted) throw new DOMException('Cancelado', 'AbortError'); };
  avance('Abriendo el PDF…', 0.02);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  let doc: PDFDocumentProxy;
  try { doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise; }
  catch (e) { throw new Error((e as Error).name === 'PasswordException' ? 'El PDF tiene contraseña: guárdalo sin ella y vuelve a intentarlo.' : 'No pude abrir el archivo: no parece un PDF válido.'); }
  const OPS = pdfjs.OPS as unknown as Record<string, number>;
  const hojas = (capa?: string) => leerHojas(doc, OPS, (n, de) => { parar(); avance(`Buscando los paneles: hoja ${n} de ${de}`, 0.05 + 0.5 * (n - 1) / de); }, capa);
  const lectura = await hojas(); parar();

  const textos = lectura.textos.map(t => t.texto);
  const textoHoja: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) textoHoja.push((await (await doc.getPage(n)).getTextContent()).items.map(i => ('str' in i ? i.str : '')).join(' '));
  textos.push(...textoHoja);
  let datos = leerDatos(textos), fuente: PlanoAbierto['fuente'] = datos.panel && datos.cantidad != null ? 'texto' : 'nada';
  if (fuente === 'nada' && lectura.hojas.length) {
    // texto dibujado con trazos: se lee como imagen, primero la hoja 1 completa y, si falta algo, su esquina inferior izquierda ampliada
    try {
      const leer = await crearOcr(); parar();
      try {
        for (const [i, [caja, esc]] of ([[[0, 0, 1, 1], 1.6], [[0, 0.6, 0.62, 1], 3]] as [number[], number][]).entries()) {
          avance('Leyendo los textos del plano…', 0.6 + 0.2 * i); parar();
          const p = await doc.getPage(1), { width: w, height: h } = p.getViewport({ scale: 1 });
          const cv = await dibujar(doc, 1, { x0: caja[0] * w, y0: caja[1] * h, x1: caja[2] * w, y1: caja[3] * h }, esc);
          textos.push(await leer.texto(cv)); datos = leerDatos(textos);
          if (datos.panel || datos.cantidad != null) fuente = 'ocr';
          if (datos.panel && datos.cantidad != null && datos.inversor) break;
        }
      } finally { await leer.cerrar(); }
    } catch (e) { if ((e as Error).name === 'AbortError') throw e; console.warn('OCR no disponible', e); }
  }
  parar(); avance('Listo', 1);
  return { doc, lectura, datos, fuente, textos, hojas, textoHoja, unilineal: hojaUnilineal(textoHoja) };
}

async function crearOcr() {
  const [{ createWorker, PSM }, wk, core, spa] = await Promise.all([import('tesseract.js'), import('tesseract.js/dist/worker.min.js?url'), import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'), import('@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz?url')]);
  const abs = (u: string) => new URL(u, location.href).href;
  // tesseract.js pide «<langPath>/spa.traineddata.gz»: como el archivo compilado tiene otro nombre, esa parte va en la consulta (?) y el servidor la ignora
  const langPath = `${abs(spa.default)}?`;
  // si falla al partir, tesseract.js no rechaza la promesa: se avisa por errorHandler (y hay un tope de tiempo)
  const w = await new Promise<Awaited<ReturnType<typeof createWorker>>>((ok, mal) => {
    setTimeout(() => mal(new Error('El lector de texto no respondió')), 60000);
    createWorker('spa', 1, { workerPath: abs(wk.default), corePath: abs(core.default), langPath, cacheMethod: 'none', errorHandler: e => mal(new Error(String(e))) }).then(ok, mal);
  });
  await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
  return { texto: async (cv: HTMLCanvasElement) => (await w.recognize(cv)).data.text, cerrar: () => w.terminate() };
}

/** Hoja (1 = primera) cuyo texto dice «unilineal» o «unifilar»; si varias, la que más lo repite. null si ninguna. */
export function hojaUnilineal(textoHoja: string[]): number | null {
  let best: number | null = null, max = 0;
  textoHoja.forEach((t, i) => { const n = (t.match(/unilineal|unifilar/gi) ?? []).length; if (n > max) { max = n; best = i + 1; } });
  return best;
}
/** Hoja completa como imagen JPEG, con su lado mayor de `lado` píxeles (nítida al acercarse en el visor). */
export async function hojaImagen(doc: PDFDocumentProxy, hoja: number, lado = 4096): Promise<{ data: string; w: number; h: number }> {
  const page = await doc.getPage(hoja), { width, height } = page.getViewport({ scale: 1 });
  const cv = await dibujar(doc, hoja, { x0: 0, y0: 0, x1: width, y1: height }, lado / Math.max(width, height));
  return { data: cv.toDataURL('image/jpeg', 0.9), w: cv.width, h: cv.height };
}
/** Dibuja un recorte de una hoja (en puntos) a la escala dada. */
export async function dibujar(doc: PDFDocumentProxy, hoja: number, c: Caja, escala: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(hoja), cv = document.createElement('canvas');
  cv.width = Math.round((c.x1 - c.x0) * escala); cv.height = Math.round((c.y1 - c.y0) * escala);
  const viewport = page.getViewport({ scale: escala, offsetX: -c.x0 * escala, offsetY: -c.y0 * escala });
  await page.render({ canvas: cv, viewport }).promise;
  return cv;
}
