import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import { CONTROL_CONNECTION } from '../../../control/domain/control.constants';
import {
  asegurarIndiceTtl,
  contarEnVentana,
  type ColeccionVentanas,
  type DocVentana,
} from '../../../../shared/throttle/contador-ventana';
import type {
  IntentosLoginRepository,
  VentanaFallos,
} from '../../domain/repositories/intentos-login.repository';

interface ColeccionIntentos extends ColeccionVentanas {
  findOne(filter: Record<string, unknown>): Promise<DocVentana | null>;
  deleteOne(filter: Record<string, unknown>): Promise<unknown>;
}

/** Fallos de login en `login_fallos` de la base de control (con índice TTL). */
@Injectable()
export class IntentosLoginMongoRepository implements IntentosLoginRepository {
  private readonly indices = new WeakMap<object, Promise<unknown>>();

  constructor(
    @InjectConnection(CONTROL_CONNECTION)
    private readonly control: Connection,
  ) {}

  async ventanaVigente(llave: string): Promise<VentanaFallos | null> {
    const doc = await this.coleccion().findOne({ _id: llave, hasta: { $gt: new Date() } });
    return doc ? { hits: doc.hits, hasta: doc.hasta } : null;
  }

  async contarFallo(llave: string, ventanaMs: number): Promise<void> {
    const col = this.coleccion();
    await asegurarIndiceTtl(col, this.indices);
    await contarEnVentana(col, llave, ventanaMs);
  }

  async borrar(llave: string): Promise<void> {
    await this.coleccion().deleteOne({ _id: llave });
  }

  private coleccion(): ColeccionIntentos {
    return this.control.collection('login_fallos') as unknown as ColeccionIntentos;
  }
}
