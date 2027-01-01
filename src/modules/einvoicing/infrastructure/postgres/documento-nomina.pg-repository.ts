import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, getTableColumns, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { esIdValido, nuevoId } from '../../../../shared/db/ids';
import { PostgresService } from '../../../../shared/db/postgres.module';
import { empresaParaConsulta } from '../../../../shared/db/tenancy';
import type { DianStatus } from '../../domain/einvoicing.constants';
import type { CambioDocumento, FilaColaDocumento } from '../../domain/documento-electronico';
import type {
  DocumentoNominaAceptado,
  DocumentoNominaData,
  IdentidadDocumentoNomina,
} from '../../domain/documento-nomina';
import type { DocumentoNominaRepository } from '../../domain/repositories/documento-nomina.repository';
import { REPOSO_RECONSULTA_MS } from '../../domain/reconsulta';
import { aPlanoEinv, ascNulosPrimero, insertarTraduciendo, setDeCambio } from './comun';
import { payrollEDocuments as N } from './einvoicing.schema';

const { businessId: _b, seq: _s, ...COLUMNAS } = getTableColumns(N);

/** Índices únicos de Postgres → llave y nombre del índice de Mongo (lo que lee el servicio). */
const DUPLICADOS = {
  payroll_e_documents_nomina_consecutivo_unico: {
    keyPattern: { 'emisor.nitNorm': 1 as const, prefix: 1 as const, number: 1 as const },
    nombreMongo: 'nomina_consecutivo_unico',
  },
  payroll_e_documents_nomina_102_vigente_unico: {
    keyPattern: { 'emisor.nitNorm': 1 as const, periodo: 1 as const, 'empleado.docNumber': 1 as const },
    nombreMongo: 'nomina_102_vigente_unico',
  },
  payroll_e_documents_nomina_103_un_ajuste_por_predecesor: {
    keyPattern: { 'emisor.nitNorm': 1 as const, 'predecesor.cune': 1 as const },
    nombreMongo: 'nomina_103_un_ajuste_por_predecesor',
  },
};

const nitNormDe = sql`(${N.emisor} ->> 'nitNorm')`;
const docNumberDe = sql`(${N.empleado} ->> 'docNumber')`;
const employeeIdDe = sql`(${N.empleado} ->> 'employeeId')`;
const predecesorCuneDe = sql`(${N.predecesor} ->> 'cune')`;

/** Subdocumento con las referencias como cadena y sin los `undefined`. */
function subdoc(v: unknown, refs: readonly string[] = []): unknown {
  if (!v || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (x === undefined) continue;
    out[k] = refs.includes(k) && x !== null ? String(x) : x;
  }
  return out;
}

/** Documento nuevo → fila: solo columnas conocidas, con el `trim`/`uppercase` del prefijo. También lo usa la copia Mongo → Postgres (`datos/migracion-pg`). */
export function valoresNuevos(datos: Record<string, unknown>, empresa: string): typeof N.$inferInsert {
  const columnas = COLUMNAS as Record<string, { columnType: string }>;
  const v: Record<string, unknown> = {};
  for (const [k, valor] of Object.entries(datos)) {
    if (k === '_id' || k === 'id' || k === 'createdAt' || k === 'updatedAt') continue;
    if (!(k in columnas) || valor === undefined || valor === null) continue;
    v[k] = columnas[k]!.columnType === 'PgTimestamp' && !(valor instanceof Date) ? new Date(valor as string) : valor;
  }
  if (typeof v.prefix === 'string') v.prefix = v.prefix.trim().toUpperCase();
  if (v.sedeId !== undefined) v.sedeId = String(v.sedeId);
  if (v.raizId !== undefined) v.raizId = String(v.raizId);
  if (v.empleado !== undefined) v.empleado = subdoc(v.empleado, ['employeeId']);
  if (v.predecesor !== undefined) v.predecesor = subdoc(v.predecesor, ['documentId']);
  const id = datos._id ?? datos.id;
  return { ...v, id: id != null ? String(id) : nuevoId(), businessId: empresa } as typeof N.$inferInsert;
}

const plano = (fila: object): DocumentoNominaData => aPlanoEinv<DocumentoNominaData>(fila);

/** Documentos de nómina electrónica sobre Postgres (`app.payroll_e_documents`). */
@Injectable()
export class DocumentoNominaPgRepository implements DocumentoNominaRepository {
  constructor(private readonly pg: PostgresService) {}

  private de(empresa: string, ...condiciones: (SQL | undefined)[]): SQL {
    return and(eq(N.businessId, empresa), ...condiciones)!;
  }

  private async uno(where: SQL, orden: SQL[] = [asc(N.seq)]): Promise<DocumentoNominaData | null> {
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select(COLUMNAS)
        .from(N)
        .where(where)
        .orderBy(...orden)
        .limit(1),
    );
    return fila ? plano(fila) : null;
  }

  private async varios(where: SQL, orden: SQL[] = [asc(N.seq)]): Promise<DocumentoNominaData[]> {
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select(COLUMNAS)
        .from(N)
        .where(where)
        .orderBy(...orden),
    );
    return filas.map(plano);
  }

  /** `update … where <condición> returning`: una sola sentencia; `null` si la condición no se cumplía. */
  private async actualizar(where: SQL, set: Record<string, unknown>): Promise<DocumentoNominaData | null> {
    const cambios = Object.keys(set).length > 0 ? set : { updatedAt: new Date() };
    // Un update también puede chocar con un índice único (p. ej. volver a ocupar el
    // predecesor u origen de nota): se traduce como en los inserts (auditoría).
    const [fila] = await insertarTraduciendo(
      () => this.pg.tenantTx((tx) => tx.update(N).set(cambios).where(where).returning(COLUMNAS)),
      DUPLICADOS,
    );
    return fila ? plano(fila) : null;
  }

  private async tocar(where: SQL, set: Record<string, unknown>): Promise<void> {
    await insertarTraduciendo(() => this.pg.tenantTx((tx) => tx.update(N).set(set).where(where)), DUPLICADOS);
  }

  async buscarPorId(id: string): Promise<DocumentoNominaData | null> {
    if (!esIdValido(id)) return null;
    return this.uno(this.de(empresaParaConsulta(), eq(N.id, id)));
  }

  async buscarPorIdentidad(ident: IdentidadDocumentoNomina): Promise<DocumentoNominaData | null> {
    const empresa = empresaParaConsulta();
    const comun = [sql`${nitNormDe} = ${ident.nitNorm}`, eq(N.tipoXml, ident.tipoXml), eq(N.vigente, true)];
    return this.uno(
      ident.clase === 'individual'
        ? this.de(empresa, ...comun, eq(N.periodo, ident.periodo), sql`${docNumberDe} = ${ident.docNumber}`)
        : this.de(
            empresa,
            ...comun,
            sql`${predecesorCuneDe} = ${ident.predecesorCune}`,
            eq(N.tipoNota, ident.tipoNota as 1 | 2),
          ),
    );
  }

  async buscarPorCune(nitNorm: string, cune: string): Promise<DocumentoNominaData | null> {
    return this.uno(this.de(empresaParaConsulta(), sql`${nitNormDe} = ${nitNorm}`, eq(N.cune, cune)));
  }

  async ajusteQueOcupa(nitNorm: string, predecesorCune: string): Promise<DocumentoNominaData | null> {
    return this.uno(
      this.de(
        empresaParaConsulta(),
        sql`${nitNormDe} = ${nitNorm}`,
        sql`${predecesorCuneDe} = ${predecesorCune}`,
        eq(N.tipoXml, '103'),
        eq(N.ocupaPredecesor, true),
      ),
    );
  }

  async crear(datos: Record<string, unknown>): Promise<DocumentoNominaData> {
    const empresa = empresaParaConsulta();
    const valores = valoresNuevos(datos, empresa);
    const [fila] = await insertarTraduciendo(
      () => this.pg.tenantTx((tx) => tx.insert(N).values(valores).returning(COLUMNAS)),
      DUPLICADOS,
    );
    return plano(fila!);
  }

  async colaReconsulta(ahora: Date, limite: number): Promise<FilaColaDocumento[]> {
    const corte = new Date(ahora.getTime() - REPOSO_RECONSULTA_MS);
    const empresa = empresaParaConsulta();
    // `filtroColaReconsulta` sin tipos: la nómina no tiene contingencia.
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: N.id })
        .from(N)
        .where(
          this.de(
            empresa,
            or(
              and(eq(N.dianStatus, 'sent'), lte(N.enviadoAt, corte)),
              and(eq(N.dianStatus, 'signed'), sql`${N.xmlPath} > ''`, lte(N.updatedAt, corte)),
            ),
            or(isNull(N.bloqueoHasta), lte(N.bloqueoHasta, ahora)),
          ),
        )
        .orderBy(ascNulosPrimero(N.reconsultadoAt), ascNulosPrimero(N.enviadoAt), asc(N.seq))
        .limit(limite),
    );
    return filas.map((d) => ({ id: d.id }));
  }

  async marcarReconsultado(id: string): Promise<void> {
    await this.tocar(this.de(empresaParaConsulta(), eq(N.id, id)), { reconsultadoAt: new Date() });
  }

  async tomarBloqueo(
    id: string,
    estado: DianStatus,
    bloqueo: string,
    hasta: Date,
    ahora: Date,
  ): Promise<DocumentoNominaData | null> {
    return this.actualizar(
      this.de(
        empresaParaConsulta(),
        eq(N.id, id),
        eq(N.dianStatus, estado),
        or(isNull(N.bloqueoTransmision), lte(N.bloqueoHasta, ahora)),
      ),
      { bloqueoTransmision: bloqueo, bloqueoHasta: hasta },
    );
  }

  async soltarBloqueo(id: string, bloqueo: string): Promise<void> {
    await this.tocar(this.de(empresaParaConsulta(), eq(N.id, id), eq(N.bloqueoTransmision, bloqueo)), {
      bloqueoTransmision: null,
      bloqueoHasta: null,
    });
  }

  async escribirConBloqueo(
    id: string,
    desde: DianStatus,
    bloqueo: string,
    cambio: CambioDocumento,
  ): Promise<DocumentoNominaData | null> {
    return this.actualizar(
      this.de(empresaParaConsulta(), eq(N.id, id), eq(N.dianStatus, desde), eq(N.bloqueoTransmision, bloqueo)),
      setDeCambio(N, cambio),
    );
  }

  async aplicarVeredicto(id: string, bloqueo: string | undefined, cambio: CambioDocumento): Promise<DocumentoNominaData | null> {
    return this.actualizar(
      this.de(
        empresaParaConsulta(),
        eq(N.id, id),
        eq(N.dianStatus, 'sent'),
        bloqueo ? eq(N.bloqueoTransmision, bloqueo) : undefined,
      ),
      setDeCambio(N, cambio),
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
        eq(N.id, id),
        eq(N.dianStatus, estado),
        bloqueo
          ? eq(N.bloqueoTransmision, bloqueo)
          : or(isNull(N.bloqueoTransmision), lte(N.bloqueoHasta, new Date())),
      ),
      { ultimoIntentoSinRed },
    );
  }

  async cerrarCadena(raizId: string): Promise<void> {
    await this.tocar(this.de(empresaParaConsulta(), or(eq(N.id, raizId), eq(N.raizId, raizId))), {
      vigente: false,
      superado: true,
    });
  }

  async superarPredecesor(predecesorId: string): Promise<void> {
    const empresa = empresaParaConsulta();
    // El 102 raíz sigue ocupando el mes (vigente); un 103 superado deja de serlo.
    await this.pg.tenantTx(async (tx) => {
      await tx.update(N).set({ superado: true }).where(this.de(empresa, eq(N.id, predecesorId)));
      await tx
        .update(N)
        .set({ vigente: false })
        .where(this.de(empresa, eq(N.id, predecesorId), eq(N.tipoXml, '103')));
    });
  }

  async quitarPendienteCierre(id: string): Promise<void> {
    await this.tocar(this.de(empresaParaConsulta(), eq(N.id, id)), { pendienteCierrePredecesor: null });
  }

  async vincularEmpleado(id: string, employeeId: string): Promise<void> {
    await this.tocar(
      this.de(empresaParaConsulta(), eq(N.id, id), sql`${employeeIdDe} is null`),
      setDeCambio(N, { $set: { 'empleado.employeeId': String(employeeId) } }),
    );
  }

  async listarDelPeriodo(nitNorm: string, periodo: string, sedeIds: readonly string[]): Promise<DocumentoNominaData[]> {
    if (sedeIds.length === 0) return [];
    return this.varios(
      this.de(empresaParaConsulta(), sql`${nitNormDe} = ${nitNorm}`, eq(N.periodo, periodo), inArray(N.sedeId, [...sedeIds])),
      [ascNulosPrimero(sql`${docNumberDe} collate "C"`), asc(N.createdAt), asc(N.seq)],
    );
  }

  async cabezaDeCadena(raizId: string): Promise<DocumentoNominaData | null> {
    return this.uno(
      this.de(
        empresaParaConsulta(),
        or(eq(N.id, raizId), eq(N.raizId, raizId)),
        eq(N.dianStatus, 'accepted'),
        eq(N.vigente, true),
        sql`${N.superado} is not true`,
      ),
      [desc(N.createdAt), desc(N.seq)],
    );
  }

  async vigentes102(f: {
    nitNorm: string;
    periodo: string;
    sedeIds: readonly string[];
    docNumbers: readonly string[];
  }): Promise<DocumentoNominaData[]> {
    if (f.sedeIds.length === 0 || f.docNumbers.length === 0) return [];
    return this.varios(
      this.de(
        empresaParaConsulta(),
        sql`${nitNormDe} = ${f.nitNorm}`,
        eq(N.periodo, f.periodo),
        eq(N.tipoXml, '102'),
        eq(N.vigente, true),
        inArray(N.sedeId, [...f.sedeIds]),
        inArray(docNumberDe, [...f.docNumbers]),
      ),
    );
  }

  async aceptadosDeEmpleado(employeeId: string, nitNorm: string, periodo: string): Promise<DocumentoNominaAceptado[]> {
    if (!esIdValido(employeeId)) return [];
    const empresa = empresaParaConsulta();
    const filas = await this.pg.tenantTx((tx) =>
      tx
        .select({
          id: N.id,
          tipoXml: N.tipoXml,
          tipoNota: N.tipoNota,
          fullNumber: N.fullNumber,
          cune: N.cune,
          superado: N.superado,
          raizId: N.raizId,
          predecesor: N.predecesor,
        })
        .from(N)
        .where(
          this.de(
            empresa,
            sql`${employeeIdDe} = ${employeeId}`,
            sql`${nitNormDe} = ${nitNorm}`,
            eq(N.periodo, periodo),
            inArray(N.tipoXml, ['102', '103']),
            eq(N.dianStatus, 'accepted'),
          ),
        )
        .orderBy(asc(N.seq)),
    );
    return filas.map((d) => aPlanoEinv<DocumentoNominaAceptado>(d));
  }

  async hayAceptadoVigente(employeeId: string, periodo: string): Promise<boolean> {
    const empresa = empresaParaConsulta();
    const [fila] = await this.pg.tenantTx((tx) =>
      tx
        .select({ id: N.id })
        .from(N)
        .where(
          this.de(
            empresa,
            sql`${employeeIdDe} = ${employeeId}`,
            eq(N.periodo, periodo),
            inArray(N.tipoXml, ['102', '103']),
            eq(N.dianStatus, 'accepted'),
            sql`${N.superado} is not true`,
          ),
        )
        .limit(1),
    );
    return !!fila;
  }
}
