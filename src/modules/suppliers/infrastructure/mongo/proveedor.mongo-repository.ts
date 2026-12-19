import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ProveedorDuplicadoError,
  type CambiosProveedor,
  type NuevoProveedor,
  type ProveedorData,
} from '../../domain/supplier';
import type { SupplierDocType } from '../../domain/supplier.constants';
import type { ProveedorRepository } from '../../domain/repositories/proveedor.repository';
import { Supplier, SupplierDocument } from '../schemas/supplier.schema';
import { aPlano, idValido } from './plano';

const plano = (doc: SupplierDocument): ProveedorData => aPlano<ProveedorData>(doc);

/** ¿Choque del índice único (tipo, número) de Mongo? */
const esDuplicado = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;

/** Proveedores sobre Mongo. */
@Injectable()
export class ProveedorMongoRepository implements ProveedorRepository {
  constructor(@InjectModel(Supplier.name) private readonly model: Model<SupplierDocument>) {}

  async listar(soloActivos: boolean): Promise<ProveedorData[]> {
    const docs = await this.model.find(soloActivos ? { active: true } : {}).sort({ name: 1 }).exec();
    return docs.map(plano);
  }

  async listarPorTipoDocumento(docType: SupplierDocType): Promise<ProveedorData[]> {
    const docs = await this.model.find({ docType }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<ProveedorData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nuevo: NuevoProveedor): Promise<ProveedorData> {
    try {
      return plano(await this.model.create({ ...nuevo }));
    } catch (err) {
      if (esDuplicado(err)) throw new ProveedorDuplicadoError();
      throw err;
    }
  }

  async actualizar(id: string, cambios: CambiosProveedor): Promise<ProveedorData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    const campos = doc as unknown as Record<string, unknown>;
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      campos[campo] = valor === null ? undefined : valor;
    }
    try {
      await doc.save();
    } catch (err) {
      if (esDuplicado(err)) throw new ProveedorDuplicadoError();
      throw err;
    }
    return plano(doc);
  }
}
