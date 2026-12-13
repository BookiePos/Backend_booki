import { describe, it, expect } from 'vitest';
import { BadRequestException } from '@nestjs/common';

import { SedesService } from './sedes.service';
import { sedeDePrueba, sedesEnMemoria } from '../testing/repositorios-en-memoria.test';

const b64 = (bytes: number[], total = 100) =>
  Buffer.from([...bytes, ...new Array(Math.max(0, total - bytes.length)).fill(1)]).toString('base64');
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Ítem 6.4: el QR se valida por contenido, no por lo que declara el cliente. */
describe('SedesService.update · cobroDigital.qrImagen', () => {
  function build() {
    const sede = sedeDePrueba({ code: 'A' });
    const repo = sedesEnMemoria([sede]);
    return { service: new SedesService(repo), repo, id: sede.id };
  }

  /** El `cobroDigital` que se mandó a guardar. */
  const guardado = (repo: ReturnType<typeof sedesEnMemoria>) =>
    (repo.guardar.mock.calls[0]![1] as { cobroDigital: { conImagen: boolean } }).cobroDigital;

  it('acepta un PNG real y marca que la sede tiene imagen', async () => {
    const { service, repo, id } = build();
    await service.update(id, { cobroDigital: { qrImagen: `data:image/png;base64,${b64(PNG)}` } } as never);
    expect(guardado(repo).conImagen).toBe(true);
  });

  it('rechaza un HTML que se declara image/png', async () => {
    const { service, id } = build();
    const html = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    await expect(
      service.update(id, { cobroDigital: { qrImagen: `data:image/png;base64,${html}` } } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza una imagen de más de 70 KB con un mensaje claro', async () => {
    const { service, id } = build();
    await expect(
      service.update(id, {
        cobroDigital: { qrImagen: `data:image/png;base64,${b64(PNG, 70_001)}` },
      } as never),
    ).rejects.toThrow(/70 KB/);
  });

  it('sin imagen, conImagen queda en falso', async () => {
    const { service, repo, id } = build();
    await service.update(id, { cobroDigital: { qrLlave: '@negocio' } } as never);
    expect(guardado(repo).conImagen).toBe(false);
  });
});
