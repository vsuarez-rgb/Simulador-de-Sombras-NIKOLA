// Datos del informe PDF, separados del dibujo: cada valor dice de dónde sale.
import type { Site } from '../engine/project';
import type { Decision } from './veredicto';

/**
 * calculado  – sale de la simulación
 * entrada    – dato del proyecto (geometría, fichas, coordenadas) o del archivo de clima
 * supuesto   – parámetro fijo que el usuario (o el simulador) supone; el motor no lo calcula
 * no_modelado – el simulador no lo tiene: nunca lleva número, solo el motivo
 */
export type Dato<T = number> =
  | { tipo: 'calculado' | 'entrada' | 'supuesto'; valor: T; nota?: string }
  | { tipo: 'no_modelado'; motivo: string };
export type TipoDato = Dato['tipo'];
export const calc = <T>(valor: T, nota?: string): Dato<T> => ({ tipo: 'calculado', valor, nota });
export const entrada = <T>(valor: T, nota?: string): Dato<T> => ({ tipo: 'entrada', valor, nota });
export const supuesto = <T>(valor: T, nota?: string): Dato<T> => ({ tipo: 'supuesto', valor, nota });
export const noModelado = (motivo: string): Dato<never> => ({ tipo: 'no_modelado', motivo });

/** 12 valores mensuales y el anual (suma, media o cociente, según la magnitud). */
export interface Serie { mes: number[]; anual: number }
export interface Fila { etiqueta: string; dato: Dato<string> }
export interface Kpi { etiqueta: string; dato: Dato; unidad: string; dec: number; nota: string }
export interface CampoRep { nombre: string; modulos: number; kwp: number; tilt: number; azim: number; montaje: string }
export interface TablaInclinado { campo: string; tilt: number; azim: number; Gim: Dato<Serie>; Gid: Dato<Serie>; Did: Dato<Serie>; Rid: Dato<Serie>; Shloss: Dato<Serie> }
export interface Produccion { Esm: Dato<Serie>; Esd: Dato<Serie>; Etm: Dato<Serie>; Eshare: Dato<Serie>; PR: Dato<Serie> }
/** Paso del árbol de pérdidas. energia, perdida en kWh/kWp; pct = pérdida / paso anterior; acum = energia / incidente. */
export interface Paso { nombre: string; dato: Dato<{ energia: number; perdida: number; pct: number; acum: number }> }

export type P2 = [number, number];
/** Planta del modelo en metros: X Este, Y Norte. */
export interface Planta {
  volumenes: { nombre: string; muros: P2[]; alero: P2[]; cumbrera: P2[] | null }[];
  objetos: { nombre: string; pts: P2[] }[];
  cables: P2[][];
  modulos: { id: string; campo: number; pts: P2[] }[];
}
export interface Horizonte { campo: string; modulo: string; mask: Uint8Array | null }
export interface ModuloRep { id: string; campo: string; string: string | null; mppt: number | null; opt: boolean; kwh: number | null; sombra: number; irr: number; elec: number }
export interface StringRep { nombre: string; modulos: number; mppt: number; vmp: number; vocFrio: number; vmpPico: number; kwh: number; perdida: number; avisos: string[] }
export interface PerdMes { irr: number; mod: number; str: number; win: number }

/** Valores mensuales de otro informe (p. ej. Solargis) cargados por el usuario. Gim se compara con un campo. */
export interface Referencia { nombre: string; campo: number; Gim?: number[]; Esm?: number[] }
export interface Comparacion { nombre: string; filas: { titulo: string; unidad: string; nikola: Serie; ref: Serie }[]; notas: string[] }

export interface ReportData {
  /** marca de agua del modo de prueba; null en un informe real */
  marcaAgua: string | null;
  numero: string; fecha: Date; version: string; commit: string; proyecto: string;
  /** avisos destacados de la página 1 */
  avisos: string[];
  /** conclusión y escenarios en AC; null si no hay energía calculada o faltan los escenarios */
  decision: Decision | null;
  site: Site; anio: number;
  emplazamiento: Fila[]; sistema: Fila[];
  /** cómo se agrupan módulos en campos, inclinado, horizontes y mapas: por campo, o por string (plano importado) */
  agrupado: 'campo' | 'string';
  campos: CampoRep[]; kpis: Kpi[];
  planta: Planta | null;
  /** qué tapa la zona gris del diagrama solar y si incluye el horizonte lejano */
  notaHorizonte: string;
  horizontes: Horizonte[];
  clima: { fuente: string; periodo: string; Ghm: Dato<Serie>; Ghd: Dato<Serie>; Dhd: Dato<Serie>; T24: Dato<Serie> };
  inclinado: TablaInclinado[];
  produccion: Produccion | null;
  arbol: Paso[];
  /** de mayor a menor pérdida eléctrica; null si no hay detalle por módulo */
  modulos: ModuloRep[] | null;
  /** pérdida eléctrica por módulo (fracción), en el orden de `planta.modulos` */
  perdidaModulo: number[] | null;
  strings: StringRep[] | null; avisosElec: string[];
  perdidaMensual: PerdMes[] | null;
  comparacion: Comparacion | null;
  metodos: string[]; supuestos: string[]; limitaciones: string[];
}
