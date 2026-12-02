
/**
 * Pruebas de la traza por lote y por numero de documento.
 *
 * Cada prueba abre su propia base en memoria. El lote y el documento viajan
 * con cada movimiento, para poder responder de donde salio una unidad.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { abrirBase } from "../src/base.js";
import {
  registrarEntrada,
  registrarTransferencia,
  registrarAjuste,
  buscarPorLote,
  buscarPorDocumento,
} from "../src/movimientos.js";
import { ErrorDeValidacion } from "../src/errores.js";

/** Base con un almacen, dos ubicaciones y un producto. */
function preparar() {
  const b = abrirBase(":memory:");
  const { bd } = b;
  bd.prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)").run("ALM-1", "Centro");
  bd.prepare("INSERT INTO ubicacion (almacen_id, codigo, nombre) VALUES (1, ?, ?)").run("A-01", "Estante A");
  bd.prepare("INSERT INTO ubicacion (almacen_id, codigo, nombre) VALUES (1, ?, ?)").run("B-01", "Estante B");
  bd.prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)").run("TOR-1", "Tornillo");
  return { bd, cerrar: b.cerrar };
}

const esValidacion = () => (error) => {
  assert.ok(error instanceof ErrorDeValidacion);
  return true;
};

const filaDe = (bd, id) =>
  bd.prepare("SELECT lote AS lote, documento AS doc FROM movimiento WHERE id = ?").get(id);

test("una entrada guarda el lote y el documento del movimiento", () => {
  const { bd, cerrar } = preparar();
  try {
    registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 10,
      lote: " L-2026 ",
      documento: "FAC-100",
    });
    const fila = filaDe(bd, 1);
    assert.equal(fila.lote, "L-2026");
    assert.equal(fila.doc, "FAC-100");
  } finally {
    cerrar();
  }
});

test("sin lote ni documento el movimiento queda con nulos", () => {
  const { bd, cerrar } = preparar();
  try {
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 3 });
    const fila = filaDe(bd, 1);
    assert.equal(fila.lote, null);
    assert.equal(fila.doc, null);
  } finally {
    cerrar();
  }
});

test("rastrea un lote por todas las ubicaciones donde paso", () => {
  const { bd, cerrar } = preparar();
  try {
    registrarEntrada(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 10,
      lote: "L-7",
      documento: "FAC-1",
    });
    registrarTransferencia(bd, {
      productoId: 1,
      ubicacionOrigenId: 1,
      ubicacionDestinoId: 2,
      cantidad: 4,
      lote: "L-7",
      documento: "REM-2",
    });

    const filas = buscarPorLote(bd, "L-7");
    assert.equal(filas.length, 2);
    assert.equal(filas[1].documento, "REM-2");
    assert.equal(filas[0].sku, "TOR-1");
  } finally {
    cerrar();
  }
});

test("rastrea por documento y no mezcla lotes ajenos", () => {
  const { bd, cerrar } = preparar();
  try {
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 5, lote: "L-1", documento: "FAC-9" });
    registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 5, lote: "L-2", documento: "FAC-9" });

    assert.equal(buscarPorDocumento(bd, "FAC-9").length, 2);
    assert.equal(buscarPorLote(bd, "L-1").length, 1);
    assert.equal(buscarPorDocumento(bd, "FAC-000").length, 0);
  } finally {
    cerrar();
  }
});

test("un lote o documento en blanco se rechaza en la consulta", () => {
  const { bd, cerrar } = preparar();
  try {
    assert.throws(() => buscarPorLote(bd, "   "), esValidacion());
    assert.throws(() => buscarPorDocumento(bd, ""), esValidacion());
  } finally {
    cerrar();
  }
});

test("mas de 64 caracteres en el lote se rechaza sin dejar rastro", () => {
  const { bd, cerrar } = preparar();
  try {
    assert.throws(
      () => registrarEntrada(bd, { productoId: 1, ubicacionId: 1, cantidad: 1, lote: "x".repeat(65) }),
      esValidacion(),
    );
    assert.equal(bd.prepare("SELECT COUNT(*) AS total FROM movimiento").get().total, 0);
  } finally {
    cerrar();
  }
});

test("el ajuste tambien guarda el documento que lo respalda", () => {
  const { bd, cerrar } = preparar();
  try {
    registrarAjuste(bd, {
      productoId: 1,
      ubicacionId: 1,
      cantidad: 2,
      sentido: "aumento",
      documento: "ACTA-55",
    });
    const filas = buscarPorDocumento(bd, "ACTA-55");
    assert.equal(filas.length, 1);
    assert.equal(filas[0].cantidad, 2);
  } finally {
    cerrar();
  }
});
