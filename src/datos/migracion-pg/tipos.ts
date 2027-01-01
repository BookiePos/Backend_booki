import type { SQL } from 'drizzle-orm';
import type { PgColumn, PgDatabase, PgQueryResultHKT, PgTable, PgTransaction } from 'drizzle-orm/pg-core';

/**
 * Tipos de la copia Mongo → Postgres (fase 4 de la migración). Ver `README.md`.
 */

/** Conexión Drizzle a Postgres: la de `postgres-js` en producción, la de PGlite en las pruebas. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BdPg = PgDatabase<PgQueryResultHKT, any>;
/** Transacción sobre esa conexión (la que recibe `bd.transaction`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type TxCopia = PgTransaction<PgQueryResultHKT, any, any>;

/** Documento crudo de Mongo (driver nativo, sin Mongoose): `_id` suele ser `ObjectId`. */
export type Documento = Record<string, unknown>;

/** Dónde vive la colección: la base de control o la base `biz_<id>` de una empresa. */
export type Alcance = 'control' | 'empresa';

/** Base de Mongo de donde se lee. */
export type BaseMongo = { tipo: 'control' } | { tipo: 'empresa'; dbName: string };

/** Una fila lista para insertar, con la tabla a la que va. */
export interface FilaDestino {
  tabla: PgTable;
  fila: Record<string, unknown>;
}

export interface ContextoMapeo {
  /** Empresa de la copia en curso (`null` en las colecciones de control). */
  businessId: string | null;
  /** Recibe lo que se copia pero alguien debe saber (campo sin columna, fecha ausente). */
  avisar?: (aviso: string) => void;
}

/**
 * Resultado de convertir un documento. Si trae `problemas`, el documento NO se
 * copia (ni sus hijas) y se reporta con su `_id`: el copiador nunca lo arregla
 * ni lo salta en silencio.
 */
export interface ResultadoMapeo {
  filas: FilaDestino[];
  problemas: string[];
}

/** Hija de la tabla principal (un arreglo embebido que pasa a otra tabla). */
export interface HijaDeCopiador {
  tabla: PgTable;
  /** Campo del documento Mongo con el arreglo (para contar y sumar del lado Mongo). */
  arreglo?: string;
  /** Campos numéricos (mismo nombre en el renglón Mongo y en la columna) que se suman y comparan. */
  sumas?: string[];
}

/** Acceso a las dos bases para una verificación. */
export interface ContextoVerificacion {
  fuente: FuenteMongo;
  base: BaseMongo;
  tx: TxCopia;
  businessId: string | null;
}

/** Una cifra que debe dar igual en Mongo y en Postgres. */
export interface Verificacion {
  nombre: string;
  mongo(c: ContextoVerificacion): Promise<number>;
  pg(c: ContextoVerificacion): Promise<number>;
}

/**
 * Cómo se copia una colección. Para añadir una, declara uno de estos (casi
 * siempre con `directo()` de `definir.ts`) y súmalo a `registro.ts`.
 */
export interface Copiador {
  /** Nombre corto, único. Sale en el informe y en `--solo`. */
  nombre: string;
  alcance: Alcance;
  /** Colección Mongo. */
  coleccion: string;
  /** Filtro Mongo (p. ej. solo las claves `ledger:*` de `counters`). */
  filtro?: Documento;
  /**
   * El mismo filtro del lado Postgres, para tablas que comparten varios copiadores
   * (p. ej. las claves `fe:*` de `sales_counters`): conteos y sumas de la tabla
   * principal miran solo esas filas.
   */
  filtroPg?: SQL;
  /**
   * Columna que guarda el `_id` de Mongo, para contadores: `despues` crea el que falta en Mongo
   * (empresa anterior al contador), así que el conteo mira solo las claves que Mongo tiene. El
   * valor de las creadas lo comprueban las verificaciones del siguiente consecutivo.
   */
  clavePg?: PgColumn;
  /** Tabla destino principal. */
  tabla: PgTable;
  hijas?: HijaDeCopiador[];
  /** Campos numéricos de la tabla principal que se suman y comparan (dinero, cantidades). */
  sumas?: string[];
  /** Función PURA: documento → filas. No toca la base. */
  mapear(doc: Documento, ctx: ContextoMapeo): ResultadoMapeo;
  /** Qué hacer si la fila ya existe: ignorar (por defecto) o actualizar estas columnas. */
  alConflicto?: (tabla: PgTable) => Record<string, unknown>;
  /** Paso final dentro de la transacción de la empresa (p. ej. subir un contador). */
  despues?: (tx: TxCopia, ctx: ContextoMapeo) => Promise<void>;
  /** Verificaciones propias, además de los conteos y las sumas automáticas. */
  verificaciones?: Verificacion[];
}

/** Lectura de Mongo, abstraída para poder probar con un servidor en memoria. */
export interface FuenteMongo {
  /** Empresas de la base de control (`businesses`). */
  empresas(): Promise<Array<{ id: string; dbName: string; nombre: string }>>;
  contar(base: BaseMongo, coleccion: string, filtro?: Documento): Promise<number>;
  /** Documentos en orden de `_id`, por lotes. */
  lotes(base: BaseMongo, coleccion: string, tamano: number, filtro?: Documento): AsyncGenerator<Documento[]>;
  agregar(base: BaseMongo, coleccion: string, pipeline: Documento[]): Promise<Documento[]>;
  /** Nombres de las colecciones que existen en la base (sin vistas ni `system.*`). */
  colecciones(base: BaseMongo): Promise<string[]>;
}

/** Un documento que no se pudo copiar y por qué. */
export interface Problema {
  coleccion: string;
  id: string;
  motivo: string;
}

export interface ResultadoCopiador {
  nombre: string;
  coleccion: string;
  leidos: number;
  /** Filas nuevas en la tabla principal. */
  insertados: number;
  /** Ya estaban (copia repetida). */
  yaEstaban: number;
  problemas: Problema[];
  /** Aviso → cuántas veces salió. No impiden la copia; salen en el informe para revisarlos. */
  avisos: Record<string, number>;
}

export interface FilaVerificada {
  tabla: string;
  concepto: string;
  mongo: number;
  pg: number;
  ok: boolean;
}

/** Documentos de Mongo que ningún copiador del registro lee. */
export interface SinCopiador {
  coleccion: string;
  documentos: number;
}

export interface InformeAlcance {
  /** `control` o el id de la empresa. */
  alcance: string;
  aplicado: boolean;
  /** Se pidió escribir, pero había diferencias: la transacción se deshizo. */
  revertido?: boolean;
  copias: ResultadoCopiador[];
  verificaciones: FilaVerificada[];
  /** Colecciones (o claves de `counters`) con datos que nadie copia. */
  sinCopiador?: SinCopiador[];
  /** Falla que abortó este alcance (la transacción se deshizo). */
  fallo?: string;
}
