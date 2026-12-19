import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, type UpdateQuery } from 'mongoose';
import type { ContingenciaDocumento } from '../../domain/contingencia';
import type { DianStatus, DocType } from '../../domain/einvoicing.constants';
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
import { filtroColaReconsulta, filtroNotasDraftColgadas } from '../../domain/reconsulta';
import { ElectronicDocument, type ElectronicDocumentDocument } from '../schemas/electronic-document.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

/**
 * Referencias que el esquema deja Mixed (Mongoose 9 no convierte
 * `@Prop({ type: Types.ObjectId })`): el servicio las guardaba como ObjectId y
 * así se siguen guardando, para que los filtros con `oid(...)` las encuentren.
 */
const REFS = [
  'sedeId',
  'saleId',
  'ventaFiscal',
  'referenceId',
  'notaDeVenta',
  'asignaciones.referenceId',
  'asignaciones.saleId',
] as const;

/** El XML de la DIAN (base64, hasta ~1 MB): la API no lo devuelve. */
const SIN_APPLICATION_RESPONSE = '-respuestaDian.applicationResponse';

const NOTAS = ['credit_note', 'debit_note'] as const;

const plano = (doc: ElectronicDocumentDocument | Record<string, unknown>): DocumentoElectronicoData =>
  aPlano<DocumentoElectronicoData>(doc);


/** Documentos electrónicos sobre Mongo (`electronic_documents`). */
@Injectable()
export class DocumentoElectronicoMongoRepository implements DocumentoElectronicoRepository {
  constructor(@InjectModel(ElectronicDocument.name) private readonly model: Model<ElectronicDocumentDocument>) {}

  // ── Emisión ───────────────────────────────────────────────────────────────

  async crear(datos: NuevoDocumentoElectronico): Promise<DocumentoElectronicoData> {
    return plano(await this.model.create(conObjectIds(datos, REFS)));
  }

  async buscarPorId(id: string, opciones: OpcionesLecturaDocumento = {}): Promise<DocumentoElectronicoData | null> {
    if (!idValido(id)) return null;
    const consulta = this.model.findById(id);
    const doc = await (opciones.sinApplicationResponse ? consulta.select(SIN_APPLICATION_RESPONSE) : consulta).exec();
    return doc ? plano(doc) : null;
  }

  async listarDeSede(sedeId: string, limite: number): Promise<DocumentoElectronicoData[]> {
    const docs = await this.model
      .find({ sedeId: oid(sedeId) })
      .select(SIN_APPLICATION_RESPONSE)
      .sort({ createdAt: -1 })
      .limit(limite)
      .exec();
    return docs.map(plano);
  }

  async mayorNumeroEmitido(prefijo: string | null, nitNorm: string, nit: string | undefined): Promise<number> {
    const ultimo = await this.model
      .findOne({
        prefix: prefijo,
        // `nitNorm` en los nuevos; `nit` tal cual en los que aún no se rellenaron.
        $or: [{ 'emisor.nitNorm': nitNorm }, { 'emisor.nit': nit }],
      })
      .sort({ number: -1 })
      .select('number')
      .lean()
      .exec();
    return ultimo?.number ?? 0;
  }

  async idsDeContingencia(ids: readonly string[]): Promise<string[]> {
    const docs = (await this.model
      .find({ _id: { $in: [...ids] }, 'contingencia.tipo': { $exists: true } })
      .select({ _id: 1 })
      .lean()
      .exec()) as unknown as { _id: unknown }[];
    return docs.map((d) => String(d._id));
  }

  async referenciasDeNotasNoAceptadas(ids: readonly string[]): Promise<string[]> {
    const notas = (await this.model
      .find({
        type: { $in: [...NOTAS] },
        // Como cadena, igual que lo filtraba el servicio.
        referenceId: { $in: [...ids] },
        dianStatus: { $ne: 'accepted' },
      })
      .select({ referenceId: 1 })
      .lean()
      .exec()) as unknown as { referenceId?: unknown }[];
    return notas.map((n) => String(n.referenceId));
  }

  async buscarDeVenta(saleId: string, tipo: string): Promise<DocumentoElectronicoData | null> {
    const doc = await this.model.findOne({ saleId: oid(saleId), type: tipo as DocType }).exec();
    return doc ? plano(doc) : null;
  }

  async buscarDeVentaEntre(saleId: string, tipos: readonly string[]): Promise<DocumentoElectronicoData | null> {
    const doc = await this.model.findOne({ saleId: oid(saleId), type: { $in: [...tipos] as DocType[] } }).exec();
    return doc ? plano(doc) : null;
  }

  async ultimoDeVentaEntre(saleId: string, tipos: readonly string[]): Promise<DocumentoElectronicoData | null> {
    const doc = await this.model
      .findOne({ saleId: oid(saleId), type: { $in: [...tipos] as DocType[] } })
      .sort({ createdAt: -1 })
      .exec();
    return doc ? plano(doc) : null;
  }

  async buscarVigenteDeVenta(saleId: string): Promise<DocumentoElectronicoData | null> {
    const doc = await this.model.findOne({ ventaFiscal: oid(saleId) }).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorOrigenNota(origen: string, opciones: OpcionesLecturaDocumento = {}): Promise<DocumentoElectronicoData | null> {
    const consulta = this.model.findOne({ origenNota: origen });
    const doc = await (opciones.sinApplicationResponse ? consulta.select(SIN_APPLICATION_RESPONSE) : consulta).exec();
    return doc ? plano(doc) : null;
  }

  async liberarOrigenRechazado(id: string, origen: string, nuevoOrigen: string): Promise<void> {
    await this.model
      .updateOne({ _id: id, dianStatus: 'rejected', origenNota: origen }, { $set: { origenNota: nuevoOrigen } })
      .exec();
  }

  async notasCreditoVivasDe(documentoId: string): Promise<DocumentoElectronicoData[]> {
    const ref = oid(documentoId);
    const docs = await this.model
      .find({
        type: 'credit_note',
        dianStatus: { $ne: 'rejected' },
        // Tope cruzado (Fase 6C): también lo que una nota sin referencia le asignó.
        $or: [{ referenceId: ref }, { 'asignaciones.referenceId': ref }],
      })
      .exec();
    return docs.map(plano);
  }

  async facturasDelAdquiriente(f: {
    sedeId: string;
    docNumbers: readonly string[];
    desde: string;
    hasta: string;
  }): Promise<DocumentoElectronicoData[]> {
    const docs = await this.model
      .find({
        type: 'invoice',
        sedeId: oid(f.sedeId),
        'adquiriente.docNumber': { $in: [...f.docNumbers] },
        issueDate: { $gte: f.desde, $lte: f.hasta },
        dianStatus: { $ne: 'rejected' },
      })
      .sort({ issueDate: -1, createdAt: -1 })
      .exec();
    return docs.map(plano);
  }

  async tomarCandadoNotas(id: string, token: string, hasta: Date, ahora: Date): Promise<boolean> {
    const doc = await this.model
      .findOneAndUpdate(
        { _id: id, $or: [{ candadoNotas: { $exists: false } }, { 'candadoNotas.hasta': { $lt: ahora } }] },
        { $set: { candadoNotas: { token, hasta } } },
        { new: true, timestamps: false },
      )
      .exec();
    return !!doc;
  }

  async soltarCandadoNotas(id: string, token: string): Promise<boolean> {
    const r = await this.model
      .updateOne({ _id: id, 'candadoNotas.token': token }, { $unset: { candadoNotas: 1 } }, { timestamps: false })
      .exec();
    return r.modifiedCount !== 0;
  }

  // ── Transmisión ───────────────────────────────────────────────────────────

  async colaReconsulta(ahora: Date, tiposSinContingencia: readonly string[], tope: number): Promise<FilaColaDocumento[]> {
    const filas = (await this.model
      // `sent` de cualquier tipo, más las notas que quedaron firmadas sin salir.
      .find(filtroColaReconsulta(ahora, tiposSinContingencia))
      .sort({ reconsultadoAt: 1, enviadoAt: 1 })
      .limit(tope)
      .select('_id reconsultadoAt')
      .exec()) as unknown as { _id: unknown; reconsultadoAt?: Date | string | null }[];
    return filas.map((f) => ({ id: String(f._id), reconsultadoAt: f.reconsultadoAt }));
  }

  async notasDraftColgadas(ahora: Date, tope: number): Promise<(FilaColaDocumento & { referenceId?: string })[]> {
    const filas = (await this.model
      .find(filtroNotasDraftColgadas(ahora))
      .sort({ reconsultadoAt: 1, createdAt: 1 })
      .limit(tope)
      .select('_id reconsultadoAt referenceId')
      .exec()) as unknown as { _id: unknown; reconsultadoAt?: Date | string | null; referenceId?: unknown }[];
    return filas.map((f) => ({
      id: String(f._id),
      reconsultadoAt: f.reconsultadoAt,
      ...(f.referenceId ? { referenceId: String(f.referenceId) } : {}),
    }));
  }

  async contingenciaDe(id: string): Promise<{ contingencia?: { tipo?: string } } | null> {
    return (await this.model.findOne({ _id: id }).select({ contingencia: 1 }).lean().exec()) as {
      contingencia?: { tipo?: string };
    } | null;
  }

  async resumenDe(
    id: string,
  ): Promise<{ dianStatus?: string; contingencia?: { tipo?: string }; fullNumber?: string } | null> {
    return (await this.model
      .findOne({ _id: id })
      .select({ dianStatus: 1, contingencia: 1, fullNumber: 1 })
      .lean()
      .exec()) as { dianStatus?: string; contingencia?: { tipo?: string }; fullNumber?: string } | null;
  }

  async marcarReconsultado(id: string): Promise<void> {
    await this.model.updateOne({ _id: id }, { $set: { reconsultadoAt: new Date() } }).exec();
  }

  async tomarBloqueo(
    id: string,
    estado: DianStatus,
    bloqueo: string,
    hasta: Date,
    ahora: Date,
  ): Promise<DocumentoElectronicoData | null> {
    const tomado = await this.model
      .findOneAndUpdate(
        {
          _id: id,
          dianStatus: estado,
          $or: [{ bloqueoTransmision: null }, { bloqueoHasta: { $lte: ahora } }],
        },
        { $set: { bloqueoTransmision: bloqueo, bloqueoHasta: hasta } },
        { returnDocument: 'after' },
      )
      .exec();
    return tomado ? plano(tomado) : null;
  }

  async soltarBloqueo(id: string, bloqueo: string): Promise<void> {
    await this.model
      .updateOne({ _id: id, bloqueoTransmision: bloqueo }, { $unset: { bloqueoTransmision: '', bloqueoHasta: '' } })
      .exec();
  }

  async escribirConBloqueo(
    id: string,
    desde: DianStatus,
    bloqueo: string,
    cambio: CambioDocumento,
  ): Promise<DocumentoElectronicoData | null> {
    const doc = await this.model
      .findOneAndUpdate({ _id: id, dianStatus: desde, bloqueoTransmision: bloqueo }, cambio as UpdateQuery<ElectronicDocumentDocument>, {
        returnDocument: 'after',
      })
      .exec();
    return doc ? plano(doc) : null;
  }

  async anotarSinRed(
    id: string,
    estado: DianStatus,
    ultimoIntentoSinRed: Record<string, unknown>,
    bloqueo?: string,
  ): Promise<void> {
    await this.model
      .updateOne(
        {
          _id: id,
          dianStatus: estado,
          ...(bloqueo
            ? { bloqueoTransmision: bloqueo }
            : { $or: [{ bloqueoTransmision: null }, { bloqueoHasta: { $lte: new Date() } }] }),
        },
        { $set: { ultimoIntentoSinRed } },
      )
      .exec();
  }

  private filtroNotasDe(documentoId: string) {
    return { referenceId: oid(documentoId), type: { $in: [...NOTAS] } };
  }

  async notasPendientesDe(documentoId: string): Promise<DocumentoElectronicoData[]> {
    const docs = await this.model
      .find({ ...this.filtroNotasDe(documentoId), dianStatus: { $ne: 'accepted' } })
      .sort({ createdAt: 1 })
      .exec();
    return docs.map(plano);
  }

  contarNotasAbiertasDe(documentoId: string): Promise<number> {
    return this.model.countDocuments({ ...this.filtroNotasDe(documentoId), dianStatus: { $ne: 'accepted' } }).exec();
  }

  async cerrarContingencia(id: string, cerradaAt: Date): Promise<void> {
    await this.model
      .updateOne({ _id: id, dianStatus: 'accepted' }, { $set: { 'contingencia.cerradaAt': cerradaAt } })
      .exec();
  }

  async colaContingencia(ahora: Date, limite: number): Promise<string[]> {
    const docs = await this.model
      .find({
        'contingencia.tipo': { $exists: true },
        'contingencia.cerradaAt': null,
        dianStatus: { $in: ['contingency', 'draft', 'signed', 'accepted'] },
        $or: [{ bloqueoHasta: null }, { bloqueoHasta: { $lte: ahora } }],
      })
      .sort({ reconsultadoAt: 1, 'contingencia.declaradaAt': 1 })
      .limit(limite)
      .select('_id')
      .exec();
    return docs.map((d) => String(d._id));
  }

  // ── Entrega y correo ──────────────────────────────────────────────────────

  async marcarEntrega(id: string, poner: Record<string, unknown>): Promise<void> {
    await this.model.updateOne({ _id: id, dianStatus: 'accepted' }, { $set: poner }).exec();
  }

  async reservarEntregaContingencia(id: string, reservadaVista: Date | string | undefined, ahora: Date): Promise<boolean> {
    const r = await this.model
      .updateOne(
        reservadaVista
          ? {
              _id: id,
              dianStatus: 'contingency',
              'entregaContingencia.reservadaAt': reservadaVista,
              'entregaContingencia.archivosAt': { $exists: false },
            }
          : { _id: id, dianStatus: 'contingency', entregaContingencia: { $exists: false } },
        reservadaVista
          ? { $set: { 'entregaContingencia.reservadaAt': ahora } }
          : { $set: { entregaContingencia: { reservadaAt: ahora } } },
      )
      .exec();
    return r.matchedCount === 1;
  }

  async marcarArchivosContingencia(id: string, poner: Record<string, unknown>): Promise<void> {
    await this.model.updateOne({ _id: id, dianStatus: 'contingency' }, { $set: poner }).exec();
  }

  async reservarCorreoContingencia(id: string, correoAtVisto: Date | string | undefined, ahora: Date): Promise<boolean> {
    const r = await this.model
      .updateOne(
        {
          _id: id,
          'entregaContingencia.correoEnviado': { $nin: [true, 'ambiguo'] },
          'entregaContingencia.correoAt': correoAtVisto ? correoAtVisto : { $exists: false },
        },
        { $set: { 'entregaContingencia.correoAt': ahora }, $inc: { 'entregaContingencia.correoIntentos': 1 } },
      )
      .exec();
    return r.matchedCount === 1;
  }

  async marcarCorreoContingencia(id: string, enviado: boolean | 'ambiguo'): Promise<void> {
    await this.model.updateOne({ _id: id }, { $set: { 'entregaContingencia.correoEnviado': enviado } }).exec();
  }

  async reservarEnvioCorreo(id: string, ahora: Date, maxEnvios: number, esperaMs: number): Promise<boolean> {
    const r = await this.model
      .updateOne(
        {
          _id: id,
          dianStatus: 'accepted',
          $and: [
            { $or: [{ 'correoEntrega.envios': { $exists: false } }, { 'correoEntrega.envios': { $lt: maxEnvios } }] },
            {
              $or: [
                { 'correoEntrega.ultimoAt': { $exists: false } },
                { 'correoEntrega.ultimoAt': { $lte: new Date(ahora.getTime() - esperaMs) } },
              ],
            },
          ],
        },
        { $inc: { 'correoEntrega.envios': 1 }, $set: { 'correoEntrega.ultimoAt': ahora } },
      )
      .exec();
    return r.matchedCount === 1;
  }

  async devolverEnvioCorreo(id: string): Promise<void> {
    await this.model
      .updateOne({ _id: id, 'correoEntrega.envios': { $gt: 0 } }, { $inc: { 'correoEntrega.envios': -1 } })
      .exec();
  }

  async anotarCorreoEnviado(
    id: string,
    correo: { ultimoPara: string; personalizado: boolean; ultimoId: string | null },
  ): Promise<void> {
    await this.model
      .updateOne(
        { _id: id },
        {
          $set: {
            'correoEntrega.ultimoPara': correo.ultimoPara,
            'correoEntrega.personalizado': correo.personalizado,
            'correoEntrega.ultimoId': correo.ultimoId,
          },
        },
      )
      .exec();
  }

  // ── Barridos ──────────────────────────────────────────────────────────────

  private readonly abiertos = { 'contingencia.tipo': { $exists: true }, 'contingencia.cerradaAt': null };

  contarContingenciasAbiertas(): Promise<number> {
    return this.model.countDocuments(this.abiertos).exec();
  }

  async contingenciasAbiertas(
    tope: number,
  ): Promise<{ id?: string; fullNumber?: string; dianStatus?: string; contingencia?: ContingenciaDocumento }[]> {
    const docs = (await this.model
      .find(this.abiertos)
      .select({ fullNumber: 1, dianStatus: 1, contingencia: 1 })
      .sort({ 'contingencia.declaradaAt': 1 })
      .limit(tope)
      .lean()
      .exec()) as unknown as { _id?: unknown; fullNumber?: string; dianStatus?: string; contingencia?: ContingenciaDocumento }[];
    return docs.map(({ _id, ...d }) => ({ ...d, ...(_id != null ? { id: String(_id) } : {}) }));
  }

  async notasRechazadasDe(ids: readonly string[], tope: number): Promise<{ fullNumber?: string; referenceNumber?: string }[]> {
    if (ids.length === 0) return [];
    return (await this.model
      .find({
        type: { $in: [...NOTAS] },
        dianStatus: 'rejected' as const,
        // Las referencias se guardan como ObjectId: se filtra igual.
        referenceId: { $in: ids.map((id) => (idValido(id) ? oid(id) : id)) as never[] },
      })
      .select({ fullNumber: 1, referenceNumber: 1 })
      .limit(tope)
      .lean()
      .exec()) as unknown as { fullNumber?: string; referenceNumber?: string }[];
  }

  private filtroNotasDraft(limite: Date) {
    return { type: { $in: [...NOTAS] }, dianStatus: 'draft' as const, createdAt: { $lt: limite } };
  }

  contarNotasDraftAntesDe(limite: Date): Promise<number> {
    return this.model.countDocuments(this.filtroNotasDraft(limite)).exec();
  }

  async numerosNotasDraftAntesDe(limite: Date, muestra: number): Promise<(string | undefined)[]> {
    const docs = await this.model
      .find(this.filtroNotasDraft(limite))
      .select({ fullNumber: 1 })
      .sort({ createdAt: 1 })
      .limit(muestra)
      .lean()
      .exec();
    return docs.map((d) => (d as { fullNumber?: string }).fullNumber);
  }
}
