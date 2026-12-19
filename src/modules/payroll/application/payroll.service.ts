import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { EmpleadoData } from '../../employees/domain/empleado';
import {
  EMPLEADO_REPOSITORY,
  type EmpleadoRepository,
} from '../../employees/domain/repositories/empleado.repository';
import {
  ASISTENCIA_REPOSITORY,
  type AsistenciaRepository,
} from '../../attendance/domain/repositories/asistencia.repository';
import { SedesService } from '../../sedes/application/sedes.service';
import {
  CORRIDA_NOMINA_REPOSITORY,
  type CorridaNominaRepository,
} from '../domain/repositories/corrida-nomina.repository';
import {
  DEDUCCION_NOMINA_REPOSITORY,
  type DeduccionNominaRepository,
} from '../domain/repositories/deduccion-nomina.repository';
import {
  LIQUIDACION_REPOSITORY,
  type LiquidacionRepository,
} from '../domain/repositories/liquidacion.repository';
import {
  NOVEDAD_NOMINA_REPOSITORY,
  type NovedadNominaRepository,
} from '../domain/repositories/novedad-nomina.repository';
import {
  PARAMETROS_NOMINA_REPOSITORY,
  type ParametrosNominaRepository,
} from '../domain/repositories/parametros-nomina.repository';
import {
  QUINCENA_NOMINA_REPOSITORY,
  type QuincenaNominaRepository,
} from '../domain/repositories/quincena-nomina.repository';
import {
  LiquidacionAprobadaDuplicadaError,
  type ColillaData,
  type CorridaData,
  type CorridaResumenData,
  type DeduccionData,
  type LiquidacionData,
  type NovedadData,
  type ParametrosNominaData,
} from '../domain/nomina';
import type { DeductionStatus } from '../domain/nomina.constants';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { MailService } from '../../core-auth/application/mail.service';
import { TenantContext } from '../../../shared/tenancy/tenant-context';
import { effectiveEntitlements } from '../../control/domain/plans';
import { PlanUpgradeRequiredException } from '../../control/domain/plan-upgrade.exception';
import { normalizarNit } from '../../einvoicing/domain/consecutivo-unico';
import {
  PayrollEDocument,
  PayrollEDocumentDocument,
} from '../../einvoicing/infrastructure/schemas/payroll-e-document.schema';
import {
  diasCalendario,
  liquidarAusencias,
  vacacionesDisfrutadasDeNovedades,
  type NovedadAusencia,
  type TipoNovedad,
} from '../domain/novedades-calc';
import type { CrearNovedadDto } from './dto/novedad.dto';
import { diasPagablesHastaRetiro } from '../domain/liquidacion-calc';
import { buildPayslipPdf, type PayslipNominaElectronica } from './payslip-pdf';
import {
  classifyTurnos,
  lunesDe,
  NovedadesTurnos,
} from '../domain/turnos-classify';
import {
  DEFAULT_PAYROLL_SETTINGS,
  DIAS_MES,
  PayrollSettingsData,
} from '../domain/payroll.constants';
import {
  ArlLevel,
  computeSlip,
  fechaCorteDePeriodo,
  jornadaSemanalVigente,
  PayrollInput,
  SalaryType,
} from '../domain/payroll-calc';
import { UpdatePayrollSettingsDto } from './dto/update-settings.dto';
import { ActualizarValoresLeyDto } from './dto/valores-ley.dto';
import { armarValoresLey, type ValoresLeyVista } from '../domain/valores-ley';
import { PreviewPayrollDto } from './dto/preview-payroll.dto';
import { CreateRunDto } from './dto/create-run.dto';
import { CreateDeductionDto } from './dto/deduction.dto';
import { LiquidacionDto } from './dto/liquidacion.dto';
import {
  computeLiquidacion,
  LiquidacionBreakdown,
  LiquidacionInput,
  MotivoRetiro,
} from '../domain/liquidacion-calc';
import { JwtUser } from '../../core-auth/infrastructure/jwt.strategy';
import {
  allowedSedeIds,
  assertSedeAccess,
  canViewAllSedes,
  type SedeScopeUser,
} from '../../core-auth/domain/sede-access';
import { ParamsService } from '../../core-params/application/params.service';
import {
  LedgerPostingService,
  lineasNominaCausada,
  type PartesNomina,
} from '../../core-ledger/application/ledger-posting.service';
import { cop, redondearA, sumBy, sumCop } from '../../finance/domain/money.util';
import { fechaColombia } from '../../core-ledger/domain/fecha-contable';
import { motivoPagoInvalido } from '../domain/pago-nomina';
import { diasALiquidar } from '../domain/descanso-remunerado';
import { contar } from '../../../shared/texto/contar';

export interface PreviewResult {
  input: {
    employeeId?: string;
    employeeName?: string;
    salarioBase: number;
    salaryType: SalaryType;
    diasTrabajados: number;
    arlRiskLevel?: ArlLevel;
  };
  breakdown: ReturnType<typeof computeSlip>;
}

/** Respuesta con avisos que no bloquean (el front los muestra). */
type ConAvisos<T> = T & { advertencias: string[] };
function conAvisos<T>(doc: T, advertencias: string[]): ConAvisos<T> {
  const plano = (typeof (doc as { toObject?: () => T }).toObject === 'function'
    ? (doc as unknown as { toObject: () => T }).toObject()
    : doc) as T;
  return { ...plano, advertencias };
}

/** Todas las fechas (YYYY-MM-DD) de los tramos de ausencia. */
function fechasDe(lineas: { fechaInicio: string; fechaFin: string }[]): string[] {
  const out: string[] = [];
  for (const l of lineas) {
    for (let d = l.fechaInicio; d <= l.fechaFin; d = sumarDiasIso(d, 1)) out.push(d);
  }
  return out;
}

/** Un id de Mongo (24 hex), para validar el que llega de la API antes de consultar. */
const ID_MONGO = /^[0-9a-fA-F]{24}$/;

/** Una liquidación se guarda cerca del retiro: hasta este margen hacia el futuro (preaviso corto). */
const MARGEN_RETIRO_FUTURO_DIAS = 30;

function sumarDiasIso(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class PayrollService {
  private readonly logger = new Logger(PayrollService.name);

  constructor(
    @Inject(PARAMETROS_NOMINA_REPOSITORY)
    private readonly settings: ParametrosNominaRepository,
    @Inject(CORRIDA_NOMINA_REPOSITORY)
    private readonly corridas: CorridaNominaRepository,
    @Inject(EMPLEADO_REPOSITORY)
    private readonly employees: EmpleadoRepository,
    @Inject(ASISTENCIA_REPOSITORY)
    private readonly attendance: AsistenciaRepository,
    private readonly sedes: SedesService,
    @Inject(DEDUCCION_NOMINA_REPOSITORY)
    private readonly deductions: DeduccionNominaRepository,
    private readonly mail: MailService,
    private readonly params: ParamsService,
    private readonly ledgerPosting: LedgerPostingService,
    // Documentos de nómina electrónica: modelo de einvoicing (pendiente de su repositorio).
    @InjectModel(PayrollEDocument.name)
    private readonly nominaElectronica: Model<PayrollEDocumentDocument>,
    @Inject(LIQUIDACION_REPOSITORY)
    private readonly liquidaciones: LiquidacionRepository,
    @Inject(NOVEDAD_NOMINA_REPOSITORY)
    private readonly novedades: NovedadNominaRepository,
    @Inject(QUINCENA_NOMINA_REPOSITORY)
    private readonly quincenas?: QuincenaNominaRepository,
  ) {}

  /**
   * Lo pagado en la primera quincena de `period` por empleado (solo las
   * vigentes). Sin el modelo inyectado (pruebas viejas) no hay quincenas.
   */
  async pagadoEnQuincena(period: string, employeeIds: string[]): Promise<Map<string, number>> {
    const porEmp = new Map<string, number>();
    if (!this.quincenas || employeeIds.length === 0) return porEmp;
    const filas = await this.quincenas.listarPagadasConEmpleados(period, employeeIds);
    for (const q of filas) {
      for (const l of q.lineas) {
        if (employeeIds.includes(l.employeeId)) porEmp.set(l.employeeId, (porEmp.get(l.employeeId) ?? 0) + l.neto);
      }
    }
    return porEmp;
  }

  /**
   * Por qué no se puede cerrar la nómina por la primera quincena, o null. Dos
   * casos dejarían la 2505 con saldo (auditoría de dinero, 20-nov-2026):
   * - la quincena se pagó con otra cobertura (empresa contra sede): la debita
   *   en un sitio y el cierre la acredita en otro;
   * - alguien recibió quincena y no está en esta nómina (quedó inactivo, sin
   *   sueldo o se retiró antes): ese pago nunca se causaría como gasto ni
   *   saldría en su nómina electrónica.
   */
  private async quincenaFueraDeNomina(run: CorridaData): Promise<string | null> {
    if (!this.quincenas) return null;
    const vivas = await this.quincenas.listarPagadasDelPeriodo(run.period);
    const enNomina = new Set(run.slips.map((sl) => sl.employeeId));
    const misma = (q: { coverage: string; sedeId?: unknown }) =>
      q.coverage === run.coverage && (run.coverage === 'all' || String(q.sedeId) === String(run.sedeId));
    for (const q of vivas) {
      if (!misma(q)) {
        if (q.lineas.some((l) => enNomina.has(l.employeeId))) {
          return q.coverage === 'all'
            ? 'La primera quincena se pagó para toda la empresa y esta nómina es de una sede. Para que las cuentas cuadren se hacen igual: calcula la nómina para toda la empresa, o anula la quincena y págala por sede.'
            : 'La primera quincena se pagó por sede y esta nómina tiene otra cobertura. Calcula la nómina de esa misma sede, o anula la quincena y págala igual que la nómina.';
        }
        continue;
      }
      const fuera = q.lineas.filter((l) => !enNomina.has(l.employeeId));
      if (fuera.length > 0) {
        const nombres = fuera.map((l) => l.employeeName || l.employeeId).join(', ');
        // No se ofrece anular la quincena: reversaría el pago de todos y la
        // plata que de verdad se le entregó dejaría de existir en el libro.
        return `${nombres} recibió la primera quincena y no está en esta nómina. Si quedó inactivo, sin sueldo o con una fecha de retiro equivocada, corrígelo en Equipo → Personas y recalcula. Si lo cambiaste de sede este mes, déjalo en la sede donde cobró la quincena hasta cerrar el mes.`;
      }
    }
    return null;
  }

  /**
   * Recalcula las nóminas en borrador de un mes (p. ej. tras pagar o anular la
   * primera quincena). Lo que no se pueda recalcular vuelve como aviso.
   */
  async recalcularBorradoresDelPeriodo(period: string, user: JwtUser): Promise<string[]> {
    const borradores = await this.corridas.listarBorradores([period]);
    const avisos: string[] = [];
    for (const r of borradores) {
      try {
        await this.recalcRun(r.id, user);
      } catch (err) {
        avisos.push(`No se pudo recalcular la nómina en borrador de ${period}: ${(err as Error).message}. Recalcúlala a mano.`);
      }
    }
    return avisos;
  }

  /** Genera el comprobante (PDF) de un desprendible y lo envía al correo del empleado. */
  async sendSlip(
    runId: string,
    employeeId: string,
    user?: SedeScopeUser,
  ): Promise<{
    sent: boolean;
    simulated?: boolean;
    email?: string;
    error?: string;
    id?: string;
  }> {
    const run = await this.getRun(runId, user);
    const slip = run.slips.find((s) => s.employeeId === employeeId);
    if (!slip) {
      throw new NotFoundException('Desprendible no encontrado en esta nómina.');
    }

    const emp = await this.employees.buscarPorId(employeeId);
    const email = emp?.email?.trim();
    if (!email) {
      return {
        sent: false,
        error: 'El empleado no tiene correo registrado en su expediente.',
      };
    }

    // Emisor: sede del desprendible si está disponible; si no, encabezado genérico.
    let employerName = 'Empresa';
    let employerNit: string | undefined;
    let employerAddress: string | undefined;
    let employerPhone: string | undefined;
    if (slip.sedeId) {
      const sede = await this.sedes.findOrFail(slip.sedeId).catch((err: unknown) => {
        if (err instanceof NotFoundException) return null;
        throw err;
      });
      if (sede) {
        employerName = sede.businessName || sede.name;
        employerNit = sede.nit;
        employerAddress = sede.address;
        employerPhone = sede.phone;
      }
    }

    const money = new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    });

    const pdf = await buildPayslipPdf({
      employer: {
        name: employerName,
        nit: employerNit,
        address: employerAddress,
        phone: employerPhone,
      },
      employee: {
        name: slip.employeeName,
        docNumber: slip.docNumber,
        position: slip.positionName,
        salarioBase: slip.salarioBase,
      },
      period: run.period,
      periodLabel: run.label,
      breakdown: slip.breakdown,
      pagadoQuincena: slip.pagadoQuincena ?? 0,
      nominaElectronica: await this.nominaAceptada(employeeId, run.period, normalizarNit(employerNit)),
    });

    const slug = (slip.docNumber || employeeId).replace(/[^a-zA-Z0-9]/g, '');
    const filename = `comprobante-nomina-${run.period}-${slug}.pdf`;

    const result = await this.mail.sendPayslip({
      to: email,
      employeeName: slip.employeeName,
      period: run.period,
      netoPagar: money.format(slip.netoPagar),
      employerName,
      pdf,
      filename,
    });

    return { ...result, email };
  }

  /**
   * Consulta acotada: el documento soporte de nómina electrónica aceptado que
   * cuenta hoy para el trabajador, el período y el emisor (NIT de la sede).
   * Excluye lo `superado`, descarta las cadenas con un Eliminar aceptado (aunque
   * su cierre esté pendiente) y prefiere el 103 sobre el 102, desempatando por
   * `_id` descendente. No importa el servicio de nómina electrónica, solo su
   * esquema (modelo por proxy de tenancy).
   */
  private async nominaAceptada(
    employeeId: string,
    periodo: string,
    nitNorm?: string,
  ): Promise<PayslipNominaElectronica | undefined> {
    if (!nitNorm || !Types.ObjectId.isValid(employeeId)) return undefined;
    const docs = await this.nominaElectronica
      .find({
        'empleado.employeeId': new Types.ObjectId(employeeId),
        'emisor.nitNorm': nitNorm,
        periodo,
        tipoXml: { $in: ['102', '103'] },
        dianStatus: 'accepted',
      })
      .select('_id tipoXml tipoNota fullNumber cune superado raizId predecesor')
      .lean()
      .exec();
    const raizDe = (d: (typeof docs)[number]) => String(d.raizId ?? d._id);
    const eliminadas = new Set(
      docs
        .filter((d) => d.tipoXml === '103' && d.tipoNota === 2)
        .map((d) => String(d.raizId ?? d.predecesor?.documentId ?? d._id)),
    );
    const [elegido] = docs
      .filter((d) => d.superado !== true && !(d.tipoXml === '103' && d.tipoNota === 2))
      .filter((d) => !eliminadas.has(raizDe(d)))
      .sort((x, y) =>
        x.tipoXml !== y.tipoXml
          ? x.tipoXml === '103' ? -1 : 1
          : String(y._id).localeCompare(String(x._id)),
      );
    return elegido ? { numero: elegido.fullNumber, cune: elegido.cune } : undefined;
  }

  /** Novedades (horas extra/recargos) sugeridas desde Turnos para un período. */
  async novedadesTurnos(
    employeeId: string,
    from: string,
    to: string,
    user?: SedeScopeUser,
  ): Promise<NovedadesTurnos> {
    if (user) await this.empleadoEnAlcance(employeeId, user);
    const s = await this.parametrosEn(to);
    // Desde el lunes de la semana de `from`: el tope semanal de la jornada se
    // llena también con los días previos de esa semana.
    const recs = await this.attendance.listarTurnos([employeeId], lunesDe(from), to);
    return classifyTurnos(
      recs.map((r) => ({
        workDate: r.workDate,
        checkIn: r.checkIn,
        checkOut: r.checkOut,
      })),
      { desde: from, jornadaSemanal: (f) => jornadaSemanalVigente(f, s) },
    );
  }

  async getSettings(): Promise<ParametrosNominaData> {
    const doc = await this.settings.obtener();
    if (doc) return doc;
    return this.settings.crear({ ...DEFAULT_PAYROLL_SETTINGS });
  }

  /**
   * Parámetros de nómina vigentes en `fecha` (YYYY-MM-DD; por defecto hoy):
   * el expediente con los parámetros compartidos de core-params superpuestos a
   * esa fecha. Público para los informes de `src/datos/`.
   */
  async parametrosEn(fecha?: string): Promise<PayrollSettingsData> {
    const doc = await this.getSettings();
    const data = { ...doc } as unknown as PayrollSettingsData;
    const opts = fecha ? { date: fecha } : undefined;

    // Parámetros compartidos con el resto del ERP: la fuente de verdad es
    // core-params (SMMLV, auxilio, UVT y recargos se editan en una sola
    // pantalla de Parámetros). Se superponen sobre el expediente de nómina en
    // la fecha del período (son versionados); si un parámetro no está
    // sembrado, se conserva el valor de nómina. Los recargos en params están en
    // % (35) y aquí se usan como factor (0.35).
    data.smmlv = await this.params.number('nomina.salario_minimo', data.smmlv, opts);
    data.auxilioTransporte = await this.params.number(
      'nomina.auxilio_transporte',
      data.auxilioTransporte,
      opts,
    );
    data.uvt = await this.params.number('fiscal.uvt', data.uvt, opts);

    const factor = async (key: string, fallbackFactor: number): Promise<number> =>
      (await this.params.number(key, fallbackFactor * 100, opts)) / 100;
    data.recargos = {
      ...data.recargos,
      recargoNocturno: await factor(
        'recargo.nocturno',
        data.recargos.recargoNocturno,
      ),
      extraDiurna: await factor(
        'recargo.hora_extra_diurna',
        data.recargos.extraDiurna,
      ),
      extraNocturna: await factor(
        'recargo.hora_extra_nocturna',
        data.recargos.extraNocturna,
      ),
    };
    // El dominical legal va por fecha (`recargosVigentes`). De Parámetros solo
    // cuenta una vigencia creada por una persona: es un pacto, y solo rige si
    // supera al legal. La semilla del sistema (90 % desde el 1-ene-2026, sin
    // autor) adelantaba el 90 % que la Ley 2466 fija desde el 1-jul-2026.
    const dominical = await this.params
      .resolve('recargo.dominical_festivo', opts)
      .catch(() => null);
    data.recargoDominicalPactado =
      dominical?.createdByEmail && typeof dominical.value === 'number'
        ? dominical.value / 100
        : undefined;

    return data;
  }

  async updateSettings(
    dto: UpdatePayrollSettingsDto,
  ): Promise<ParametrosNominaData> {
    const doc = await this.getSettings();
    const { confirmarExoneracion, ...cambios } = dto;
    const aplicar: Partial<PayrollSettingsData> = { ...cambios };
    // Solo la respuesta explícita a la pregunta (`PreguntaExoneracion`) deja la
    // exoneración confirmada. Que llegue `empresaExoneradaAportes` no basta: el
    // formulario de Ajustes puede mandarlo sin que nadie haya respondido.
    if (confirmarExoneracion === true) {
      if (cambios.empresaExoneradaAportes === undefined) {
        throw new BadRequestException(
          'Para confirmar la exoneración de aportes indica si la empresa está exonerada.',
        );
      }
      aplicar.exoneracionConfirmada = true;
    }
    const guardado = await this.settings.actualizar(doc.id, aplicar);
    if (!guardado) throw new NotFoundException('Parámetros de nómina no encontrados');
    return guardado;
  }

  /**
   * Valores de ley con los que se liquida en `fecha` (por defecto hoy en
   * Colombia). Salen de `parametrosEn`: lo que se ve es lo que se calcula.
   */
  async valoresLey(fecha?: string): Promise<ValoresLeyVista> {
    const f = fecha ?? fechaColombia(new Date());
    return armarValoresLey(f, await this.parametrosEn(f));
  }

  /**
   * Abre vigencias nuevas de los valores que la nómina lee de Parámetros. Los
   * recargos no pueden quedar por debajo de la ley en esa fecha (CST arts. 13,
   * 168 y 179): la ley es un mínimo y solo se pacta por encima.
   */
  async actualizarValoresLey(
    dto: ActualizarValoresLeyDto,
    user: JwtUser,
  ): Promise<ValoresLeyVista> {
    // Los valores de ley rigen para TODA la empresa. Quien maneja la nómina de
    // una sola sede no debe poder cambiar el salario mínimo de las demás: la
    // misma regla que ya limita pagar la quincena de toda la empresa.
    if (!canViewAllSedes(user)) {
      throw new ForbiddenException(
        'Los valores de ley valen para toda la empresa: solo quien ve todas las sedes puede cambiarlos.',
      );
    }
    const desde = dto.vigenteDesde;
    const ley = armarValoresLey(desde, await this.parametrosEn(desde)).enUso;
    const min = ley.recargosMinimos;
    const nota = dto.motivo?.trim() || 'Cambiado en Nómina → Valores de ley';
    const cambios: [string, number][] = [];
    const recargo = (valor: number | undefined, minimo: number, clave: string, nombre: string) => {
      if (valor === undefined) return;
      if (valor < redondearA(minimo * 100, 1)) {
        throw new BadRequestException(
          `El ${nombre} no puede ser menor que el de ley (${redondearA(minimo * 100, 1)} %). Solo se puede pactar por encima.`,
        );
      }
      cambios.push([clave, valor]);
    };
    if (dto.smmlv !== undefined) cambios.push(['nomina.salario_minimo', dto.smmlv]);
    if (dto.auxilioTransporte !== undefined) cambios.push(['nomina.auxilio_transporte', dto.auxilioTransporte]);
    recargo(dto.recargoNocturno, min.recargoNocturno, 'recargo.nocturno', 'recargo nocturno');
    recargo(dto.extraDiurna, min.extraDiurna, 'recargo.hora_extra_diurna', 'recargo de la hora extra de día');
    recargo(dto.extraNocturna, min.extraNocturna, 'recargo.hora_extra_nocturna', 'recargo de la hora extra de noche');
    recargo(dto.recargoDominical, ley.recargoDominicalLegal, 'recargo.dominical_festivo', 'recargo dominical y festivo');
    if (cambios.length === 0) {
      throw new BadRequestException('No hay ningún valor para cambiar.');
    }
    // Un mes con la nómina cerrada ya se pagó y se reportó con sus valores:
    // abrir una vigencia dentro de él cambiaría su nómina electrónica.
    const ultimaCerrada = await this.corridas.ultimaCerrada();
    if (ultimaCerrada && desde <= fechaCorteDePeriodo(ultimaCerrada.period)) {
      throw new BadRequestException(
        `La nómina de ${ultimaCerrada.period} ya está cerrada: el cambio puede regir desde el ${sumarDiasIso(fechaCorteDePeriodo(ultimaCerrada.period), 1)} en adelante.`,
      );
    }
    // Se revisan todas las fechas ANTES de escribir: si una choca, no queda
    // ningún valor grabado a medias.
    for (const [clave] of cambios) {
      if (await this.params.tieneVigenciaEn(clave, desde)) {
        throw new BadRequestException(
          `Ya hay un valor que empieza a regir el ${desde}. Elige otra fecha desde la que rija el cambio.`,
        );
      }
    }
    for (const [clave, valor] of cambios) {
      try {
        await this.params.setVersion(clave, { value: valor, effectiveFrom: desde, note: nota }, user.email);
      } catch (err) {
        if (err instanceof BadRequestException) {
          throw new BadRequestException(
            `Ya hay un valor que empieza a regir el ${desde}. Elige otra fecha desde la que rija el cambio.`,
          );
        }
        throw err;
      }
    }
    return this.valoresLey();
  }

  async preview(
    dto: PreviewPayrollDto,
    user?: SedeScopeUser,
  ): Promise<PreviewResult> {
    if (user && dto.employeeId) await this.empleadoEnAlcance(dto.employeeId, user);
    const s = await this.parametrosEn(
      dto.period ? fechaCorteDePeriodo(dto.period) : undefined,
    );
    let salarioBase = dto.salarioBase ?? 0;
    let salaryType: SalaryType =
      (dto.salaryType as SalaryType) ?? 'ordinario';
    let arlRiskLevel = dto.arlRiskLevel as ArlLevel | undefined;
    let employeeName: string | undefined;

    if (dto.employeeId) {
      const emp = await this.employees.buscarPorId(dto.employeeId);
      if (!emp) throw new NotFoundException('Empleado no encontrado');
      if (!emp.salary || emp.salary <= 0) {
        throw new BadRequestException(
          'El empleado no tiene salario registrado en el expediente.',
        );
      }
      salarioBase = emp.salary;
      salaryType = (emp.salaryType as SalaryType) ?? 'ordinario';
      arlRiskLevel = emp.arlRiskLevel as ArlLevel | undefined;
      employeeName = `${emp.firstName} ${emp.lastName}`.trim();
    }

    if (salarioBase <= 0) {
      throw new BadRequestException('Se requiere un salario base mayor a 0.');
    }

    const diasTrabajados = dto.diasTrabajados ?? 30;
    const input: PayrollInput = {
      salarioBase,
      salaryType,
      diasTrabajados,
      arlRiskLevel,
      novedades: dto.novedades,
      fechaCorte: dto.period ? fechaCorteDePeriodo(dto.period) : undefined,
    };
    return {
      input: {
        employeeId: dto.employeeId,
        employeeName,
        salarioBase,
        salaryType,
        diasTrabajados,
        arlRiskLevel,
      },
      breakdown: computeSlip(input, s),
    };
  }

  async createRun(
    dto: CreateRunDto,
    user: JwtUser,
  ): Promise<CorridaData> {
    // Quien no ve todas las sedes liquida solo la nómina de una de las suyas:
    // la consolidada lleva el salario de toda la empresa (ítem 3.9).
    if (allowedSedeIds(user) !== null) {
      if (dto.coverage !== 'sede' || !dto.sedeId) {
        throw new ForbiddenException(
          'Solo puedes liquidar la nómina de una de tus sedes.',
        );
      }
      assertSedeAccess(user, dto.sedeId);
    }
    const s = await this.parametrosEn(fechaCorteDePeriodo(dto.period));
    // La exoneración de aportes no se presume (ítem 1.15): sin respuesta
    // explícita no se liquida, porque de ella depende si se pagan salud, SENA
    // e ICBF del empleador.
    if (!s.exoneracionConfirmada) {
      throw new BadRequestException(
        'Antes de liquidar la nómina indica en Ajustes si la empresa está exonerada de aportes (art. 114-1 ET).',
      );
    }
    const coverage = dto.coverage ?? 'all';
    if (coverage === 'sede' && !dto.sedeId) {
      throw new BadRequestException('Indica la sede para la cobertura "sede".');
    }
    const sedeDeLaCorrida = coverage === 'sede' && dto.sedeId ? dto.sedeId : null;

    // Evita corridas duplicadas del mismo período+cobertura(+sede): dos corridas
    // del mismo período causan doble conteo en el P&L y doble aplicación de
    // deducciones. Si ya existe una, se rechaza; para re-correr hay que eliminar
    // (o dejar en borrador y usar recalcRun) la anterior. Un índice único a
    // nivel de BD respalda esta garantía ante concurrencia.
    const existing = await this.corridas.buscarPorPeriodoCobertura(dto.period, coverage, sedeDeLaCorrida);
    if (existing) {
      throw new ConflictException(
        `Ya calculaste la nómina de ${dto.period} para ${coverage === 'sede' ? 'esa sede' : 'toda la empresa'}. Ábrela para recalcularla, o elimínala si sigue en borrador, antes de calcular otra.`,
      );
    }

    const emps = await this.employees.listarNominables(this.periodoNominable(dto.period), sedeDeLaCorrida ?? undefined);
    if (emps.length === 0) {
      throw new BadRequestException(
        'No hay empleados activos con salario para nominar en esta cobertura.',
      );
    }

    // Tope de empleados por plan (Control 10 / Cadena 25 + complemento de
    // empleados adicionales). La feature payroll ya la exige el controller; aquí
    // limitamos el tamaño de la corrida. Fail-open si no hay plan en contexto.
    const ctx = TenantContext.current();
    if (ctx?.plan) {
      const { quotas } = effectiveEntitlements(ctx.plan, ctx.addOns);
      if (
        quotas.payrollEmployees > 0 &&
        emps.length > quotas.payrollEmployees
      ) {
        throw new PlanUpgradeRequiredException(
          `Tu plan cubre nómina para ${contar(quotas.payrollEmployees, 'empleado')} y esta nómina tiene ${emps.length}. Agrega empleados adicionales o mejora tu plan.`,
          { reason: 'quota', quota: 'payrollEmployees' },
        );
      }
    }

    const { slips, totals, approvedIds } = await this.buildRunSlips(
      emps,
      s,
      dto.period,
    );

    const run = await this.corridas.crear({
      period: dto.period,
      label: dto.label,
      coverage,
      // `null` explícito (no undefined) para cobertura 'all': el índice único
      // (period, coverage, sedeId) trata las corridas consolidadas de forma
      // consistente y evita duplicados a nivel de BD.
      sedeId: sedeDeLaCorrida,
      status: 'borrador',
      slips,
      totals,
      createdByEmail: user.email,
    });

    try {
      await this.applyDeductionsToRun(approvedIds, run.id, dto.period);
    } catch (err) {
      // Las colillas descuentan algo que no quedó amarrado a la corrida: la
      // corrida no se deja a medias.
      await this.corridas.eliminar(run.id);
      throw err;
    }
    return run;
  }

  /**
   * Recalcula una corrida en **borrador**: vuelve a leer los consumos aprobados
   * y las horas, y actualiza colillas y totales. Sirve cuando se aprobó un
   * consumo (u otro cambio) después de haber generado la corrida. Las corridas
   * cerradas no se pueden recalcular.
   */
  async recalcRun(id: string, user: JwtUser): Promise<CorridaData> {
    const run = await this.corridas.buscarPorId(id);
    if (!run || !this.corridaEnAlcance(run, user)) {
      throw new NotFoundException('Nómina no encontrada');
    }
    if (run.status !== 'borrador') {
      throw new BadRequestException(
        'Solo se puede recalcular una nómina en borrador.',
      );
    }

    // Si un cierre fallido alcanzó a dejar arrastres de esta corrida, ya no
    // valen: las colillas van a cambiar. El próximo cierre los vuelve a crear.
    await this.anularArrastresDe(run);

    // Devuelve a "approved" las deducciones que esta corrida había aplicado,
    // para volver a considerarlas (junto con las aprobadas desde entonces).
    await this.deductions.soltarDeCorrida(run.id);

    const s = await this.parametrosEn(fechaCorteDePeriodo(run.period));
    const emps = await this.employees.listarNominables(
      this.periodoNominable(run.period),
      run.coverage === 'sede' && run.sedeId ? run.sedeId : undefined,
    );

    // Se aplica ANTES de guardar las colillas: si un consumo cambió entre la
    // lectura y la aplicación (se anuló o lo tomó otra corrida), se vuelve a
    // calcular con lo que hay ahora en vez de guardar colillas que no cuadran.
    for (let intento = 1; ; intento++) {
      const { slips, totals, approvedIds } = await this.buildRunSlips(
        emps,
        s,
        run.period,
      );
      try {
        await this.applyDeductionsToRun(approvedIds, run.id, run.period);
      } catch (err) {
        if (err instanceof ConflictException && intento < 3) continue;
        throw err;
      }
      const guardada = await this.corridas.reemplazarCalculo(run.id, { slips, totals });
      if (!guardada) throw new NotFoundException('Nómina no encontrada');
      return guardada;
    }
  }

  /**
   * Construye las colillas y totales de una corrida a partir de los empleados y
   * los parámetros, incorporando los consumos aprobados como "otras
   * deducciones". Devuelve también los ids de esos consumos para marcarlos como
   * aplicados. Reutilizado por crear y recalcular.
   */
  private async buildRunSlips(
    emps: EmpleadoData[],
    s: PayrollSettingsData,
    period: string,
  ): Promise<{
    slips: ColillaData[];
    totals: {
      devengado: number;
      deducciones: number;
      neto: number;
      aportes: number;
      provisiones: number;
      costo: number;
    };
    approvedIds: string[];
  }> {
    const approved = await this.deductions.listarAprobadasDe(emps.map((e) => e.id));
    const dedByEmp = new Map<string, DeduccionData[]>();
    for (const d of approved) {
      const arr = dedByEmp.get(d.employeeId) ?? [];
      arr.push(d);
      dedByEmp.set(d.employeeId, arr);
    }

    // Días trabajados y horas por empleado, tomados de Turnos (asistencia) del
    // período. El salario se prorratea por estos días (X/30). Estricto: sin
    // registros de horas ⇒ 0 días ⇒ no se paga ese mes (lo alimenta el control
    // de horas). Las horas clasificadas (recargos nocturnos y dominicales,
    // extras) se pagan en la colilla: antes solo las veía el simulador. Se lee
    // desde el lunes de la semana del día 1 para que el tope semanal de la
    // jornada cuente los días de esa semana que cayeron en el mes anterior.
    const from = `${period}-01`;
    const to = fechaCorteDePeriodo(period);
    const recs = await this.attendance.listarTurnos(
      emps.map((e) => e.id),
      lunesDe(from),
      to,
    );
    // Vacaciones, incapacidades y licencias activas que tocan el mes (decisión 3 del dueño).
    const novs = await this.novedades.listarActivasQueTocan(
      emps.map((e) => e.id),
      from,
      to,
    );
    const novsByEmp = new Map<string, NovedadAusencia[]>();
    for (const n of novs) {
      const arr = novsByEmp.get(n.employeeId) ?? [];
      arr.push({ id: n.id, tipo: n.tipo, fechaInicio: n.fechaInicio, fechaFin: n.fechaFin, diasPreviosProrroga: n.diasPreviosProrroga, diasHabiles: n.diasHabiles, salarioPromedio: n.salarioPromedio });
      novsByEmp.set(n.employeeId, arr);
    }
    const recsByEmp = new Map<
      string,
      { workDate: string; checkIn?: string; checkOut?: string }[]
    >();
    for (const r of recs) {
      const arr = recsByEmp.get(r.employeeId) ?? [];
      arr.push({ workDate: r.workDate, checkIn: r.checkIn, checkOut: r.checkOut });
      recsByEmp.set(r.employeeId, arr);
    }

    const exentaLiqPorEmp = await this.exentaDeLiquidacionesDelMes(period);
    const quincenaPorEmp = await this.pagadoEnQuincena(period, emps.map((e) => e.id));

    const slips: ColillaData[] = emps.map((e) => {
      const empDeductions = dedByEmp.get(e.id) ?? [];
      const otrasDeducciones = empDeductions.reduce((sum, d) => sum + d.amount, 0);
      // Quien se retira en el mes se liquida hasta el día del retiro, con su
      // salud, pensión y retención como cualquier colilla (decisión 4 del
      // dueño): ni turnos ni descansos remunerados después de esa fecha.
      const hasta = e.terminationDate && e.terminationDate >= from && e.terminationDate < to ? e.terminationDate : to;
      // Ausencias del mes: sus días salen de los trabajados (un turno marcado en
      // vacaciones o incapacidad no se paga dos veces) y se pagan por su regla.
      const novsEmp = (novsByEmp.get(e.id) ?? []).map((n) => ({ ...n, fechaFin: n.fechaFin < hasta ? n.fechaFin : hasta }));
      const ausencias = liquidarAusencias(
        novsEmp.filter((n) => n.fechaInicio <= n.fechaFin),
        period,
        e.salary ?? 0,
        s.smmlv,
        // Salario integral: incapacidades y licencias sobre el IBC (70 %, art. 132 CST).
        e.salaryType === 'integral' ? { factorIntegral: s.integralIbcFactor } : {},
      );
      const enAusencia = (d: string) => ausencias.lineas.some((l) => d >= l.fechaInicio && d <= l.fechaFin);
      const registros = (recsByEmp.get(e.id) ?? []).filter((r) => r.workDate <= hasta && !enAusencia(r.workDate));
      const turnos = classifyTurnos(registros, {
        desde: from,
        jornadaSemanal: (f) => jornadaSemanalVigente(f, s),
      });
      // Al salario integral no se le liquidan recargos ni extras: ya los
      // compensa (art. 132 num. 2 CST). El expediente no registra un pacto en
      // contrario, así que no hay excepción que leer.
      const integral = e.salaryType === 'integral';
      const conHoras = !integral && Object.values(turnos.horas).some((h) => h > 0);
      const novedades = {
        ...(conHoras ? { horas: turnos.horas } : {}),
        ...(otrasDeducciones > 0 ? { otrasDeducciones } : {}),
      };
      const input: PayrollInput = {
        salarioBase: e.salary ?? 0,
        salaryType: (e.salaryType as SalaryType) ?? 'ordinario',
        // Días con turno + descansos remunerados que ganó (domingos y días no
        // laborables de semanas completas, festivos), sobre el mes comercial
        // de 30 días: el mes completo paga 30 aunque tenga 28 o 31 (ítem 1.19).
        // Basta la entrada: olvidar la salida no quita el día ni el descanso de
        // la semana; solo deja sin horas extra ni recargos (classifyTurnos), y
        // la colilla lo avisa.
        // Los días de ausencia cuentan como presentes para ganar el descanso de
        // la semana (una ausencia justificada no lo hace perder, art. 173 CST) y
        // luego se restan: se pagan por su propia regla.
        diasTrabajados: Math.max(
          0,
          Math.min(
            DIAS_MES,
            diasALiquidar(
              new Set([...registros.filter((r) => r.checkIn).map((r) => r.workDate), ...fechasDe(ausencias.lineas)]),
              from,
              hasta,
              s.diasLaborablesSemana ?? 6,
            ),
          ) - ausencias.diasRemunerados - ausencias.diasNoRemunerados,
        ),
        arlRiskLevel: e.arlRiskLevel as ArlLevel | undefined,
        novedades: Object.keys(novedades).length > 0 ? novedades : undefined,
        fechaCorte: fechaCorteDePeriodo(period),
        ...(ausencias.lineas.length > 0 ? { ausencias } : {}),
        ...(exentaLiqPorEmp.get(e.id) ? { rentaExentaUsadaLiquidacion: exentaLiqPorEmp.get(e.id) } : {}),
      };
      const breakdown = computeSlip(input, s);
      // Lo ya pagado en la primera quincena se descuenta del neto, no del
      // devengado ni de las deducciones: el mes se liquida completo.
      const pagadoQuincena = quincenaPorEmp.get(e.id) ?? 0;
      return {
        employeeId: e.id,
        employeeName: `${e.firstName} ${e.lastName}`.trim(),
        docNumber: e.docNumber,
        positionName: e.positionName,
        sedeId: e.sedeId,
        salarioBase: input.salarioBase,
        salaryType: input.salaryType,
        arlRiskLevel: input.arlRiskLevel,
        diasTrabajados: input.diasTrabajados,
        breakdown,
        otrasDeduccionesDetalle: empDeductions.map((d) => ({
          concept: d.concept,
          amount: d.amount,
          ...(d.source === 'arrastre' ? { source: d.source } : {}),
        })),
        totalDevengado: breakdown.devengados.total,
        totalDeducciones: breakdown.deducciones.total,
        pagadoQuincena,
        netoPagar: breakdown.netoPagar - pagadoQuincena,
        costoEmpleador: breakdown.costoEmpleador,
        alertas: [
          ...alertasDeTope(turnos.topeExtras),
          ...alertasSinSalida(registros, from),
          ...(breakdown.netoPagar - pagadoQuincena < 0
            ? [
                `En la primera quincena se le pagó más de lo que ganó en el mes: queda debiendo $${(pagadoQuincena - breakdown.netoPagar).toLocaleString('es-CO')} y se le descontará en la próxima nómina. Para descontarlo la ley exige su autorización escrita (art. 149 CST).`,
              ]
            : []),
        ],
      };
    });

    // Señal (no cambia la política estricta): empleados que quedaron con 0 días
    // trabajados por falta de registros de asistencia se liquidan en 0. Sin este
    // aviso el pago en 0 pasa inadvertido; con él queda visible en el log.
    const sinDias = slips.filter((sl) => sl.diasTrabajados === 0);
    if (sinDias.length > 0) {
      this.logger.warn(
        `Nómina ${period}: ${sinDias.length} empleado(s) con 0 días trabajados (sin asistencia) ` +
          `se liquidan en 0: ${sinDias.map((sl) => sl.employeeName || sl.employeeId).join(', ')}.`,
      );
    }

    const totals = slips.reduce(
      (acc, sl) => ({
        devengado: acc.devengado + sl.totalDevengado,
        deducciones: acc.deducciones + sl.totalDeducciones,
        neto: acc.neto + sl.netoPagar,
        aportes: acc.aportes + sl.breakdown.aportesEmpleador.total,
        provisiones: acc.provisiones + sl.breakdown.provisiones.total,
        costo: acc.costo + sl.costoEmpleador,
      }),
      { devengado: 0, deducciones: 0, neto: 0, aportes: 0, provisiones: 0, costo: 0 },
    );

    return { slips, totals, approvedIds: approved.map((d) => d.id) };
  }

  /**
   * Marca como "applied" los consumos que entraron en una corrida. El update es
   * CONDICIONAL sobre `status: 'approved'` (transición approved→applied), así
   * es la fuente de verdad: si dos corridas concurrentes intentan aplicar la
   * misma deducción, solo la primera la transiciona; la segunda no la vuelve a
   * aplicar (matchedCount = 0), evitando el doble descuento.
   */
  private async applyDeductionsToRun(
    ids: string[],
    runId: string,
    period: string,
  ): Promise<void> {
    if (ids.length === 0) return;
    const cambiadas = await this.deductions.aplicarACorrida(ids, runId, period);
    // Alguna dejó de estar aprobada entre la lectura y aquí (se anuló con su
    // venta o la tomó otra corrida), pero las colillas sí la descuentan. Se
    // sueltan las que tomó esta corrida y quien llama decide (borrar o
    // recalcular).
    if (cambiadas !== ids.length) {
      await this.deductions.soltarDeCorrida(runId);
      throw new ConflictException(
        'Un consumo de nómina cambió mientras se calculaba la nómina (se anuló o lo tomó otra nómina). Vuelve a calcularla.',
      );
    }
  }

  // ── Deducciones de empleado (consumos, descuentos) ──────────────────────────

  /**
   * Verifica, sin crear nada, que el empleado existe y está activo. Ventas lo
   * llama ANTES de vender para no dejar una venta fiada sin deducción.
   */
  async assertEmpleadoParaConsumo(employeeId: string): Promise<void> {
    const emp = await this.employees.buscarPorId(employeeId);
    if (!emp || emp.status !== 'activo') {
      throw new BadRequestException('El empleado seleccionado no existe o no está activo');
    }
  }

  /** Crea una deducción; nace 'pending' (requiere aprobación para descontarse). */
  async createDeduction(
    dto: CreateDeductionDto,
    user: JwtUser,
    opts: { sinAlcanceDeSede?: boolean } = {},
  ): Promise<DeduccionData> {
    const emp = await this.employees.buscarPorId(dto.employeeId);
    // `sinAlcanceDeSede` es solo para el consumo POS (ventas): el empleado
    // consumió en esta sede aunque sea de otra o no tenga sede. El endpoint
    // HTTP sí aplica el alcance de sede del usuario.
    if (!emp || (!opts.sinAlcanceDeSede && !this.sedeEnAlcance(user, emp.sedeId))) {
      throw new NotFoundException('Empleado no encontrado');
    }
    return this.deductions.crear({
      employeeId: emp.id,
      employeeName: `${emp.firstName} ${emp.lastName}`.trim(),
      docNumber: emp.docNumber,
      sedeId: emp.sedeId,
      concept: dto.concept,
      amount: cop(dto.amount),
      date: dto.date ?? new Date().toLocaleDateString('en-CA'),
      status: 'pending',
      source: dto.source ?? 'manual',
      sourceId: dto.sourceId,
      note: dto.note,
      createdByEmail: user.email,
    });
  }

  /**
   * Cancela el consumo POS de una venta a crédito que se anula. Mientras está
   * pendiente o aprobado no ha salido de ninguna colilla y basta con cambiarle
   * el estado. Si ya se aplicó en una corrida, se rechaza ANTES de tocar nada:
   * el descuento ya está en la colilla (y, si la nómina se cerró, en el libro),
   * y devolverlo es un ajuste de nómina, no un cambio de estado.
   */
  async cancelSaleDeduction(saleId: string): Promise<void> {
    const aplicada = await this.deductions.buscarAplicadaDeVenta(saleId);
    if (aplicada) {
      throw new BadRequestException(
        `El consumo de esta venta ya se descontó en la nómina ${aplicada.appliedPeriod ?? ''}`.trim() +
          '. Si esa nómina sigue en borrador, elimínala, anula la venta y vuelve a generarla; si está cerrada, la venta no se puede anular: devuélvele el valor al empleado con un ajuste en la próxima nómina.',
      );
    }
    await this.deductions.cancelarDeVenta(saleId);
    // Una corrida pudo aplicarlo entre la revisión y el updateMany: entonces no
    // se canceló nada y el consumo ya está en una colilla.
    const tomada = await this.deductions.buscarAplicadaDeVenta(saleId);
    if (tomada) {
      throw new BadRequestException(
        `El consumo de esta venta acaba de entrar en la nómina ${tomada.appliedPeriod ?? ''}`.trim() +
          '. Si esa nómina sigue en borrador, elimínala, anula la venta y vuelve a generarla.',
      );
    }
  }

  /**
   * Deshace cancelSaleDeduction cuando la anulación de la venta se aborta más
   * adelante. Vuelve a 'pending' (no a 'approved'): no se sabe si estaba
   * aprobada y es más seguro pedir aprobarla otra vez que descontar sin
   * aprobación. Solo las ventas cancelan consumos, así que no se resucita
   * nada que alguien haya anulado a mano.
   */
  async restoreSaleDeduction(saleId: string): Promise<void> {
    await this.deductions.restaurarDeVenta(saleId);
  }

  async listDeductions(
    query: {
      employeeId?: string;
      status?: DeductionStatus;
    },
    user?: SedeScopeUser,
  ): Promise<DeduccionData[]> {
    const sedes = user ? allowedSedeIds(user) : null;
    return this.deductions.listar({
      sedeIds: sedes,
      employeeId: query.employeeId,
      status: query.status,
    });
  }

  private async deductionOrFail(
    id: string,
    user?: SedeScopeUser,
  ): Promise<DeduccionData> {
    const d = await this.deductions.buscarPorId(id);
    if (!d || (user && !this.sedeEnAlcance(user, d.sedeId))) {
      throw new NotFoundException('Deducción no encontrada');
    }
    return d;
  }

  /** Aprueba una deducción pendiente (entrará en la próxima corrida). */
  async approveDeduction(
    id: string,
    user: JwtUser,
  ): Promise<DeduccionData> {
    const d = await this.deductionOrFail(id, user);
    if (d.status !== 'pending') {
      throw new BadRequestException(
        `Solo se aprueban deducciones pendientes (estado actual: ${d.status}).`,
      );
    }
    const aprobada = await this.deductions.actualizar(id, {
      status: 'approved',
      approvedByEmail: user.email,
    });
    if (!aprobada) throw new NotFoundException('Deducción no encontrada');
    return aprobada;
  }

  /** Rechaza una deducción pendiente (no se descuenta). */
  async rejectDeduction(
    id: string,
    user: JwtUser,
  ): Promise<DeduccionData> {
    const d = await this.deductionOrFail(id, user);
    if (d.status !== 'pending') {
      throw new BadRequestException(
        `Solo se rechazan deducciones pendientes (estado actual: ${d.status}).`,
      );
    }
    const rechazada = await this.deductions.actualizar(id, {
      status: 'rejected',
      approvedByEmail: user.email,
    });
    if (!rechazada) throw new NotFoundException('Deducción no encontrada');
    return rechazada;
  }

  async liquidacion(
    dto: LiquidacionDto,
    user?: SedeScopeUser,
  ): Promise<{
    input: {
      employeeId?: string;
      employeeName?: string;
      salarioBase: number;
      salaryType: SalaryType;
      contractType?: string;
      fechaInicio: string;
      fechaFin: string;
      motivo: string;
    };
    breakdown: LiquidacionBreakdown;
    advertencias: string[];
    /** Días de vacaciones disfrutados según las novedades registradas, para precargar el dato. */
    sugerencias?: { vacacionesDisfrutadasDias: number };
  }> {
    if (user && dto.employeeId) await this.empleadoEnAlcance(dto.employeeId, user);
    const s = await this.parametrosEn(dto.fechaFin);
    let salarioBase = dto.salarioBase ?? 0;
    let salaryType: SalaryType = (dto.salaryType as SalaryType) ?? 'ordinario';
    let contractType = dto.contractType;
    let fechaInicio = dto.fechaInicio;
    let employeeName: string | undefined;

    if (dto.employeeId) {
      const emp = await this.employees.buscarPorId(dto.employeeId);
      if (!emp) throw new NotFoundException('Empleado no encontrado');
      if (!emp.salary || emp.salary <= 0) {
        throw new BadRequestException(
          'El empleado no tiene salario registrado en el expediente.',
        );
      }
      salarioBase = emp.salary;
      salaryType = (emp.salaryType as SalaryType) ?? 'ordinario';
      contractType = contractType ?? emp.contractType;
      fechaInicio = fechaInicio ?? emp.hireDate;
      employeeName = `${emp.firstName} ${emp.lastName}`.trim();
    }

    if (salarioBase <= 0) {
      throw new BadRequestException('Se requiere un salario base mayor a 0.');
    }
    if (!fechaInicio) {
      throw new BadRequestException(
        'Falta la fecha de inicio (o el expediente sin fecha de ingreso).',
      );
    }
    if (fechaInicio > dto.fechaFin) {
      throw new BadRequestException(
        'La fecha de inicio no puede ser posterior a la de retiro.',
      );
    }
    if (dto.inicioCesantias && (dto.inicioCesantias < fechaInicio || dto.inicioCesantias > dto.fechaFin)) {
      throw new BadRequestException(
        'El inicio de las cesantías debe estar entre la fecha de ingreso y la de retiro.',
      );
    }

    const input: LiquidacionInput = {
      salarioBase,
      salaryType,
      fechaInicio,
      fechaFin: dto.fechaFin,
      contractType,
      motivo: dto.motivo as MotivoRetiro,
      salariosPendientes: dto.salariosPendientes,
      diasFaltantesContrato: dto.diasFaltantesContrato,
      inicioCesantias: dto.inicioCesantias,
      vacacionesDisfrutadasDias: dto.vacacionesDisfrutadasDias,
      ...(dto.employeeId
        ? {
            ingresoMensualPromedio: await this.ingresoMensualPromedio(dto.employeeId, dto.fechaFin),
            rentaExentaUsadaMes: await this.rentaExentaUsadaEnMes(dto.employeeId, dto.fechaFin, s),
          }
        : {}),
    };
    return {
      input: {
        employeeId: dto.employeeId,
        employeeName,
        salarioBase,
        salaryType,
        contractType,
        fechaInicio,
        fechaFin: dto.fechaFin,
        motivo: dto.motivo,
      },
      breakdown: computeLiquidacion(input, s),
      advertencias: dto.employeeId ? await this.avisoVariables(dto.employeeId, dto.fechaFin) : [],
      ...(dto.employeeId ? await this.sugerenciaVacaciones(dto.employeeId, fechaInicio, dto.fechaFin) : {}),
    };
  }

  /**
   * Suma los días hábiles de las vacaciones registradas como novedad entre el
   * ingreso y el retiro. Es una sugerencia: las disfrutadas antes de usar
   * BookiPos no están registradas.
   */
  private async sugerenciaVacaciones(
    employeeId: string,
    desde: string,
    hasta: string,
  ): Promise<{ sugerencias?: { vacacionesDisfrutadasDias: number } }> {
    const vac = await this.novedades.listarVacaciones(employeeId, desde, hasta);
    if (vac.length === 0) return {};
    return {
      sugerencias: {
        vacacionesDisfrutadasDias: vacacionesDisfrutadasDeNovedades(
          vac.map((n) => ({ tipo: n.tipo, fechaInicio: n.fechaInicio, fechaFin: n.fechaFin, diasHabiles: n.diasHabiles })),
        ),
      },
    };
  }

  // ─── Novedades: vacaciones, incapacidades y licencias (decisión 3) ────────

  /** Meses (YYYY-MM) que toca un rango de fechas. */
  private mesesDe(desde: string, hasta: string): string[] {
    const meses: string[] = [];
    let y = Number(desde.slice(0, 4));
    let m = Number(desde.slice(5, 7));
    const fin = hasta.slice(0, 7);
    for (;;) {
      const p = `${y}-${String(m).padStart(2, '0')}`;
      meses.push(p);
      if (p >= fin || meses.length > 24) break;
      m += 1;
      if (m > 12) {
        m = 1;
        y += 1;
      }
    }
    return meses;
  }

  /** Una corrida CERRADA ya liquidó al empleado en alguno de esos meses: la novedad no se puede tocar. */
  private async assertMesesAbiertos(employeeId: string, desde: string, hasta: string): Promise<void> {
    const cerrada = await this.corridas.periodoCerradoConEmpleado(this.mesesDe(desde, hasta), employeeId);
    if (cerrada) {
      throw new ConflictException(
        `La nómina de ${cerrada} ya está cerrada con este empleado: la novedad cambiaría lo que ya se pagó. Regístrala como ajuste con el contador.`,
      );
    }
  }

  /**
   * Registra una novedad. Valida fechas, que no se cruce con otra activa del
   * mismo empleado (también después de crear, por concurrencia) y que la
   * nómina de esos meses siga abierta. Recalcula las corridas en borrador de
   * esos meses para que la tomen.
   */
  async crearNovedad(dto: CrearNovedadDto, user: JwtUser): Promise<ConAvisos<NovedadData> & { corridasRecalculadas: string[] }> {
    await this.empleadoEnAlcance(dto.employeeId, user);
    const valida = (f: string) => {
      const d = new Date(`${f}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
    };
    if (!valida(dto.fechaInicio) || !valida(dto.fechaFin)) throw new BadRequestException('Las fechas de la novedad no son válidas.');
    if (dto.fechaFin < dto.fechaInicio) throw new BadRequestException('La fecha final no puede ser anterior a la inicial.');
    if (this.mesesDe(dto.fechaInicio, dto.fechaFin).length > 12) {
      throw new BadRequestException('Una novedad no puede pasar de 12 meses; regístrala por tramos (prórrogas).');
    }
    const tipo = dto.tipo as TipoNovedad;
    if (tipo === 'vacaciones' && !dto.diasHabiles) {
      throw new BadRequestException('Indica los días hábiles de vacaciones que disfruta (los descuenta la liquidación de retiro).');
    }
    if (tipo === 'vacaciones' && dto.diasHabiles! > diasCalendario(dto.fechaInicio, dto.fechaFin)) {
      throw new BadRequestException(
        `Los días hábiles (${dto.diasHabiles}) no pueden ser más que los días del rango (${diasCalendario(dto.fechaInicio, dto.fechaFin)}).`,
      );
    }
    if (dto.salarioPromedio !== undefined && tipo !== 'vacaciones') {
      throw new BadRequestException('El salario promedio solo aplica a las vacaciones (art. 192 CST).');
    }
    if (dto.diasPreviosProrroga !== undefined && tipo !== 'incapacidad_comun') {
      throw new BadRequestException('Los días previos de prórroga solo aplican a la incapacidad común.');
    }
    const cruce = await this.novedades.buscarCruce(dto.employeeId, dto.fechaInicio, dto.fechaFin);
    if (cruce) {
      throw new ConflictException(`Se cruza con otra novedad (${cruce.tipo} del ${cruce.fechaInicio} al ${cruce.fechaFin}). Anúlala o ajusta las fechas.`);
    }
    await this.assertMesesAbiertos(dto.employeeId, dto.fechaInicio, dto.fechaFin);
    const emp = await this.employees.buscarPorId(dto.employeeId);
    const creada = await this.novedades.crear({
      employeeId: dto.employeeId,
      employeeName: emp ? `${emp.firstName} ${emp.lastName}`.trim() : undefined,
      sedeId: emp?.sedeId,
      tipo,
      fechaInicio: dto.fechaInicio,
      fechaFin: dto.fechaFin,
      ...(dto.diasPreviosProrroga !== undefined ? { diasPreviosProrroga: dto.diasPreviosProrroga } : {}),
      ...(tipo === 'vacaciones' ? { diasHabiles: dto.diasHabiles } : {}),
      ...(tipo === 'vacaciones' && dto.salarioPromedio ? { salarioPromedio: dto.salarioPromedio } : {}),
      observacion: dto.observacion,
      estado: 'activa',
      creadaPor: user.email,
    });
    // El cruce se revisó antes de crear, pero dos registros simultáneos pasan los dos: se vuelve a mirar. Si
    // hay otra activa cruzada creada ANTES (menor _id), esta se borra y se responde 409; gana la primera.
    // Ventana residual (N4): sin transacción ni índice de exclusión, dos altas casi simultáneas cuyos `_id`
    // salgan en orden distinto al de inserción, o un borrado que falle tras la revisión, pueden dejar dos
    // cruzadas. El pre-vuelo y la corrida no las suman dos veces sin avisar: el tope de 30 días del mes lo limita.
    const otras = await this.novedades.listarCruzadasSalvo(creada.id, dto.employeeId, dto.fechaInicio, dto.fechaFin);
    if (otras.some((o) => o.id < creada.id)) {
      await this.novedades.eliminar(creada.id);
      throw new ConflictException('Otra novedad del mismo empleado se registró a la vez en esas fechas. Revisa la lista.');
    }
    const advertencias: string[] = [];
    if (tipo === 'vacaciones' && !dto.salarioPromedio && (await this.devengosVariables(dto.employeeId, dto.fechaInicio, 12)) > 0) {
      advertencias.push(
        'Tuvo devengos variables en el último año: por el art. 192 CST las vacaciones se pagan con el salario PROMEDIO. Sin «salario promedio» se usa el fijo; revísalo con el contador.',
      );
    }
    const recalculo = await this.recalcularBorradores(dto.employeeId, dto.fechaInicio, dto.fechaFin, user);
    return { ...conAvisos(creada, [...advertencias, ...recalculo.advertencias]), corridasRecalculadas: recalculo.ids };
  }

  /**
   * Las corridas en BORRADOR de los meses que toca la novedad se recalculan
   * para que la tomen (las cerradas no: la novedad se rechaza antes). Si un
   * recálculo falla, la novedad queda y se avisa que hay que recalcular a mano.
   */
  private async recalcularBorradores(
    employeeId: string,
    desde: string,
    hasta: string,
    user: JwtUser,
  ): Promise<{ ids: string[]; advertencias: string[] }> {
    const borradores = await this.corridas.listarBorradores(this.mesesDe(desde, hasta));
    const ids: string[] = [];
    const advertencias: string[] = [];
    for (const r of borradores) {
      try {
        await this.recalcRun(r.id, user);
        ids.push(r.id);
      } catch (err) {
        advertencias.push(`No se pudo recalcular la nómina en borrador de ${r.period}: ${(err as Error).message}. Recalcúlala a mano.`);
      }
    }
    return { ids, advertencias };
  }

  /** Lista por empleado y/o periodo, solo de empleados de las sedes del usuario (su sede actual). */
  async listarNovedades(
    filtros: { employeeId?: string; periodo?: string },
    user?: SedeScopeUser,
  ): Promise<NovedadData[]> {
    let fechaInicioHasta: string | undefined;
    let fechaFinDesde: string | undefined;
    if (filtros.periodo) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(filtros.periodo)) throw new BadRequestException('periodo debe ser YYYY-MM');
      fechaInicioHasta = fechaCorteDePeriodo(filtros.periodo);
      fechaFinDesde = `${filtros.periodo}-01`;
    }
    const employeeIds = await this.empleadosVisibles(filtros.employeeId, user);
    return this.novedades.listar({ employeeIds, fechaInicioHasta, fechaFinDesde });
  }

  /**
   * Anula una novedad (atómico). No se puede si la nómina de esos meses ya se
   * cerró con el empleado; las corridas en borrador se recalculan.
   */
  async anularNovedad(id: string, user: JwtUser): Promise<ConAvisos<NovedadData> & { corridasRecalculadas: string[] }> {
    const nov = await this.novedades.buscarPorId(id);
    if (!nov) throw new NotFoundException('Novedad no encontrada');
    if (user) await this.empleadoEnAlcance(nov.employeeId, user);
    await this.assertMesesAbiertos(nov.employeeId, nov.fechaInicio, nov.fechaFin);
    const anulada = await this.novedades.anular(nov.id, user?.email);
    if (!anulada) throw new ConflictException('La novedad ya está anulada.');
    const recalculo = await this.recalcularBorradores(nov.employeeId, nov.fechaInicio, nov.fechaFin, user);
    return { ...conAvisos(anulada, recalculo.advertencias), corridasRecalculadas: recalculo.ids };
  }

  /**
   * Art. 253 CST: con salario variable, las prestaciones se liquidan con el
   * promedio de lo devengado. BookiPos aún usa el salario fijo; se avisa si en
   * las corridas cerradas de los últimos 3 meses hubo horas extra, recargos,
   * comisiones o bonificaciones salariales.
   */
  private async avisoVariables(employeeId: string, fechaFin: string): Promise<string[]> {
    const variable = await this.devengosVariables(employeeId, fechaFin, 3);
    return variable > 0
      ? [
          `En los últimos 3 meses tuvo devengos variables (${variable}: horas extra, recargos, comisiones o bonificaciones). Por el art. 253 CST las prestaciones se liquidan con el salario PROMEDIO, y este cálculo usa el salario fijo: revísalo con el contador.`,
        ]
      : [];
  }

  /**
   * Ingreso mensual promedio de los últimos 6 meses hasta el retiro: devengado
   * total de las colillas cerradas, mes a mes (un mes con dos corridas suma).
   * Mide la exención de cesantías (ET 206-4) y la retención de la indemnización
   * (ET 401-3). Sin colillas, `undefined`: el cálculo usa el salario base.
   */
  private async ingresoMensualPromedio(employeeId: string, fechaFin: string): Promise<number | undefined> {
    const y = Number(fechaFin.slice(0, 4));
    const m = Number(fechaFin.slice(5, 7));
    const meses = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
    const corridas = await this.corridas.colillasDeEmpleado({ employeeId, periodos: meses, estados: ['cerrada'] });
    const porMes = new Map<string, number>();
    for (const r of corridas) {
      for (const sl of r.slips) {
        if (sl.employeeId !== employeeId) continue;
        porMes.set(r.period, (porMes.get(r.period) ?? 0) + (sl.breakdown?.devengados?.total ?? 0));
      }
    }
    const valores = [...porMes.values()].filter((v) => v > 0);
    return valores.length > 0 ? cop(sumCop(valores) / valores.length) : undefined;
  }

  /**
   * Renta exenta del 25 % (ET 206 num. 10) que ya tomaron las colillas del mes
   * del retiro, CERRADAS o en BORRADOR (política de retener más: si la liquidación
   * se hace antes de cerrar la nómina del mes, el tope no se usa dos veces). El
   * sentido contrario (liquidación primero, corrida después) lo cubre
   * `exentaDeLiquidacionesDelMes`, que la colilla descuenta de su propio tope: comparte el tope mensual con la indemnización. Las
   * colillas guardadas antes de registrar `rentaExenta25` se estiman con el 25 %
   * de (devengado − salud − pensión − FSP), topado: sin restar dependientes ni
   * vivienda da un exento usado mayor, que es lo prudente. Sin colilla del mes, 0.
   */
  /**
   * Renta exenta del 25 % que tomó la indemnización de cada liquidación de retiro
   * del mes (aprobada o en borrador, no anulada), por empleado. La colilla del
   * mes la resta de su tope para que entre ambas no pasen de 790/12 UVT.
   */
  private async exentaDeLiquidacionesDelMes(period: string): Promise<Map<string, number>> {
    const liqs = await this.liquidaciones.listarVigentesDelRetiro(`${period}-01`, `${period}-31`);
    const mapa = new Map<string, number>();
    for (const l of liqs ?? []) {
      const v = l.breakdown?.rentaExenta25Indemnizacion ?? 0;
      if (v > 0) mapa.set(l.employeeId, (mapa.get(l.employeeId) ?? 0) + v);
    }
    return mapa;
  }

  private async rentaExentaUsadaEnMes(employeeId: string, fechaFin: string, s: PayrollSettingsData): Promise<number> {
    const corridas = await this.corridas.colillasDeEmpleado({
      employeeId,
      periodos: [fechaFin.slice(0, 7)],
      estados: ['cerrada', 'borrador'],
    });
    const tope = s.rentaExentaMaxUvtMes * s.uvt;
    const usado = (corridas ?? [])
      .flatMap((r) => r.slips ?? [])
      .filter((sl) => sl.employeeId === employeeId && sl.breakdown)
      .map((sl) => {
        const b = sl.breakdown!;
        if (typeof b.rentaExenta25 === 'number') return b.rentaExenta25;
        const neto = (b.devengados?.total ?? 0) - (b.deducciones?.salud ?? 0) - (b.deducciones?.pension ?? 0) - (b.deducciones?.fsp ?? 0);
        return cop(Math.min(Math.max(0, neto) * s.rentaExentaPorc, tope));
      });
    return usado.length > 0 ? cop(Math.min(sumCop(usado), tope)) : 0;
  }

  /** Suma de horas extra, recargos, comisiones y bonificaciones salariales en las corridas cerradas de los últimos `n` meses. */
  private async devengosVariables(employeeId: string, fechaFin: string, n: number): Promise<number> {
    const y = Number(fechaFin.slice(0, 4));
    const m = Number(fechaFin.slice(5, 7));
    const meses = Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
    const corridas = await this.corridas.colillasDeEmpleado({ employeeId, periodos: meses, estados: ['cerrada'] });
    const variable = corridas
      .flatMap((r) => r.slips)
      .filter((sl) => sl.employeeId === employeeId)
      .reduce((t, sl) => {
        const d = sl.breakdown?.devengados;
        return t + (d ? (d.recargos ?? 0) + (d.horasExtra ?? 0) + (d.comisiones ?? 0) + (d.bonificacionSalarial ?? 0) : 0);
      }, 0);
    return variable;
  }

  listRuns(user?: SedeScopeUser): Promise<CorridaResumenData[]> {
    return this.corridas.listarResumen(user ? allowedSedeIds(user) : null);
  }

  async getRun(id: string, user?: SedeScopeUser): Promise<CorridaData> {
    const run = await this.corridas.buscarPorId(id);
    if (!run || (user && !this.corridaEnAlcance(run, user))) {
      throw new NotFoundException('Nómina no encontrada');
    }
    return run;
  }

  // ─── Alcance por sede (ítem 3.9) ──────────────────────────────────────────
  // Sin `user` (llamadas internas) no se filtra. Lo de otra sede da 404, igual
  // que si no existiera. Lo que no tiene sede es de la empresa y solo lo ve
  // quien la ve entera.

  private sedeEnAlcance(user: SedeScopeUser, sedeId?: string | null): boolean {
    const sedes = allowedSedeIds(user);
    return sedes === null || (!!sedeId && sedes.includes(sedeId));
  }

  /** La consolidada (`all`) solo la ve quien ve todas las sedes. */
  private corridaEnAlcance(run: CorridaResumenData, user: SedeScopeUser): boolean {
    if (allowedSedeIds(user) === null) return true;
    return run.coverage === 'sede' && this.sedeEnAlcance(user, run.sedeId);
  }

  private async empleadoEnAlcance(employeeId: string, user: SedeScopeUser): Promise<void> {
    if (allowedSedeIds(user) === null) return;
    const emp = await this.employees.buscarPorId(employeeId);
    if (!emp || !this.sedeEnAlcance(user, emp.sedeId)) {
      throw new NotFoundException('Empleado no encontrado');
    }
  }

  /** El periodo que entra en la corrida: del día 1 a la fecha de corte. */
  private periodoNominable(period: string): { desde: string; hasta: string } {
    return { desde: `${period}-01`, hasta: fechaCorteDePeriodo(period) };
  }

  /**
   * Los empleados a los que se limita una consulta: el del filtro (si lo hay) y,
   * con alcance por sede, solo los de las sedes del usuario. `undefined` = sin
   * límite; `[]` = ninguno.
   */
  private async empleadosVisibles(employeeId: string | undefined, user?: SedeScopeUser): Promise<string[] | undefined> {
    const sedes = user ? allowedSedeIds(user) : null;
    if (!sedes) return employeeId ? [employeeId] : undefined;
    const ids = await this.employees.listarIdsDeSedes(sedes);
    return employeeId ? (ids.includes(employeeId) ? [employeeId] : []) : ids;
  }

  // ─── Liquidación de retiro guardada y aprobada (decisión 4 del dueño) ─────

  /**
   * Calcula y GUARDA la liquidación de un empleado como borrador. El último
   * sueldo no entra aquí: se liquida en la corrida del mes del retiro (con
   * salud, pensión y retención), así que «salarios pendientes» se rechaza.
   */
  async guardarLiquidacion(
    dto: LiquidacionDto,
    user: SedeScopeUser & { email?: string },
  ): Promise<LiquidacionData> {
    if (!dto.employeeId || !ID_MONGO.test(dto.employeeId)) {
      throw new BadRequestException('Para guardar la liquidación elige un empleado válido.');
    }
    const limite = sumarDiasIso(fechaColombia(new Date()), MARGEN_RETIRO_FUTURO_DIAS);
    if (dto.fechaFin > limite) {
      throw new BadRequestException(
        `La fecha de retiro (${dto.fechaFin}) está a más de ${MARGEN_RETIRO_FUTURO_DIAS} días: guarda la liquidación cerca del retiro.`,
      );
    }
    if ((dto.salariosPendientes ?? 0) > 0) {
      throw new BadRequestException(
        'El último sueldo no va como «salarios pendientes»: se paga en la nómina del mes del retiro, con salud y pensión. Déjalo en 0 y corre (o recalcula) esa nómina.',
      );
    }
    const { input, breakdown } = await this.liquidacion(dto, user);
    const emp = await this.employees.buscarPorId(dto.employeeId);
    return this.liquidaciones.crear({
      employeeId: dto.employeeId,
      employeeName: input.employeeName,
      sedeId: emp?.sedeId,
      fechaInicio: input.fechaInicio,
      fechaRetiro: input.fechaFin,
      motivo: input.motivo,
      contractType: input.contractType,
      salarioBase: input.salarioBase,
      salaryType: input.salaryType,
      breakdown,
      estado: 'borrador',
      creadaPor: user.email,
    });
  }

  /** Lista por la sede ACTUAL del empleado (igual que aprobar y anular), no por la que tenía al guardarla. */
  async listarLiquidaciones(employeeId: string | undefined, user?: SedeScopeUser): Promise<LiquidacionData[]> {
    return this.liquidaciones.listar({ employeeIds: await this.empleadosVisibles(employeeId, user) });
  }

  private async liquidacionEnAlcance(id: string, user?: SedeScopeUser): Promise<LiquidacionData> {
    const liq = await this.liquidaciones.buscarPorId(id);
    if (!liq) throw new NotFoundException('Liquidación no encontrada');
    if (user) await this.empleadoEnAlcance(liq.employeeId, user);
    return liq;
  }

  /** Deja el retiro en el expediente: fecha y estado `retirado` (idempotente). */
  private async marcarRetiro(liq: { employeeId: string; fechaRetiro: string }): Promise<void> {
    await this.employees.marcarRetiro(liq.employeeId, liq.fechaRetiro);
  }

  /**
   * Aprueba un borrador con el medio y la fecha real del pago. Queda fija: es
   * la que la nómina electrónica del mes del retiro reporta (cesantías,
   * intereses, prima, vacaciones compensadas e indemnización). Deja el retiro
   * en el expediente. Atómico: solo pasa de `borrador` a `aprobada` una vez;
   * si ya estaba aprobada, solo reaplica el retiro (idempotente).
   */
  async aprobarLiquidacion(
    id: string,
    pago: { medioPago: string; fechaPago: string },
    user?: SedeScopeUser & { email?: string },
  ): Promise<ConAvisos<LiquidacionData>> {
    const liq = await this.liquidacionEnAlcance(id, user);
    if (liq.estado === 'aprobada') {
      await this.marcarRetiro(liq);
      // Idempotente por (liquidacion_retiro, id): repara el asiento si el posteo anterior falló.
      await this.postearLiquidacion(liq);
      const distinto = liq.pago && (liq.pago.medio !== pago.medioPago || liq.pago.fecha !== pago.fechaPago);
      return conAvisos(liq, [
        ...(distinto
          ? [
              `La liquidación ya estaba aprobada con pago ${liq.pago!.medio} del ${liq.pago!.fecha}: se ignoraron el medio y la fecha enviados. Para cambiarlos, anúlala y guarda y aprueba una nueva.`,
            ]
          : []),
        ...(await this.avisoCorridaCerrada(liq)),
      ]);
    }
    if (liq.estado !== 'borrador') {
      throw new BadRequestException(`La liquidación está ${liq.estado}; solo se aprueba un borrador.`);
    }
    if (liq.breakdown?.vacacionesDisfrutadasDias === undefined) {
      throw new BadRequestException(
        'Falta cuántos días de vacaciones ya disfrutó el empleado: vuelve a guardar la liquidación con ese dato (0 si no disfrutó ninguno).',
      );
    }
    const motivo = motivoPagoInvalido(liq.fechaRetiro.slice(0, 7), pago.medioPago, pago.fechaPago, fechaColombia(new Date()));
    if (motivo) throw new BadRequestException(motivo);
    let aprobada: LiquidacionData | null;
    try {
      aprobada = await this.liquidaciones.aprobar(
        liq.id,
        { medio: pago.medioPago, fecha: pago.fechaPago },
        user?.email,
      );
    } catch (err) {
      if (err instanceof LiquidacionAprobadaDuplicadaError) {
        throw new ConflictException('El empleado ya tiene una liquidación aprobada. Anúlala antes de aprobar otra.');
      }
      throw err;
    }
    if (!aprobada) {
      throw new ConflictException('La liquidación cambió mientras la aprobabas (otra persona la aprobó o la anuló). Vuelve a cargarla.');
    }
    await this.marcarRetiro(aprobada);
    await this.postearLiquidacion(aprobada);
    return conAvisos(aprobada, await this.avisoCorridaCerrada(aprobada));
  }

  /**
   * Asiento de la liquidación aprobada (ver `lineasLiquidacionRetiro`). Best-effort
   * e idempotente, como el de la nómina: un fallo del ledger no tumba la aprobación.
   * Se asienta en la fecha del retiro (causación), no en la del pago.
   */
  private async postearLiquidacion(liq: LiquidacionData): Promise<void> {
    const b = liq.breakdown;
    await this.ledgerPosting.postLiquidacionRetiro({
      liquidacionId: String(liq._id),
      date: liq.fechaRetiro,
      sedeId: liq.sedeId ? String(liq.sedeId) : undefined,
      employeeName: liq.employeeName,
      partes: {
        cesantias: b.cesantias ?? 0,
        interesesCesantias: b.interesesCesantias ?? 0,
        prima: b.prima ?? 0,
        vacaciones: b.vacaciones ?? 0,
        indemnizacion: b.indemnizacion ?? 0,
        salariosPendientes: b.salariosPendientes ?? 0,
        retencionFuente: b.retencionFuente ?? 0,
      },
      userEmail: liq.aprobadaPor,
    });
  }

  /**
   * Aviso (no bloquea) si una corrida CERRADA del mes del retiro ya le pagó más
   * días de los que van hasta el retiro: misma comparación que el bloqueo del
   * consolidador (`diasPagablesHastaRetiro`). La corrida cerrada no se
   * recalcula; el pago de más se registra con el contador.
   */
  private async avisoCorridaCerrada(liq: { employeeId: string; fechaRetiro: string }): Promise<string[]> {
    const periodo = liq.fechaRetiro.slice(0, 7);
    const corridas = await this.corridas.colillasDeEmpleado({
      employeeId: liq.employeeId,
      periodos: [periodo],
      estados: ['cerrada'],
    });
    const dias = corridas
      .flatMap((r) => r.slips)
      .filter((sl) => sl.employeeId === liq.employeeId)
      .reduce((t, sl) => t + (sl.diasTrabajados ?? 0), 0);
    if (dias === 0) return [];
    const emp = await this.employees.buscarPorId(liq.employeeId);
    const tope = diasPagablesHastaRetiro(emp?.hireDate, liq.fechaRetiro);
    if (dias <= tope) return [];
    return [
      `La nómina de ${periodo} ya se cerró y le paga ${dias} días; hasta el retiro (${liq.fechaRetiro}) van ${tope}. La nómina electrónica de ese mes queda bloqueada: registra con el contador el pago de más (${dias - tope} días) como una deducción o un ajuste del empleado. Para la próxima, aprueba la liquidación antes de cerrar la nómina del mes.`,
    ];
  }

  /**
   * Anula una liquidación (borrador o aprobada), atómico. Si ya salió en una
   * nómina electrónica aceptada, el documento se corrige con la nota de ajuste.
   * NO deshace el retiro que dejó la aprobación (fecha y estado `retirado` en el
   * expediente): anular suele ser para corregir cifras, no porque el empleado
   * no se haya ido. Se avisa; si el retiro fue un error, se edita el expediente.
   */
  async anularLiquidacion(
    id: string,
    user?: SedeScopeUser & { email?: string },
  ): Promise<ConAvisos<LiquidacionData>> {
    const liq = await this.liquidacionEnAlcance(id, user);
    const anulada = await this.liquidaciones.anular(liq.id, user?.email);
    if (!anulada) throw new ConflictException('La liquidación ya está anulada.');
    // Siempre se pide la reversa: no depende del estado leído antes del update atómico; sin asiento no hace nada.
    await this.ledgerPosting.reverseLiquidacionRetiro(String(liq._id), user?.email);
    return conAvisos(
      anulada,
      liq.estado === 'aprobada'
        ? ['El empleado sigue como retirado en el expediente (fecha y estado). Si el retiro fue un error, edítalo en el expediente.']
        : [],
    );
  }

  /**
   * Medio y fecha real del pago de la corrida (decisión 1 del dueño): se
   * declaran al cerrar o después, sobre una corrida cerrada. La nómina
   * electrónica del mes no se consolida sin ellos. Si ya hay documento
   * aceptado, cambiarlos exige corregirlo con la nota de ajuste (Reemplazar).
   */
  private validarPago(run: CorridaData, medio: string, fecha: string): void {
    const motivo = motivoPagoInvalido(run.period, medio, fecha, fechaColombia(new Date()));
    if (motivo) throw new BadRequestException(motivo);
  }

  async declararPago(
    id: string,
    pago: { medioPago: string; fechaPago: string },
    user?: SedeScopeUser & { email?: string },
  ): Promise<CorridaData> {
    const run = await this.getRun(id, user);
    if (run.status !== 'cerrada') {
      throw new BadRequestException('El pago se declara sobre una nómina cerrada; ciérrala primero (o decláralo al cerrarla).');
    }
    this.validarPago(run, pago.medioPago, pago.fechaPago);
    const declarada = await this.corridas.fijarPago(run.id, {
      medio: pago.medioPago,
      fecha: pago.fechaPago,
      declaradoPor: user?.email,
      declaradoEn: new Date(),
    });
    if (!declarada) throw new NotFoundException('Nómina no encontrada');
    await this.asentarPagoNomina(declarada, user?.email);
    return declarada;
  }

  /** Cierra una corrida (borrador → cerrada). Queda fija en el historial. */
  async closeRun(
    id: string,
    user?: SedeScopeUser & { email?: string },
    pago?: { medioPago?: string; fechaPago?: string },
  ): Promise<CorridaData> {
    const run = await this.getRun(id, user);
    if (run.status === 'cerrada') {
      throw new BadRequestException('La nómina ya está cerrada.');
    }
    if (pago && (pago.medioPago || pago.fechaPago)) {
      if (!pago.medioPago || !pago.fechaPago) {
        throw new BadRequestException('Declara el medio Y la fecha real del pago, o ninguno de los dos.');
      }
      this.validarPago(run, pago.medioPago, pago.fechaPago);
    }
    // Las colillas descuentan consumos: deben estar marcados `applied` a ESTA
    // corrida. Si `recalcRun` agotó sus reintentos, los soltó a `approved` y
    // dejó las colillas viejas: cerrar así descontaría algo que la próxima
    // corrida volvería a descontar.
    const esperadas = run.slips.flatMap((sl) => sl.otrasDeduccionesDetalle ?? []);
    const aplicadas = await this.deductions.listarAplicadasDe(run.id);
    if (
      aplicadas.length !== esperadas.length ||
      sumBy(aplicadas, (d) => d.amount) !== sumBy(esperadas, (d) => d.amount)
    ) {
      throw new BadRequestException(
        'Los consumos que descuentan las colillas no están amarrados a esta nómina. Recalcúlala antes de cerrarla.',
      );
    }

    // La primera quincena que descuentan las colillas debe ser la vigente: si
    // se pagó o anuló después de calcular la nómina, hay que recalcularla.
    const quincenaHoy = await this.pagadoEnQuincena(run.period, run.slips.map((sl) => sl.employeeId));
    const quincenaDesfasada = run.slips.some(
      (sl) => (sl.pagadoQuincena ?? 0) !== (quincenaHoy.get(sl.employeeId) ?? 0),
    );
    if (quincenaDesfasada) {
      throw new BadRequestException(
        'La primera quincena cambió después de calcular esta nómina. Recalcúlala antes de cerrarla.',
      );
    }
    const quincenaSinCerrar = await this.quincenaFueraDeNomina(run);
    if (quincenaSinCerrar) throw new BadRequestException(quincenaSinCerrar);

    // Asiento contable de la nómina causada, con el pasivo separado por
    // concepto (ítem 1.9). Las partes salen de las colillas: su suma es el
    // costo del empleador (devengados + aportes + provisiones). De las "otras
    // deducciones", solo el fiado del POS (`source: 'sale'`) cancela la 1305
    // que abrió la venta; las manuales (libranzas, embargos) son un pasivo con
    // un tercero. El neto negativo de una colilla no se paga: queda a cargo del
    // empleado (1365) y se arrastra a la nómina siguiente; el arrastre que esta
    // corrida descuenta de la anterior (`source: 'arrastre'`) cancela esa 1365.
    const ded = (sl: (typeof run.slips)[number]) => sl.breakdown?.deducciones;
    const fiado = sumBy(
      aplicadas.filter((d) => d.source === 'sale'),
      (d) => d.amount,
    );
    const arrastre = sumBy(
      aplicadas.filter((d) => d.source === 'arrastre'),
      (d) => d.amount,
    );
    const partes: PartesNomina = {
      neto: sumBy(run.slips, (sl) => Math.max(0, sl.netoPagar ?? 0)),
      saldoACargoEmpleados: sumBy(run.slips, (sl) => Math.max(0, -(sl.netoPagar ?? 0))),
      seguridadSocialEmpleado: sumBy(
        run.slips,
        (sl) =>
          (ded(sl)?.salud ?? 0) + (ded(sl)?.pension ?? 0) + (ded(sl)?.fsp ?? 0) + (ded(sl)?.pensionLicenciaNR ?? 0),
      ),
      retencionFuente: sumBy(run.slips, (sl) => ded(sl)?.retencionFuente ?? 0),
      fiado,
      arrastre,
      quincena: sumBy(run.slips, (sl) => sl.pagadoQuincena ?? 0),
      otrasDeducciones: sumBy(run.slips, (sl) => ded(sl)?.otras ?? 0) - fiado - arrastre,
      aportesEmpleador: sumBy(
        run.slips,
        (sl) => sl.breakdown?.aportesEmpleador?.total ?? 0,
      ),
      provisiones: sumBy(run.slips, (sl) => sl.breakdown?.provisiones?.total ?? 0),
    };
    // Se valida ANTES de cerrar: si las partes no dan un asiento cuadrado, la
    // corrida sigue en borrador en vez de cerrarse sin asiento.
    try {
      lineasNominaCausada(partes);
    } catch (err) {
      throw new BadRequestException(
        `No se puede cerrar la nómina: ${(err as Error).message}`,
      );
    }

    // El saldo a cargo se arrastra ANTES de marcarla cerrada: si esto falla, la
    // corrida sigue en borrador y se puede volver a cerrar (es idempotente).
    await this.crearArrastres(run);

    const closedAt = new Date();
    const cerrada = await this.corridas.cerrar(run.id, {
      closedAt,
      ...(pago?.medioPago && pago.fechaPago
        ? { pago: { medio: pago.medioPago, fecha: pago.fechaPago, declaradoPor: user?.email, declaradoEn: closedAt } }
        : {}),
    });
    if (!cerrada) throw new NotFoundException('Nómina no encontrada');

    // Escribe primero y comprueba después: si mientras cerraba se pagó o se
    // anuló una primera quincena, el cierre no la descontó bien y la 2505
    // quedaría con saldo. `registrar` y `anular` hacen lo mismo del otro lado,
    // así que al menos uno de los dos ve la escritura del otro (auditoría de
    // dinero, 20-nov-2026). Se deshace el cierre antes de asentar nada.
    const quincenaAlCerrar = await this.pagadoEnQuincena(run.period, run.slips.map((sl) => sl.employeeId));
    const cambio =
      run.slips.some((sl) => (sl.pagadoQuincena ?? 0) !== (quincenaAlCerrar.get(sl.employeeId) ?? 0)) ||
      (await this.quincenaFueraDeNomina(run)) !== null;
    if (cambio) {
      await this.corridas.reabrir(run.id);
      await this.anularArrastresDe(run);
      throw new BadRequestException(
        'Se pagó o anuló una primera quincena mientras cerrabas el mes. Recalcula la nómina y vuelve a cerrarla.',
      );
    }

    // Best-effort e idempotente por (payroll_run, runId): igual que el posteo
    // de ventas, un fallo del ledger NO tumba el cierre de la corrida (la
    // corrida es la fuente de verdad y el asiento puede reconstruirse).
    await this.ledgerPosting.postPayrollRun({
      runId: cerrada.id,
      date: fechaColombia(cerrada.closedAt ?? new Date()),
      sedeId: cerrada.sedeId ? cerrada.sedeId : undefined,
      period: cerrada.period,
      partes,
      userEmail: cerrada.createdByEmail,
    });
    if (cerrada.pago) await this.asentarPagoNomina(cerrada, user?.email);

    return cerrada;
  }

  /**
   * Salida de caja o bancos del pago declarado de la nómina del mes (lo que
   * quedó por pagar después de la primera quincena): D 2505 / C 1105 o 1110.
   * Si el pago se vuelve a declarar (otro medio u otra fecha), el asiento
   * anterior se reversa y se postea el nuevo.
   */
  private async asentarPagoNomina(run: CorridaData, userEmail?: string): Promise<void> {
    if (!run.pago) return;
    const runId = run.id;
    await this.ledgerPosting.reversePagoSalarios('pago_nomina', runId, userEmail);
    await this.ledgerPosting.postPagoSalarios({
      sourceType: 'pago_nomina',
      sourceId: runId,
      date: run.pago.fecha,
      sedeId: run.sedeId ? run.sedeId : undefined,
      monto: sumBy(run.slips, (sl) => Math.max(0, sl.netoPagar ?? 0)),
      medio: run.pago.medio,
      memo: `Pago de la nómina ${run.period}`,
      userEmail,
    });
  }

  async removeRun(id: string, user?: SedeScopeUser): Promise<void> {
    const run = await this.getRun(id, user);
    if (run.status === 'cerrada') {
      throw new BadRequestException(
        'No se puede eliminar una nómina cerrada. Es el comprobante del período.',
      );
    }
    await this.anularArrastresDe(run);
    // Devuelve las deducciones aplicadas a 'approved' para poder re-nominarlas.
    await this.deductions.soltarDeCorrida(run.id);
    await this.corridas.eliminar(run.id);
  }

  // ── Arrastre del saldo a cargo del empleado (ítem 1.9) ─────────────────────
  // Una colilla con neto negativo no se paga: el saldo queda en la 1365. Sin
  // esto nadie lo cobraba; el cierre lo convierte en una deducción aprobada
  // para la nómina siguiente, que al aplicarse cancela la 1365.

  /**
   * Crea (o deja como estaba) una deducción `arrastre` por cada colilla con
   * neto negativo. Idempotente por (corrida, empleado): cerrar dos veces o
   * reintentar un cierre fallido no la duplica, y el índice único
   * `arrastre_vivo_unico` lo garantiza ante dos cierres simultáneos: el que
   * pierde recibe E11000 y lo toma como «ya existe». No se aplica el tope del
   * art. 149 CST: la nómina no lo aplica a ninguna deducción hoy.
   */
  private async crearArrastres(run: CorridaData): Promise<void> {
    const runId = run.id;
    const siguiente = periodoSiguiente(run.period);
    for (const sl of run.slips) {
      const saldo = cop(-(sl.netoPagar ?? 0));
      if (saldo <= 0) continue;
      await this.deductions.crearArrastreSiNoExiste({
        corridaId: runId,
        employeeId: sl.employeeId,
        employeeName: sl.employeeName,
        docNumber: sl.docNumber,
        sedeId: sl.sedeId,
        concept: `Saldo a cargo de nómina ${run.period}`,
        amount: saldo,
        date: `${siguiente}-01`,
        note: `Neto negativo de la nómina ${run.period}; se descuenta en la siguiente.`,
        createdByEmail: run.createdByEmail,
      });
    }
  }

  /**
   * Anula los arrastres que creó el cierre de esta corrida. Se llama al borrar
   * o recalcular una corrida en borrador (un cierre que falló después de
   * crearlos) y es el gancho para cuando una corrida cerrada se reabra. Si una
   * nómina siguiente ya lo descontó, no se anula a escondidas: hay que borrar
   * o recalcular esa primero.
   */
  async anularArrastresDe(run: Pick<CorridaData, 'id'>): Promise<void> {
    const runId = run.id;
    const aplicado = await this.deductions.buscarArrastreAplicado(runId);
    if (aplicado) {
      throw new BadRequestException(
        `El saldo a cargo de ${aplicado.employeeName} de esta nómina ya se descontó en la nómina ${aplicado.appliedPeriod ?? ''}`.trim() +
          '. Elimina o recalcula esa nómina primero.',
      );
    }
    // Sale del índice único: un nuevo cierre puede crear el vigente.
    await this.deductions.anularArrastres(runId);
  }
}

/** Período siguiente a `YYYY-MM`. */
function periodoSiguiente(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Aviso de turnos del período con entrada y sin salida (ítem 1.19). */
function alertasSinSalida(
  registros: Array<{ workDate: string; checkIn?: unknown; checkOut?: unknown }>,
  desde: string,
): string[] {
  // Solo los del período: los de la semana anterior al día 1 sirven para saber
  // si la semana está completa, pero ese día no se liquida en esta colilla.
  const n = registros.filter((r) => r.workDate >= desde && r.checkIn && !r.checkOut).length;
  return n > 0
    ? [`${contar(n, 'turno')} sin hora de salida: el día se paga, pero sin horas extra ni recargos. Corrige la asistencia antes de cerrar.`]
    : [];
}

/**
 * Avisos del tope de horas extra (Ley 2466 de 2025, art. 13: máximo 2 h al día
 * y 12 h a la semana). Las horas se pagan igual; el aviso es para corregir la
 * programación de turnos (ítem 1.19).
 */
function alertasDeTope(t: { diasSobre2h: number; semanasSobre12h: number }): string[] {
  const alertas: string[] = [];
  if (t.diasSobre2h > 0) {
    alertas.push(
      `Más de 2 horas extra en ${t.diasSobre2h} ${t.diasSobre2h === 1 ? 'día' : 'días'} (tope legal, Ley 2466 de 2025, art. 13).`,
    );
  }
  if (t.semanasSobre12h > 0) {
    alertas.push(
      `Más de 12 horas extra en ${t.semanasSobre12h} ${t.semanasSobre12h === 1 ? 'semana' : 'semanas'} (tope legal, Ley 2466 de 2025, art. 13).`,
    );
  }
  return alertas;
}
