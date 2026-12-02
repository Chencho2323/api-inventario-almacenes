import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { abrirBase, migrar, estadoEsquema, versionEsquema } from "../src/base.js";
import { MIGRACIONES, TABLAS, VERSION_ESQUEMA } from "../src/esquema.js";

/** Base en memoria recien abierta, una por prueba. */
function baseDePrueba() {
  return abrirBase(":memory:");
}

/** Inserta un almacen, una ubicacion y un producto y devuelve sus ids. */
function sembrar(bd) {
  const almacen = bd
    .prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)")
    .run("ALM-01", "Almacen principal");
  const ubicacion = bd
    .prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)")
    .run(almacen.lastInsertRowid, "A-01-01");
  const producto = bd
    .prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)")
    .run("SKU-001", "Caja de carton");
  return {
    almacenId: Number(almacen.lastInsertRowid),
    ubicacionId: Number(ubicacion.lastInsertRowid),
    productoId: Number(producto.lastInsertRowid),
  };
}

describe("esquema", () => {
  let base;

  beforeEach(() => {
    base = baseDePrueba();
  });

  afterEach(() => {
    base.cerrar();
  });

  it("crea las cinco tablas del inventario", () => {
    const estado = estadoEsquema(base.bd);
    assert.deepEqual(estado.tablas, TABLAS);
  });

  it("deja el esquema al dia y registra la version", () => {
    const estado = estadoEsquema(base.bd);
    assert.equal(estado.alDia, true);
    assert.equal(estado.version, VERSION_ESQUEMA);
    assert.equal(base.version, VERSION_ESQUEMA);
  });

  it("es idempotente: migrar de nuevo no duplica ni falla", () => {
    assert.equal(migrar(base.bd), VERSION_ESQUEMA);
    assert.equal(migrar(base.bd), VERSION_ESQUEMA);
    const filas = base.bd
      .prepare("SELECT COUNT(*) AS total FROM esquema_version")
      .get();
    assert.equal(filas.total, MIGRACIONES.length);
  });

  it("guarda cada migracion con su nombre y fecha", () => {
    const fila = base.bd
      .prepare("SELECT version, nombre, aplicada_en FROM esquema_version WHERE version = 1")
      .get();
    assert.equal(fila.nombre, "tablas_base");
    assert.match(fila.aplicada_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("reporta version 0 en una base sin migrar", () => {
    const cruda = new DatabaseSync(":memory:");
    cruda.exec(
      "CREATE TABLE esquema_version (version INTEGER PRIMARY KEY, nombre TEXT NOT NULL, aplicada_en TEXT NOT NULL DEFAULT (datetime('now')))",
    );
    assert.equal(versionEsquema(cruda), 0);
    cruda.close();
  });

  it("persiste el esquema y los datos al reabrir el archivo", () => {
    const carpeta = mkdtempSync(join(tmpdir(), "inventario-"));
    const ruta = join(carpeta, "inventario.db");
    try {
      const primera = abrirBase(ruta);
      primera.bd
        .prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)")
        .run("ALM-01", "Principal");
      primera.cerrar();

      const segunda = abrirBase(ruta);
      assert.equal(estadoEsquema(segunda.bd).alDia, true);
      const fila = segunda.bd.prepare("SELECT nombre FROM almacen WHERE codigo = ?").get("ALM-01");
      assert.equal(fila.nombre, "Principal");
      segunda.cerrar();
    } finally {
      rmSync(carpeta, { recursive: true, force: true });
    }
  });

  it("revierte la migracion completa cuando el SQL falla", () => {
    const baseRota = abrirBase(":memory:");
    MIGRACIONES.push({
      version: 999,
      nombre: "rota",
      sql: "CREATE TABLE temporal (id INTEGER); SELECT * FROM tabla_que_no_existe;",
    });
    try {
      assert.throws(() => migrar(baseRota.bd), /migracion 999/);
      assert.equal(versionEsquema(baseRota.bd), VERSION_ESQUEMA);
      const temporal = baseRota.bd
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'temporal'")
        .get();
      assert.equal(temporal, undefined);
    } finally {
      MIGRACIONES.pop();
      baseRota.cerrar();
    }
  });
});

describe("restricciones de las tablas", () => {
  let base;
  let ids;

  beforeEach(() => {
    base = baseDePrueba();
    ids = sembrar(base.bd);
  });

  afterEach(() => {
    base.cerrar();
  });

  it("exige codigo unico de almacen", () => {
    assert.throws(
      () =>
        base.bd
          .prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)")
          .run("ALM-01", "Repetido"),
      /UNIQUE/,
    );
  });

  it("exige sku unico de producto", () => {
    assert.throws(
      () =>
        base.bd
          .prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)")
          .run("SKU-001", "Otro"),
      /UNIQUE/,
    );
  });

  it("no permite dos ubicaciones con el mismo codigo en el mismo almacen", () => {
    assert.throws(
      () =>
        base.bd
          .prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)")
          .run(ids.almacenId, "A-01-01"),
      /UNIQUE/,
    );
  });

  it("permite el mismo codigo de ubicacion en otro almacen", () => {
    const otro = base.bd
      .prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)")
      .run("ALM-02", "Sucursal");
    base.bd
      .prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)")
      .run(otro.lastInsertRowid, "A-01-01");
    const total = base.bd
      .prepare("SELECT COUNT(*) AS total FROM ubicacion WHERE codigo = ?")
      .get("A-01-01");
    assert.equal(total.total, 2);
  });

  it("rechaza una ubicacion de un almacen que no existe", () => {
    assert.throws(
      () =>
        base.bd
          .prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)")
          .run(9999, "Z-99"),
      /FOREIGN KEY/,
    );
  });

  it("no deja borrar un almacen que tiene ubicaciones", () => {
    assert.throws(
      () => base.bd.prepare("DELETE FROM almacen WHERE id = ?").run(ids.almacenId),
      /FOREIGN KEY/,
    );
  });

  it("acepta una ubicacion sin nombre", () => {
    const fila = base.bd
      .prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)")
      .run(ids.almacenId, "A-02-01");
    const guardada = base.bd
      .prepare("SELECT nombre FROM ubicacion WHERE id = ?")
      .get(fila.lastInsertRowid);
    assert.equal(guardada.nombre, null);
  });
});

describe("tabla stock", () => {
  let base;
  let ids;

  beforeEach(() => {
    base = baseDePrueba();
    ids = sembrar(base.bd);
  });

  afterEach(() => {
    base.cerrar();
  });

  it("guarda una fila por producto y ubicacion", () => {
    base.bd
      .prepare("INSERT INTO stock (producto_id, ubicacion_id, cantidad) VALUES (?, ?, ?)")
      .run(ids.productoId, ids.ubicacionId, 12.5);
    const fila = base.bd
      .prepare("SELECT cantidad FROM stock WHERE producto_id = ? AND ubicacion_id = ?")
      .get(ids.productoId, ids.ubicacionId);
    assert.equal(fila.cantidad, 12.5);
  });

  it("no permite dos filas para el mismo producto y ubicacion", () => {
    const insertar = base.bd.prepare(
      "INSERT INTO stock (producto_id, ubicacion_id, cantidad) VALUES (?, ?, ?)",
    );
    insertar.run(ids.productoId, ids.ubicacionId, 1);
    assert.throws(() => insertar.run(ids.productoId, ids.ubicacionId, 2), /UNIQUE|PRIMARY KEY/);
  });

  it("arranca en cero cuando no se indica cantidad", () => {
    base.bd
      .prepare("INSERT INTO stock (producto_id, ubicacion_id) VALUES (?, ?)")
      .run(ids.productoId, ids.ubicacionId);
    const fila = base.bd
      .prepare("SELECT cantidad FROM stock WHERE producto_id = ?")
      .get(ids.productoId);
    assert.equal(fila.cantidad, 0);
  });

  it("rechaza existencias negativas", () => {
    assert.throws(
      () =>
        base.bd
          .prepare("INSERT INTO stock (producto_id, ubicacion_id, cantidad) VALUES (?, ?, ?)")
          .run(ids.productoId, ids.ubicacionId, -1),
      /CHECK/,
    );
  });

  it("rechaza stock de un producto que no existe", () => {
    assert.throws(
      () =>
        base.bd
          .prepare("INSERT INTO stock (producto_id, ubicacion_id, cantidad) VALUES (?, ?, ?)")
          .run(9999, ids.ubicacionId, 1),
      /FOREIGN KEY/,
    );
  });
});

describe("tabla movimiento", () => {
  let base;
  let ids;
  let otraUbicacionId;

  beforeEach(() => {
    base = baseDePrueba();
    ids = sembrar(base.bd);
    otraUbicacionId = Number(
      base.bd
        .prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)")
        .run(ids.almacenId, "A-01-02").lastInsertRowid,
    );
  });

  afterEach(() => {
    base.cerrar();
  });

  function insertarMovimiento(tipo, origen, destino, cantidad = 1) {
    return base.bd
      .prepare(
        `INSERT INTO movimiento
           (tipo, producto_id, ubicacion_origen_id, ubicacion_destino_id, cantidad)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(tipo, ids.productoId, origen, destino, cantidad);
  }

  it("acepta una entrada con destino y sin origen", () => {
    const fila = insertarMovimiento("entrada", null, ids.ubicacionId, 5);
    assert.ok(fila.lastInsertRowid > 0);
  });

  it("acepta una salida con origen y sin destino", () => {
    const fila = insertarMovimiento("salida", ids.ubicacionId, null, 2);
    assert.ok(fila.lastInsertRowid > 0);
  });

  it("acepta una transferencia entre dos ubicaciones distintas", () => {
    const fila = insertarMovimiento("transferencia", ids.ubicacionId, otraUbicacionId, 3);
    assert.ok(fila.lastInsertRowid > 0);
  });

  it("rechaza una transferencia a la misma ubicacion", () => {
    assert.throws(
      () => insertarMovimiento("transferencia", ids.ubicacionId, ids.ubicacionId),
      /CHECK/,
    );
  });

  it("rechaza una transferencia sin origen", () => {
    assert.throws(() => insertarMovimiento("transferencia", null, otraUbicacionId), /CHECK/);
  });

  it("rechaza una salida sin origen", () => {
    assert.throws(() => insertarMovimiento("salida", null, null), /CHECK/);
  });

  it("rechaza un tipo de movimiento desconocido", () => {
    assert.throws(
      () => insertarMovimiento("merma", ids.ubicacionId, null),
      /CHECK/,
    );
  });

  it("rechaza cantidad cero o negativa", () => {
    assert.throws(() => insertarMovimiento("entrada", null, ids.ubicacionId, 0), /CHECK/);
    assert.throws(() => insertarMovimiento("entrada", null, ids.ubicacionId, -2), /CHECK/);
  });

  it("guarda la fecha de creacion", () => {
    const fila = insertarMovimiento("entrada", null, ids.ubicacionId, 1);
    const guardado = base.bd
      .prepare("SELECT creado_en FROM movimiento WHERE id = ?")
      .get(fila.lastInsertRowid);
    assert.match(guardado.creado_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
});
