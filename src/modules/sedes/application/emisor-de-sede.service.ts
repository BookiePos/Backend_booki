import { ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { EmisorDuplicadoError, type SedeData } from '../domain/sede';
import { SEDE_REPOSITORY, type SedeRepository } from '../domain/repositories/sede.repository';
import {
  EMISOR_DE_SEDE_REPOSITORY,
  type EmisorDeSede,
  type EmisorDeSedeRepository,
} from '../domain/repositories/emisor-de-sede.repository';
import {
  cambiosDeEmisor,
  datosEmisorDeSede,
  diferenciasFiscales,
  etiquetasCamposEmisor,
  fusionarDatosEmisor,
  type DatosEmisor,
  type SedeFiscal,
} from '../../einvoicing/domain/emisor-fiscal';
import { normalizarNit } from '../../einvoicing/domain/consecutivo-unico';
import type { UpdateSedeDto } from './dto/update-sede.dto';

/** Campos del DTO de la sede que alimentan al emisor fiscal. */
const CAMPOS_FISCALES_DTO = [
  'name',
  'businessName',
  'nit',
  'nitDv',
  'tipoPersona',
  'responsabilidadFiscal',
  'responsableIva',
  'responsableInc',
  'franquicia',
  'granContribuyente',
  'regimenRenta',
  'ciiu',
  'address',
  'departamento',
  'ciudad',
  'phone',
  'emailFacturacion',
] as const satisfies readonly (keyof UpdateSedeDto)[];

/** Sin el NIT en claro en mensajes ni logs. */
const nitOculto = (nitNorm: string): string => (nitNorm.length <= 4 ? '****' : `***${nitNorm.slice(-4)}`);

/** Lo que `preparar` deja listo para el guardado de la sede. */
export interface PreparacionEmisor {
  /** Emisor al que debe quedar enlazada la sede al guardarla. */
  emisorId?: string;
  /** Aplica al emisor lo que cambió, DESPUÉS de guardar la sede. */
  sincronizar: (() => Promise<void>) | null;
}

/**
 * Mantiene el emisor fiscal (`fiscal_emitters`, uno por NIT) al día con la
 * ficha de la sede. Antes el emisor se copiaba de la sede una sola vez (script
 * `2026-10-emisores-desde-sedes` o `asegurarParaSede`) y editar la sede no lo
 * tocaba: el XML salía con la razón social o las responsabilidades viejas.
 *
 * Mismas reglas que el script: nunca se elige entre datos fiscales distintos
 * del mismo NIT.
 *  - Sede ya enlazada a su emisor (mismo NIT): cada campo que cambió pasa al
 *    emisor solo si TODAS las sedes de ese NIT coinciden en él. Si otra sede
 *    aún tiene el valor viejo, ese campo se aplaza (no se rechaza la edición:
 *    con dos sedes del mismo NIT no habría forma de cambiar nada) y entra al
 *    guardar la última sede que faltaba. Así un usuario con acceso a una sola
 *    sede no cambia por su cuenta el emisor que comparten varias.
 *  - La sede cambia de NIT (o lo estrena): se enlaza al emisor de ese NIT si
 *    coincide en la identidad fiscal; si no coincide, 409. Si no existe, se
 *    crea con los datos fundidos de las sedes de ese NIT; si esas sedes
 *    discrepan, 409. Un emisor existente no se sobrescribe al enlazar.
 *
 * No toca credenciales, certificado, ambiente ni `habilitado`: un NIT nuevo
 * estrena emisor sin configurar.
 */
@Injectable()
export class EmisorDeSedeService {
  private readonly logger = new Logger(EmisorDeSedeService.name);

  constructor(
    @Inject(SEDE_REPOSITORY) private readonly sedes: SedeRepository,
    @Inject(EMISOR_DE_SEDE_REPOSITORY) private readonly emisores: EmisorDeSedeRepository,
  ) {}

  /** ¿La edición toca algo que el emisor copia de la sede? */
  tocaDatosFiscales(dto: UpdateSedeDto): boolean {
    return CAMPOS_FISCALES_DTO.some((c) => dto[c] !== undefined);
  }

  /**
   * Se llama con la sede YA modificada y ANTES de guardarla: valida (409) y, si
   * cambió de NIT, indica a qué emisor debe quedar enlazada. Devuelve además lo
   * que hay que aplicar al emisor DESPUÉS de guardar la sede, o `null`.
   */
  async preparar(sede: SedeData, nitNormAntes: string | undefined): Promise<PreparacionEmisor | null> {
    const datos = datosEmisorDeSede(sede as unknown as SedeFiscal);
    // Sin NIT no hay emisor: el enlace viejo ya se ignora (`obtenerPorSede`).
    if (!datos) return null;

    const hermanas = await this.sedesDelNit(datos.nitNorm, sede.id);
    const actual = sede.emisorId ? await this.emisores.buscarPorId(sede.emisorId) : null;

    if (actual && actual.nitNorm === datos.nitNorm) {
      const cambios = cambiosDeEmisor(
        actual,
        datos,
        hermanas.map((h) => h.datos),
      );
      if (cambios.aplazados.length > 0) {
        this.logger.warn(
          `Sede ${sede.id}: el emisor ${actual.id} no se actualiza en ` +
            `${cambios.aplazados.join(', ')} hasta que coincidan las ${hermanas.length} sede(s) del mismo NIT.`,
        );
      }
      const set = cambios.poner;
      if (Object.keys(set).length === 0 && cambios.quitar.length === 0) return null;
      const id = actual.id;
      return {
        sincronizar: async () => {
          await this.emisores.actualizarDatos(id, datos.nitNorm, set, cambios.quitar);
        },
      };
    }

    // Mismo NIT de antes y sin emisor (o con el enlace viejo). Antes no se
    // hacía nada y la sede quedaba atascada: el asistente de FE esconde el
    // formulario del .p12 y rechaza el SoftwareID/PIN sin emisor, y el emisor
    // solo nacía al subir el .p12. Ahora guardar la sede lo enlaza o lo crea,
    // pero sin 409: si las sedes de ese NIT aún discrepan, un 409 aquí
    // bloquearía igualarlas (cada una choca con la otra). Se deja sin emisor
    // y entra al guardar la última sede que faltaba.
    if (datos.nitNorm === nitNormAntes) {
      const emisorId = await this.enlazarSiCuadra(sede, datos, hermanas);
      return emisorId ? { emisorId, sincronizar: null } : null;
    }

    // ── La sede cambió de NIT (o lo estrena): enlazar o crear el correcto ────
    let emisor = await this.emisores.buscarPorNit(datos.nitNorm);
    if (!emisor) {
      const fusion = fusionarDatosEmisor([datos, ...hermanas.map((h) => h.datos)]);
      if (!fusion.ok) {
        throw new ConflictException(
          `Otra sede con el mismo NIT (${hermanas.map((h) => h.nombre).join(', ')}) tiene datos fiscales ` +
            `distintos en: ${etiquetasCamposEmisor(fusion.conflictos)}. Son los datos del RUT: iguálalos en las ` +
            'sedes de ese NIT y vuelve a guardar.',
        );
      }
      emisor = await this.crearEmisor(fusion.datos, datos.nitNorm);
    }
    this.assertCoincide(emisor, datos);
    return { emisorId: emisor.id, sincronizar: null };
  }

  /** Crea el emisor; si otra edición lo creó a la vez, vale el suyo (si coincide). */
  private async crearEmisor(datos: DatosEmisor, nitNorm: string): Promise<EmisorDeSede> {
    try {
      return await this.emisores.crear(datos);
    } catch (err) {
      if (!(err instanceof EmisorDuplicadoError)) throw err;
      const existente = await this.emisores.buscarPorNit(nitNorm);
      if (!existente) throw err;
      return existente;
    }
  }

  /**
   * Enlaza la sede al emisor de su NIT, creándolo si no existe, solo cuando no
   * hay discrepancias. Nunca lanza 409: lo que no cuadra se registra y espera.
   * Devuelve el id del emisor al que queda enlazada, o `undefined`.
   */
  private async enlazarSiCuadra(
    sede: SedeData,
    datos: DatosEmisor,
    hermanas: { nombre: string; datos: DatosEmisor }[],
  ): Promise<string | undefined> {
    let emisor = await this.emisores.buscarPorNit(datos.nitNorm);
    if (!emisor) {
      const fusion = fusionarDatosEmisor([datos, ...hermanas.map((h) => h.datos)]);
      if (!fusion.ok) {
        this.logger.warn(
          `Sede ${sede.id}: sin emisor para el NIT ${nitOculto(datos.nitNorm)} hasta que coincidan ` +
            `${etiquetasCamposEmisor(fusion.conflictos)} con ${hermanas.map((h) => h.nombre).join(', ')}.`,
        );
        return undefined;
      }
      emisor = await this.crearEmisor(fusion.datos, datos.nitNorm);
    }
    const campos = diferenciasFiscales(emisor, datos);
    if (campos.length > 0) {
      this.logger.warn(
        `Sede ${sede.id}: el emisor del NIT ${nitOculto(datos.nitNorm)} no coincide en ` +
          `${etiquetasCamposEmisor(campos)}; la sede queda sin enlazar.`,
      );
      return undefined;
    }
    return emisor.id;
  }

  private assertCoincide(emisor: EmisorDeSede, datos: DatosEmisor): void {
    const campos = diferenciasFiscales(emisor, datos);
    if (campos.length === 0) return;
    throw new ConflictException(
      `Ya existe un emisor fiscal con el NIT ${nitOculto(datos.nitNorm)} y sus datos no coinciden con los de esta ` +
        `sede en: ${etiquetasCamposEmisor(campos)}. Son los datos del RUT: escríbelos igual que en las otras sedes ` +
        'de ese NIT y vuelve a guardar.',
    );
  }

  /** Las OTRAS sedes con el mismo NIT normalizado (se compara normalizado: «900.123.456-7» = «900123456»). */
  private async sedesDelNit(
    nitNorm: string,
    salvo: string,
  ): Promise<{ nombre: string; datos: DatosEmisor }[]> {
    const filas = await this.sedes.listarConNitSalvo(salvo);
    const propias: { nombre: string; datos: DatosEmisor }[] = [];
    for (const f of filas) {
      if (normalizarNit(f.nit) !== nitNorm) continue;
      const datos = datosEmisorDeSede(f);
      if (datos) propias.push({ nombre: f.name ?? 'sin nombre', datos });
    }
    return propias;
  }
}
