import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { Parser } from '@dbml/core';
import { format, FormatterOptions } from '../src/formatter/formatter';

const BASE = 'TablePartial Base {\n  id "bigint" [pk, not null]\n}\n\n';
const AUDIT = 'TablePartial Audit {\n  created_at timestamp\n}\n\n';

// Parses with the real DBML parser and returns "column type" strings for one table.
function columns(dbml: string, tableName: string): string[] {
    try {
        const db = new Parser().parse(dbml, 'dbmlv2');
        const table = db.schemas[0].tables.find((t: any) => t.name === tableName);
        assert.ok(table, `table ${tableName} not found`);
        return table.fields.map((f: any) => `${f.name} ${f.type.type_name}`);
    } catch (e: any) {
        if (!e.diags) throw e;
        const messages = e.diags.map((d: any) => `line ${d.location.start.line}: ${d.message}`);
        throw new Error(`Invalid DBML: ${messages.join('; ')}\n${dbml}`);
    }
}

function partialLines(dbml: string): string[] {
    return dbml.split('\n').filter(l => l.trim().startsWith('~'));
}

// Formats, checks that a second pass changes nothing, and returns the output.
function formatStable(input: string, options: FormatterOptions = {}): string {
    const once = format(input, options);
    assert.equal(format(once, options), once, 'formatting twice must equal formatting once');
    return once;
}

for (const injection of ['~ Base', '~Base', '~ "Base"', '~"Base"']) {
    test(`${injection} is written as ~ Base`, () => {
        const out = formatStable(`${BASE}Table guard {\n  ${injection}\n\n  firstname "varchar(255)" [not null]\n}\n`);
        assert.deepEqual(partialLines(out), ['  ~ Base']);
        assert.deepEqual(columns(out, 'guard'), ['id bigint', 'firstname varchar(255)']);
    });
}

test('several partials in one table, next to fields', () => {
    const out = formatStable(`${BASE}${AUDIT}Table guard {\n  ~ Base\n  ~ "Audit" // audit columns\n  firstname varchar(255)\n  x int\n}\n`);
    assert.deepEqual(partialLines(out), ['  ~ Base', '  ~ Audit // audit columns']);
    assert.deepEqual(columns(out, 'guard'), [
        'id bigint', 'created_at timestamp', 'firstname varchar(255)', 'x int',
    ]);
});

test('names that are not valid bare identifiers keep their quotes', () => {
    // The parser accepts neither form here, so only the text is checked.
    for (const name of ['"My Base"', '"my-base"', '"123"']) {
        const out = formatStable(`Table guard {\n  ~ ${name}\n  x int\n}\n`);
        assert.deepEqual(partialLines(out), [`  ~ ${name}`]);
    }
});

test('names that look like keywords or are non-ASCII are preserved', () => {
    for (const name of ['table', 'ref', 'ฐาน']) {
        for (const written of [name, `"${name}"`]) {
            const out = formatStable(`TablePartial "${name}" {\n  id int\n}\n\nTable guard {\n  ~ ${written}\n  x int\n}\n`);
            assert.deepEqual(partialLines(out), [`  ~ ${name}`]);
            assert.deepEqual(columns(out, 'guard'), ['id int', 'x int']);
        }
    }
});

test('--add-note does not attach a note to a partial', () => {
    const out = formatStable(`${BASE}Table guard {\n  ~ Base\n  x int\n}\n`, { addNote: true });
    assert.deepEqual(partialLines(out), ['  ~ Base']);
    assert.deepEqual(columns(out, 'guard'), ['id bigint', 'x int']);
});

test('column types are still quoted', () => {
    const out = formatStable('Table guard {\n  id bigint [pk]\n  a varchar(255)\n  b "varchar(255)"\n}\n');
    assert.match(out, /id "bigint"/);
    assert.match(out, /a  "varchar\(255\)"/);
    assert.match(out, /b  "varchar\(255\)"/);
});

test('the example from the bug report formats to valid DBML', () => {
    const out = formatStable(`${BASE}Table guard {\n  ~ Base\n\n  firstname "varchar(255)" [not null]\n}\n\nTable leave {\n  guard_id "bigint" [Ref: > guard.id]\n}\n`);
    assert.deepEqual(columns(out, 'guard'), ['id bigint', 'firstname varchar(255)']);
    assert.deepEqual(columns(out, 'leave'), ['guard_id bigint']);
});
