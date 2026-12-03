# API de inventario multi-almacen

Control de existencias por almacen y ubicacion, movimientos con trazabilidad, valorizacion por costo promedio y alertas de reorden con punto de pedido.

![CI](https://github.com/Chencho2323/api-inventario-almacenes/actions/workflows/ci.yml/badge.svg)
![Licencia](https://img.shields.io/badge/licencia-MIT-03A8FA?style=flat-square)

**Stack:** Node.js 24 · SQLite · node --test

## Que resuelve

Este repositorio es parte del portafolio publico de
[InheritDevs](https://inheritdevs.com/): software empresarial que funciona en
produccion. El codigo esta aqui para que se pueda leer, ejecutar y auditar.

- Codigo completo, no un ejemplo recortado.
- Pruebas que corren en cada push (`npm test`, `phpunit` o `pytest`, segun el
  stack) y en cada pull request.
- Sin dependencias ocultas: lo que dice el README es lo que hace falta.

## Instalacion

```bash
git clone https://github.com/Chencho2323/api-inventario-almacenes.git
cd api-inventario-almacenes
```

Los comandos exactos de instalacion y ejecucion estan en la seccion siguiente.

## Uso

La aplicacion se ejecuta con Node.js 24 y no tiene dependencias externas.

```bash
node src/index.js --version   # imprime la version y termina
node src/index.js             # arranque normal
```

Por ahora el paquete expone los modulos de dominio que sostienen el inventario:
validacion y redondeo de cantidades y dinero, con los errores de negocio en un
solo lugar, el esquema de la base, los movimientos de existencias y el valor del
inventario por costo promedio ponderado. Las rutas HTTP llegan cuando exista
detras una regla de negocio probada.

## Movimientos

Cuatro operaciones mueven el kardex: entrada, salida, transferencia y ajuste.
Cada una escribe el movimiento y actualiza el stock en la misma transaccion, asi
que un error a mitad de camino no deja el inventario descuadrado.

```js
import { abrirBase } from "./src/base.js";
import {
  registrarEntrada,
  registrarSalida,
  registrarTransferencia,
  registrarAjuste,
  stockEn,
  totalDeProducto,
  buscarPorLote,
  buscarPorDocumento,
} from "./src/movimientos.js";

const { bd } = abrirBase();

registrarEntrada(bd, {
  productoId: 1,
  ubicacionId: 1,
  cantidad: 10,
  lote: "L-1",
  documento: "FAC-9",
});
registrarSalida(bd, { productoId: 1, ubicacionId: 1, cantidad: 3 });
registrarTransferencia(bd, {
  productoId: 1,
  ubicacionOrigenId: 1,
  ubicacionDestinoId: 2,
  cantidad: 4,
});
registrarAjuste(bd, {
  productoId: 1,
  ubicacionId: 2,
  cantidad: 0.5,
  sentido: "disminucion",
});

stockEn(bd, 1, 1);            // 3
stockEn(bd, 1, 2);            // 3.5
totalDeProducto(bd, 1);       // 6.5

buscarPorLote(bd, "L-1");         // movimientos del lote
buscarPorDocumento(bd, "FAC-9");  // movimientos de la factura
```

La cantidad siempre es positiva: el signo lo pone el tipo de movimiento. Un
tipo desconocido, una cantidad en cero, un producto o una ubicacion que no
existen, una transferencia al mismo lugar o una salida sin saldo suficiente se
rechazan con `ErrorDeValidacion`, `ErrorNoEncontrado` o `ErrorDeNegocio`, y la
base queda como estaba.

## Traza

Cada movimiento puede llevar dos datos de traza: el lote y el numero de
documento (factura, remesa o acta). Son opcionales, se guardan cortos y se
limpian de espacios antes de guardar; mas de 64 caracteres se rechaza.

```js
buscarPorLote(bd, "L-1");        // movimientos del lote, de cualquier ubicacion
buscarPorDocumento(bd, "FAC-9"); // movimientos de la factura
```

Las dos consultas devuelven el producto (sku y nombre) pegado al movimiento y
ordenan por id. Una busqueda vacia se rechaza con `ErrorDeValidacion`; una que
no existe devuelve la lista vacia.

## Valor

El inventario se valora por costo promedio ponderado. El promedio se lleva por
producto, no por almacen: la mercancia que entra a cualquiera de sus lugares,
entra al mismo promedio. Solo las entradas con costo lo mueven; una salida, una
transferencia o un ajuste que baja existencias dejan el costo como estaba.

```js
import {
  registrarEntradaConValor,
  promedioDeProducto,
  valorDeProducto,
  valorDeAlmacen,
  valorInventario,
} from "./src/valor.js";

registrarEntradaConValor(bd, {
  productoId: 1,
  "ubicacionId": 1,
  cantidad: 10,
  precioUnit: 5,
}); // pmp 5, valor 50

registrarEntradaConValor(bd, {
  productoId: 1,
  "ubicacionId": 1,
  cantidad: 30,
  precioUnit: 9,
}); // pmp 8

valorDeProducto(bd, 1);     // { cantidad: 40, pmp: 8, valor: 320 }
valorDeAlmacen(bd, 1);      // { almacenId: 1, total: 320 }
valorInventario(bd);        // { partes: [...], total: 320 }
```

El promedio queda en cuatro decimales y el valor en dos. Un costo
negativo o vacio se rechaza con `ErrorDeValidacion` y no deja movimiento ni
promedio. El total del inventario incluye ademas los productos sin existencias,
en cero.

## Base de datos

SQLite con el modulo `node:sqlite` que trae Node 24, sin dependencias externas.
La base se crea sola en `datos/inventario.db` al abrirla:

```js
import { abrirBase } from "./src/base.js";

const { bd, version, cerrar } = abrirBase(); // o abrirBase(":memory:")
```

Tablas: `almacen`, `ubicacion`, `producto`, `movimientos` y `stock`. La tabla `movimientos` lleva ademas `lote` y `documento`, con su indice cada uno. El stock se
lleva por producto y ubicacion, y la base no acepta existencias negativas. Las
migraciones viven en `src/esquema.js`, se aplican en orden dentro de una
transaccion y quedan registradas en `esquema_version`, asi que abrir una base ya
migrada no vuelve a correr nada. Para verificar el estado del esquema:

```js
import { estadoEsquema } from "./src/base.js";
```

Los archivos `*.db` quedan fuera del repositorio.

## Pruebas

```bash
npm test          # node --test (reporter TAP)
./verificar.sh    # el mismo gate que corre el CI
```

## Estructura

```
src/        codigo de la aplicacion
test/       pruebas automaticas
docs/       documentacion de uso
```

## Licencia

MIT. Ver `LICENSE`.
