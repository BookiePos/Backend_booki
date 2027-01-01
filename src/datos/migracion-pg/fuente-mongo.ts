import { mongo } from 'mongoose';
import type { BaseMongo, Documento, FuenteMongo } from './tipos';
import { dbNameForBusiness } from '../../shared/tenancy/tenant-context';
import { idComoTexto } from './mapeo';

/**
 * Lectura de Mongo con el driver nativo (sin modelos de Mongoose: se copia lo
 * que HAY en la base, no lo que el esquema actual esperaría). La base de control y las
 * `biz_<id>` pueden estar en servidores distintos (`CONTROL_MONGODB_URI` y `MONGODB_URI`),
 * igual que en la app.
 */
export function fuenteDesdeCliente(
  cliente: mongo.MongoClient,
  dbControl?: string,
  clienteEmpresas: mongo.MongoClient = cliente,
): FuenteMongo {
  const baseDe = (b: BaseMongo) => (b.tipo === 'control' ? cliente.db(dbControl) : clienteEmpresas.db(b.dbName));
  const col = (b: BaseMongo, c: string) => baseDe(b).collection<Documento>(c);
  return {
    async empresas() {
      const docs = await col({ tipo: 'control' }, 'businesses').find({}).sort({ _id: 1 }).toArray();
      return docs.map((d) => {
        const id = idComoTexto(d._id) ?? '';
        return { id, dbName: typeof d.dbName === 'string' && d.dbName ? d.dbName : dbNameForBusiness(id), nombre: String(d.name ?? '') };
      });
    },
    contar: (b, c, filtro) => col(b, c).countDocuments((filtro ?? {}) as never),
    async *lotes(b, c, tamano, filtro) {
      const coleccion = col(b, c);
      let ultimo: unknown;
      for (;;) {
        const donde = ultimo === undefined ? (filtro ?? {}) : { $and: [filtro ?? {}, { _id: { $gt: ultimo } }] };
        const lote = await coleccion.find(donde as never).sort({ _id: 1 }).limit(tamano).toArray();
        if (lote.length === 0) return;
        yield lote as Documento[];
        ultimo = lote[lote.length - 1]!._id;
        if (lote.length < tamano) return;
      }
    },
    agregar: async (b, c, pipeline) => (await col(b, c).aggregate(pipeline as never).toArray()) as Documento[],
    async colecciones(b) {
      const lista = await baseDe(b).listCollections({ type: 'collection' }, { nameOnly: true }).toArray();
      return lista.map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();
    },
  };
}
