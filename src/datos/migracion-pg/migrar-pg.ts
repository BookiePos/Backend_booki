// La copia usa la conexión de migraciones (rol dueño, salta RLS): no pasa por el helper de tenencia.
// eslint-disable-next-line no-restricted-imports
import { drizzle } from 'drizzle-orm/postgres-js';
import { mongo } from 'mongoose';
// eslint-disable-next-line no-restricted-imports
import postgres from 'postgres';
import { leerConfigPostgres } from '../../shared/config/postgres';
import { uriSinCredenciales } from '../../shared/config/mongo';
import { migrar } from './ejecutar';
import { formatearInforme, hayDiferencias } from './informe';
import { fuenteDesdeCliente } from './fuente-mongo';
import { leerOpcionesMigracion, USO } from './opciones';
import { COPIADORES, validarRegistro } from './registro';

/**
 * Copia de datos Mongo → Postgres (fase 4 de la migración). Ver `README.md`.
 *
 *   pnpm migrar:pg --todas                 informe en seco de todo (no escribe)
 *   pnpm migrar:pg --empresa <id> --aplicar
 *
 * Termina con código 1 si alguna verificación da DIFERENCIA, si algún documento no
 * cupo o si un alcance falló; con 2 si los argumentos no valen. NUNCA imprime las URLs.
 */

/** Misma regla que `controlUri()` de `app.module.ts`: `CONTROL_MONGODB_URI`, o `MONGODB_URI` con la base `bookipos_control`. */
function uriDeControl(env: NodeJS.ProcessEnv): string {
  if (env.CONTROL_MONGODB_URI) return env.CONTROL_MONGODB_URI;
  const uri = env.MONGODB_URI;
  if (!uri) throw new Error('Falta MONGODB_URI.');
  return uri.replace(/\/[^/?]*(\?|$)/, '/bookipos_control$1');
}

async function main(): Promise<void> {
  const opciones = leerOpcionesMigracion(process.argv.slice(2));
  if (!opciones) {
    console.error(USO);
    process.exit(2);
  }
  try {
    process.loadEnvFile?.('.env');
  } catch {
    // Sin .env: se usan las variables del entorno.
  }
  validarRegistro();
  const faltan = (opciones.solo ?? []).filter((n) => !COPIADORES.some((c) => c.nombre === n));
  if (faltan.length > 0) {
    console.error(`No existe el copiador: ${faltan.join(', ')}.`);
    process.exit(2);
  }
  const copiadores = opciones.solo ? COPIADORES.filter((c) => opciones.solo!.includes(c.nombre)) : COPIADORES;

  const urlPg = leerConfigPostgres().urlMigraciones;
  if (!urlPg) throw new Error('Falta DATABASE_URL_MIGRACIONES (la conexión con el rol dueño de las tablas).');
  const urlMongo = uriDeControl(process.env);
  const urlEmpresas = process.env.MONGODB_URI;
  if (!urlEmpresas) throw new Error('Falta MONGODB_URI (las bases de las empresas).');
  console.log(`Mongo control: ${uriSinCredenciales(urlMongo)} · empresas: ${uriSinCredenciales(urlEmpresas)} · Postgres: ${uriSinCredenciales(urlPg)}`);

  const clienteMongo = new mongo.MongoClient(urlMongo);
  const clienteEmpresas = new mongo.MongoClient(urlEmpresas);
  const clientePg = postgres(urlPg, { prepare: false, max: 1, idle_timeout: 20, connect_timeout: 10 });
  try {
    await clienteMongo.connect();
    await clienteEmpresas.connect();
    const informes = await migrar(
      drizzle(clientePg),
      fuenteDesdeCliente(clienteMongo, undefined, clienteEmpresas),
      opciones.alcances,
      {
        aplicar: opciones.aplicar,
        aceptarDiferencias: opciones.aceptarDiferencias,
        sobreExistente: opciones.sobreExistente,
        copiadores,
        registro: COPIADORES,
        lote: opciones.lote ?? undefined,
      },
      (i) => console.log(formatearInforme(i)),
    );
    const mal = hayDiferencias(informes);
    console.log(
      `\nResumen: ${informes.length} alcance(s), ${mal ? 'CON DIFERENCIAS' : 'todo OK'}.${
        opciones.aplicar ? '' : ' En seco: no se escribió nada; repite con --aplicar cuando todo cuadre.'
      }`,
    );
    if (mal) process.exitCode = 1;
  } finally {
    await clienteMongo.close();
    await clienteEmpresas.close();
    await clientePg.end({ timeout: 5 });
  }
}

main().catch((err) => {
  // Solo el mensaje: el error de postgres.js/Mongo puede traer la URL de conexión.
  const mensaje = err instanceof Error ? err.message : String(err);
  console.error(`Falló la copia: ${mensaje.replace(/\/\/[^@/\s]*@/g, '//***@')}`);
  process.exit(1);
});
