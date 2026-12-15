import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { columns, formatStable, parse, table } from './helpers';

const TWO_TABLES = 'Table table_a {\n  id int [pk]\n}\n\nTable b {\n  id int\n}\n\n';

test('TableGroup members with a schema are not quoted', () => {
    for (const options of [{}, { addNote: true, orderField: true }]) {
        const out = formatStable('Table s.a {\n  id int\n}\n\nTable b {\n  id int\n}\n\nTableGroup g {\n  s.a\n  b\n}\n', options);
        assert.match(out, /^  s\.a$/m);
        const groups = parse(out).schemas.flatMap((s: any) => s.tableGroups);
        assert.deepEqual(groups[0].tables.map((t: any) => t.name).sort(), ['a', 'b']);
    }
});

test('Ref blocks are not treated as tables when a nearby name starts with "table"', () => {
    for (const ref of ['Ref table_ref {', 'Ref: b.id > table_a.other\nRef {']) {
        const input = `${TWO_TABLES.replace('id int [pk]', 'id int [pk]\n  other int')}${ref}\n  b.id > table_a.id\n}\n`;
        const out = formatStable(input);
        assert.match(out, /^  b\.id > table_a\.id$/m);
        assert.equal(parse(out).schemas[0].refs.length, parse(input).schemas[0].refs.length);
    }
});

test('Project and Enum blocks are not treated as tables when their name starts with "table"', () => {
    const out = formatStable("Project table_x {\n  database_type: 'PostgreSQL'\n}\n\nEnum table_status {\n  a\n}\n\nTable g {\n  s table_status\n}\n");
    assert.match(out, /database_type: "PostgreSQL"/);
    assert.equal(parse(out).databaseType, 'PostgreSQL');
    assert.ok(table(out, 'g').fields[0]._enum);
});

test('tables are still recognized with settings, comments and any keyword case', () => {
    for (const header of ['table g', 'TABLE g', '/* c */ Table g', 'Table g as G', "Table g [\n  note: 'x',\n  headercolor: #fff\n]", 'Table g // c\n']) {
        assert.match(formatStable(`${header} {\n  id int\n}\n`), /id "int"/);
    }
});

test('array types are quoted as a whole', () => {
    const out = formatStable('Table g {\n  a int[]\n  b int[] [not null]\n  c int[3]\n  d int[][]\n  e "int"[]\n  f varchar(10)[]\n}\n');
    assert.deepEqual(columns(out, 'g'), ['a int[]', 'b int[]', 'c int[3]', 'd int[][]', 'e int[]', 'f varchar(10)[]']);
    assert.match(out, /b "int\[\]" +\[not null\]/);
});

test('--add-note puts the note in settings, not in the array brackets', () => {
    const out = formatStable('Table g {\n  a int[]\n  b int[] [not null]\n}\n', { addNote: true });
    assert.deepEqual(columns(out, 'g'), ['a int[]', 'b int[]']);
});

test('types in a schema keep their enum link', () => {
    const out = formatStable('Enum my.st {\n  a\n}\n\nEnum "my schema".st {\n  a\n}\n\nTable g {\n  a my.st\n  b my.st [not null]\n  c "my schema".st\n  long_name int [pk]\n}\n');
    const fields = table(out, 'g').fields;
    assert.deepEqual(fields.map((f: any) => f.type.schemaName), ['my', 'my', 'my schema', null]);
    assert.deepEqual(fields.map((f: any) => Boolean(f._enum)), [true, true, true, false]);
});

test('column names made only of digits stay quoted, and damaged ones are repaired', () => {
    for (const name of ['"123"', '123']) {
        const out = formatStable(`Table g {\n  ${name} int\n  "1a" int\n}\n`);
        assert.match(out, /^  "123" "int"$/m);
        assert.deepEqual(columns(out, 'g'), ['123 int', '1a int']);
    }
});

test('non-ASCII names and types are kept whole', () => {
    const out = formatStable('Enum สถานะ {\n  เปิด\n}\n\nTable ตาราง {\n  ชื่อ varchar [pk]\n  é สถานะ\n}\n');
    assert.deepEqual(columns(out, 'ตาราง'), ['ชื่อ varchar', 'é สถานะ']);
    assert.ok(table(out, 'ตาราง').fields[1]._enum);
});

test('color literals are kept whole, and damaged ones are repaired', () => {
    for (const color of ['#fff', '# fff', '#1A2b3c', '# 1A2b3c']) {
        const expected = color.replace(' ', '');
        const out = formatStable(`Table g [headercolor: ${color}] {\n  id int\n}\n\nTableGroup x [color: ${color}] {\n  g\n}\n`);
        assert.ok(out.includes(`[headercolor: ${expected}]`), out);
        assert.ok(out.includes(`[color: ${expected}]`), out);
        assert.equal(table(out, 'g').headerColor, expected);
    }
});

test('names that match a keyword keep their case', () => {
    const input = 'Enum ref {\n  table\n  ref\n}\n\nTable table {\n  table int [pk]\n  ref ref\n  "note" text\n}\n\nTable ref {\n  id int\n  ref int\n\n  indexes {\n    ref\n    (id, ref) [unique]\n  }\n}\n\nRef: ref.ref > table.table\n\nTableGroup g {\n  table\n  ref\n}\n';
    const out = formatStable(input);
    assert.deepEqual(columns(out, 'table'), ['table int', 'ref ref', 'note text']);
    assert.deepEqual(columns(out, 'ref'), ['id int', 'ref int']);
    const schema = parse(out).schemas[0];
    assert.deepEqual(schema.enums[0].values.map((v: any) => v.name), ['table', 'ref']);
    assert.equal(schema.refs.length, 1);
    assert.doesNotMatch(out, /Table Table|Table Ref|^ +(Table|Ref)/m);

    const refBlock = formatStable('Table table {\n  ref int\n}\n\nTable b {\n  ref int\n}\n\nRef {\n  table.ref > b.ref\n}\n');
    assert.match(refBlock, /^  table\.ref > b\.ref$/m);
    assert.equal(parse(refBlock).schemas[0].refs.length, 1);
});

test('real keywords are still normalized', () => {
    const out = formatStable('table a {\n  note: "x"\n  id int [pk]\n}\n\n/* c */ TABLE b {\n  id int [ref: > a.id]\n  a_id int\n}\n\nref: b.a_id > a.id\n');
    assert.match(out, /^Table a/m);
    assert.match(out, /^  Note: "x"/m);
    assert.match(out, /Table b/);
    assert.match(out, /\[Ref: > a\.id\]/);
    assert.match(out, /^Ref: b\.a_id > a\.id$/m);
    assert.equal(parse(out).schemas[0].refs.length, 2);
});

test('backtick expressions are kept verbatim', () => {
    const expressions = ['`now()`', "`nextval('a_seq'::regclass)`", '`x[1] + {2}, 3 // y`'];
    const fields = expressions.map((e, n) => `  c${n} int [not null, default: ${e}]`).join('\n');
    for (const options of [{}, { addNote: true, orderField: true }]) {
        const out = formatStable(`Table g {\n${fields}\n\n  indexes {\n    \`lower(c0)\` [name: "x"]\n    (\`c1*2\`, c2)\n  }\n}\n`, options);
        for (const e of [...expressions, '`lower(c0)`', '`c1*2`']) assert.ok(out.includes(e), `${e} missing in:\n${out}`);
        assert.deepEqual(table(out, 'g').fields.map((f: any) => f.dbdefault.value), expressions.map(e => e.slice(1, -1)));
    }
});
