/**
 * Punto de entrada de la API de inventario multi-almacen.
 *
 * Arranca el servidor HTTP sobre la base de datos del inventario. La base y el
 * esquema se preparan solos al abrir, asi que un arranque en limpio deja la
 * API lista para recibir movimientos.
 *
 * El puerto y la direccion salen de las variables `PUERTO` y `HOST`, con 3000
 * y 127.0.0.1 por omision. La ruta de la base se puede cambiar con `BASE_DATOS`.
 */

import { abrirBase } from "./base.js";
import { iniciar } from "./servidor.js";
import { version } from "./version.js";

if (process.argv[2] === "--version" || process.argv[2] === "-v") {
  console.log(version);
} else {
  const puerto = Number(process.env.PUERTO ?? 3000);
  const host = process.env.HOST ?? "127.0.0.1";
  const { bd, ruta, cerrar } = abrirBase(process.env.BASE_DATOS || undefined);

  try {
    const { puerto: puertoReal, cerrar: cerrarServidor } = await iniciar(bd, {
      puerto,
      host,
    });

    console.log(`api-inventario-almacenes ${version}`);
    console.log(`Base de datos: ${ruta}`);
    console.log(`Escuchando en http://${host}:${puertoReal}`);

    const apagar = async () => {
      await cerrarServidor();
      cerrar();
      process.exit(0);
    };

    process.on("SIGINT", apagar);
    process.on("SIGTERM", apagar);
  } catch (error) {
    cerrar();
    console.error(`No se pudo arrancar la API: ${error.message}`);
    process.exit(1);
  }
}
