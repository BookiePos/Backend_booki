import { Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, getTableColumns, inArray, isNull, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { ContingenciaDocumento } from '../../domain/contingencia';
import type { DianStatus } from '../../domain/einvoicing.constants';
import type {
  CambioDocumento,
  DocumentoElectronicoData,
  FilaColaDocumento,
  NuevoDocumentoElectronico,
} from '../../domain/documento-electronico';
import type {
  DocumentoElectronicoRepository,
  OpcionesLecturaDocumento,
} from '../../domain/repositories/documento-electronico.repository';
import { REPOSO_RECONSULTA_MS } from '../../domain/reconsulta';
import {
  aPlanoEinv,
  ascNulosPrimero,
  insertarTraduciendo,
  isoDe,
  revivirFechas,
  setDeCambio,
} from './comun';
import { electronicDocuments as D } from './einvoicing.schema';

const NOTAS = ['credit_note', 'debit_note'] as const;

/** Columnas del documento, sin `businessId` ni `seq`. */
const { businessId: _b, seq: _s, ...COLUMNAS } = getTableColumns(D);

/**
 * Las mismas columnas, con `respuestaDian` SIN `applicationResponse` (el XML de la
 * DIAN, base64 de hasta ~1 MB): el `-respuestaDian.applicationResponse` de Mongo.
 * Postgres lo quita antes de enviarlo, así que no viaja por la red.
 */
const SIN_APPLICATION_RESPONSE = {
  ...COLUMNAS,
  respuestaDian: sql<Record<string, unknown> | null>`(${D.respuestaDian} - 'applicationResponse')`.as(
    'respuesta_dian',
  ),
};

/** Índices únicos de Postgres → la llave y el nombre del índice de Mongo (lo que lee `tipoDeChoque`). */
const DUPLICADOS = {
  electronic_documents_consecutivo_unico: {
    keyPattern: { 'emisor.nitNorm': 1 as const, prefix: 1 as const, number: 1 as const },
    nombreMongo: 'consecutivo_unico',
  },
  electronic_documents_sale_type_uq: {
    keyPattern: { saleId: 1 as const, type: 1 as const },
    nombreMongo: 'saleId_1_type_1',
  },
  electronic_documents_documento_fiscal_por_venta: {
    keyPattern: { ventaFiscal: 1 as const },
    nombreMongo: 'documento_fiscal_por_venta',
  },
  electronic_documents_origen_nota: { keyPattern: { origenNota: 1 as const }, nombreMongo: 'origen_nota' },
};

/** Valores por defecto de las líneas y asignaciones que Mongoose ponía al crear. */
function conDefaultsDeLinea(l: Record<string, unknown>): Record<string, unknown> {
  return { unitCode: '94', discountAmount: 0, ivaRate: 0, ivaAmount: 0, ...quitarIndefinidos(l) };
}
function conDefaultsDeAsignacion(a: Record<string, unknown>): Record<string, unknown> {
  return { taxRate: 0, taxAmount: 0, ...quitarIndefinidos(a) };
}
function quitarIndefinidos(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

/** Documento nuevo → valores de la fila: solo columnas conocidas, con el `trim`/`uppercase` del prefijo. También lo usa la copia Mongo → Postgres (`datos/migracion-pg`). */
export function valoresNuevos(datos: NuevoDocumentoElectronico, empresa: string): typeof D.$inferInsert {
  const columnas = COLUMNAS as Record<string, { columnType: string }>;
  const v: Record<string, unknown> = {};
  for (const [k, valor] of Object.entries(datos)) {
    if (k === '_id' || k === 'id' || !(k in columnas) || valor === undefined || valor === null) continue;
    if (k === 'createdAt' || k === 'updatedAt') continue;
    v[k] = columnas[k]!.columnType === 'PgTimestamp' && !(valor instanceof Date) ? new Date(valor as string) : valor;
  }
  if (typeof v.prefix === 'string') v.prefix = v.prefix.trim().toUpperCase();
  if (Array.isArray(v.lines)) v.lines = (v.lines as Record<string, unknown>[]).map(conDefaultsDeLinea);
  if (Array.isArray(v.asignaciones)) {
    v.asignaciones = (v.asignaciones as Record<string, unknown>[]).map(conDefaultsDeAsignacion);
  }
  // Las referencias se guardan siempre como la cadena hex.
  for (const r of ['saleId', 'sedeId', 'ventaFiscal', 'referenceId', 'notaDeVenta']) {
    if (v[r] !== undefined) v[r] = String(v[r]);
  }
  const id = datos._id ?? datos.id;
  return { ...v, id: id != null ? String(id) : nuevoId(), businessId: empresa } as typeof D.$inferInsert;
}

const plano = (fila: object): DocumentoElectronicoData => aPlanoEinv<DocumentoElectronicoData>(fila);

/** Libre o vencido (`bloqueoHasta: null` o `<= ahora`). */
const sinBloqueoVigente = (ahora: Date): SQL => or(isNull(D.bloqueoHasta), lte(D.bloqueoHasta, ahora))!;

/** La contingencia existe (`'contingencia.tipo': { $exists: true }`). */
const conContingencia = sql`(${D.contingencia} -> 'tipo') is not null`;
/** Contingencia sin cerrar (`'contingencia.cerradaAt': null`: ausente o nulo). */
const contingenciaAbierta = sql`(${D.contingencia} ->> 'cerradaAt') is null`;
const declaradaAt = sql`(${D.contingencia} ->> 'declaradaAt')::timestamptz`;

/** Documentos electrónicos sobre Postgres (`app.electronic_documents`). */
@Injectable()
export class DocumentoElectronicoPgRepository implements DocumentoElectronicoRepository {
  constructor(private readonly pg: PostgresService) {}

  private de(empresa: string, ...condiciones: (SQL | undefined)[]): SQL {
    return and(eq(D.businessId, empresa), ...condiciones)!;
  }

  private columnas(opciones: OpcionesLecturaDocumento = {}) {
    return opciones.sinApplicationResponse ? SIN_APPLICATION_RESPONSE : COLUMNAS;
  }

  /** Un solo documento (el primero en orden natural, como `findOne`). */
  private async uno(where: SQL, opciones: OpcionesLecturaDocumento = {}, orden: SQL[] = [asc(D.seq)]) {
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select(this.columnas(opciones))
        .from(D)
        .where(where)
        .orderBy(...orden)
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  private async varios(where: SQL, orden: SQL[] = [asc(D.seq)], limite?: number, opciones: OpcionesLecturaDocumento = {}) {
    const filas = await this.pg.tenantTx((tx) => {
      const q = tx
        .select(this.columnas(opciones))
        .from(D)
        .where(where)
        .orderBy(...orden);
      return limite === undefined ? q : q.limit(limite);
    });
    return filas.map(plano);
  }

  /** `update … where <condición> returning`: una sola sentencia; `null` si la condición no se cumplía. */
  private async actualizar(where: SQL, set: Record<string, unknown>): Promise<DocumentoElectronicoData | null> {
    const cambios = Object.keys(set).length > 0 ? set : { updatedAt: new Date() };
    // Un update también puede chocar con un índice único (p. ej. volver a ocupar el
    // predecesor u origen de nota): se traduce como en los inserts (auditoría).
    const [fila] = await insertarTraduciendo(
      () => this.pg.tenantTx((tx) => tx.update(D).set(cambios).where(where).returning(COLUMNAS)),
      DUPLICADOS,
    );
    return fila ? plano(fila) : null;
  }

  /** Como `actualizar`, pero solo dice si encontró el documento (el `matchedCount` de Mongo). */
  private async tocar(where: SQL, set: Record<string, unknown>): Promise<boolean> {
    const cambios = Object.keys(set).length > 0 ? set : { updatedAt: new Date() };
    const filas = await insertarTraduciendo(
      () => this.pg.tenantTx((tx) => tx.update(D).set(cambios).where(where).returning({ id: D.id })),
      DUPLICADOS,
    );
    return filas.length > 0;
  }

  // ── Emisión ───────────────────────────────────────────────────────────────

  async crear(datos: NuevoDocumentoElectronico): Promise<DocumentoElectronicoData> {
    const empresa = empresaParaConsulta();
    const valores = valoresNuevos(datos, empresa);
    const [fila] = await insertarTraduciendo(
      () => this.pg.tenantTx((tx) => tx.insert(D).values(valores).returning(COLUMNAS)),
      DUPLICADOS,
    );
    return plano(fila!);
  }

  async buscarPorId(id: string, opciones: OpcionesLecturaDocumento = {}): Promise<DocumentoElectronicoData | null> {
    if (!esIdValido(id)) return null;
    return this.uno(this.de(empresaParaConsulta(), eq(D.id, id)), opciones);
  }

  async listarDeSede(sedeId: string, limite: number): Promise<DocumentoElectronicoData[]> {
    return this.varios(
      this.de(empresaParaConsulta(), eq(D.sedeId, sedeId)),
      [desc(D.createdAt), desc(D.seq)],
      limite,
      { sinApplicationResponse: true },
    );
  }

  async mayorNumeroEmitido(prefijo: string | null, nitNorm: string, nit: string | undefined): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ number: D.number })
        .from(D)
        .where(
          this.de(
            empresa,
            prefijo === null ? isNull(D.prefix) : eq(D.prefix, prefijo),
            // `nitNorm` en los nuevos; `nit` tal cual en los que aún no se rellenaron.
            or(
              sql`(${D.emisor} ->> 'nitNorm') = ${nitNorm}`,
              nit === undefined ? sql`(${D.emisor} ->> 'nit') is null` : sql`(${D.emisor} ->> 'nit') = ${nit}`,
            ),
          ),
        )
        .orderBy(desc(D.number))
        .limit(1),
    );
    return fila?.number ?? 0;
  }

  async idsDeContingencia(ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: D.id })
        .from(D)
        .where(this.de(empresa, inArray(D.id, [...ids]), conContingencia))
        .orderBy(asc(D.seq)),
    );
    return filas.map((f) => f.id);
  }

  /**
   * En Mongo este filtro comparaba cadenas contra los `referenceId` guardados como
   * ObjectId y nunca encontraba nada (fallo conocido de main). En Postgres todo es
   * texto y cuenta bien: no se reproduce el fallo a propósito.
   */
  async referenciasDeNotasNoAceptadas(ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ referenceId: D.referenceId })
        .from(D)
        .where(
          this.de(empresa, inArray(D.type, [...NOTAS]), inArray(D.referenceId, [...ids]), ne(D.dianStatus, 'accepted')),
        )
        .orderBy(asc(D.seq)),
    );
    return filas.map((n) => String(n.referenceId));
  }

  async buscarDeVenta(saleId: string, tipo: string): Promise<DocumentoElectronicoData | null> {
    return this.uno(this.de(empresaParaConsulta(), eq(D.saleId, saleId), eq(D.type, tipo as DocumentoElectronicoData['type'])));
  }

  async buscarDeVentaEntre(saleId: string, tipos: readonly string[]): Promise<DocumentoElectronicoData | null> {
    if (tipos.length === 0) return null;
    return this.uno(
      this.de(empresaParaConsulta(), eq(D.saleId, saleId), inArray(D.type, [...tipos] as DocumentoElectronicoData['type'][])),
    );
  }

  async ultimoDeVentaEntre(saleId: string, tipos: readonly string[]): Promise<DocumentoElectronicoData | null> {
    if (tipos.length === 0) return null;
    return this.uno(
      this.de(empresaParaConsulta(), eq(D.saleId, saleId), inArray(D.type, [...tipos] as DocumentoElectronicoData['type'][])),
      {},
      [desc(D.createdAt), desc(D.seq)],
    );
  }

  async buscarVigenteDeVenta(saleId: string): Promise<DocumentoElectronicoData | null> {
    return this.uno(this.de(empresaParaConsulta(), eq(D.ventaFiscal, saleId)));
  }

  async buscarPorOrigenNota(origen: string, opciones: OpcionesLecturaDocumento = {}): Promise<DocumentoElectronicoData | null> {
    return this.uno(this.de(empresaParaConsulta(), eq(D.origenNota, origen)), opciones);
  }

  async liberarOrigenRechazado(id: string, origen: string, nuevoOrigen: string): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id), eq(D.dianStatus, 'rejected'), eq(D.origenNota, origen)),
      { origenNota: nuevoOrigen },
    );
  }

  async notasCreditoVivasDe(documentoId: string): Promise<DocumentoElectronicoData[]> {
    return this.varios(
      this.de(
        empresaParaConsulta(),
        eq(D.type, 'credit_note'),
        ne(D.dianStatus, 'rejected'),
        // Tope cruzado (Fase 6C): también lo que una nota sin referencia le asignó.
        or(
          eq(D.referenceId, documentoId),
          sql`${D.asignaciones} @> ${JSON.stringify([{ referenceId: documentoId }])}::jsonb`,
        ),
      ),
    );
  }

  async facturasDelAdquiriente(f: {
    sedeId: string;
    docNumbers: readonly string[];
    desde: string;
    hasta: string;
  }): Promise<DocumentoElectronicoData[]> {
    if (f.docNumbers.length === 0) return [];
    return this.varios(
      this.de(
        empresaParaConsulta(),
        eq(D.type, 'invoice'),
        eq(D.sedeId, f.sedeId),
        inArray(sql`(${D.adquiriente} ->> 'docNumber')`, [...f.docNumbers]),
        // Comparación de texto binaria, la de Mongo.
        sql`${D.issueDate} collate "C" >= ${f.desde}`,
        sql`${D.issueDate} collate "C" <= ${f.hasta}`,
        ne(D.dianStatus, 'rejected'),
      ),
      [sql`${D.issueDate} collate "C" desc`, desc(D.createdAt), desc(D.seq)],
    );
  }

  async tomarCandadoNotas(id: string, token: string, hasta: Date, ahora: Date): Promise<boolean> {
    return this.tocar(
      this.de(
        empresaParaConsulta(),
        eq(D.id, id),
        or(isNull(D.candadoNotas), sql`(${D.candadoNotas} ->> 'hasta')::timestamptz < ${ahora}`),
      ),
      // `timestamps: false` en Mongo: el candado no mueve `updatedAt`.
      { candadoNotas: { token, hasta }, updatedAt: sql`${D.updatedAt}` },
    );
  }

  async soltarCandadoNotas(id: string, token: string): Promise<boolean> {
    return this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id), sql`(${D.candadoNotas} ->> 'token') = ${token}`),
      { candadoNotas: null, updatedAt: sql`${D.updatedAt}` },
    );
  }

  // ── Transmisión ───────────────────────────────────────────────────────────

  async colaReconsulta(ahora: Date, tiposSinContingencia: readonly string[], tope: number): Promise<FilaColaDocumento[]> {
    const corte = new Date(ahora.getTime() - REPOSO_RECONSULTA_MS);
    const empresa = empresaParaConsulta();
    // `filtroColaReconsulta`: `sent` de cualquier tipo, más las notas firmadas con XML que no salieron.
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: D.id, reconsultadoAt: D.reconsultadoAt })
        .from(D)
        .where(
          this.de(
            empresa,
            or(
              and(eq(D.dianStatus, 'sent'), lte(D.enviadoAt, corte)),
              and(
                eq(D.dianStatus, 'signed'),
                sql`${D.xmlPath} > ''`,
                lte(D.updatedAt, corte),
                tiposSinContingencia.length > 0
                  ? inArray(D.type, [...tiposSinContingencia] as DocumentoElectronicoData['type'][])
                  : sql`false`,
              ),
            ),
            sinBloqueoVigente(ahora),
          ),
        )
        .orderBy(ascNulosPrimero(D.reconsultadoAt), ascNulosPrimero(D.enviadoAt), asc(D.seq))
        .limit(tope),
    );
    return filas.map((f) => ({ id: f.id, reconsultadoAt: f.reconsultadoAt ?? undefined }));
  }

  async notasDraftColgadas(ahora: Date, tope: number): Promise<(FilaColaDocumento & { referenceId?: string })[]> {
    const corte = new Date(ahora.getTime() - REPOSO_RECONSULTA_MS);
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: D.id, reconsultadoAt: D.reconsultadoAt, referenceId: D.referenceId })
        .from(D)
        .where(
          this.de(empresa, inArray(D.type, [...NOTAS]), eq(D.dianStatus, 'draft'), lte(D.createdAt, corte), sinBloqueoVigente(ahora)),
        )
        .orderBy(ascNulosPrimero(D.reconsultadoAt), asc(D.createdAt), asc(D.seq))
        .limit(tope),
    );
    return filas.map((f) => ({
      id: f.id,
      reconsultadoAt: f.reconsultadoAt ?? undefined,
      ...(f.referenceId ? { referenceId: f.referenceId } : {}),
    }));
  }

  async contingenciaDe(id: string): Promise<{ contingencia?: { tipo?: string } } | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select({ id: D.id, contingencia: D.contingencia }).from(D).where(this.de(empresa, eq(D.id, id))),
    );
    if (!fila) return null;
    return { _id: fila.id, ...(fila.contingencia ? { contingencia: revivirFechas(fila.contingencia) } : {}) } as {
      contingencia?: { tipo?: string };
    };
  }

  async resumenDe(
    id: string,
  ): Promise<{ dianStatus?: string; contingencia?: { tipo?: string }; fullNumber?: string } | null> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: D.id, dianStatus: D.dianStatus, contingencia: D.contingencia, fullNumber: D.fullNumber })
        .from(D)
        .where(this.de(empresa, eq(D.id, id))),
    );
    if (!fila) return null;
    return {
      _id: fila.id,
      dianStatus: fila.dianStatus,
      ...(fila.contingencia ? { contingencia: revivirFechas(fila.contingencia) } : {}),
      fullNumber: fila.fullNumber,
    } as { dianStatus?: string; contingencia?: { tipo?: string }; fullNumber?: string };
  }

  async marcarReconsultado(id: string): Promise<void> {
    await this.tocar(this.de(empresaParaConsulta(), eq(D.id, id)), { reconsultadoAt: new Date() });
  }

  async tomarBloqueo(
    id: string,
    estado: DianStatus,
    bloqueo: string,
    hasta: Date,
    ahora: Date,
  ): Promise<DocumentoElectronicoData | null> {
    return this.actualizar(
      this.de(
        empresaParaConsulta(),
        eq(D.id, id),
        eq(D.dianStatus, estado),
        or(isNull(D.bloqueoTransmision), lte(D.bloqueoHasta, ahora)),
      ),
      { bloqueoTransmision: bloqueo, bloqueoHasta: hasta },
    );
  }

  async soltarBloqueo(id: string, bloqueo: string): Promise<void> {
    await this.tocar(this.de(empresaParaConsulta(), eq(D.id, id), eq(D.bloqueoTransmision, bloqueo)), {
      bloqueoTransmision: null,
      bloqueoHasta: null,
    });
  }

  async escribirConBloqueo(
    id: string,
    desde: DianStatus,
    bloqueo: string,
    cambio: CambioDocumento,
  ): Promise<DocumentoElectronicoData | null> {
    return this.actualizar(
      this.de(empresaParaConsulta(), eq(D.id, id), eq(D.dianStatus, desde), eq(D.bloqueoTransmision, bloqueo)),
      setDeCambio(D, cambio),
    );
  }

  async anotarSinRed(
    id: string,
    estado: DianStatus,
    ultimoIntentoSinRed: Record<string, unknown>,
    bloqueo?: string,
  ): Promise<void> {
    await this.tocar(
      this.de(
        empresaParaConsulta(),
        eq(D.id, id),
        eq(D.dianStatus, estado),
        bloqueo
          ? eq(D.bloqueoTransmision, bloqueo)
          : or(isNull(D.bloqueoTransmision), lte(D.bloqueoHasta, new Date())),
      ),
      { ultimoIntentoSinRed },
    );
  }

  private notasAbiertasDe(empresa: string, documentoId: string): SQL {
    return this.de(empresa, eq(D.referenceId, documentoId), inArray(D.type, [...NOTAS]), ne(D.dianStatus, 'accepted'));
  }

  async notasPendientesDe(documentoId: string): Promise<DocumentoElectronicoData[]> {
    return this.varios(this.notasAbiertasDe(empresaParaConsulta(), documentoId), [asc(D.createdAt), asc(D.seq)]);
  }

  async contarNotasAbiertasDe(documentoId: string): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select({ n: count() }).from(D).where(this.notasAbiertasDe(empresa, documentoId)),
    );
    return Number(fila?.n ?? 0);
  }

  async cerrarContingencia(id: string, cerradaAt: Date): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id), eq(D.dianStatus, 'accepted')),
      setDeCambio(D, { $set: { 'contingencia.cerradaAt': cerradaAt } }),
    );
  }

  async colaContingencia(ahora: Date, limite: number): Promise<string[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: D.id })
        .from(D)
        .where(
          this.de(
            empresa,
            conContingencia,
            contingenciaAbierta,
            inArray(D.dianStatus, ['contingency', 'draft', 'signed', 'accepted']),
            sinBloqueoVigente(ahora),
          ),
        )
        .orderBy(ascNulosPrimero(D.reconsultadoAt), ascNulosPrimero(declaradaAt), asc(D.seq))
        .limit(limite),
    );
    return filas.map((d) => d.id);
  }

  // ── Entrega y correo ──────────────────────────────────────────────────────

  async marcarEntrega(id: string, poner: Record<string, unknown>): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id), eq(D.dianStatus, 'accepted')),
      setDeCambio(D, { $set: poner }),
    );
  }

  async reservarEntregaContingencia(id: string, reservadaVista: Date | string | undefined, ahora: Date): Promise<boolean> {
    const empresa = empresaParaConsulta();
    if (reservadaVista) {
      return this.tocar(
        this.de(
          empresa,
          eq(D.id, id),
          eq(D.dianStatus, 'contingency'),
          sql`(${D.entregaContingencia} ->> 'reservadaAt') = ${isoDe(reservadaVista)}`,
          sql`(${D.entregaContingencia} -> 'archivosAt') is null`,
        ),
        setDeCambio(D, { $set: { 'entregaContingencia.reservadaAt': ahora } }),
      );
    }
    return this.tocar(
      this.de(empresa, eq(D.id, id), eq(D.dianStatus, 'contingency'), isNull(D.entregaContingencia)),
      { entregaContingencia: { reservadaAt: ahora } },
    );
  }

  async marcarArchivosContingencia(id: string, poner: Record<string, unknown>): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id), eq(D.dianStatus, 'contingency')),
      setDeCambio(D, { $set: poner }),
    );
  }

  async reservarCorreoContingencia(id: string, correoAtVisto: Date | string | undefined, ahora: Date): Promise<boolean> {
    const ec = D.entregaContingencia;
    return this.tocar(
      this.de(
        empresaParaConsulta(),
        eq(D.id, id),
        // `correoEnviado: { $nin: [true, 'ambiguo'] }`: ausente, nulo o false.
        sql`coalesce((${ec} -> 'correoEnviado') not in ('true'::jsonb, '"ambiguo"'::jsonb), true)`,
        correoAtVisto
          ? sql`(${ec} ->> 'correoAt') = ${isoDe(correoAtVisto)}`
          : sql`(${ec} -> 'correoAt') is null`,
      ),
      setDeCambio(D, {
        $set: { 'entregaContingencia.correoAt': ahora },
        $inc: { 'entregaContingencia.correoIntentos': 1 },
      }),
    );
  }

  async marcarCorreoContingencia(id: string, enviado: boolean | 'ambiguo'): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id)),
      setDeCambio(D, { $set: { 'entregaContingencia.correoEnviado': enviado } }),
    );
  }

  async reservarEnvioCorreo(id: string, ahora: Date, maxEnvios: number, esperaMs: number): Promise<boolean> {
    const ce = D.correoEntrega;
    return this.tocar(
      this.de(
        empresaParaConsulta(),
        eq(D.id, id),
        eq(D.dianStatus, 'accepted'),
        sql`((${ce} -> 'envios') is null or (${ce} ->> 'envios')::numeric < ${maxEnvios})`,
        sql`((${ce} -> 'ultimoAt') is null or (${ce} ->> 'ultimoAt')::timestamptz <= ${new Date(ahora.getTime() - esperaMs)})`,
      ),
      setDeCambio(D, { $inc: { 'correoEntrega.envios': 1 }, $set: { 'correoEntrega.ultimoAt': ahora } }),
    );
  }

  async devolverEnvioCorreo(id: string): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id), sql`(${D.correoEntrega} ->> 'envios')::numeric > 0`),
      setDeCambio(D, { $inc: { 'correoEntrega.envios': -1 } }),
    );
  }

  async anotarCorreoEnviado(
    id: string,
    correo: { ultimoPara: string; personalizado: boolean; ultimoId: string | null },
  ): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(D.id, id)),
      setDeCambio(D, {
        $set: {
          'correoEntrega.ultimoPara': correo.ultimoPara,
          'correoEntrega.personalizado': correo.personalizado,
          'correoEntrega.ultimoId': correo.ultimoId,
        },
      }),
    );
  }

  // ── Barridos ──────────────────────────────────────────────────────────────

  async contarContingenciasAbiertas(): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select({ n: count() }).from(D).where(this.de(empresa, conContingencia, contingenciaAbierta)),
    );
    return Number(fila?.n ?? 0);
  }

  async contingenciasAbiertas(
    tope: number,
  ): Promise<{ id?: string; fullNumber?: string; dianStatus?: string; contingencia?: ContingenciaDocumento }[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: D.id, fullNumber: D.fullNumber, dianStatus: D.dianStatus, contingencia: D.contingencia })
        .from(D)
        .where(this.de(empresa, conContingencia, contingenciaAbierta))
        .orderBy(ascNulosPrimero(declaradaAt), asc(D.seq))
        .limit(tope),
    );
    return filas.map((f) => ({
      fullNumber: f.fullNumber,
      dianStatus: f.dianStatus,
      ...(f.contingencia ? { contingencia: revivirFechas(f.contingencia) as unknown as ContingenciaDocumento } : {}),
      id: f.id,
    }));
  }

  async notasRechazadasDe(ids: readonly string[], tope: number): Promise<{ fullNumber?: string; referenceNumber?: string }[]> {
    if (ids.length === 0) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ _id: D.id, fullNumber: D.fullNumber, referenceNumber: D.referenceNumber })
        .from(D)
        .where(this.de(empresa, inArray(D.type, [...NOTAS]), eq(D.dianStatus, 'rejected'), inArray(D.referenceId, [...ids])))
        .orderBy(asc(D.seq))
        .limit(tope),
    );
    return filas.map((f) => ({
      _id: f._id,
      fullNumber: f.fullNumber,
      ...(f.referenceNumber != null ? { referenceNumber: f.referenceNumber } : {}),
    }));
  }

  private notasDraftAntesDe(empresa: string, limite: Date): SQL {
    return this.de(empresa, inArray(D.type, [...NOTAS]), eq(D.dianStatus, 'draft'), sql`${D.createdAt} < ${limite}`);
  }

  async contarNotasDraftAntesDe(limite: Date): Promise<number> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx.select({ n: count() }).from(D).where(this.notasDraftAntesDe(empresa, limite)),
    );
    return Number(fila?.n ?? 0);
  }

  async numerosNotasDraftAntesDe(limite: Date, muestra: number): Promise<(string | undefined)[]> {
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ fullNumber: D.fullNumber })
        .from(D)
        .where(this.notasDraftAntesDe(empresa, limite))
        .orderBy(asc(D.createdAt), asc(D.seq))
        .limit(muestra),
    );
    return filas.map((d) => d.fullNumber);
  }
}
