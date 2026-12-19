import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { SetHabilitacion } from '../../domain/habilitacion/set-habilitacion-factura';
import type { SetHabilitacionNe } from '../../domain/nomina/set-habilitacion';
import type { FilaHabilitacion, HabilitacionRepository } from '../../domain/repositories/habilitacion.repository';
import {
  EinvoicingHabilitacion,
  type EinvoicingHabilitacionDocument,
} from '../schemas/einvoicing-habilitacion.schema';
import { PayrollHabilitacion, type PayrollHabilitacionDocument } from '../schemas/payroll-habilitacion.schema';
import { aPlano, oid } from './plano';

type ModeloSet = Model<EinvoicingHabilitacionDocument> | Model<PayrollHabilitacionDocument>;

/**
 * Lo común de los dos sets. `emisorId` y `sedeId` son Mixed en el esquema
 * (Mongoose 9 no convierte): se guardan y filtran como ObjectId, igual que lo
 * hacían los servicios. En producción (2026-12-13, Crunchy Munch) un `findOne`
 * con el id en cadena no encontró un set que sí existía.
 */
abstract class HabilitacionMongoBase<C> implements HabilitacionRepository<C> {
  protected abstract readonly porClase: boolean;

  constructor(private readonly model: ModeloSet) {}

  private get m(): Model<EinvoicingHabilitacionDocument> {
    return this.model as unknown as Model<EinvoicingHabilitacionDocument>;
  }

  private plano(doc: unknown): FilaHabilitacion<C> {
    return aPlano<FilaHabilitacion<C>>(doc as Record<string, unknown>);
  }

  private filtro(emisorId: string, clase?: string): Record<string, unknown> {
    return this.porClase ? { emisorId: oid(emisorId), clase } : { emisorId: oid(emisorId) };
  }

  async buscar(emisorId: string, clase?: string): Promise<FilaHabilitacion<C> | null> {
    const doc = await this.m.findOne(this.filtro(emisorId, clase)).exec();
    return doc ? this.plano(doc) : null;
  }

  async crear(fila: { emisorId: string; sedeId: string; clase?: string; conjunto: C }): Promise<FilaHabilitacion<C>> {
    const doc = await this.m.create({
      emisorId: oid(fila.emisorId),
      sedeId: oid(fila.sedeId),
      ...(this.porClase ? { clase: fila.clase } : {}),
      conjunto: fila.conjunto,
    } as never);
    return this.plano(doc);
  }

  async tomarBloqueo(id: string, bloqueo: string, hasta: Date): Promise<FilaHabilitacion<C> | null> {
    const tomado = await this.m
      .findOneAndUpdate(
        { _id: id, $or: [{ bloqueoHasta: null }, { bloqueoHasta: { $lte: new Date() } }] },
        { $set: { bloqueo, bloqueoHasta: hasta } },
        { returnDocument: 'after' },
      )
      .exec();
    return tomado ? this.plano(tomado) : null;
  }

  async guardarConjunto(id: string, bloqueo: string, conjunto: C): Promise<void> {
    await this.m.updateOne({ _id: id, bloqueo }, { $set: { conjunto } } as never).exec();
  }

  async soltar(id: string, bloqueo: string, conjunto: C): Promise<void> {
    await this.m
      .updateOne({ _id: id, bloqueo }, { $set: { conjunto }, $unset: { bloqueo: '', bloqueoHasta: '' } } as never)
      .exec();
  }

  async listarPorActualizacion(): Promise<FilaHabilitacion<C>[]> {
    const filas = await this.m.find({}).sort({ updatedAt: 1 }).exec();
    return filas.map((f) => this.plano(f));
  }
}

/** Sets de habilitación de factura y POS sobre Mongo (`einvoicing_habilitaciones`), uno por emisor y clase. */
@Injectable()
export class HabilitacionFacturaMongoRepository extends HabilitacionMongoBase<SetHabilitacion> {
  protected readonly porClase = true;

  constructor(@InjectModel(EinvoicingHabilitacion.name) model: Model<EinvoicingHabilitacionDocument>) {
    super(model);
  }
}

/** Sets de habilitación de nómina sobre Mongo (`payroll_habilitaciones`), uno por emisor. */
@Injectable()
export class HabilitacionNominaMongoRepository extends HabilitacionMongoBase<SetHabilitacionNe> {
  protected readonly porClase = false;

  constructor(@InjectModel(PayrollHabilitacion.name) model: Model<PayrollHabilitacionDocument>) {
    super(model);
  }
}
