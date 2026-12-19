import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CargoDuplicadoError,
  type CambiosCargo,
  type CargoData,
} from '../domain/empleado';
import {
  CARGO_REPOSITORY,
  type CargoRepository,
} from '../domain/repositories/cargo.repository';
import { CreatePositionDto } from './dto/create-position.dto';
import { UpdatePositionDto } from './dto/update-position.dto';

@Injectable()
export class PositionsService {
  constructor(
    @Inject(CARGO_REPOSITORY)
    private readonly cargos: CargoRepository,
  ) {}

  list(includeInactive = false): Promise<CargoData[]> {
    return this.cargos.listar(includeInactive);
  }

  async create(dto: CreatePositionDto): Promise<CargoData> {
    try {
      return await this.cargos.crear({ ...dto });
    } catch (err) {
      if (err instanceof CargoDuplicadoError) {
        throw new ConflictException(`Ya existe el cargo "${dto.name}"`);
      }
      throw err;
    }
  }

  async update(id: string, dto: UpdatePositionDto): Promise<CargoData> {
    const actual = await this.getOrFail(id);
    const cambios: CambiosCargo = {};
    if (dto.name !== undefined) cambios.name = dto.name;
    if (dto.description !== undefined) cambios.description = dto.description || null;
    if (dto.active !== undefined) cambios.active = dto.active;
    try {
      const position = await this.cargos.actualizar(id, cambios);
      if (!position) throw new NotFoundException('Cargo no encontrado');
      return position;
    } catch (err) {
      if (err instanceof CargoDuplicadoError) {
        throw new ConflictException(`Ya existe el cargo "${cambios.name ?? actual.name}"`);
      }
      throw err;
    }
  }

  async remove(id: string): Promise<void> {
    await this.getOrFail(id);
    await this.cargos.eliminar(id);
  }

  async getOrFail(id: string): Promise<CargoData> {
    const position = await this.cargos.buscarPorId(id);
    if (!position) throw new NotFoundException('Cargo no encontrado');
    return position;
  }
}
