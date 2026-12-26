// Test only: the in-memory Postgres behind PGlite serves one connection at a time.
const pg = require('pg');
const Pool = pg.Pool;
pg.Pool = class extends Pool {
  constructor(options) { super({ ...options, max: 1 }); }
};
