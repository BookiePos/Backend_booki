import { describe, it, expect, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';

vi.mock('@nestjs/mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@nestjs/mongoose')>();
  return {
    ...actual,
    Prop: () => () => undefined,
    Schema: () => () => undefined,
    SchemaFactory: {
      createForClass: () => ({ index: () => undefined, pre: () => undefined }),
    },
  };
});

import { InvoiceScanService } from './invoice-scan.service';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import type { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import { facturasEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Ítem 3.10 (auditor de permisos y revisión del PR #69): las facturas por foto
 * respetan la sede.
 *
 * - Con sede, la ve quien tenga esa sede.
 * - Sin sede, la ven el Dueño o sede.view_all y quienes compartan sede con quien
 *   la subió.
 * - Las viejas, sin uploaderSedeIds, siguen visibles como antes.
 * - La agrupación automática no une con una factura que la persona no ve.
 *
 * Las reglas de consulta (qué filtro arma Mongo) las prueba el repositorio de
 * Mongo; aquí se prueba, contra el repositorio en memoria, qué le llega a cada
 * quien.
 */
describe('InvoiceScanService · alcance por sede', () => {
  const nuevoId = () => new Types.ObjectId().toString();
  const sedeA = nuevoId();
  const sedeB = nuevoId();
  const sedeC = nuevoId();
  const gerente = (...sedes: string[]) =>
    ({
      userId: 'g1',
      email: 'gerente@negocio.com',
      role: 'manager',
      permissions: ['finance.view', 'purchasing.manage'],
      sedeIds: sedes,
    }) as unknown as JwtUser;
  const gerenteA = gerente(sedeA);
  const dueno = { ...gerenteA, role: 'owner', sedeIds: [] } as unknown as JwtUser;

  function makeService(semilla: Record<string, any>[] = []) {
    const scans = facturasEnMemoria(semilla as never);
    const storage = {
      remove: vi.fn(),
      assertAvailable: vi.fn(),
      uploadPrivado: vi.fn(async (pathname: string) => ({ pathname })),
      descargarPrivado: vi.fn().mockResolvedValue({ buffer: Buffer.from([1]), mimetype: 'image/jpeg' }),
    };
    const extractor = {
      model: 'test',
      enabled: true,
      extractText: vi.fn(async () => lectura()),
      extract: vi.fn(async () => lectura()),
    };
    function lectura() {
      return {
        raw: {},
        parsed: {
          supplier: { docNumber: '900' },
          invoice: { number: 'F-1' },
          lines: [],
          totals: {},
        },
        model: 'vision',
        ms: 1,
      };
    }
    const matching = {
      matchSupplier: vi.fn().mockResolvedValue({ mode: 'unknown' }),
      matchLines: vi.fn().mockResolvedValue([]),
    };
    const service = new InvoiceScanService(
      scans as never,
      extractor as never,
      matching as never,
      storage as never,
      { consumeScan: vi.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, scans, storage };
  }

  const scanDoc = (extra: Record<string, unknown> = {}): Record<string, any> => {
    const id = nuevoId();
    return {
      id,
      _id: id,
      status: 'extracted',
      pages: [
        { imagePathname: 'facturas/b1/x.jpg', privada: true, text: 'texto' },
        { imagePathname: 'facturas/b1/y.jpg', privada: true },
      ],
      history: [],
      lineDecisions: [],
      appliedTo: { expenseIds: [], createdProductIds: [] },
      ...extra,
    };
  };

  const ctx = { businessId: 'b1', dbName: 'biz_b1' } as never;
  const jpeg = {
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]),
    mimetype: 'image/jpeg',
    size: 1024,
    originalname: 'f.jpg',
  };

  describe('listar y abrir', () => {
    it('el Gerente lista las de sus sedes y las sin sede que subió su gente (o viejas)', async () => {
      const propia = scanDoc({ sedeId: sedeA });
      const ajena = scanDoc({ sedeId: sedeB });
      const sinSedeDeSuGente = scanDoc({ uploaderSedeIds: [sedeA, sedeB] });
      const sinSedeAjena = scanDoc({ uploaderSedeIds: [sedeB] });
      const vieja = scanDoc({});
      const { service, scans } = makeService([propia, ajena, sinSedeDeSuGente, sinSedeAjena, vieja]);
      const lista = await service.list(undefined, gerenteA);
      expect(scans.listar).toHaveBeenCalledWith({ status: undefined, sedeIds: [sedeA] });
      expect(lista.map((s) => s.id).sort()).toEqual([propia.id, sinSedeDeSuGente.id, vieja.id].sort());
    });

    it('el Dueño lista todas, filtradas solo por estado', async () => {
      const a = scanDoc({ sedeId: sedeA });
      const b = scanDoc({ sedeId: sedeB, status: 'applied' });
      const { service, scans } = makeService([a, b]);
      const lista = await service.list('extracted', dueno);
      expect(scans.listar).toHaveBeenCalledWith({ status: 'extracted', sedeIds: null });
      expect(lista.map((s) => s.id)).toEqual([a.id]);
    });

    it('la de otra sede no se abre ni se descarta', async () => {
      const scan = scanDoc({ sedeId: sedeB });
      const { service, scans, storage } = makeService([scan]);
      const id = scan.id;
      await expect(service.getOrFail(id, gerenteA)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.discard(id, gerenteA)).rejects.toBeInstanceOf(NotFoundException);
      expect(scans.actualizar).not.toHaveBeenCalled();
      expect(storage.remove).not.toHaveBeenCalled();
      await expect(service.getOrFail(id, dueno)).resolves.toBe(scan);
    });

    it('sin sede: la ve quien comparte sede con quien la subió, no los demás', async () => {
      const scan = scanDoc({ sedeId: undefined, uploaderSedeIds: [sedeB, sedeC] });
      const { service } = makeService([scan]);
      const id = scan.id;
      await expect(service.getOrFail(id, gerente(sedeC))).resolves.toBe(scan);
      await expect(service.getOrFail(id, gerenteA)).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.getOrFail(id, dueno)).resolves.toBe(scan);
    });

    it('sin sede y vieja (sin uploaderSedeIds): sigue visible como antes', async () => {
      const scan = scanDoc({ sedeId: undefined });
      const { service } = makeService([scan]);
      await expect(service.getOrFail(scan.id, gerenteA)).resolves.toBe(scan);
    });
  });

  describe('sede al nacer', () => {
    it('quien tiene una sola sede la sube ya con esa sede', async () => {
      const { service, scans } = makeService();
      await TenantContext.run(ctx, () => service.upload(jpeg, gerenteA));
      expect(scans.crear.mock.calls[0]![0]).toMatchObject({
        sedeId: sedeA,
        uploaderSedeIds: [sedeA],
      });
    });

    it('con varias sedes queda sin sede, pero guarda las de quien la subió', async () => {
      const { service, scans } = makeService();
      await TenantContext.run(ctx, () => service.upload(jpeg, gerente(sedeA, sedeB)));
      const doc = scans.crear.mock.calls[0]![0] as Record<string, unknown>;
      expect(doc.sedeId).toBeUndefined();
      expect(doc.uploaderSedeIds).toEqual([sedeA, sedeB]);
    });

    it('separar una página hereda la sede y las sedes del autor', async () => {
      const scan = scanDoc({ sedeId: sedeA, uploaderSedeIds: [sedeA] });
      const { service, scans } = makeService([scan]);
      await service.split(scan.id, 1, gerenteA);
      expect(scans.crear.mock.calls[0]![0]).toMatchObject({
        sedeId: sedeA,
        uploaderSedeIds: [sedeA],
      });
    });

    it('unir a mano conserva la sede del origen si el destino no tiene', async () => {
      const destino = scanDoc({ sedeId: undefined });
      const origen = scanDoc({ sedeId: sedeA });
      const { service } = makeService([destino, origen]);
      const out = await service.merge(destino.id, origen.id, gerenteA);
      expect(out.sedeId).toEqual(sedeA);
    });
  });

  describe('editar la sede', () => {
    it('no se puede mandar a una sede ajena', async () => {
      const scan = scanDoc({ sedeId: undefined });
      const { service, scans } = makeService([scan]);
      await expect(
        service.update(scan.id, { sedeId: sedeB } as never, gerenteA),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(scans.actualizar).not.toHaveBeenCalled();
    });

    it('quien no ve todas las sedes no le quita la sede', async () => {
      const scan = scanDoc({ sedeId: sedeA });
      const { service } = makeService([scan]);
      await expect(
        service.update(scan.id, { sedeId: null } as never, gerenteA),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(scan.sedeId).toEqual(sedeA);
    });

    it('el Dueño sí puede dejarla sin sede', async () => {
      const scan = scanDoc({ sedeId: sedeA });
      const { service } = makeService([scan]);
      await service.update(scan.id, { sedeId: null } as never, dueno);
      expect(scan.sedeId).toBeUndefined();
    });
  });

  describe('agrupación automática', () => {
    it('para el Gerente solo busca hermanas de la misma sede o sin sede a su vista', async () => {
      const scan = scanDoc({
        sedeId: sedeA,
        status: 'uploaded',
        pages: [{ imagePathname: 'facturas/b1/p2.jpg', privada: true, text: 'texto' }],
      });
      const { service, scans } = makeService([scan]);
      await service.extract(scan.id, gerenteA);
      expect(scans.buscarHermana).toHaveBeenCalledOnce();
      const [de, sedes] = scans.buscarHermana.mock.calls[0]!;
      expect(de).toMatchObject({ sedeId: sedeA, supplierDocNumber: '900', invoiceNumber: 'F-1' });
      expect(sedes).toEqual([sedeA]);
    });

    it('para el Dueño no filtra por sede', async () => {
      const scan = scanDoc({
        status: 'uploaded',
        pages: [{ imagePathname: 'facturas/b1/p2.jpg', privada: true, text: 'texto' }],
      });
      const { service, scans } = makeService([scan]);
      await service.extract(scan.id, dueno);
      const [de, sedes] = scans.buscarHermana.mock.calls[0]!;
      expect(sedes).toBeNull();
      expect(de).toMatchObject({ supplierDocNumber: '900', invoiceNumber: 'F-1' });
    });

    it('no une con la de otra sede (aislamiento por sede)', async () => {
      const otra = scanDoc({
        sedeId: sedeB,
        supplierDocNumber: '900',
        invoiceNumber: 'F-1',
      });
      const scan = scanDoc({
        sedeId: sedeA,
        status: 'uploaded',
        pages: [{ imagePathname: 'facturas/b1/p2.jpg', privada: true, text: 'texto' }],
      });
      const { service } = makeService([otra, scan]);
      const out = await service.extract(scan.id, gerenteA);
      expect(out.id).toBe(scan.id);
    });
  });
});
