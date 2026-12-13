import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type {
  CambiosCategoriaFinanzas,
  CategoriaFinanzasData,
  NuevaCategoriaFinanzas,
} from '../../domain/finanzas';
import type { CategoriaFinanzasRepository } from '../../domain/repositories/categoria-finanzas.repository';
import { FinanceCategory, FinanceCategoryDocument } from '../schemas/finance-category.schema';
import { aPlano, aplicar } from './plano';

const plano = (doc: FinanceCategoryDocument): CategoriaFinanzasData => aPlano<CategoriaFinanzasData>(doc);

/** Categorías de finanzas sobre Mongo (`finance_categories`). */
@Injectable()
export class CategoriaFinanzasMongoRepository implements CategoriaFinanzasRepository {
  constructor(
    @InjectModel(FinanceCategory.name) private readonly categorias: Model<FinanceCategoryDocument>,
  ) {}

  contarDelSistema(): Promise<number> {
    return this.categorias.countDocuments({ system: true }).exec();
  }

  async sembrar(categorias: NuevaCategoriaFinanzas[]): Promise<void> {
    await this.categorias.insertMany(categorias);
  }

  async listar(): Promise<CategoriaFinanzasData[]> {
    const docs = await this.categorias.find().sort({ kind: 1, name: 1 }).exec();
    return docs.map(plano);
  }

  async buscarPorId(id: string): Promise<CategoriaFinanzasData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.categorias.findById(id).exec();
    return doc ? plano(doc) : null;
  }

  async crear(nueva: NuevaCategoriaFinanzas): Promise<CategoriaFinanzasData> {
    return plano(await this.categorias.create(nueva));
  }

  async actualizar(id: string, cambios: CambiosCategoriaFinanzas): Promise<CategoriaFinanzasData | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    const doc = await this.categorias.findById(id).exec();
    if (!doc) return null;
    aplicar(doc as unknown as Record<string, unknown>, cambios);
    await doc.save();
    return plano(doc);
  }
}
