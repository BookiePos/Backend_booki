import { describe, it, expect } from 'vitest';

import { SedesService } from './sedes.service';
import { sedeDePrueba, sedesEnMemoria } from '../testing/repositorios-en-memoria.test';

/**
 * Cajas (puntos de venta) de la sede para el documento POS (PR 7B): placa,
 * ubicación y tipo de la extensión `PuntoVenta` del anexo DE.
 */
describe('SedesService.update · puntos de venta', () => {
  function build() {
    const sede = sedeDePrueba();
    const repo = sedesEnMemoria([sede]);
    return { id: sede.id, repo, service: new SedesService(repo) };
  }

  it('guarda las cajas limpias y descarta las que no traen placa', async () => {
    const { id, repo, service } = build();
    await service.update(id, {
      puntosVenta: [
        { placa: ' caja-01 ', ubicacion: ' Mostrador ', tipo: 'Caja principal' },
        { placa: '  ', ubicacion: 'x' },
      ],
    } as never);
    expect(repo.guardar).toHaveBeenCalledWith(id, {
      puntosVenta: [{ placa: 'CAJA-01', ubicacion: 'Mostrador', tipo: 'Caja principal' }],
    });
  });

  it('lista vacía = sin cajas configuradas (se usa la caja por defecto al emitir)', async () => {
    const { id, repo, service } = build();
    await service.update(id, { puntosVenta: [] } as never);
    expect(repo.guardar).toHaveBeenCalledWith(id, { puntosVenta: [] });
  });

  it('sin el campo no toca las cajas', async () => {
    const { id, repo, service } = build();
    await service.update(id, { name: 'Otra' } as never);
    expect(repo.guardar).toHaveBeenCalledWith(id, { name: 'Otra' });
  });
});
