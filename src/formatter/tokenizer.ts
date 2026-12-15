export enum TokenType {
    Whitespace,
    Comment,
    String,
    Symbol,
    Word,
    Unknown
}

export interface Token {
    type: TokenType;
    value: string;
    line: number;
    column: number;
    padRight?: number;
}

export function tokenize(input: string): Token[] {
    const tokens: Token[] = [];
    let current = 0;
    let line = 1;
    let column = 1;
    const wordPattern = /[\p{L}\p{M}0-9_]+/uy;

    while (current < input.length) {
        let char = input[current];

        // Handle Whitespace
        if (/\s/.test(char)) {
            let value = '';
            const startLine = line;
            const startColumn = column;

            while (current < input.length && /\s/.test(input[current])) {
                if (input[current] === '\n') {
                    line++;
                    column = 1;
                } else {
                    column++;
                }
                value += input[current];
                current++;
            }
            tokens.push({ type: TokenType.Whitespace, value, line: startLine, column: startColumn });
            continue;
        }

        // Handle Comments
        if (char === '/' && input[current + 1] === '/') {
            let value = '';
            const startLine = line;
            const startColumn = column;
            
            while (current < input.length && input[current] !== '\n') {
                value += input[current];
                current++;
                column++;
            }
            tokens.push({ type: TokenType.Comment, value, line: startLine, column: startColumn });
            continue;
        }

        if (char === '/' && input[current + 1] === '*') {
            let value = '';
            const startLine = line;
            const startColumn = column;

            value += '/*';
            current += 2;
            column += 2;

            while (current < input.length) {
                if (input[current] === '*' && input[current + 1] === '/') {
                    value += '*/';
                    current += 2;
                    column += 2;
                    break;
                }
                if (input[current] === '\n') {
                    line++;
                    column = 1;
                } else {
                    column++;
                }
                value += input[current];
                current++;
            }
            tokens.push({ type: TokenType.Comment, value, line: startLine, column: startColumn });
            continue;
        }

        // Handle Strings
        // Triple quote '''
        if (char === '\'' && input[current + 1] === '\'' && input[current + 2] === '\'') {
             let value = "'''";
             const startLine = line;
             const startColumn = column;
             current += 3;
             column += 3;

             while (current < input.length) {
                if (input[current] === '\'' && input[current + 1] === '\'' && input[current + 2] === '\'') {
                    value += "'''";
                    current += 3;
                    column += 3;
                    break;
                }
                if (input[current] === '\n') {
                    line++;
                    column = 1;
                } else {
                    column++;
                }
                value += input[current];
                current++;
             }
             tokens.push({ type: TokenType.String, value, line: startLine, column: startColumn });
             continue;
        }

        // Single quote '
        if (char === '\'') {
            let value = "'";
            const startLine = line;
            const startColumn = column;
            current++;
            column++;

            while (current < input.length) {
                // Escape sequence \' handling could be added here if needed, but for now simple check
                if (input[current] === '\\' && input[current + 1] === '\'') {
                    value += "\\'";
                    current += 2;
                    column += 2;
                    continue;
                }

                if (input[current] === '\'') {
                    value += "'";
                    current++;
                    column++;
                    break;
                }
                if (input[current] === '\n') {
                    line++;
                    column = 1;
                } else {
                    column++;
                }
                value += input[current];
                current++;
            }
            tokens.push({ type: TokenType.String, value, line: startLine, column: startColumn });
            continue;
        }

        // Double quote "
        if (char === '"') {
            let value = '"';
            const startLine = line;
            const startColumn = column;
            current++;
            column++;

            while (current < input.length) {
                 if (input[current] === '\\' && input[current + 1] === '"') {
                    value += '\\"';
                    current += 2;
                    column += 2;
                    continue;
                }

                if (input[current] === '"') {
                    value += '"';
                    current++;
                    column++;
                    break;
                }
                if (input[current] === '\n') {
                    line++;
                    column = 1;
                } else {
                    column++;
                }
                value += input[current];
                current++;
            }
            tokens.push({ type: TokenType.String, value, line: startLine, column: startColumn });
            continue;
        }


        // Backtick expression: keep it verbatim as one token
        if (char === '`') {
            const end = input.indexOf('`', current + 1);
            if (end !== -1) {
                const value = input.slice(current, end + 1);
                tokens.push({ type: TokenType.String, value, line, column });
                const lines = value.split('\n');
                line += lines.length - 1;
                column = lines.length > 1 ? lines[lines.length - 1].length + 1 : column + value.length;
                current = end + 1;
                continue;
            }
        }

        // Handle Symbols
        if (/[\{\}\[\]\(\),:>.\-<\\]/.test(char)) {
            tokens.push({ type: TokenType.Symbol, value: char, line, column });
            current++;
            column++;
            continue;
        }

        // Handle Color literals (#fff), including `# fff` after a colon, which older versions wrote
        if (char === '#') {
            let prevIdx = tokens.length - 1;
            while (prevIdx >= 0 && tokens[prevIdx].type === TokenType.Whitespace) prevIdx--;
            const prev = tokens[prevIdx];
            const rest = input.slice(current, current + 64);
            const color = /^#[0-9a-zA-Z]+/.exec(rest)
                || (prev && prev.value === ':' ? /^#[ \t]+(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_])/.exec(rest) : null);
            if (color) {
                tokens.push({ type: TokenType.Word, value: color[0].replace(/\s+/g, ''), line, column });
                current += color[0].length;
                column += color[0].length;
                continue;
            }
        }

        // Handle Words (Identifiers, Keywords, Numbers, etc.), including non-ASCII letters
        // We accept mostly anything that isn't whitespace or special symbols
        wordPattern.lastIndex = current;
        const word = wordPattern.exec(input);
        if (word) {
             tokens.push({ type: TokenType.Word, value: word[0], line, column });
             current += word[0].length;
             column += word[0].length;
             continue;
        }

        // Fallback or Unknown
        tokens.push({ type: TokenType.Unknown, value: char, line, column });
        current++;
        column++;
    }

    return tokens;
}
