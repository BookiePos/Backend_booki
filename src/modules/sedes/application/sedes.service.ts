import {
  BadRequestException,
  ConflictException,
  Injectable,
  Inject,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { validateUploadedFile } from '../../../shared/storage/file-signature';
import {
  SedeCodigoDuplicadoError,
  type CambiosSede,
  type CobroDigitalData,
  type ResolucionFeData,
  type SedeData,
} from '../domain/sede';
import { SEDE_REPOSITORY, type SedeRepository } from '../domain/repositories/sede.repository';
import { CreateSedeDto } from './dto/create-sede.dto';
import { UpdateSedeDto } from './dto/update-sede.dto';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import { effectiveEntitlements } from '../../control/domain/plans';
import { PlanUpgradeRequiredException } from '../../control/domain/plan-upgrade.exception';
import { advertenciasNoResponsableInc } from '../../core-tax/domain/sale-tax';
import { resolucionDeTipo, type TipoResolucion } from '../../einvoicing/domain/resolucion-tipos';
import type { ResolucionFeDto } from './dto/resolucion-fe.dto';
import { normalizarNit } from '../../einvoicing/domain/consecutivo-unico';
import { EmisorDeSedeService } from './emisor-de-sede.service';
import { camposClaveAlGuardar, leerClaveTecnicaDe, type ResolucionConClave } from './clave-tecnica';

/** Fecha ISO del DTO → `Date` (antes la convertía Mongoose al guardar). */
function aFecha(iso: string | undefined): Date | undefined {
  return iso ? new Date(iso) : undefined;
}

/**
 * Resolución de factura tal como se guarda desde la ficha de la sede: los datos
 * del DTO, campo por campo (nada que el cliente mande de más llega a la base),
 * y la clave técnica cifrada. Sin clave en el DTO se conserva la que había: la
 * respuesta ya no la devuelve, así que el formulario no puede reenviarla.
 */
function resolucionFeParaGuardar(
  sedeId: string,
  dto: ResolucionFeDto,
  previa: ResolucionConClave | null | undefined,
): ResolucionFeData {
  return {
    numero: dto.numero,
    fechaResolucion: aFecha(dto.fechaResolucion),
    prefijo: dto.prefijo,
    rangoDesde: dto.rangoDesde,
    rangoHasta: dto.rangoHasta,
    vigenciaDesde: aFecha(dto.vigenciaDesde),
    vigenciaHasta: aFecha(dto.vigenciaHasta),
    ...camposClaveAlGuardar(sedeId, 'invoice', dto.claveTecnica, previa),
  };
}

/**
 * Lo del RUT que se copia de una sede a otra. No va la dirección, la ciudad ni
 * el teléfono (son del local) ni el correo de facturación: el domicilio fiscal
 * vive en el emisor y lo comparten todas las sedes del NIT.
 */
export const CAMPOS_RUT_COPIABLES = [
  'nit',
  'nitDv',
  'businessName',
  'tipoPersona',
  'responsabilidadFiscal',
  'responsableIva',
  'responsableInc',
  'franquicia',
  'granContribuyente',
  'regimenRenta',
  'ciiu',
] as const satisfies readonly (keyof SedeData)[];

export interface ResultadoCopiaFiscal {
  sedeId: string;
  /** `null` si la sede no se encontró. */
  nombre: string | null;
  /** `true` si quedó enlazada al mismo emisor que la sede de origen. */
  ok: boolean;
  mensaje: string;
}

/** Tope de la imagen del QR ya decodificada (cabe en el cuerpo JSON de 100 KB). */
export const QR_MAX_BYTES = 70_000;

/**
 * Valida el QR por su CONTENIDO (bytes mágicos), no por el tipo que declara el
 * cliente, y devuelve el data URL con el tipo real. SVG y HTML se rechazan.
 */
function validarImagenQr(dataUrl: string): string {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > QR_MAX_BYTES) {
    throw new BadRequestException('La imagen del QR pesa más de 70 KB: usa una más liviana');
  }
  const tipo = validateUploadedFile(
    bytes,
    ['image/png', 'image/jpeg', 'image/webp'],
    'una imagen PNG, JPG o WEBP',
  );
  return `data:${tipo.mime};base64,${base64}`;
}

@Injectable()
export class SedesService {
  constructor(
    @Inject(SEDE_REPOSITORY) private readonly sedes: SedeRepository,
    // Opcional solo para los tests que arman el servicio a mano; el módulo siempre lo provee.
    @Optional() private readonly emisorDeSede?: EmisorDeSedeService,
  ) {}

  /**
   * Lista sedes. Si `scope` es un arreglo, limita a esas sedes (aislamiento
   * por usuario); si es `null`/`undefined`, devuelve todas.
   */
  list(scope?: string[] | null): Promise<SedeData[]> {
    // La imagen del QR pesa ~95 KB por sede y casi todas las pantallas piden el
    // listado: se pide aparte con `cobroDigital()` al cobrar.
    return this.sedes.listar(scope);
  }

  /** QR / llave Bre-B de la sede, con la imagen (solo al cobrar por QR). */
  async cobroDigital(id: string): Promise<CobroDigitalData | null> {
    const sede = await this.findOrFail(id);
    return sede.cobroDigital ?? null;
  }

  async create(dto: CreateSedeDto): Promise<SedeData> {
    const ctx = TenantContext.current();
    if (ctx?.plan) {
      const { quotas } = effectiveEntitlements(ctx.plan, ctx.addOns);
      const current = await this.count();
      if (current >= quotas.sedes) {
        throw new PlanUpgradeRequiredException(
          `Tu plan permite ${quotas.sedes} sede(s). Mejora el plan o agrega una sede adicional para crear más.`,
          { reason: 'quota', quota: 'sedes' },
        );
      }
    }
    try {
      // El id se fija antes de crear: la clave técnica se cifra atada a él.
      const id = this.sedes.nuevoId();
      const { resolucionFe, ...resto } = dto;
      return await this.sedes.crear(id, {
        ...resto,
        id,
        ...(resolucionFe ? { resolucionFe: resolucionFeParaGuardar(id, resolucionFe, null) } : {}),
      });
    } catch (err) {
      if (err instanceof SedeCodigoDuplicadoError) {
        throw new ConflictException(`Ya existe una sede con el código ${dto.code}`);
      }
      throw err;
    }
  }

  async update(id: string, dto: UpdateSedeDto): Promise<SedeData> {
    // Con resolución en el DTO se reescribe el subdocumento entero: hay que
    // traer la clave guardada para conservarla.
    const sede =
      dto.resolucionFe !== undefined
        ? await this.findOrFailConClaves(id)
        : await this.findOrFail(id);
    const nitNormAntes = normalizarNit(sede.nit);
    const cambios: CambiosSede = {};

    if (dto.code !== undefined) cambios.code = dto.code;
    if (dto.name !== undefined) cambios.name = dto.name;
    if (dto.businessName !== undefined)
      cambios.businessName = dto.businessName || undefined;
    if (dto.address !== undefined) cambios.address = dto.address || undefined;
    if (dto.nit !== undefined) cambios.nit = dto.nit || undefined;
    if (dto.phone !== undefined) cambios.phone = dto.phone || undefined;
    if (dto.legalNote !== undefined)
      cambios.legalNote = dto.legalNote || undefined;

    // Perfil fiscal (factura electrónica)
    if (dto.nitDv !== undefined) cambios.nitDv = dto.nitDv || undefined;
    if (dto.tipoPersona !== undefined) cambios.tipoPersona = dto.tipoPersona;
    if (dto.responsabilidadFiscal !== undefined)
      cambios.responsabilidadFiscal = dto.responsabilidadFiscal;
    // Responsabilidades del RUT (ítem 1.17). El DTO las aceptaba pero no se
    // guardaban al editar: solo al crear la sede.
    if (dto.responsableIva !== undefined) cambios.responsableIva = dto.responsableIva;
    if (dto.responsableInc !== undefined) cambios.responsableInc = dto.responsableInc;
    if (dto.franquicia !== undefined) cambios.franquicia = dto.franquicia;
    if (dto.regimenRenta !== undefined) cambios.regimenRenta = dto.regimenRenta;
    if (dto.granContribuyente !== undefined)
      cambios.granContribuyente = dto.granContribuyente;
    if (dto.ciiu !== undefined) cambios.ciiu = dto.ciiu || undefined;
    if (dto.departamento !== undefined)
      cambios.departamento = dto.departamento || undefined;
    if (dto.ciudad !== undefined) cambios.ciudad = dto.ciudad || undefined;
    if (dto.emailFacturacion !== undefined)
      cambios.emailFacturacion = dto.emailFacturacion || undefined;
    if (dto.resolucionFe !== undefined) {
      cambios.resolucionFe = dto.resolucionFe
        ? resolucionFeParaGuardar(sede.id, dto.resolucionFe, sede.resolucionFe)
        : null;
    }

    if (dto.cobroDigital !== undefined) {
      const c = dto.cobroDigital;
      const next = {
        qrLlave: c.qrLlave?.trim() || undefined,
        qrImagen: c.qrImagen ? validarImagenQr(c.qrImagen) : undefined,
        qrTitular: c.qrTitular?.trim() || undefined,
        conImagen: !!c.qrImagen,
      };
      cambios.cobroDigital = next.qrLlave || next.qrImagen || next.qrTitular ? next : undefined;
    }

    if (dto.puntosVenta !== undefined) {
      // La placa identifica la caja en el XML del POS: sin placa no es caja.
      cambios.puntosVenta = dto.puntosVenta
        .map((p) => ({
          placa: p.placa?.trim().toUpperCase(),
          ubicacion: p.ubicacion?.trim() || undefined,
          tipo: p.tipo?.trim() || undefined,
        }))
        .filter((p): p is { placa: string; ubicacion: string | undefined; tipo: string | undefined } => !!p.placa);
    }

    if (dto.active !== undefined) cambios.active = dto.active;

    const guardada = await this.guardarConEmisor(
      sede,
      cambios,
      nitNormAntes,
      this.emisorDeSede?.tocaDatosFiscales(dto) === true,
    );
    // La respuesta no devuelve la imagen del QR (~95 KB; se lee con
    // `cobroDigital()`). Ya se guardó: esto solo afecta a lo devuelto.
    if (guardada.cobroDigital?.qrImagen) {
      return { ...guardada, cobroDigital: { ...guardada.cobroDigital, qrImagen: undefined } };
    }
    return guardada;
  }

  /**
   * Emisor fiscal: se valida ANTES de guardar (un conflicto de NIT es 409 y la
   * sede no cambia) y se actualiza DESPUÉS (si falla, repetir el guardado lo
   * vuelve a intentar: se compara contra el emisor, no contra la sede vieja).
   */
  private async guardarConEmisor(
    sede: SedeData,
    cambios: CambiosSede,
    nitNormAntes: string | undefined,
    tocaFiscal: boolean,
  ): Promise<SedeData> {
    // La sede como quedaría: el emisor se valida contra ella antes de guardar.
    const propuesta = { ...sede, ...cambios } as SedeData;
    const preparado =
      tocaFiscal && this.emisorDeSede ? await this.emisorDeSede.preparar(propuesta, nitNormAntes) : null;
    const aGuardar = preparado?.emisorId ? { ...cambios, emisorId: preparado.emisorId } : cambios;
    let guardada: SedeData | null;
    try {
      guardada = await this.sedes.guardar(sede.id, aGuardar);
    } catch (err) {
      if (err instanceof SedeCodigoDuplicadoError) {
        throw new ConflictException(`Ya existe una sede con el código ${propuesta.code}`);
      }
      throw err;
    }
    if (!guardada) throw new NotFoundException('Sede no encontrada');
    if (preparado?.sincronizar) await preparado.sincronizar();
    return guardada;
  }

  /**
   * Copia los datos del RUT de una sede ya configurada a otras sedes de la
   * misma empresa, para no llenar el formulario fiscal una vez por sede. Con
   * el mismo NIT y la misma identidad fiscal, cada destino queda enlazado al
   * emisor del origen y comparte con él certificado, SoftwareID, PIN y
   * domicilio fiscal.
   *
   * Se copia solo la identidad (`CAMPOS_RUT_COPIABLES`): la dirección, la
   * ciudad y el teléfono son del local y la resolución de numeración no se
   * toca (cada sede necesita su propio prefijo). Un destino que falla no
   * frena a los demás: el resultado dice qué pasó con cada uno.
   */
  async copiarDatosFiscales(origenId: string, destinos: string[]): Promise<ResultadoCopiaFiscal[]> {
    let origen = await this.findOrFail(origenId);
    if (!normalizarNit(origen.nit)) {
      throw new BadRequestException('Esta sede no tiene NIT: llena sus datos fiscales antes de copiarlos.');
    }
    const valores: Record<string, unknown> = {};
    for (const c of CAMPOS_RUT_COPIABLES) valores[c] = (origen as unknown as Record<string, unknown>)[c];
    // La razón social del emisor es `businessName` o, sin él, el nombre de la
    // sede: sin copiarla explícita, cada destino quedaría con su propio nombre.
    valores.businessName = origen.businessName || origen.name;
    const cambiosRut = Object.fromEntries(
      Object.entries(valores).map(([c, v]) => [c, v === '' ? undefined : v]),
    ) as CambiosSede;
    // En el orden pedido: la sede copiada o el resultado de su fallo.
    const pasos: ({ id: string; sede: SedeData } | ResultadoCopiaFiscal)[] = [];
    for (const id of [...new Set(destinos)].filter((d) => d !== origen.id)) {
      try {
        const sede = await this.findOrFail(id);
        const nitNormAntes = normalizarNit(sede.nit);
        const guardada = await this.guardarConEmisor(sede, cambiosRut, nitNormAntes, true);
        pasos.push({ id, sede: guardada });
      } catch (err) {
        pasos.push({
          sedeId: id,
          nombre: null,
          ok: false,
          mensaje: err instanceof Error ? err.message : 'No se pudo copiar.',
        });
      }
    }

    // El caso que motiva esto: dos sedes del mismo NIT con datos distintos no
    // tienen emisor (ninguna gana). Al igualarlas, el último destino lo crea,
    // pero el origen no se guardó: se enlaza ahora para que quede con ellas.
    if (!origen.emisorId && pasos.some((p) => 'sede' in p)) {
      origen = await this.guardarConEmisor(origen, {}, normalizarNit(origen.nit), true);
    }
    const emisorOrigen = origen.emisorId ? String(origen.emisorId) : null;

    return pasos.map((p) => {
      if (!('sede' in p)) return p;
      const { id, sede } = p;
      const enlazada = !!emisorOrigen && String(sede.emisorId ?? '') === emisorOrigen;
      return {
        sedeId: id,
        nombre: sede.name,
        ok: enlazada,
        mensaje: enlazada
          ? 'Datos copiados: comparte la configuración de factura electrónica.'
          : 'Datos copiados, pero la sede aún no quedó enlazada al emisor: ábrela en el asistente para ver por qué.',
      };
    });
  }

  /**
   * Chequeo fiscal de las sedes: avisos que no cambian la venta, como la sede
   * marcada no responsable de INC siendo persona jurídica o con la empresa en
   * varias sedes (art. 512-13 ET, ver `advertenciasNoResponsableInc`).
   */
  async chequeoFiscal(
    scope?: string[] | null,
  ): Promise<{ sedeId: string; name: string; advertencias: string[] }[]> {
    const [sedes, activas] = await Promise.all([
      this.sedes.listarParaChequeoFiscal(scope),
      this.sedes.contarActivas(),
    ]);
    return sedes.map((s) => ({
      sedeId: s.id,
      name: s.name,
      advertencias: advertenciasNoResponsableInc(s, activas),
    }));
  }

  count(): Promise<number> {
    return this.sedes.contar();
  }

  async findOrFail(id: string): Promise<SedeData> {
    const sede = await this.sedes.buscarPorId(id);
    if (!sede) throw new NotFoundException('Sede no encontrada');
    return sede;
  }

  /**
   * La sede CON la clave técnica de sus resoluciones (cifrada y, si aún no se
   * migró, en claro). Solo para quien reescribe una resolución o calcula el
   * CUFE: no devuelvas este objeto en una respuesta ni lo loguees.
   */
  async findOrFailConClaves(id: string): Promise<SedeData> {
    const sede = await this.sedes.buscarPorId(id, { conClaves: true });
    if (!sede) throw new NotFoundException('Sede no encontrada');
    return sede;
  }

  /**
   * Como `list`, con la clave técnica cargada: sirve para saber si existe
   * aunque la resolución sea anterior al cifrado. Mismo cuidado que arriba.
   */
  listConClaves(scope?: string[] | null): Promise<SedeData[]> {
    return this.sedes.listar(scope, { conClaves: true });
  }

  /** Guarda la resolución de ese tipo (la de factura, o la de su tipo entre las demás). */
  guardarResolucion(id: string, tipo: TipoResolucion, resolucion: ResolucionFeData): Promise<void> {
    return this.sedes.guardarResolucion(id, tipo, resolucion);
  }

  /**
   * Clave técnica de la resolución de ese tipo, descifrada, para el CUFE.
   * `undefined` si no hay. Solo servidor: nunca a una respuesta ni a un log.
   */
  async leerClaveTecnica(id: string, tipo: TipoResolucion): Promise<string | undefined> {
    const sede = await this.findOrFailConClaves(id);
    return leerClaveTecnicaDe(sede.id, resolucionDeTipo(sede, tipo));
  }
}
