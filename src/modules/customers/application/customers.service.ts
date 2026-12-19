import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { ClienteDuplicadoError, type CambiosCliente, type ClienteData } from '../domain/customer';
import {
  CLIENTE_REPOSITORY,
  type ClienteRepository,
} from '../domain/repositories/cliente.repository';
import { CreateCustomerDto, UpdateCustomerDto } from './dto/customer.dto';
import { PERMISSIONS } from '../../core-auth/domain/permissions';
import { errorDvCliente } from '../domain/datos-fiscales';

/**
 * Asignarle una lista de precios a un cliente es decidir el precio que se le
 * cobra: pide el mismo permiso que elegirla a mano en la venta (ítem 4.11).
 * Sin esto, un cajero con `customers.manage` y sin `pos.discount.authorize`
 * le ponía la lista mayorista a un cliente y la venta la aplicaba sola.
 * Quitarla (volver a precio de mostrador) no lo pide.
 */
function assertPuedeAsignarLista(
  nueva: string | undefined,
  actual: string | undefined,
  permisos: string[],
): void {
  if (!nueva || (actual && nueva === actual)) return;
  if (!permisos.includes(PERMISSIONS.POS_DISCOUNT_AUTHORIZE)) {
    throw new ForbiddenException(
      'Asignar una lista de precios requiere permiso para autorizar descuentos',
    );
  }
}

/**
 * Traduce la lista de precios que llega del formulario.
 *
 * Cadena vacía (o ausente) = sin lista, se le cobra de mostrador. Cualquier
 * otra cosa tiene que ser un id de verdad: dejar pasar basura reventaría más
 * tarde como un 500 de Mongoose, lejos del formulario que la mandó.
 */
function parsePriceListId(raw?: string): string | undefined {
  if (!raw) return undefined;
  if (!Types.ObjectId.isValid(raw)) {
    throw new BadRequestException('Lista de precios inválida');
  }
  return String(new Types.ObjectId(raw));
}

/** Rechaza un NIT cuyo DV no cuadra, diciendo qué campo corregir. */
function assertDvValido(c: {
  dianDocType?: string;
  docType?: string;
  docNumber?: string;
  nitDv?: string;
}): void {
  const error = errorDvCliente(c);
  if (error) throw new BadRequestException(error);
}

@Injectable()
export class CustomersService {
  constructor(
    @Inject(CLIENTE_REPOSITORY)
    private readonly clientes: ClienteRepository,
  ) {}

  async list(query: {
    search?: string;
    includeInactive?: boolean;
  }): Promise<ClienteData[]> {
    return this.clientes.listar(
      { busqueda: query.search, incluirInactivos: Boolean(query.includeInactive) },
      200,
    );
  }

  async getOrFail(id: string): Promise<ClienteData> {
    const c = await this.clientes.buscarPorId(id);
    if (!c) throw new NotFoundException('Cliente no encontrado');
    return c;
  }

  async create(
    dto: CreateCustomerDto,
    userEmail?: string,
    permisos: string[] = [],
  ): Promise<ClienteData> {
    const priceListId = parsePriceListId(dto.priceListId);
    assertPuedeAsignarLista(priceListId, undefined, permisos);
    assertDvValido({
      dianDocType: dto.dianDocType,
      docType: dto.docType ?? 'CC',
      docNumber: dto.docNumber,
      nitDv: dto.nitDv,
    });
    try {
      return await this.clientes.crear({
        name: dto.name.trim(),
        docType: dto.docType ?? 'CC',
        docNumber: dto.docNumber.trim(),
        phone: dto.phone?.trim(),
        email: dto.email?.trim(),
        address: dto.address?.trim(),
        city: dto.city?.trim(),
        creditLimit: dto.creditLimit ?? 0,
        priceListId,
        dianDocType: dto.dianDocType || undefined,
        nitDv: dto.nitDv?.trim() || undefined,
        tipoPersona: dto.tipoPersona || undefined,
        responsabilidadesFiscales: dto.responsabilidadesFiscales,
        regimen: dto.regimen || undefined,
        municipioDane: dto.municipioDane?.trim() || undefined,
        emailFacturacion: dto.emailFacturacion?.trim() || undefined,
        notes: dto.notes?.trim(),
        active: true,
        createdByEmail: userEmail,
      });
    } catch (err) {
      if (err instanceof ClienteDuplicadoError) {
        throw new ConflictException(
          `Ya existe un cliente con el documento ${dto.docType ?? 'CC'} ${dto.docNumber}`,
        );
      }
      throw err;
    }
  }

  async update(
    id: string,
    dto: UpdateCustomerDto,
    permisos: string[] = [],
  ): Promise<ClienteData> {
    const c = await this.getOrFail(id);
    // Texto vacío = quitar el campo (`null`); `undefined` = no tocarlo.
    const texto = (v: string | undefined): string | null | undefined =>
      v === undefined ? undefined : v.trim() || null;
    const cambios: CambiosCliente = {
      name: dto.name?.trim(),
      phone: texto(dto.phone),
      email: texto(dto.email),
      address: texto(dto.address),
      city: texto(dto.city),
      creditLimit: dto.creditLimit,
      dianDocType: dto.dianDocType === undefined ? undefined : dto.dianDocType || null,
      nitDv: texto(dto.nitDv),
      tipoPersona: dto.tipoPersona === undefined ? undefined : dto.tipoPersona || null,
      responsabilidadesFiscales: dto.responsabilidadesFiscales,
      regimen: dto.regimen === undefined ? undefined : dto.regimen || null,
      municipioDane: texto(dto.municipioDane),
      emailFacturacion: texto(dto.emailFacturacion),
      notes: texto(dto.notes),
      active: dto.active,
    };
    // Cadena vacía = quitarle la lista y volver a cobrarle de mostrador.
    if (dto.priceListId !== undefined) {
      const nueva = parsePriceListId(dto.priceListId);
      assertPuedeAsignarLista(nueva, c.priceListId, permisos);
      cambios.priceListId = nueva ?? null;
    }
    // Solo si se tocó el tipo o el DV: un cliente viejo con el DV mal escrito no
    // debe quedar bloqueado para cambiar su teléfono.
    if (dto.dianDocType !== undefined || dto.nitDv !== undefined) {
      assertDvValido({
        dianDocType: cambios.dianDocType === undefined ? c.dianDocType : (cambios.dianDocType ?? undefined),
        docType: c.docType,
        docNumber: c.docNumber,
        nitDv: cambios.nitDv === undefined ? c.nitDv : (cambios.nitDv ?? undefined),
      });
    }
    const actualizado = await this.clientes.actualizar(id, cambios);
    if (!actualizado) throw new NotFoundException('Cliente no encontrado');
    return actualizado;
  }
}
