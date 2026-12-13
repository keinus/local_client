const Sqlite = require('better-sqlite3');

// Names are generated from the generation number and the embedding fingerprint.
// SQL predicates come exclusively from the search store's filter compiler.
function identifier(value: string) {
  if (!/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(value)) throw new Error('invalid_search_identifier');
  return value;
}

function storedValue(column, value) {
  if (column === 'vector') return Buffer.from(Float32Array.from(value).buffer);
  if (column === 'tags') return JSON.stringify(value || []);
  if (typeof value === 'boolean') return Number(value);
  return value ?? null;
}

function unpack(row) {
  if (row.tags != null) row.tags = JSON.parse(row.tags);
  if (row.deleted != null) row.deleted = Boolean(row.deleted);
  if (row.vector) {
    const bytes = row.vector;
    row.vector = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }
  return row;
}

function ftsName(table, field) {
  return identifier(table + '_fts_' + field);
}

function createFts(db, table, field) {
  const name = ftsName(table, field);
  const tokenizer = field === 'identifier_text' ? 'trigram' : 'unicode61';
  db.exec(`
    CREATE VIRTUAL TABLE ${name} USING fts5(${field}, content='${table}', tokenize='${tokenizer}');
    CREATE TRIGGER ${name}_insert AFTER INSERT ON ${table} BEGIN
      INSERT INTO ${name}(rowid,${field}) VALUES (new.rowid,new.${field});
    END;
    CREATE TRIGGER ${name}_delete AFTER DELETE ON ${table} BEGIN
      INSERT INTO ${name}(${name},rowid,${field}) VALUES ('delete',old.rowid,old.${field});
    END;
    INSERT INTO ${name}(${name}) VALUES ('rebuild');
  `);
}

function ftsTerms(text, trigram) {
  const pattern = trigram ? /[\p{L}\p{N}_.:+#-]{3,}/gu : /[\p{L}\p{N}]+/gu;
  const words: string[] = String(text).normalize('NFKC').toLowerCase().match(pattern) || [];
  const terms = [...new Set(words)].filter(word => !trigram || [...word].length >= 3);
  if (trigram) {
    const compact = String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if ([...compact].length >= 3 && !terms.includes(compact)) terms.push(compact);
  }
  return terms.slice(0, 32).map(word => '"' + word + '"').join(' OR ');
}

class SearchTable {
  private db;
  private columns: string[];
  private vectors = null;
  name: string;
  constructor(db, table) {
    this.db = db;
    this.name = identifier(table);
    this.columns = db.pragma('table_info(' + this.name + ')').map(row => identifier(row.name));
    if (!this.columns.length) throw new Error('wiki_search_table_missing:' + table);
  }

  async add(rows) {
    if (!rows.length) return;
    const columns = this.columns;
    const upsert = columns.includes('edge_id') || columns.includes('manifest_id') || columns.includes('current_revision') || columns.includes('cache_key');
    const insert = this.db.prepare(`INSERT ${upsert ? 'OR REPLACE' : ''} INTO ${this.name}
      (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
    this.db.transaction(() => {
      for (const row of rows) insert.run(columns.map(key => storedValue(key, row[key])));
    })();
    this.vectors = null;
  }

  async delete(predicate) {
    this.db.prepare('DELETE FROM ' + this.name + ' WHERE ' + predicate).run();
    this.vectors = null;
  }

  async countRows() {
    return this.db.prepare('SELECT count(*) FROM ' + this.name).pluck().get();
  }

  async listIndices() {
    const db = this.db;
    const indices = db.pragma('index_list(' + this.name + ')').map(row => ({
      name: row.name, columns: db.pragma('index_info(' + identifier(row.name) + ')').map(c => c.name)
    }));
    for (const field of ['search_text', 'identifier_text']) {
      const name = ftsName(this.name, field);
      if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(name)) {
        indices.push({ name, columns: [field] });
      }
    }
    return indices;
  }

  async ensureIndexes(columns: string[]) {
    const present = new Set((await this.listIndices()).flatMap(index => index.columns));
    const db = this.db;
    db.transaction(() => {
      for (const field of columns) {
        identifier(field);
        if (present.has(field)) continue;
        if (field === 'search_text' || field === 'identifier_text') createFts(db, this.name, field);
        else db.exec(`CREATE INDEX IF NOT EXISTS ${this.name}_by_${field} ON ${this.name}(${field})`);
      }
    })();
  }

  async dropIndex(name) {
    identifier(name);
    if (name.startsWith(this.name + '_fts_')) {
      this.db.exec(`DROP TRIGGER ${name}_insert; DROP TRIGGER ${name}_delete; DROP TABLE ${name}`);
    } else this.db.exec('DROP INDEX ' + name);
  }

  query() {
    return this.read();
  }

  search(value, field = '') {
    return this.read(value, field);
  }

  private read(value = null, field = '') {
    let filter = '1';
    let max = -1;
    let columns = this.columns;
    const api = {
      where(predicate) { filter = predicate || '1'; return api; },
      limit(n) { max = Math.max(0, Math.floor(n)); return api; },
      select(names) { columns = names.filter(c => c !== '_score' && c !== '_distance').map(identifier); return api; },
      toArray: async () => {
        if (value != null && !field) return this.db.transaction(() => this.nearest(value, columns, filter, max))();
        const selection = columns.map(c => 'd.' + c).join(',');
        if (!field) {
          return this.db.prepare(`SELECT ${selection} FROM ${this.name} d WHERE ${filter} LIMIT ?`).all(max).map(unpack);
        }
        const fts = ftsName(this.name, field);
        const terms = ftsTerms(value, field === 'identifier_text');
        if (!terms) return [];
        return this.db.prepare(`SELECT ${selection}, -rank AS _score FROM ${fts}
          CROSS JOIN ${this.name} d ON d.rowid=${fts}.rowid
          WHERE ${fts} MATCH ? AND (${filter}) ORDER BY rank LIMIT ?`).all(terms, max).map(unpack);
      }
    };
    return api;
  }

  // Keep one contiguous matrix for the usual scope. Special filters (graph
  // neighbors, exclusions, tags) must never evict it or bypass their predicate.
  private nearest(vector, columns: string[], filter: string, limit: number) {
    const db = this.db;
    const dim = vector.length;
    const version = db.pragma('data_version', { simple: true });
    const common = !/\b(doc_id|tags|doc_type)\b/.test(filter);
    let block = this.vectors;
    const query = Float32Array.from(vector);
    const magnitude = Math.sqrt(query.reduce((n, x) => n + x * x, 0));
    if (limit <= 0 || !magnitude || !Number.isFinite(magnitude)) return [];
    if (!common || block?.version !== version || block?.filter !== filter || block?.dim !== dim) {
      const from = ' FROM ' + this.name + ' WHERE ' + filter;
      const n = db.prepare('SELECT count(*)' + from).pluck().get();
      const values = new Float32Array(n * dim);
      const ids = [];
      const norms = new Float32Array(n);
      for (const row of db.prepare('SELECT rowid,vector' + from).iterate()) {
        if (row.vector.length !== dim * 4) continue;
        const i = ids.length;
        ids.push(row.rowid);
        new Uint8Array(values.buffer, i * dim * 4, dim * 4).set(row.vector);
        let squared = 0;
        for (let j = i * dim; j < (i + 1) * dim; ++j) squared += values[j] * values[j];
        norms[i] = Math.sqrt(squared);
      }
      block = { version, filter, dim, values, ids, norms };
      if (common) this.vectors = block;
    }
    const { ids, values, norms } = block;
    const top = [];
    for (let i = 0; i < ids.length; ++i) {
      if (!norms[i]) continue;
      let dot = 0;
      for (let j = 0, offset = i * dim; j < dim; ++j) dot += values[offset + j] * query[j];
      const distance = Math.max(0, 1 - dot / (norms[i] * magnitude));
      if (top.length >= limit && distance >= top[limit - 1].distance) continue;
      let index = top.length;
      while (index && top[index - 1].distance > distance) --index;
      top.splice(index, 0, { id: ids[i], distance });
      if (top.length > limit) top.pop();
    }
    const get = db.prepare('SELECT ' + columns.join(',') + ' FROM ' + this.name + ' WHERE rowid=?');
    return top.map(({ id, distance }) => ({ ...unpack(get.get(id)), _distance: distance }));
  }

  close() { this.vectors = null; }
}

function openSearchSqlite(file: string) {
  const db = new Sqlite(file, { timeout: 5000 });
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -8192');
  return {
    async tableNames() {
      return db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND instr(name,'_fts_')=0").pluck().all();
    },
    async openTable(name) { return new SearchTable(db, name); },
    async createTable(name, rows) {
      identifier(name);
      const sample = rows[0];
      const primary = 'chunk_id' in sample ? null : ['manifest_id', 'cache_key', 'edge_id', 'doc_id'].find(key => key in sample);
      const columns = Object.keys(sample).map(key => {
        const value = sample[key];
        const type = key === 'vector' ? 'BLOB' : typeof value === 'boolean' ? 'INTEGER'
          : typeof value === 'number' ? (key === 'edge_score' ? 'REAL' : 'INTEGER') : 'TEXT';
        return identifier(key) + ' ' + type + (key === primary ? ' PRIMARY KEY' : '');
      });
      db.exec(`CREATE TABLE IF NOT EXISTS ${name} (${columns.join(',')})`);
      const table = new SearchTable(db, name);
      await table.add(rows.filter(row => row[primary || 'chunk_id'] !== '__seed__'));
      return table;
    },
    async dropTable(name) {
      identifier(name);
      db.transaction(() => {
        for (const field of ['search_text', 'identifier_text']) db.exec('DROP TABLE IF EXISTS ' + ftsName(name, field));
        db.exec('DROP TABLE IF EXISTS ' + name);
      })();
    },
    close() { db.close(); }
  };
}

module.exports = { openSearchSqlite };
