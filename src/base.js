/**
 * Conexion y migracion de la base de datos.
 *
 * Usa el modulo `node:sqlite` que trae Node 24: cero dependencias externas y
 * una base de archivo o en memoria con la misma API. La base de archivo queda
 * en la ruta que se pida; por defecto `datos/inventario.db`.
 */

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { MIGRACIONES, VERSION_ESQUEMA } from "./esquema.js";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** Ruta por defecto de la base cuando no se indica otra. */
export const RUTA_BASE_POR_DEFECTO = resolve(RAIZ, "datos", "inventario.db");

/**
 * Abre una base de inventario y la deja con el esquema al dia.
 *
 * @param {string} [ruta] Ruta del archivo o ":memory:" para pruebas.
 * @returns {{bd: DatabaseSync, ruta: string, version: number, cerrar: () => void}}
 */
export function abrirBase(ruta = RUTA_BASE_POR_DEFECTO) {
  if (ruta !== ":memory:") {
    mkdirSync(dirname(resolve(ruta)), { recursive: true });
  }
  const bd = new DatabaseSync(ruta);
  // Las llaves foraneas no vienen activas por omision en SQLite.
  bd.exec("PRAGMA foreign_keys = ON");
  migrar(bd);
  return {
    bd,
    ruta,
    version: versionEsquema(bd),
    cerrar: () => bd.close(),
  };
}

/**
 * Aplica las migraciones pendientes dentro de una transaccion por migracion.
 * Es idempotente: sobre una base al dia no ejecuta nada.
 *
 * @param {DatabaseSync} bd
 * @returns {number} Version del esquema despues de migrar.
 */
export function migrar(bd) {
  bd.exec(`
    CREATE TABLE IF NOT EXISTS esquema_version (
      version    INTEGER PRIMARY KEY,
      nombre     TEXT NOT NULL,
      aplicada_en TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const aplicadas = new Set(
    bd
      .prepare("SELECT version FROM esquema_version")
      .all()
      .map((fila) => fila.version),
  );

  for (const migracion of MIGRACIONES) {
    if (aplicadas.has(migracion.version)) continue;
    bd.exec("BEGIN");
    try {
      bd.exec(migracion.sql);
      bd.prepare(
        "INSERT INTO esquema_version (version, nombre) VALUES (?, ?)",
      ).run(migracion.version, migracion.nombre);
      bd.exec("COMMIT");
    } catch (error) {
      bd.exec("ROLLBACK");
      throw new Error(
        `No se pudo aplicar la migracion ${migracion.version} (${migracion.nombre}): ${error.message}`,
      );
    }
  }

  return versionEsquema(bd);
}

/**
 * @param {DatabaseSync} bd
 * @returns {number} Ultima version aplicada, o 0 si la base esta vacia.
 */
export function versionEsquema(bd) {
  const fila = bd
    .prepare("SELECT MAX(version) AS version FROM esquema_version")
    .get();
  return fila?.version ?? 0;
}

/**
 * Revisa que la base tenga el esquema que este codigo espera.
 *
 * @param {DatabaseSync} bd
 * @returns {{alDia: boolean, version: number, esperada: number, tablas: string[]}}
 */
export function estadoEsquema(bd) {
  const version = versionEsquema(bd);
  const tablas = bd
    .prepare(
      `SELECT name FROM sqlite_master
        WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'esquema_version'
        ORDER BY name`,
    )
    .all()
    .map((fila) => fila.name);
  return {
    alDia: version === VERSION_ESQUEMA,
    version,
    esperada: VERSION_ESQUEMA,
    tablas,
  };
}
