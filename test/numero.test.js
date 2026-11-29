import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  aCantidad,
  aCantidadPositiva,
  aDinero,
  redondear,
  DECIMALES_CANTIDAD,
  DECIMALES_DINERO,
} from "../src/numero.js";
import { ErrorDeValidacion } from "../src/errores.js";

describe("redondear", () => {
  it("no arrastra el error binario del punto flotante", () => {
    assert.equal(redondear(0.1 + 0.2, 2), 0.3);
  });

  it("respeta los decimales que se le piden", () => {
    assert.equal(redondear(2.3455, 3), 2.346);
    assert.equal(redondear(2.3455, 2), 2.35);
  });

  it("redondea hacia arriba en la mitad exacta", () => {
    assert.equal(redondear(1.005, 2), 1.01);
  });

  it("rechaza valores que no son numeros finitos", () => {
    assert.throws(() => redondear(Number.NaN, 2), ErrorDeValidacion);
    assert.throws(() => redondear(Number.POSITIVE_INFINITY, 2), ErrorDeValidacion);
  });
});

describe("aCantidad", () => {
  it("usa tres decimales por defecto", () => {
    assert.equal(DECIMALES_CANTIDAD, 3);
    assert.equal(aCantidad("1.23456"), 1.235);
  });

  it("acepta cadenas numericas como las que llegan por HTTP", () => {
    assert.equal(aCantidad(" 12.5 "), 12.5);
  });

  it("falla con un mensaje que nombra el campo", () => {
    assert.throws(
      () => aCantidad(undefined, "existencia"),
      (error) => {
        assert.ok(error instanceof ErrorDeValidacion);
        assert.equal(error.campo, "existencia");
        assert.match(error.message, /Falta el campo existencia/);
        return true;
      },
    );
  });

  it("falla cuando el texto no es un numero", () => {
    assert.throws(
      () => aCantidad("doce", "cantidad"),
      /El campo cantidad debe ser un numero/,
    );
  });
});

describe("aDinero", () => {
  it("usa dos decimales", () => {
    assert.equal(DECIMALES_DINERO, 2);
    assert.equal(aDinero(1500.999), 1501);
  });
});

describe("aCantidadPositiva", () => {
  it("acepta una cantidad mayor que cero", () => {
    assert.equal(aCantidadPositiva("3.5"), 3.5);
  });

  it("rechaza cero y negativos: el signo lo pone el tipo de movimiento", () => {
    assert.throws(() => aCantidadPositiva(0), /debe ser mayor que cero/);
    assert.throws(() => aCantidadPositiva(-4), /debe ser mayor que cero/);
  });
});
