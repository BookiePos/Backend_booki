import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { ContadorRepository } from '../../domain/repositories/contador.repository';
import { Counter, CounterDocument } from '../schemas/counter.schema';
import { esClaveDuplicada } from './plano';

/** Contadores atómicos sobre Mongo (`counters`): `$inc` con upsert y candados por condición. */
@Injectable()
export class ContadorMongoRepository implements ContadorRepository {
  constructor(@InjectModel(Counter.name) private readonly counters: Model<CounterDocument>) {}

  async siguiente(clave: string, incremento = 1): Promise<number> {
    const counter = await this.counters
      .findOneAndUpdate({ _id: clave }, { $inc: { seq: incremento } }, { upsert: true, new: true })
      .exec();
    return counter.seq;
  }

  async crearSiNoExiste(clave: string, valor: number): Promise<boolean> {
    try {
      await this.counters.create({ _id: clave, seq: valor });
      return true;
    } catch (err) {
      if (esClaveDuplicada(err)) return false;
      throw err;
    }
  }

  async retomarSiMenorQue(clave: string, limite: number, valor: number): Promise<boolean> {
    const viejo = await this.counters
      .findOneAndUpdate({ _id: clave, seq: { $lt: limite } }, { $set: { seq: valor } })
      .exec();
    return viejo !== null;
  }

  async eliminar(clave: string): Promise<void> {
    await this.counters.deleteOne({ _id: clave }).exec();
  }
}
