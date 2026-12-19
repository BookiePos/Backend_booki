import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  ClienteDuplicadoError,
  type CambiosCliente,
  type ClienteData,
  type NuevoCliente,
} from '../../domain/customer';
import type { ClienteRepository } from '../../domain/repositories/cliente.repository';
import { Customer, CustomerDocument } from '../schemas/customer.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: CustomerDocument): ClienteData => aPlano<ClienteData>(doc);

const esDuplicado = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000;

/** Clientes sobre Mongo. */
@Injectable()
export class ClienteMongoRepository implements ClienteRepository {
  constructor(@InjectModel(Customer.name) private readonly model: Model<CustomerDocument>) {}

  async listar(
    filtro: { busqueda?: string; incluirInactivos: boolean },
    limite: number,
  ): Promise<ClienteData[]> {
    const consulta: Record<string, unknown> = {};
    if (!filtro.incluirInactivos) consulta.active = true;
    if (filtro.busqueda) {
      // Escapa los metacaracteres del input del usuario antes de construir la
      // regex: evita ReDoS (un patrón malicioso bloquearía el event loop).
      const escapado = filtro.busqueda.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(escapado, 'i');
      consulta.$or = [{ name: rx }, { docNumber: rx }, { phone: rx }];
    }
    const docs = await this.model.find(consulta).sort({ name: 1 }).limit(limite).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<ClienteData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nuevo: NuevoCliente): Promise<ClienteData> {
    try {
      // `priceListId` es Mixed en el esquema (no convierte cadenas): va como
      // ObjectId, igual que antes del repositorio.
      const doc = await this.model.create({
        ...nuevo,
        priceListId: nuevo.priceListId ? oid(nuevo.priceListId) : undefined,
      } as never);
      return plano(doc);
    } catch (err) {
      if (esDuplicado(err)) throw new ClienteDuplicadoError();
      throw err;
    }
  }

  async actualizar(id: string, cambios: CambiosCliente): Promise<ClienteData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    const campos = doc as unknown as Record<string, unknown>;
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      if (valor === null) campos[campo] = undefined;
      else campos[campo] = campo === 'priceListId' ? oid(valor as string) : valor;
    }
    try {
      await doc.save();
    } catch (err) {
      if (esDuplicado(err)) throw new ClienteDuplicadoError();
      throw err;
    }
    return plano(doc);
  }
}
