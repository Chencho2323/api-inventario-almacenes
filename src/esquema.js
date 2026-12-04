/**
 * Esquema de la base de datos del inventario.
 *
 * Las migraciones se aplican en orden y cada una queda registrada en
 * `esquema_version`, para que abrir una base ya migrada no vuelva a correr
 * nada. Cuando una tarea posterior necesite columnas nuevas, agrega una
 * migracion al final de esta lista; nunca se edita una ya publicada.
 *
 * Reglas de modelado:
 * - El stock vive por producto y ubicacion, no por almacen: el almacen es la
 *   agrupacion fisica y la ubicacion es el estante donde se cuenta.
 * - Una cantidad de stock nunca es negativa. La base lo impone con un CHECK,
 *   no solo la aplicacion.
 * - Un movimiento guarda una sola cantidad positiva; el signo lo pone el tipo.
 */

/**
 * Segunda migracion: lote y documento en cada movimiento, para poder
 * rastrear de donde salio una unidad y con que documento entro o salio.
 */
const MIGRACION_2 = `
ALTER TABLE movimiento ADD COLUMN lote TEXT;
ALTER TABLE movimiento ADD COLUMN documento TEXT;

CREATE INDEX idx_movimiento_lote ON movimiento (lote);
CREATE INDEX idx_movimiento_documento ON movimiento (documento);
`;

/**
 * Tercera migracion: el costo unitario de cada entrada y el promedio por
 * producto. El promedio se lleva en su propia tabla y no se recalcula sumando los
 * movimientos: asi una salida de hace un ano no cambia el promedio de hoy.
 */
const MIGRACION_3 = `
ALTER TABLE movimiento ADD COLUMN vr_unit REAL;

CREATE TABLE valor_producto (
  producto_id INTEGER PRIMARY KEY REFERENCES producto(id) ON DELETE RESTRICT,
  cant        REAL NOT NULL DEFAULT 0 CHECK (cant >= 0),
  pmp         REAL NOT NULL DEFAULT 0 CHECK (pmp >= 0),
  al_dia      TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

/** Primera migracion: las cinco tablas del inventario. */
const MIGRACION_1 = `
CREATE TABLE almacen (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  codigo     TEXT    NOT NULL UNIQUE,
  nombre     TEXT    NOT NULL,
  activo     INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  creado_en  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE ubicacion (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  almacen_id  INTEGER NOT NULL REFERENCES almacen(id) ON DELETE RESTRICT,
  codigo      TEXT    NOT NULL,
  nombre      TEXT,
  activo      INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  creado_en   TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (almacen_id, codigo)
);

CREATE TABLE producto (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  sku           TEXT    NOT NULL UNIQUE,
  nombre        TEXT    NOT NULL,
  unidad_medida TEXT    NOT NULL DEFAULT 'UNIDAD',
  activo        INTEGER NOT NULL DEFAULT 1 CHECK (activo IN (0, 1)),
  creado_en     TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE movimiento (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo                TEXT    NOT NULL
                              CHECK (tipo IN ('entrada', 'salida', 'transferencia', 'ajuste')),
  producto_id         INTEGER NOT NULL REFERENCES producto(id) ON DELETE RESTRICT,
  ubicacion_origen_id INTEGER REFERENCES ubicacion(id) ON DELETE RESTRICT,
  ubicacion_destino_id INTEGER REFERENCES ubicacion(id) ON DELETE RESTRICT,
  cantidad            REAL    NOT NULL CHECK (cantidad > 0),
  creado_en           TEXT    NOT NULL DEFAULT (datetime('now')),

  -- La ubicacion que corresponde a cada tipo de movimiento. Una entrada llega
  -- a un destino, una salida sale de un origen y una transferencia necesita
  -- las dos. El ajuste puede ir en cualquiera de las dos direcciones.
  CHECK (
    (tipo = 'entrada'       AND ubicacion_destino_id IS NOT NULL AND ubicacion_origen_id IS NULL) OR
    (tipo = 'salida'        AND ubicacion_origen_id  IS NOT NULL AND ubicacion_destino_id IS NULL) OR
    (tipo = 'transferencia' AND ubicacion_origen_id  IS NOT NULL AND ubicacion_destino_id IS NOT NULL
                            AND ubicacion_origen_id <> ubicacion_destino_id) OR
    (tipo = 'ajuste'        AND (ubicacion_origen_id IS NOT NULL OR ubicacion_destino_id IS NOT NULL))
  )
);

CREATE TABLE stock (
  producto_id  INTEGER NOT NULL REFERENCES producto(id) ON DELETE RESTRICT,
  ubicacion_id INTEGER NOT NULL REFERENCES ubicacion(id) ON DELETE RESTRICT,
  cantidad     REAL    NOT NULL DEFAULT 0 CHECK (cantidad >= 0),
  actualizado_en TEXT  NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (producto_id, ubicacion_id)
);

CREATE INDEX idx_ubicacion_almacen   ON ubicacion (almacen_id);
CREATE INDEX idx_movimiento_producto ON movimiento (producto_id, creado_en);
CREATE INDEX idx_movimiento_origen   ON movimiento (ubicacion_origen_id);
CREATE INDEX idx_movimiento_destino  ON movimiento (ubicacion_destino_id);
CREATE INDEX idx_stock_ubicacion     ON stock (ubicacion_id);
`;

/**
 * Cuarta migracion: el punto de pedido por producto y almacen.
 *
 * Un producto sin almacen en la fila lleva el punto general, el que aplica a
 * cualquier bodega que no tenga uno propio. La columna `almacen_clave` existe
 * solo para que el indice unico trate el nulo como un valor mas: sin ella,
 * SQLite dejaria meter dos puntos generales para el mismo producto.
 */
const MIGRACION_4 = `
CREATE TABLE punto_pedido (
  producto_id      INTEGER NOT NULL REFERENCES producto(id) ON DELETE RESTRICT,
  almacen_id       INTEGER REFERENCES almacen(id) ON DELETE RESTRICT,
  almacen_clave    INTEGER GENERATED ALWAYS AS (COALESCE(almacen_id, 0)) VIRTUAL,
  punto            REAL    NOT NULL DEFAULT 0 CHECK (punto >= 0),
  cantidad_reorden REAL    CHECK (cantidad_reorden IS NULL OR cantidad_reorden >= 0),
  al_dia           TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (producto_id, almacen_clave)
);

CREATE INDEX idx_punto_pedido_producto ON punto_pedido (producto_id);
`;

/**
 * Lista de migraciones, en orden y con version consecutiva.
 * @type {{version: number, nombre: string, sql: string}[]}
 */
export const MIGRACIONES = [
  { version: 1, nombre: "tablas_base", sql: MIGRACION_1 },
  { version: 2, nombre: "traza", sql: MIGRACION_2 },
  { version: 3, nombre: "valorizacion", sql: MIGRACION_3 },
  { version: 4, nombre: "punto_pedido", sql: MIGRACION_4 },
];

/** Version del esquema que espera esta copia del codigo. */
export const VERSION_ESQUEMA = MIGRACIONES[MIGRACIONES.length - 1].version;

/** Tablas que debe tener una base al dia, en orden alfabetico. */
export const TABLAS = [
  "almacen",
  "movimiento",
  "producto",
  "punto_pedido",
  "stock",
  "ubicacion",
  "valor_producto",
];
