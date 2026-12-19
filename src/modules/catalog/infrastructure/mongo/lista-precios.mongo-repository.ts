import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  CambiosListaPrecios,
  ListaPreciosData,
  ListaPreciosItemData,
  NuevaListaPrecios,
} from '../../domain/producto-vendible';
import type { ListaPreciosRepository } from '../../domain/repositories/lista-precios.repository';
import { PriceList, PriceListDocument } from '../schemas/price-list.schema';
import { aPlano, idValido, oid } from './plano';

const plano = (doc: PriceListDocument): ListaPreciosData => aPlano<ListaPreciosData>(doc);

/**
 * Los renglones guardan `catalogProductId` como ObjectId (el esquema lo deja
 * Mixed y no convierte cadenas), igual que antes del repositorio.
 */
const renglones = (items: ListaPreciosItemData[]) =>
  items.map((i) => ({ catalogProductId: oid(i.catalogProductId), price: i.price, minQty: i.minQty }));

/** Listas de precios sobre Mongo. */
@Injectable()
export class ListaPreciosMongoRepository implements ListaPreciosRepository {
  constructor(@InjectModel(PriceList.name) private readonly model: Model<PriceListDocument>) {}

  async listar(soloActivas: boolean): Promise<ListaPreciosData[]> {
    const docs = await this.model.find(soloActivas ? { active: true } : {}).sort({ name: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<ListaPreciosData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaListaPrecios): Promise<ListaPreciosData> {
    const doc = await this.model.create({ ...nueva, items: renglones(nueva.items) } as never);
    return plano(doc);
  }

  async actualizar(id: string, cambios: CambiosListaPrecios): Promise<ListaPreciosData | null> {
    if (!idValido(id)) return null;
    const doc = await this.model.findById(id).exec();
    if (!doc) return null;
    const campos = doc as unknown as Record<string, unknown>;
    for (const [campo, valor] of Object.entries(cambios)) {
      if (valor === undefined) continue;
      if (valor === null) campos[campo] = undefined;
      else campos[campo] = campo === 'items' ? renglones(valor as ListaPreciosItemData[]) : valor;
    }
    await doc.save();
    return plano(doc);
  }
}
