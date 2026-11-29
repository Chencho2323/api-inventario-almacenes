/**
 * Punto de entrada de la API de inventario multi-almacen.
 *
 * En esta etapa el proyecto expone solo lo que ya esta probado: los modulos de
 * dominio. El servidor HTTP llega cuando la cola de tareas lo pida, para no
 * publicar rutas que todavia no tienen detras una regla de negocio verificada.
 */

import { version } from "./version.js";

if (process.argv[2] === "--version" || process.argv[2] === "-v") {
  console.log(version);
} else {
  console.log(`api-inventario-almacenes ${version}`);
  console.log("El servidor HTTP todavia no esta habilitado en esta version.");
  console.log("Ejecuta las pruebas con: npm test");
}
