import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, type UpdateQuery } from 'mongoose';
import type { DianStatus } from '../../domain/einvoicing.constants';
import type { CambioDocumento, FilaColaDocumento } from '../../domain/documento-electronico';
import type {
  DocumentoNominaAceptado,
  DocumentoNominaData,
  IdentidadDocumentoNomina,
} from '../../domain/documento-nomina';
import type { DocumentoNominaRepository } from '../../domain/repositories/documento-nomina.repository';
import { filtroColaReconsulta } from '../../domain/reconsulta';
import { PayrollEDocument, type PayrollEDocumentDocument } from '../schemas/payroll-e-document.schema';
import { aPlano, conObjectIds, idValido, oid } from './plano';

/**
 * Referencias que el esquema deja Mixed (Mongoose 9 no convierte
 * `@Prop({ type: Types.ObjectId })`): se guardan como ObjectId, como antes.
 */
const REFS = ['sedeId', 'empleado.employeeId', 'predecesor.documentId', 'raizId'] as const;

const plano = (doc: PayrollEDocumentDocument | Record<string, unknown>): DocumentoNominaData =>
  aPlano<DocumentoNominaData>(doc);


/** Documentos de nómina electrónica sobre Mongo (`payroll_e_documents`). */
@Injectable()
export class DocumentoNominaMongoRepository implements DocumentoNominaRepository {
  constructor(@InjectModel(PayrollEDocument.name) private readonly model: Model<PayrollEDocumentDocument>) {}

  async buscarPorId(id: string): Promise<DocumentoNominaData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorIdentidad(ident: IdentidadDocumentoNomina): Promise<DocumentoNominaData | null> {
    const filtro: Record<string, unknown> =
      ident.clase === 'individual'
        ? { 'emisor.nitNorm': ident.nitNorm, periodo: ident.periodo, 'empleado.docNumber': ident.docNumber, tipoXml: ident.tipoXml, vigente: true }
        : {
            'emisor.nitNorm': ident.nitNorm,
            'predecesor.cune': ident.predecesorCune,
            tipoXml: ident.tipoXml,
            tipoNota: ident.tipoNota,
            vigente: true,
          };
    const doc = await this.model.findOne(filtro as never).exec();
    return doc ? plano(doc) : null;
  }

  async buscarPorCune(nitNorm: string, cune: string): Promise<DocumentoNominaData | null> {
    const doc = await this.model.findOne({ 'emisor.nitNorm': nitNorm, cune }).exec();
    return doc ? plano(doc) : null;
  }

  async ajusteQueOcupa(nitNorm: string, predecesorCune: string): Promise<DocumentoNominaData | null> {
    const doc = await this.model
      .findOne({ 'emisor.nitNorm': nitNorm, 'predecesor.cune': predecesorCune, tipoXml: '103', ocupaPredecesor: true })
      .exec();
    return doc ? plano(doc) : null;
  }

  async crear(datos: Record<string, unknown>): Promise<DocumentoNominaData> {
    return plano(await this.model.create(conObjectIds(datos, REFS)));
  }

  async colaReconsulta(ahora: Date, limite: number): Promise<FilaColaDocumento[]> {
    const docs = await this.model
      // La nómina no tiene contingencia (Fase 9): lo enviado sin veredicto y lo
      // firmado que no llegó a salir esperan aquí hasta que la DIAN responda.
      .find(filtroColaReconsulta(ahora))
      .sort({ reconsultadoAt: 1, enviadoAt: 1 })
      .limit(limite)
      .select('_id')
      .exec();
    return docs.map((d) => ({ id: String(d._id) }));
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
  ): Promise<DocumentoNominaData | null> {
    const tomado = await this.model
      .findOneAndUpdate(
        { _id: id, dianStatus: estado, $or: [{ bloqueoTransmision: null }, { bloqueoHasta: { $lte: ahora } }] },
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
  ): Promise<DocumentoNominaData | null> {
    const doc = await this.model
      .findOneAndUpdate({ _id: id, dianStatus: desde, bloqueoTransmision: bloqueo }, cambio as UpdateQuery<PayrollEDocumentDocument>, { returnDocument: 'after' })
      .exec();
    return doc ? plano(doc) : null;
  }

  async aplicarVeredicto(id: string, bloqueo: string | undefined, cambio: CambioDocumento): Promise<DocumentoNominaData | null> {
    const doc = await this.model
      .findOneAndUpdate(
        { _id: id, dianStatus: 'sent', ...(bloqueo ? { bloqueoTransmision: bloqueo } : {}) },
        cambio as UpdateQuery<PayrollEDocumentDocument>,
        { returnDocument: 'after' },
      )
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

  async cerrarCadena(raizId: string): Promise<void> {
    const raiz = oid(raizId);
    await this.model.updateMany({ $or: [{ _id: raiz }, { raizId: raiz }] }, { $set: { vigente: false, superado: true } }).exec();
  }

  async superarPredecesor(predecesorId: string): Promise<void> {
    const predId = oid(predecesorId);
    // El 102 raíz sigue ocupando el mes (vigente); un 103 superado deja de serlo.
    await this.model.updateOne({ _id: predId }, { $set: { superado: true } }).exec();
    await this.model.updateOne({ _id: predId, tipoXml: '103' }, { $set: { vigente: false } }).exec();
  }

  async quitarPendienteCierre(id: string): Promise<void> {
    await this.model.updateOne({ _id: id }, { $unset: { pendienteCierrePredecesor: '' } }).exec();
  }

  async vincularEmpleado(id: string, employeeId: string): Promise<void> {
    await this.model
      .updateOne({ _id: id, 'empleado.employeeId': null }, { $set: { 'empleado.employeeId': oid(employeeId) } })
      .exec();
  }

  async listarDelPeriodo(nitNorm: string, periodo: string, sedeIds: readonly string[]): Promise<DocumentoNominaData[]> {
    const filas = await this.model
      .find({ 'emisor.nitNorm': nitNorm, periodo, sedeId: { $in: sedeIds.map(oid) } })
      .sort({ 'empleado.docNumber': 1, createdAt: 1 })
      .exec();
    return filas.map(plano);
  }

  async cabezaDeCadena(raizId: string): Promise<DocumentoNominaData | null> {
    const raiz = oid(raizId);
    const cabeza = await this.model
      .findOne({
        $or: [{ _id: raiz }, { raizId: raiz }],
        dianStatus: 'accepted',
        vigente: true,
        superado: { $ne: true },
      })
      .sort({ createdAt: -1 })
      .exec();
    return cabeza ? plano(cabeza) : null;
  }

  async vigentes102(f: {
    nitNorm: string;
    periodo: string;
    sedeIds: readonly string[];
    docNumbers: readonly string[];
  }): Promise<DocumentoNominaData[]> {
    const filas = await this.model
      .find({
        'emisor.nitNorm': f.nitNorm,
        periodo: f.periodo,
        tipoXml: '102',
        vigente: true,
        sedeId: { $in: f.sedeIds.map(oid) },
        'empleado.docNumber': { $in: [...f.docNumbers] },
      })
      .exec();
    return filas.map(plano);
  }

  async aceptadosDeEmpleado(employeeId: string, nitNorm: string, periodo: string): Promise<DocumentoNominaAceptado[]> {
    if (!Types.ObjectId.isValid(employeeId)) return [];
    const docs = await this.model
      .find({
        'empleado.employeeId': oid(employeeId),
        'emisor.nitNorm': nitNorm,
        periodo,
        tipoXml: { $in: ['102', '103'] },
        dianStatus: 'accepted',
      })
      .select('_id tipoXml tipoNota fullNumber cune superado raizId predecesor')
      .lean()
      .exec();
    return docs.map((d) => aPlano<DocumentoNominaAceptado>(d as unknown as Record<string, unknown>));
  }

  async hayAceptadoVigente(employeeId: string, periodo: string): Promise<boolean> {
    const hay = await this.model
      .findOne({
        'empleado.employeeId': oid(employeeId),
        periodo,
        tipoXml: { $in: ['102', '103'] },
        dianStatus: 'accepted',
        superado: { $ne: true },
      })
      .select('_id')
      .lean()
      .exec();
    return !!hay;
  }
}
