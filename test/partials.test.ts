import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { columns, formatStable } from './helpers';

const BASE = 'TablePartial Base {\n  id "bigint" [pk, not null]\n}\n\n';
const AUDIT = 'TablePartial Audit {\n  created_at timestamp\n}\n\n';

function partialLines(dbml: string): string[] {
    return dbml.split('\n').filter(l => l.trim().startsWith('~'));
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

test('--order-field sorts fields but keeps the order of partials', () => {
    // Both partials define `id`; the last one wins, so swapping them would change its type.
    const partials = 'TablePartial B {\n  id int\n}\n\nTablePartial A {\n  id text\n}\n\n';
    const input = `${partials}Table guard {\n  ~ B\n  ~ A\n  z int\n  y int\n}\n`;
    const out = formatStable(input, { orderField: true });
    assert.deepEqual(partialLines(out), ['  ~ B', '  ~ A']);
    assert.deepEqual(columns(input, 'guard'), ['id text', 'z int', 'y int']);
    assert.deepEqual(columns(out, 'guard'), ['id text', 'y int', 'z int']);
});
