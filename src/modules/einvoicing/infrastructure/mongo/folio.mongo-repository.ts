import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { FolioRepository } from '../../domain/repositories/folio.repository';
import { Counter, type CounterDocument } from '../../../sales/infrastructure/schemas/counter.schema';

/** Consecutivos sobre Mongo (`counters`, los mismos de ventas): `$inc`, `$max` y `$set` atómicos. */
@Injectable()
export class FolioMongoRepository implements FolioRepository {
  constructor(@InjectModel(Counter.name) private readonly counters: Model<CounterDocument>) {}

  async siguiente(clave: string): Promise<number> {
    const counter = await this.counters
      .findOneAndUpdate({ _id: clave }, { $inc: { seq: 1 } }, { upsert: true, new: true })
      .exec();
    return counter?.seq ?? 1;
  }

  async devolver(clave: string, seq: number): Promise<void> {
    await this.counters.findOneAndUpdate({ _id: clave, seq }, { $inc: { seq: -1 } }).exec();
  }

  async subirA(clave: string, seq: number): Promise<void> {
    await this.counters.findOneAndUpdate({ _id: clave }, { $max: { seq } }, { upsert: true }).exec();
  }

  async fijar(clave: string, seq: number): Promise<void> {
    await this.counters.findOneAndUpdate({ _id: clave }, { $set: { seq } }, { upsert: true }).exec();
  }

  async leer(clave: string): Promise<number> {
    const counter = await this.counters.findById(clave).exec();
    return counter?.seq ?? 0;
  }
}
