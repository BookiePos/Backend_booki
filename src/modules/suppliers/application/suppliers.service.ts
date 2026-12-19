import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SupplierDocType } from '../domain/supplier.constants';
import { ProveedorDuplicadoError, type ProveedorData } from '../domain/supplier';
import {
  PROVEEDOR_REPOSITORY,
  type ProveedorRepository,
} from '../domain/repositories/proveedor.repository';
import { CreateSupplierDto } from './dto/create-supplier.dto';
import { UpdateSupplierDto } from './dto/update-supplier.dto';

/** Deja un documento en dígitos y sin el DV final ("900.123.456-7" -> 900123456). */
function onlyDigits(value?: string): string {
  if (!value) return '';
  return value.trim().replace(/-\s*\d\s*$/, '').replace(/\D/g, '');
}

@Injectable()
export class SuppliersService {
  constructor(
    @Inject(PROVEEDOR_REPOSITORY)
    private readonly proveedores: ProveedorRepository,
  ) {}

  list(includeInactive = false): Promise<ProveedorData[]> {
    return this.proveedores.listar(!includeInactive);
  }

  /**
   * Busca por documento. Lo usa el escaneo de facturas para reconocer al
   * proveedor por el NIT impreso.
   *
   * Compara solo los dígitos porque el mismo NIT se escribe de muchas formas
   * ("900.123.456-7", "900123456", "900123456-7") y una comparación literal
   * dejaría de reconocer al proveedor por un punto de diferencia.
   */
  async findByDocNumber(
    docType: SupplierDocType,
    docNumber: string,
  ): Promise<ProveedorData | null> {
    const digits = onlyDigits(docNumber);
    if (!digits) return null;
    const candidates = await this.proveedores.listarPorTipoDocumento(docType);
    return (
      candidates.find((s) => onlyDigits(s.docNumber) === digits) ?? null
    );
  }

  async create(dto: CreateSupplierDto): Promise<ProveedorData> {
    try {
      return await this.proveedores.crear({ ...dto });
    } catch (err) {
      if (err instanceof ProveedorDuplicadoError) {
        throw new ConflictException(
          `Ya existe un proveedor con el documento ${dto.docType ?? 'NIT'} ${dto.docNumber}`,
        );
      }
      throw err;
    }
  }

  async update(id: string, dto: UpdateSupplierDto): Promise<ProveedorData> {
    const supplier = await this.getOrFail(id);

    try {
      const actualizado = await this.proveedores.actualizar(id, {
        name: dto.name,
        docType: dto.docType,
        docNumber: dto.docNumber,
        // Vacío = quitar el campo.
        phone: dto.phone === undefined ? undefined : dto.phone || null,
        email: dto.email === undefined ? undefined : dto.email || null,
        contactName: dto.contactName === undefined ? undefined : dto.contactName || null,
        address: dto.address === undefined ? undefined : dto.address || null,
        city: dto.city === undefined ? undefined : dto.city || null,
        category: dto.category === undefined ? undefined : dto.category || null,
        notes: dto.notes === undefined ? undefined : dto.notes || null,
      });
      if (!actualizado) throw new NotFoundException('Proveedor no encontrado');
      return actualizado;
    } catch (err) {
      if (err instanceof ProveedorDuplicadoError) {
        throw new ConflictException(
          `Ya existe un proveedor con el documento ${dto.docType ?? supplier.docType} ${dto.docNumber ?? supplier.docNumber}`,
        );
      }
      throw err;
    }
  }

  /** Activa o desactiva; no se borra para conservar el historial. */
  async setStatus(id: string, active: boolean): Promise<ProveedorData> {
    await this.getOrFail(id);
    const actualizado = await this.proveedores.actualizar(id, { active });
    if (!actualizado) throw new NotFoundException('Proveedor no encontrado');
    return actualizado;
  }

  async getOrFail(id: string): Promise<ProveedorData> {
    const supplier = await this.proveedores.buscarPorId(id);
    if (!supplier) throw new NotFoundException('Proveedor no encontrado');
    return supplier;
  }
}
