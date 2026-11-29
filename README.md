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
solo lugar. Las rutas HTTP llegan cuando exista detras una regla de negocio
probada.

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
