// SQLite (D1) SQL → MySQL / MariaDB SQL, for running Order Hub on a MySQL database (Hostinger).
//
// The app's SQL is written for SQLite (D1). Rather than keeping a second copy of every query, the
// MySQL adapter rewrites each statement on the fly. Only the constructs the app actually uses are
// handled, and tests/mysql.test.ts runs the app on both databases and compares the answers.
//
// Statements (translateQuery):
//   ON CONFLICT (…) DO UPDATE SET x = excluded.x   → ON DUPLICATE KEY UPDATE x = VALUES(x)
//   ON CONFLICT … DO NOTHING / INSERT OR IGNORE     → INSERT IGNORE
//   json_group_array(x)                             → COALESCE(JSON_ARRAYAGG(x), JSON_ARRAY())
//   GROUP_CONCAT(x, 'sep')                          → GROUP_CONCAT(x SEPARATOR 'sep')
//   a IS ? / a IS NOT 'x'                           → (a <=> ?) / NOT (a <=> 'x')
//   (a, b) IN (VALUES (…), (…))                     → (a, b) IN ((…), (…))
//   a LIKE b, COLLATE NOCASE                        → case-insensitive collation (SQLite LIKE ignores ASCII case)
//   LIMIT ? / OFFSET ?                              → the integer written in (MySQL prepared statements reject them)
//   SELECT … WHERE without FROM                     → SELECT … FROM DUAL WHERE
//   reserved words used as column names (key, option) → `key`, `option`
// The session sql_mode adds PIPES_AS_CONCAT (|| joins strings) and NO_BACKSLASH_ESCAPES ('\' is a plain character).
//
// Schema (translateMigration): types, AUTOINCREMENT, inline REFERENCES → FOREIGN KEY, strftime defaults,
// partial indexes, GLOB checks. TEXT columns used in a key become VARCHAR (MySQL cannot index TEXT);
// other TEXT columns become MEDIUMTEXT. Triggers are skipped: the app does their work itself (see
// ensureChannelIdentity in src/worker/integrations/identity.ts).

/** Identifiers in our schema that MySQL or MariaDB reserve. tests/mysql.test.ts checks the schema against MYSQL_RESERVED. */
export const QUOTED_IDENTIFIERS = ['key', 'option'] as const;

/** MySQL 8.4 + MariaDB 11 reserved words (lower case). */
export const MYSQL_RESERVED = new Set(
  `accessible add all alter analyze and as asc asensitive before between bigint binary blob both by call cascade case change char
character check collate column condition constraint continue convert create cross cube cume_dist current_date current_time
current_timestamp current_user cursor database databases day_hour day_microsecond day_minute day_second dec decimal declare default
delayed delete dense_rank desc describe deterministic distinct distinctrow div double drop dual each else elseif empty enclosed escaped
except exists exit explain false fetch first_value float float4 float8 for force foreign from fulltext function generated get grant group
grouping groups having high_priority hour_microsecond hour_minute hour_second if ignore in index infile inner inout insensitive insert int
int1 int2 int3 int4 int8 integer intersect interval into io_after_gtids io_before_gtids is iterate join json_table key keys kill lag
last_value lateral lead leading leave left like limit linear lines load localtime localtimestamp lock long longblob longtext loop
low_priority master_bind master_ssl_verify_server_cert match maxvalue mediumblob mediumint mediumtext middleint minute_microsecond
minute_second mod modifies natural not no_write_to_binlog nth_value ntile null numeric of offset on optimize optimizer_costs option
optionally or order out outer outfile over page_checksum parse_vcol_expr partition percent_rank precision primary procedure purge range
rank read reads read_write real recursive ref_system_id references regexp release rename repeat replace require resignal restrict return
returning revoke right rlike row row_number rows schema schemas second_microsecond select sensitive separator set show signal slow smallint
spatial specific sql sql_big_result sql_calc_found_rows sqlexception sqlstate sqlwarning sql_small_result ssl starting stats_auto_recalc
stats_persistent stats_sample_pages stored straight_join system table terminated then tinyblob tinyint tinytext to trailing trigger true
undo union unique unlock unsigned update usage use using utc_date utc_time utc_timestamp values varbinary varchar varcharacter varying
virtual when where while window with write xor year_month zerofill`.split(/\s+/),
);

/** SQLite's strftime('%Y-%m-%dT%H:%M:%fZ','now') (UTC, milliseconds) in MySQL/MariaDB. */
export const MYSQL_NOW_ISO = "CONCAT(SUBSTRING(DATE_FORMAT(UTC_TIMESTAMP(3), '%Y-%m-%dT%H:%i:%s.%f'), 1, 23), 'Z')";

const CI = 'utf8mb4_general_ci';

// ───────────────────────── masking string literals and comments ─────────────────────────

interface Masked {
  text: string;
  literals: string[];
}

/** Replaces '…' literals with \u0001N\u0001 and drops comments, so rewrites never touch text inside strings. */
export function mask(sql: string): Masked {
  const literals: string[] = [];
  let out = '';
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      let j = i + 1;
      for (;;) {
        if (j >= sql.length) throw new Error('Unterminated string literal in SQL');
        if (sql[j] === "'") {
          if (sql[j + 1] === "'") j += 2;
          else break;
        } else j++;
      }
      literals.push(sql.slice(i, j + 1));
      out += `\u0001${literals.length - 1}\u0001`;
      i = j;
    } else if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 1;
      out += ' ';
    } else out += ch;
  }
  return { text: out, literals };
}

export function unmask(m: Masked, text = m.text): string {
  return text.replace(/\u0001(\d+)\u0001/g, (_, n: string) => m.literals[Number(n)]);
}

/** Index of the parenthesis that closes the one at `open`. */
function closeParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  throw new Error('Unbalanced parentheses in SQL');
}

/** Splits on commas that are not inside parentheses. */
export function splitTopLevel(text: string, sep = ','): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === sep && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Rewrites every call `name(args…)` (case-insensitive), innermost-safe because it rescans after each rewrite. */
function rewriteCalls(text: string, name: string, fn: (args: string[]) => string): string {
  const re = new RegExp(`\\b${name}\\s*\\(`, 'i');
  let from = 0;
  for (;;) {
    const m = re.exec(text.slice(from));
    if (!m) return text;
    const start = from + m.index;
    const open = start + m[0].length - 1;
    const close = closeParen(text, open);
    const replacement = fn(splitTopLevel(text.slice(open + 1, close)).map((a) => a.trim()));
    text = text.slice(0, start) + replacement + text.slice(close + 1);
    from = start + 1;
  }
}

/** `key` → `key` in backticks wherever it is used as a name (not in PRIMARY KEY, FOREIGN KEY, DUPLICATE KEY). */
function quoteIdentifiers(text: string): string {
  for (const word of QUOTED_IDENTIFIERS) {
    text = text.replace(new RegExp(`(\\b\\w+\\s+)?(\\.)?(?<![\\w\`])${word}(?![\\w\`])(?!\\s*\\()`, 'gi'), (all, before: string | undefined, dot: string | undefined) => {
      if (before && /^(primary|foreign|duplicate|unique)\s+$/i.test(before) && !dot) return all;
      return `${before ?? ''}${dot ?? ''}\`${word}\``;
    });
  }
  return text;
}

function convertGlob(text: string, m: Masked): string {
  // x GLOB 'pattern' → x REGEXP '^regex$' (only character classes, * and ? are used in our schema)
  return text.replace(/\bGLOB\s+\u0001(\d+)\u0001/gi, (_, n: string) => {
    const lit = m.literals[Number(n)];
    const pat = lit.slice(1, -1).replace(/''/g, "'");
    let re = '';
    for (let i = 0; i < pat.length; i++) {
      const c = pat[i];
      if (c === '[') {
        const end = pat.indexOf(']', i + 1);
        re += pat.slice(i, end + 1);
        i = end;
      } else if (c === '*') re += '.*';
      else if (c === '?') re += '.';
      else re += c.replace(/[.+^${}()|\\]/g, '\\$&');
    }
    m.literals.push(`'^${re.replace(/'/g, "''")}$'`);
    return `REGEXP \u0001${m.literals.length - 1}\u0001`;
  });
}

// ───────────────────────── statements ─────────────────────────

export interface Translated {
  sql: string;
  params: unknown[];
}

interface Entry {
  sql: string;
  masked: Masked;
  inline: { index: number; kind: 'LIMIT' | 'OFFSET' }[];
}
const cache = new Map<string, Entry>();

/** Translates one statement written for SQLite (with ? placeholders) into MySQL. */
export function translateQuery(sql: string, params: unknown[] = []): Translated {
  let entry = cache.get(sql);
  if (!entry) {
    entry = translateText(sql);
    if (cache.size > 2000) cache.clear();
    cache.set(sql, entry);
  }
  if (!entry.inline.length) return { sql: entry.sql, params };
  // Write LIMIT/OFFSET values into the SQL (validated integers only) and drop them from the parameters.
  // Placeholders are counted on the masked text, so a '?' inside a string literal is never one.
  const inlineAt = new Map(entry.inline.map((x) => [x.index, x.kind]));
  const kept: unknown[] = [];
  let n = 0;
  const out = entry.masked.text.replace(/\?/g, () => {
    const i = n++;
    const kind = inlineAt.get(i);
    if (!kind) {
      kept.push(params[i]);
      return '?';
    }
    const v = Number(params[i]);
    if (!Number.isSafeInteger(v) || v < 0) throw new Error(`${kind} must be a non-negative integer`);
    return String(v);
  });
  return { sql: unmask(entry.masked, out), params: kept };
}

function translateText(sql: string): Entry {
  const m = mask(sql);
  let t = m.text;
  if (/\bRETURNING\b/i.test(t)) throw new Error('RETURNING is not supported on MySQL; use meta.last_row_id');

  t = quoteIdentifiers(t);
  t = convertGlob(t, m);
  t = t.replace(/\bINSERT\s+OR\s+IGNORE\b/gi, 'INSERT IGNORE').replace(/\bINSERT\s+OR\s+REPLACE\b/gi, 'REPLACE');
  if (/\bON\s+CONFLICT\b[^;]*?\bDO\s+NOTHING\b/i.test(t)) {
    t = t.replace(/\s*\bON\s+CONFLICT\b(\s*\([^)]*\))?\s*DO\s+NOTHING\b/i, '').replace(/^\s*INSERT\b/i, 'INSERT IGNORE');
  }
  t = t.replace(/\bON\s+CONFLICT\s*\([^)]*\)\s*DO\s+UPDATE\s+SET\b/gi, 'ON DUPLICATE KEY UPDATE');
  t = t.replace(/\bexcluded\.`?(\w+)`?/gi, (_, col: string) => `VALUES(\`${col}\`)`);
  t = rewriteCalls(t, 'json_group_array', (a) => `COALESCE(JSON_ARRAYAGG(${a.join(', ')}), JSON_ARRAY())`);
  t = rewriteCalls(t, 'group_concat', (a) => (a.length === 2 ? `GROUP_CONCAT(${a[0]} SEPARATOR ${a[1]})` : `GROUP_CONCAT(${a.join(', ')})`));
  t = t.replace(/\bCOLLATE\s+NOCASE\b/gi, `COLLATE ${CI}`);
  t = t.replace(/([\w.`]+|\))(\s+)(NOT\s+)?LIKE\b/gi, (_, lhs: string, sp: string, not: string | undefined) => `${lhs} COLLATE ${CI}${sp}${not ?? ''}LIKE`);
  // a IS b with a value (not NULL) is SQLite's null-safe equality; MySQL spells it <=>.
  t = t
    .replace(/([\w.`]+)\s+IS\s+NOT\s+(\?|\u0001\d+\u0001|-?\d+(?:\.\d+)?)/gi, 'NOT ($1 <=> $2)')
    .replace(/([\w.`]+)\s+IS\s+(\?|\u0001\d+\u0001|-?\d+(?:\.\d+)?)/gi, '($1 <=> $2)');
  // (a, b) IN (VALUES (…), (…)) → (a, b) IN ((…), (…)): row lists work on MySQL and MariaDB alike.
  t = t.replace(/\bIN\s*\(\s*VALUES\s+/gi, 'IN (');
  t = t.replace(/\bCAST\s*\(([^()]*?)\s+AS\s+INTEGER\s*\)/gi, 'CAST($1 AS SIGNED)').replace(/\bCAST\s*\(([^()]*?)\s+AS\s+TEXT\s*\)/gi, 'CAST($1 AS CHAR)');
  t = t.replace(/\bSELECT\b((?:(?!\bFROM\b|\bSELECT\b)[^()])*?)\bWHERE\b/gi, (all, list: string) => (/\bFROM\b/i.test(list) ? all : `SELECT${list}FROM DUAL WHERE`));
  t = t.replace(/\bstrftime\s*\(\s*\u0001(\d+)\u0001\s*,\s*\u0001(\d+)\u0001\s*\)/gi, (all, a: string, b: string) =>
    m.literals[Number(a)] === "'%Y-%m-%dT%H:%M:%fZ'" && m.literals[Number(b)] === "'now'" ? MYSQL_NOW_ISO : all,
  );

  // Placeholders that follow LIMIT / OFFSET are written in as integers.
  const inline: { index: number; kind: 'LIMIT' | 'OFFSET' }[] = [];
  let n = 0;
  const re = /\?|\b(LIMIT|OFFSET)\s+\?/gi;
  for (let x = re.exec(t); x; x = re.exec(t)) {
    if (x[1]) inline.push({ index: n, kind: x[1].toUpperCase() as 'LIMIT' | 'OFFSET' });
    n++;
  }
  return { sql: unmask(m, t), masked: { text: t, literals: m.literals }, inline };
}

// ───────────────────────── schema (migrations) ─────────────────────────

type KeyInfo = Map<string, Map<string, number>>; // table → column → widest key it is part of (number of text columns)

const ident = (s: string) => s.trim().replace(/^[`"[]|[`"\]]$/g, '');
const cols = (list: string) => splitTopLevel(list).map((c) => ident(c.trim().split(/\s+/)[0]));

/** Splits a migration into statements (string literals and BEGIN … END bodies respected). */
export function splitStatements(sql: string): string[] {
  const m = mask(sql);
  const out: string[] = [];
  let start = 0;
  let depth = 0; // BEGIN … END (trigger bodies) and CASE … END nesting
  const words = /\b(BEGIN|CASE|END)\b|;/gi;
  for (let x = words.exec(m.text); x; x = words.exec(m.text)) {
    const w = x[1]?.toUpperCase();
    if (w === 'BEGIN' || w === 'CASE') depth++;
    else if (x[1]?.toUpperCase() === 'END') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const stmt = m.text.slice(start, x.index).trim();
      if (stmt) out.push(unmask(m, stmt));
      start = x.index + 1;
    }
  }
  const rest = m.text.slice(start).trim();
  if (rest) out.push(unmask(m, rest));
  return out;
}

/** Finds every column that is part of a key, across all migrations, so it can be an indexable VARCHAR. */
export function collectKeys(migrations: string[]): KeyInfo {
  const keys: KeyInfo = new Map();
  const textCols = new Map<string, Set<string>>();
  const pending: { table: string; columns: string[] }[] = [];
  const add = (table: string, columns: string[]) => pending.push({ table: table.toLowerCase(), columns: columns.map((c) => c.toLowerCase()) });

  for (const migration of migrations) {
    for (const stmt of splitStatements(migration)) {
      const m = mask(stmt);
      const t = m.text.trim();
      let x = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w`"]+)\s*\(/i.exec(t);
      if (x) {
        const table = ident(x[1]).toLowerCase();
        const open = t.indexOf('(');
        const body = t.slice(open + 1, closeParen(t, open));
        for (const def of splitTopLevel(body).map((d) => d.trim())) {
          const tc = /^(PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY)\s*\(([^)]*)\)/i.exec(def);
          if (tc) {
            add(table, cols(tc[2]));
            const ref = /REFERENCES\s+([\w`"]+)\s*\(([^)]*)\)/i.exec(def);
            if (ref) add(ident(ref[1]), cols(ref[2]));
            continue;
          }
          if (/^(CHECK|CONSTRAINT)\b/i.test(def)) continue;
          const [name, type = ''] = def.split(/\s+/);
          if (/^TEXT$/i.test(type)) (textCols.get(table) ?? textCols.set(table, new Set()).get(table)!).add(ident(name).toLowerCase());
          noteColumnKeys(table, def, add);
        }
        continue;
      }
      x = /^ALTER\s+TABLE\s+([\w`"]+)\s+ADD\s+(?:COLUMN\s+)?(.*)$/is.exec(t);
      if (x) {
        const table = ident(x[1]).toLowerCase();
        const [name, type = ''] = x[2].trim().split(/\s+/);
        if (/^TEXT$/i.test(type)) (textCols.get(table) ?? textCols.set(table, new Set()).get(table)!).add(ident(name).toLowerCase());
        noteColumnKeys(table, x[2].trim(), add);
        continue;
      }
      x = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?[\w`"]+\s+ON\s+([\w`"]+)\s*\(([^)]*)\)/i.exec(t);
      if (x) add(ident(x[1]), cols(x[2]));
    }
  }
  for (const { table, columns } of pending) {
    const text = columns.filter((c) => textCols.get(table)?.has(c));
    for (const c of text) {
      const byCol = keys.get(table) ?? keys.set(table, new Map()).get(table)!;
      byCol.set(c, Math.max(byCol.get(c) ?? 0, text.length));
    }
  }
  return keys;
}

function noteColumnKeys(table: string, def: string, add: (table: string, columns: string[]) => void) {
  const name = ident(def.split(/\s+/)[0]);
  if (/\bPRIMARY\s+KEY\b|\bUNIQUE\b|\bREFERENCES\b/i.test(def)) add(table, [name]);
  const ref = /REFERENCES\s+([\w`"]+)\s*\(([^)]*)\)/i.exec(def);
  if (ref) add(ident(ref[1]), cols(ref[2]));
}

/** VARCHAR length for a key column: an index key holds at most 3072 bytes (4 bytes per utf8mb4 character). */
function varcharFor(widest: number): number {
  // 3000 of the 3072 bytes leaves room for integer columns and length prefixes in the same key.
  return widest <= 1 ? 500 : Math.floor(3000 / 4 / widest);
}

const TABLE_OPTIONS = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin';

/** Translates one column definition; returns the MySQL text and any FOREIGN KEY clause it needs. */
function translateColumn(table: string, def: string, keys: KeyInfo, m: Masked): { sql: string; fk?: string } {
  const parts = /^([\w`"]+)\s+(\w+)(.*)$/s.exec(def.trim());
  if (!parts) throw new Error(`Cannot translate column definition: ${unmask(m, def)}`);
  const name = ident(parts[1]);
  const type = parts[2].toUpperCase();
  let rest = parts[3];

  let fk: string | undefined;
  rest = rest.replace(/\s*\bREFERENCES\s+([\w`"]+)\s*\(([^)]*)\)((?:\s+ON\s+(?:DELETE|UPDATE)\s+(?:CASCADE|SET\s+NULL|RESTRICT|NO\s+ACTION))*)/i, (_, t2: string, c2: string, on: string) => {
    fk = `FOREIGN KEY (${name}) REFERENCES ${ident(t2)}(${cols(c2).join(', ')})${on}`;
    return '';
  });

  const keyed = keys.get(table.toLowerCase())?.get(name.toLowerCase());
  let mysqlType: string;
  if (type === 'INTEGER' || type === 'INT') mysqlType = 'BIGINT';
  else if (type === 'REAL' || type === 'FLOAT' || type === 'DOUBLE') mysqlType = 'DOUBLE';
  else if (type === 'BLOB') mysqlType = 'LONGBLOB';
  else if (type === 'TEXT') mysqlType = keyed ? `VARCHAR(${varcharFor(keyed)})` : 'MEDIUMTEXT';
  else throw new Error(`Unsupported column type ${type} in ${table}.${name}`);

  if (/\bPRIMARY\s+KEY\s+AUTOINCREMENT\b/i.test(rest)) rest = rest.replace(/\bPRIMARY\s+KEY\s+AUTOINCREMENT\b/i, 'NOT NULL AUTO_INCREMENT PRIMARY KEY');
  rest = rest.replace(/\bstrftime\s*\(\s*\u0001(\d+)\u0001\s*,\s*\u0001(\d+)\u0001\s*\)/gi, (all, a: string, b: string) =>
    m.literals[Number(a)] === "'%Y-%m-%dT%H:%M:%fZ'" && m.literals[Number(b)] === "'now'" ? MYSQL_NOW_ISO : all,
  );
  // TEXT/BLOB columns only take an expression default: DEFAULT ('x')
  if (mysqlType === 'MEDIUMTEXT' || mysqlType === 'LONGBLOB') rest = rest.replace(/\bDEFAULT\s+(\u0001\d+\u0001|-?\d+(?:\.\d+)?)/i, 'DEFAULT ($1)');
  return { sql: `${name} ${mysqlType}${rest}`, fk };
}

/** Translates one migration file into MySQL statements. `keys` comes from collectKeys over ALL migrations. */
export function translateMigration(sql: string, keys: KeyInfo): string[] {
  const out: string[] = [];
  for (const stmt of splitStatements(sql)) {
    const m = mask(stmt);
    const t = m.text.trim();
    if (/^CREATE\s+TRIGGER\b/i.test(t)) continue; // see the header comment
    if (/^(PRAGMA|BEGIN|COMMIT)\b/i.test(t)) continue;

    let x = /^CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?([\w`"]+)\s*\(/i.exec(t);
    if (x) {
      const table = ident(x[2]);
      const open = t.indexOf('(');
      const close = closeParen(t, open);
      const defs: string[] = [];
      const fks: string[] = [];
      for (const def of splitTopLevel(t.slice(open + 1, close)).map((d) => d.trim()).filter(Boolean)) {
        if (/^(PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|CONSTRAINT)\b/i.test(def)) {
          defs.push(def);
          continue;
        }
        const col = translateColumn(table, def, keys, m);
        defs.push(col.sql);
        if (col.fk) fks.push(col.fk);
      }
      out.push(finish(`CREATE TABLE ${x[1] ?? ''}${table} (\n  ${[...defs, ...fks].join(',\n  ')}\n) ${TABLE_OPTIONS}`, m));
      continue;
    }
    x = /^ALTER\s+TABLE\s+([\w`"]+)\s+ADD\s+(?:COLUMN\s+)?(.*)$/is.exec(t);
    if (x) {
      const table = ident(x[1]);
      const col = translateColumn(table, x[2], keys, m);
      out.push(finish(`ALTER TABLE ${table} ADD COLUMN ${col.sql}${col.fk ? `, ADD ${col.fk}` : ''}`, m));
      continue;
    }
    x = /^CREATE\s+(UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w`"]+)\s+ON\s+([\w`"]+)\s*\(([^)]*)\)/i.exec(t);
    if (x) {
      // MySQL has no partial indexes: a WHERE clause is dropped (the index then covers every row).
      out.push(finish(`CREATE ${x[1] ?? ''}INDEX ${ident(x[2])} ON ${ident(x[3])} (${cols(x[4]).join(', ')})`, m));
      continue;
    }
    out.push(translateQuery(stmt).sql);
  }
  return out;
}

function finish(text: string, m: Masked): string {
  return unmask(m, quoteIdentifiers(convertGlob(text, m)));
}
