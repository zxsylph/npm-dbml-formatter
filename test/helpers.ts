import * as assert from 'node:assert/strict';
import { Parser } from '@dbml/core';
import { format, FormatterOptions } from '../src/formatter/formatter';

// Parses with the real DBML parser; throws a readable error if the DBML is invalid.
export function parse(dbml: string): any {
    try {
        return new Parser().parse(dbml, 'dbmlv2');
    } catch (e: any) {
        if (!e.diags) throw e;
        const messages = e.diags.map((d: any) => `line ${d.location.start.line}: ${d.message}`);
        throw new Error(`Invalid DBML: ${messages.join('; ')}\n${dbml}`);
    }
}

export function table(dbml: string, name: string): any {
    const found = parse(dbml).schemas.flatMap((s: any) => s.tables).find((t: any) => t.name === name);
    assert.ok(found, `table ${name} not found`);
    return found;
}

// "column type" strings for one table
export function columns(dbml: string, name: string): string[] {
    return table(dbml, name).fields.map((f: any) => `${f.name} ${f.type.type_name}`);
}

// Formats, checks that a second pass changes nothing, and returns the output.
export function formatStable(input: string, options: FormatterOptions = {}): string {
    const once = format(input, options);
    assert.equal(format(once, options), once, 'formatting twice must equal formatting once');
    return once;
}
