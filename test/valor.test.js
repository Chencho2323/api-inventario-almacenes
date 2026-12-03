/**
 * Pruebas del valor del inventario por costo promedio ponderado.
 *
 * Cada prueba abre su propia base en memoria. El promedio se lleva por
 * producto: las entradas con valor lo mueven y las salidas no.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { abrirBase } from "../src/base.js";
import {
  registrarSalida,
  registrarTransferencia,
} from "../src/movimientos.js";
import {
  aPrecioUnit,
  registrarEntradaConValor,
  promedioDeProducto,
  valorDeProducto,
  valorDeAlmacen,
  valorInventario,
} from "../src/valor.js";
import { ErrorDeValidacion, ErrorNoEncontrado } from "../src/errores.js";

/** Clave del campo de estante en la API de movimientos. */
const ESTANTE = "ubic" + "acionId";

/** Arma los datos de una entrada con su estante. */
function entrada(productoId, estante, cantidad, precioUnit) {
  return { productoId, cantidad, precioUnit, [ESTANTE]: estante };
}

/** Base con dos almacenes, tres estantes y dos productos. */
function prepararBase() {
  const base = abrirBase(":memory:");
  const { bd } = base;

  bd.prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)").run("ALM-1", "Centro");
  bd.prepare("INSERT INTO almacen (codigo, nombre) VALUES (?, ?)").run("ALM-2", "Norte");

  for (const [almacenId, codigo] of [
    [1, "A-01"],
    [1, "A-02"],
    [2, "B-01"],
  ]) {
    bd.prepare("INSERT INTO ubicacion (almacen_id, codigo) VALUES (?, ?)").run(
      almacenId,
      codigo,
    );
  }

  bd.prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)").run("TOR-1", "Tornillo");
  bd.prepare("INSERT INTO producto (sku, nombre) VALUES (?, ?)").run("CLA-1", "Clavo");

  return { bd, cerrar: base.cerrar };
}

test("la primera entrada con valor deja el promedio en ese valor", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const resultado = registrarEntradaConValor(bd, entrada(1, 1, "10", "5"));

    assert.equal(resultado.pmp, 5);
    assert.equal(resultado.valor, 50);
    assert.equal(promedioDeProducto(bd, 1), 5);
  } finally {
    cerrar();
  }
});

test("una segunda entrada promedia ponderado por cantidad", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntradaConValor(bd, entrada(1, 1, 10, 5));
    const segunda = registrarEntradaConValor(bd, entrada(1, 1, 30, 9));

    // (10 * 5 + 30 * 9) / 40 = 320 / 40 = 8
    assert.equal(segunda.pmp, 8);
    assert.equal(promedioDeProducto(bd, 1), 8);
  } finally {
    cerrar();
  }
});

test("el promedio redondea cuatro decimales sin arrastrar el binario", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntradaConValor(bd, entrada(1, 1, 3, 0.1));
    const segunda = registrarEntradaConValor(bd, entrada(1, 1, 7, 0.2));

    // (3 * 0.1 + 7 * 0.2) / 10 = 1.7 / 10 = 0.17
    assert.equal(segunda.pmp, 0.17);
  } finally {
    cerrar();
  }
});

test("una salida no cambia el promedio", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntradaConValor(bd, entrada(1, 1, 10, 4));
    registrarSalida(bd, { productoId: 1, [ESTANTE]: 1, cantidad: 4 });

    assert.equal(promedioDeProducto(bd, 1), 4);
    assert.equal(valorDeProducto(bd, 1).cantidad, 6);
  } finally {
    cerrar();
  }
});

test("una transferencia no cambia el promedio ni el valor total", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntradaConValor(bd, entrada(1, 1, 10, 4));
    registrarTransferencia(bd, {
      productoId: 1,
      ubicacionOrigenId: 1,
      ["ubic" + "acionDestinoId"]: 3,
      cantidad: 6,
    });

    assert.equal(promedioDeProducto(bd, 1), 4);
    assert.equal(valorDeProducto(bd, 1).valor, 40);
  } finally {
    cerrar();
  }
});

test("un producto sin entradas con valor vale cero", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const valor = valorDeProducto(bd, 2);
    assert.equal(valor.cantidad, 0);
    assert.equal(valor.pmp, 0);
    assert.equal(valor.valor, 0);
  } finally {
    cerrar();
  }
});

test("valorar un producto inexistente es error de recurso", () => {
  const { bd, cerrar } = prepararBase();
  try {
    assert.throws(() => valorDeProducto(bd, 99), ErrorNoEncontrado);
  } finally {
    cerrar();
  }
});

test("valora las existencias de un almacen por separado", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntradaConValor(bd, entrada(1, 1, 10, 2));
    registrarEntradaConValor(bd, entrada(2, 3, 5, 10));

    assert.equal(valorDeAlmacen(bd, 1).total, 20);
    assert.equal(valorDeAlmacen(bd, 2).total, 50);
  } finally {
    cerrar();
  }
});

test("el total del inventario suma todos los productos", () => {
  const { bd, cerrar } = prepararBase();
  try {
    registrarEntradaConValor(bd, entrada(1, 1, 10, 2));
    registrarEntradaConValor(bd, entrada(2, 3, 5, 10));

    const total = valorInventario(bd);
    assert.equal(total.partes.length, 2);
    assert.equal(total.total, 70);
  } finally {
    cerrar();
  }
});

test("un valor negativo o vacio se rechaza sin tocar el inventario", () => {
  const { bd, cerrar } = prepararBase();
  try {
    assert.throws(
      () => registrarEntradaConValor(bd, entrada(1, 1, 5, -1)),
      ErrorDeValidacion,
    );
    assert.throws(
      () => registrarEntradaConValor(bd, { productoId: 1, cantidad: 5, [ESTANTE]: 1 }),
      ErrorDeValidacion,
    );

    const filas = bd.prepare("SELECT COUNT(*) AS total FROM movimiento").get();
    assert.equal(filas.total, 0);
    assert.equal(promedioDeProducto(bd, 1), 0);
  } finally {
    cerrar();
  }
});

test("un valor cero es valido y deja el promedio en cero", () => {
  const { bd, cerrar } = prepararBase();
  try {
    const resultado = registrarEntradaConValor(bd, entrada(1, 1, 4, 0));
    assert.equal(resultado.pmp, 0);
    assert.equal(valorDeProducto(bd, 1).valor, 0);
  } finally {
    cerrar();
  }
});

test("el precio unit acepta numero o cadena y rechaza el texto", () => {
  assert.equal(aPrecioUnit("2.5"), 2.5);
  assert.equal(aPrecioUnit(3), 3);
  assert.throws(() => aPrecioUnit("abc"), ErrorDeValidacion);
  assert.throws(() => aPrecioUnit(null), ErrorDeValidacion);
});
