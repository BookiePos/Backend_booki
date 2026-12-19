import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EmpleadoDuplicadoError,
  type CambiosEmpleado,
  type EmpleadoData,
  type EmpleadoResumen,
} from '../domain/empleado';
import {
  CARGO_REPOSITORY,
  type CargoRepository,
} from '../domain/repositories/cargo.repository';
import {
  EMPLEADO_REPOSITORY,
  type EmpleadoRepository,
} from '../domain/repositories/empleado.repository';
import {
  allowedSedeIds,
  assertSedeAccess,
  type SedeScopeUser,
} from '../../core-auth/domain/sede-access';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import {
  AccountType,
  ArlRiskLevel,
  ContractType,
  DocStatus,
  EmpDocType,
  EmployeeStatus,
  Gender,
  SalaryType,
} from '../domain/employees.constants';

/** Cadena vacía → null (quita el campo); ausente → undefined (no se toca). */
function orNull<T extends string>(v?: T): T | null {
  return v ? v : null;
}

/** Prefijo con el que la API devuelve el número de cuenta enmascarado. */
export const MASCARA_CUENTA = '••••';

/** `••••1234` (últimos 4 dígitos); vacío si no hay cuenta. */
export function enmascararCuenta(cuenta?: string | null): string | undefined {
  if (!cuenta) return undefined;
  // Una cuenta corta nunca sale entera: con ≤4 caracteres solo los últimos 2
  // (o ninguno si tiene ≤2).
  const visibles = cuenta.length > 4 ? 4 : cuenta.length > 2 ? 2 : 0;
  return `${MASCARA_CUENTA}${visibles ? cuenta.slice(-visibles) : ''}`;
}

/** Empleado como lo ve la API: sin el número de cuenta completo. */
export type EmpleadoVista = Record<string, unknown> & {
  accountNumber?: string;
  tieneCuenta: boolean;
};

@Injectable()
export class EmployeesService {
  constructor(
    @Inject(EMPLEADO_REPOSITORY)
    private readonly empleados: EmpleadoRepository,
    @Inject(CARGO_REPOSITORY)
    private readonly cargos: CargoRepository,
  ) {}

  /**
   * Vista PÚBLICA del empleado para las respuestas de la API: el número de
   * cuenta sale enmascarado (`••••1234`) y se añade `tieneCuenta`. El número
   * completo sigue guardado; el consolidador de nómina lo lee con
   * `list()` / `getOrFail()` / `create()` / `update()`, que devuelven el
   * expediente crudo (uso interno: NO los serialices tal cual en un controlador).
   */
  aVista(emp: EmpleadoData): EmpleadoVista {
    return {
      ...emp,
      accountNumber: enmascararCuenta(emp.accountNumber),
      tieneCuenta: !!emp.accountNumber,
    };
  }

  /**
   * Alcance por sede (ítem 3.9). Sin `user` (seeds, nómina) no se filtra.
   * Quien no ve todas las sedes solo ve a los de las suyas: los empleados sin
   * sede son de la empresa y quedan para quien la ve entera.
   */
  list(user?: SedeScopeUser): Promise<EmpleadoData[]> {
    return this.empleados.listar(user ? allowedSedeIds(user) : null);
  }

  async create(dto: CreateEmployeeDto, user?: SedeScopeUser): Promise<EmpleadoData> {
    if (user) this.assertSedeDestino(user, dto.sedeId);
    const cambios = await this.armarCambios(dto);
    return this.conDuplicado(() => this.empleados.crear(cambios));
  }

  async update(id: string, dto: UpdateEmployeeDto, user?: SedeScopeUser): Promise<EmpleadoData> {
    const actual = await this.getOrFail(id, user);
    if (user && dto.sedeId !== undefined) this.assertSedeDestino(user, dto.sedeId);
    const cambios = await this.armarCambios(dto, actual);
    const emp = await this.conDuplicado(() => this.empleados.actualizar(id, cambios));
    if (!emp) throw new NotFoundException('Empleado no encontrado');
    return emp;
  }

  async remove(id: string, user?: SedeScopeUser): Promise<void> {
    await this.getOrFail(id, user);
    await this.empleados.eliminar(id);
  }

  /** Con `user`, el de otra sede (o sin sede) da 404, igual que si no existiera. */
  async getOrFail(id: string, user?: SedeScopeUser): Promise<EmpleadoData> {
    const emp = await this.empleados.buscarPorId(id);
    if (!emp || (user && !this.enAlcance(user, emp.sedeId))) {
      throw new NotFoundException('Empleado no encontrado');
    }
    return emp;
  }

  private async conDuplicado<T>(escribir: () => Promise<T>): Promise<T> {
    try {
      return await escribir();
    } catch (err) {
      if (err instanceof EmpleadoDuplicadoError) throw new ConflictException(err.message);
      throw err;
    }
  }

  private enAlcance(user: SedeScopeUser, sedeId?: string): boolean {
    const sedes = allowedSedeIds(user);
    return sedes === null || (!!sedeId && sedes.includes(sedeId));
  }

  /**
   * Quien no ve todas las sedes solo asigna a las suyas, y no puede dejar a
   * nadie sin sede: lo sacaría de su propio alcance y de cualquier otro
   * limitado.
   */
  private assertSedeDestino(user: SedeScopeUser, sedeId?: string): void {
    if (allowedSedeIds(user) === null) return;
    if (!sedeId) {
      throw new ForbiddenException('Asigna el empleado a una de tus sedes');
    }
    assertSedeAccess(user, sedeId);
  }

  /** Listado mínimo de empleados activos (para selectores del POS). */
  lookup(): Promise<EmpleadoResumen[]> {
    return this.empleados.listarActivosResumen();
  }

  /**
   * Traduce el DTO a cambios del expediente (crear o actualizar): ausente = no
   * se toca; vacío = se limpia. `actual` es el expediente guardado (si lo hay).
   */
  private async armarCambios(
    dto: CreateEmployeeDto | UpdateEmployeeDto,
    actual?: EmpleadoData,
  ): Promise<CambiosEmpleado> {
    const c: CambiosEmpleado = {};
    // Identificación
    if (dto.docType !== undefined) c.docType = dto.docType as EmpDocType;
    if (dto.docNumber !== undefined) c.docNumber = dto.docNumber;
    if (dto.firstName !== undefined) c.firstName = dto.firstName;
    if (dto.lastName !== undefined) c.lastName = dto.lastName;
    if (dto.birthDate !== undefined) c.birthDate = orNull(dto.birthDate);
    if (dto.gender !== undefined) c.gender = orNull(dto.gender) as Gender;
    if (dto.phone !== undefined) c.phone = orNull(dto.phone);
    if (dto.email !== undefined) c.email = orNull(dto.email);
    if (dto.address !== undefined) c.address = orNull(dto.address);
    if (dto.city !== undefined) c.city = orNull(dto.city);
    if (dto.emergencyContactName !== undefined)
      c.emergencyContactName = orNull(dto.emergencyContactName);
    if (dto.emergencyContactPhone !== undefined)
      c.emergencyContactPhone = orNull(dto.emergencyContactPhone);

    // Contratación
    if (dto.positionId !== undefined) {
      if (dto.positionId) {
        c.positionId = dto.positionId;
        const pos = await this.cargos.buscarPorId(dto.positionId);
        c.positionName = pos?.name ?? null;
      } else {
        c.positionId = null;
        c.positionName = null;
      }
    }
    if (dto.sedeId !== undefined) {
      c.sedeId = dto.sedeId ? dto.sedeId : null;
    }
    if (dto.contractType !== undefined)
      c.contractType = dto.contractType as ContractType;
    if (dto.hireDate !== undefined) c.hireDate = orNull(dto.hireDate);
    if (dto.endDate !== undefined) c.endDate = orNull(dto.endDate);
    if (dto.salary !== undefined) c.salary = dto.salary;
    if (dto.salaryType !== undefined)
      c.salaryType = orNull(dto.salaryType) as SalaryType;
    if (dto.workSchedule !== undefined)
      c.workSchedule = orNull(dto.workSchedule);

    // Seguridad social
    if (dto.eps !== undefined) c.eps = orNull(dto.eps);
    if (dto.afp !== undefined) c.afp = orNull(dto.afp);
    if (dto.arl !== undefined) c.arl = orNull(dto.arl);
    if (dto.arlRiskLevel !== undefined)
      c.arlRiskLevel = orNull(dto.arlRiskLevel) as ArlRiskLevel;
    if (dto.compensationFund !== undefined)
      c.compensationFund = orNull(dto.compensationFund);
    if (dto.severanceFund !== undefined)
      c.severanceFund = orNull(dto.severanceFund);

    // Bancario
    if (dto.bank !== undefined) c.bank = orNull(dto.bank);
    if (dto.accountType !== undefined)
      c.accountType = orNull(dto.accountType) as AccountType;
    // Un formulario que reenvía EXACTAMENTE el valor enmascarado actual no debe
    // pisar el número real: se ignora. Cualquier otro valor que empiece por la
    // máscara es un intento de edición a medias: 400. `''` limpia.
    if (dto.accountNumber !== undefined) {
      const cuenta = dto.accountNumber.trim();
      if (!cuenta.startsWith(MASCARA_CUENTA)) {
        c.accountNumber = orNull(cuenta);
      } else if (cuenta !== enmascararCuenta(actual?.accountNumber)) {
        throw new BadRequestException(
          'Para cambiar la cuenta borra el campo y escribe el número completo',
        );
      }
    }

    // Documentos / certificados
    if (dto.documents !== undefined) {
      c.documents = dto.documents.map((d) => ({
          type: d.type,
          number: d.number || undefined,
          issueDate: d.issueDate || undefined,
          expiryDate: d.expiryDate || undefined,
          status: (d.status as DocStatus) ?? 'pendiente',
          note: d.note || undefined,
        }));
    }

    // Estado / vínculo
    if (dto.status !== undefined) c.status = dto.status as EmployeeStatus;
    if (dto.terminationDate !== undefined)
      c.terminationDate = orNull(dto.terminationDate);
    if (dto.terminationReason !== undefined)
      c.terminationReason = orNull(dto.terminationReason);
    if (dto.userId !== undefined) c.userId = orNull(dto.userId);
    if (dto.notes !== undefined) c.notes = orNull(dto.notes);

    // Nómina electrónica DIAN
    if (dto.secondLastName !== undefined) c.secondLastName = orNull(dto.secondLastName);
    if (dto.otherNames !== undefined) c.otherNames = orNull(dto.otherNames);
    if (dto.docTypeDian !== undefined) c.docTypeDian = orNull(dto.docTypeDian);
    if (dto.tipoTrabajador !== undefined) c.tipoTrabajador = orNull(dto.tipoTrabajador);
    if (dto.subTipoTrabajador !== undefined)
      c.subTipoTrabajador = orNull(dto.subTipoTrabajador);
    if (dto.altoRiesgoPension !== undefined) c.altoRiesgoPension = dto.altoRiesgoPension;
    if (dto.tipoContratoDian !== undefined) c.tipoContratoDian = orNull(dto.tipoContratoDian);
    if (dto.municipioDaneTrabajo !== undefined)
      c.municipioDaneTrabajo = orNull(dto.municipioDaneTrabajo);
    if (dto.direccionTrabajo !== undefined)
      c.direccionTrabajo = orNull(dto.direccionTrabajo);
    if (dto.medioPago !== undefined) c.medioPago = orNull(dto.medioPago);
    return c;
  }
}
