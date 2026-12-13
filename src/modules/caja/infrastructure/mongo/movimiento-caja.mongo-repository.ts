import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { MovimientoCaja, NuevoMovimientoCaja } from '../../domain/caja';
import type { MovimientoCajaRepository } from '../../domain/repositories/movimiento-caja.repository';
import { CajaMovement, CajaMovementDocument } from '../schemas/caja-movement.schema';

function aMovimiento(doc: CajaMovementDocument): MovimientoCaja {
  const { _id, sessionId, sedeId, ...resto } = doc.toObject() as unknown as Record<string, unknown> & {
    _id: Types.ObjectId;
    sessionId: Types.ObjectId;
    sedeId: Types.ObjectId;
  };
  const id = String(_id);
  return { ...resto, id, _id: id, sessionId: String(sessionId), sedeId: String(sedeId) } as unknown as MovimientoCaja;
}

/** Movimientos manuales de caja sobre Mongo (`caja_movements`). */
@Injectable()
export class MovimientoCajaMongoRepository implements MovimientoCajaRepository {
  constructor(@InjectModel(CajaMovement.name) private readonly movements: Model<CajaMovementDocument>) {}

  async registrar(movimiento: NuevoMovimientoCaja): Promise<MovimientoCaja> {
    const doc = await this.movements.create({
      ...movimiento,
      sessionId: new Types.ObjectId(movimiento.sessionId),
      sedeId: new Types.ObjectId(movimiento.sedeId),
    });
    return aMovimiento(doc);
  }

  async listarDeSesion(sesionId: string): Promise<MovimientoCaja[]> {
    const docs = await this.movements
      .find({ sessionId: new Types.ObjectId(sesionId) })
      .sort({ createdAt: -1 })
      .exec();
    return docs.map(aMovimiento);
  }
}
