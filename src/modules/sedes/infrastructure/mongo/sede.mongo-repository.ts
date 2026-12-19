import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { TipoResolucion } from '../../../einvoicing/domain/resolucion-tipos';
import {
  SedeCodigoDuplicadoError,
  type CambiosSede,
  type NuevaSede,
  type ResolucionFeData,
  type SedeConNit,
  type SedeData,
  type SedeParaChequeo,
} from '../../domain/sede';
import type { OpcionesLecturaSede, SedeRepository } from '../../domain/repositories/sede.repository';
import { SELECT_CLAVES_TECNICAS } from '../../application/clave-tecnica';
import { Sede, SedeDocument } from '../schemas/sede.schema';

/** Error de índice único de Mongo (documento duplicado). */
const MONGO_DUPLICATE_KEY = 11000;

function esLlaveDuplicada(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === MONGO_DUPLICATE_KEY;
}

/** La imagen del QR pesa ~95 KB por sede: los listados no la traen. */
const SIN_QR = '-cobroDigital.qrImagen';

/** Lo mínimo de las otras sedes: ni resoluciones ni claves salen de la base. */
const CAMPOS_SEDE_CON_NIT =
  'name businessName nit nitDv tipoPersona responsabilidadFiscal responsableIva ' +
  'responsableInc franquicia granContribuyente regimenRenta ciiu address ' +
  'departamento ciudad phone emailFacturacion';

type ResolucionPlana = Record<string, unknown>;

/**
 * Documento de Mongoose → objeto plano de dominio. Sin `conClaves` la clave
 * técnica se descarta (lo que hacía el `toJSON` del esquema).
 */
function aPlano(doc: SedeDocument, conClaves: boolean): SedeData {
  const { _id, emisorId, resolucionFe, resolucionesFe, ...resto } = doc.toObject() as unknown as Record<
    string,
    unknown
  > & { _id: Types.ObjectId };
  const limpiar = (r: ResolucionPlana): ResolucionPlana => {
    const { claveTecnica, claveTecnicaCifrada, ...publica } = r;
    if (!conClaves) return publica;
    // Con claves: se leen por su nombre, pero NO son enumerables, así que ni
    // `JSON.stringify` ni un spread ni un log las arrastran (lo que antes
    // garantizaba el `toJSON` del esquema).
    for (const [campo, valor] of Object.entries({ claveTecnica, claveTecnicaCifrada })) {
      if (valor !== undefined) Object.defineProperty(publica, campo, { value: valor, enumerable: false });
    }
    return publica;
  };
  const id = String(_id);
  return {
    ...resto,
    id,
    _id: id,
    ...(emisorId ? { emisorId: String(emisorId) } : {}),
    ...(resolucionFe ? { resolucionFe: limpiar(resolucionFe as ResolucionPlana) } : {}),
    ...(Array.isArray(resolucionesFe)
      ? { resolucionesFe: (resolucionesFe as ResolucionPlana[]).map(limpiar) }
      : {}),
  } as unknown as SedeData;
}

/** Sedes sobre Mongo. Las consultas son las que tenía `SedesService`. */
@Injectable()
export class SedeMongoRepository implements SedeRepository {
  constructor(@InjectModel(Sede.name) private readonly sedes: Model<SedeDocument>) {}

  nuevoId(): string {
    return new Types.ObjectId().toString();
  }

  async listar(scope?: string[] | null, opciones: OpcionesLecturaSede = {}): Promise<SedeData[]> {
    const filter = scope ? { _id: { $in: scope } } : {};
    const docs = await this.sedes
      .find(filter)
      .select(opciones.conClaves ? `${SIN_QR} ${SELECT_CLAVES_TECNICAS}` : SIN_QR)
      .sort({ code: 1 })
      .exec();
    return docs.map((d) => aPlano(d, opciones.conClaves === true));
  }

  async buscarPorId(id: string, opciones: OpcionesLecturaSede = {}): Promise<SedeData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const consulta = this.sedes.findById(id);
    const doc = await (opciones.conClaves ? consulta.select(SELECT_CLAVES_TECNICAS) : consulta).exec();
    return doc ? aPlano(doc, opciones.conClaves === true) : null;
  }

  contar(): Promise<number> {
    return this.sedes.countDocuments().exec();
  }

  contarActivas(): Promise<number> {
    return this.sedes.countDocuments({ active: { $ne: false } }).exec();
  }

  async listarParaChequeoFiscal(scope?: string[] | null): Promise<SedeParaChequeo[]> {
    const filter = scope ? { _id: { $in: scope } } : {};
    const docs = await this.sedes
      .find(filter)
      .select('name responsableInc franquicia tipoPersona')
      .sort({ code: 1 })
      .exec();
    return docs.map((s) => ({
      id: String(s._id),
      name: s.name,
      responsableInc: s.responsableInc,
      franquicia: s.franquicia,
      tipoPersona: s.tipoPersona,
    }));
  }

  async listarConNitSalvo(sedeId: string): Promise<SedeConNit[]> {
    const filas = (await this.sedes
      .find({ _id: { $ne: sedeId }, nit: { $gt: '' } })
      .select(CAMPOS_SEDE_CON_NIT)
      .lean()
      .exec()) as unknown as (Omit<SedeConNit, 'id'> & { _id: Types.ObjectId })[];
    return filas.map(({ _id, ...f }) => ({ ...f, id: String(_id) }));
  }

  async idsDelEmisor(emisorId: string): Promise<string[]> {
    // `emisorId` es Mixed en el esquema y se guarda como ObjectId: se filtra igual.
    const docs = await this.sedes.find({ emisorId: new Types.ObjectId(emisorId) }).select('_id').exec();
    return docs.map((d) => String(d._id));
  }

  async enlazarEmisor(sedeId: string, emisorId: string): Promise<void> {
    await this.sedes.updateOne({ _id: sedeId }, { $set: { emisorId: new Types.ObjectId(emisorId) } }).exec();
  }

  async crear(id: string, datos: NuevaSede): Promise<SedeData> {
    try {
      const { id: _omit, resolucionFe, ...campos } = datos;
      const doc = await this.sedes.create({
        ...campos,
        ...(resolucionFe ? { resolucionFe } : {}),
        ...(campos.emisorId ? { emisorId: new Types.ObjectId(campos.emisorId) } : {}),
        _id: new Types.ObjectId(id),
      } as never);
      return aPlano(doc, false);
    } catch (err) {
      if (esLlaveDuplicada(err)) throw new SedeCodigoDuplicadoError(datos.code);
      throw err;
    }
  }

  async guardar(id: string, cambios: CambiosSede): Promise<SedeData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.sedes.findById(id).exec();
    if (!doc) return null;
    // `set` con `undefined` borra el campo, como asignarlo al documento.
    // `emisorId` es Mixed en el esquema (no convierte): se guarda ObjectId, como antes.
    for (const [campo, valor] of Object.entries(cambios)) {
      doc.set(campo, campo === 'emisorId' && valor ? new Types.ObjectId(String(valor)) : valor);
    }
    try {
      await doc.save();
    } catch (err) {
      if (esLlaveDuplicada(err)) throw new SedeCodigoDuplicadoError(doc.code);
      throw err;
    }
    return aPlano(doc, false);
  }

  async guardarResolucion(id: string, tipo: TipoResolucion, resolucion: ResolucionFeData): Promise<void> {
    // Con las claves: al guardar se reescribe la resolución (y, en los demás
    // tipos, el arreglo entero); sin traerlas se perderían.
    const doc = await this.sedes.findById(id).select(SELECT_CLAVES_TECNICAS).exec();
    if (!doc) return;
    if (tipo === 'invoice') {
      doc.resolucionFe = resolucion as never;
    } else {
      // Una por tipo: la nueva reemplaza a la del mismo tipo.
      doc.resolucionesFe = [
        ...(doc.resolucionesFe ?? []).filter((r) => r.tipoDocumento !== tipo),
        resolucion,
      ] as never;
    }
    await doc.save();
  }
}
