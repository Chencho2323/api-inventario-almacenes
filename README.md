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
solo lugar, y el esquema de la base. Las rutas HTTP llegan cuando exista detras
una regla de negocio probada.

## Base de datos

SQLite con el modulo `node:sqlite` que trae Node 24, sin dependencias externas.
La base se crea sola en `datos/inventario.db` al abrirla:

```js
import { abrirBase } from "./src/base.js";

const { bd, version, cerrar } = abrirBase(); // o abrirBase(":memory:")
```

Tablas: `almacen`, `ubicacion`, `producto`, `movimiento` y `stock`. El stock se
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
