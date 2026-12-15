import { Token, TokenType, tokenize } from './tokenizer';

export interface FormatterOptions {
    indentSize?: number;
    useTabs?: boolean;
    orderField?: boolean;
    addNote?: boolean;
}

export function format(input: string, options: FormatterOptions = {}): string {
    const rawTokens = tokenize(input);
    const indentSize = options.indentSize || 2;
    const indentChar = options.useTabs ? '\t' : ' ';
    const oneIndent = indentChar.repeat(indentSize);

    // Initial Pass: Identify Block Types and context
    // Actually we can process linearly but when we hit `Table {`, we switch to "buffer mode".
    
    let output = '';
    let indentLevel = 0;
    
    // Helper to get current indentation string
    const getIndent = () => oneIndent.repeat(Math.max(0, indentLevel));

    let i = 0;
    while (i < rawTokens.length) {
        let token = rawTokens[i];
        
        // --- Lookahead to detect start of Table block ---
        if (token.type === TokenType.Symbol && token.value === '{') {
             // Identify if this is a Table block
             const keyword = findBlockKeyword(rawTokens, i);
             const isTable = keyword.startsWith('table');
             // TableGroup shares the Table layout, but its lines are table names, not fields
             const hasFields = isTable && keyword !== 'tablegroup';

             if (isTable) {
                 // BUFFER MODE
                 // 1. Flush/print the '{'
                 // Should ensure space before '{'
                 if (output.length > 0 && !output.endsWith(' ') && !output.endsWith('\n')) {
                     output += ' ';
                 }
                 output += '{';
                 output += '\n';
                 indentLevel++;
                 i++;
                 
                 // 2. Collect tokens inside `{ ... }`
                 const buffer: Token[] = [];
                 let depth = 1;
                 while (i < rawTokens.length) {
                     const t = rawTokens[i];
                     if (t.type === TokenType.Symbol && t.value === '{') depth++;
                     if (t.type === TokenType.Symbol && t.value === '}') {
                         depth--;
                         if (depth === 0) break; // Found end of table
                     }
                     buffer.push(t);
                     i++;
                 }
                 // Now `rawTokens[i]` is the closing `}` (or we ran out)
                 
                 // 3. Process the buffer
                 //    a. Separate into logical "lines" (statements)
                 //    b. Identify Table Note
                 //    c. Identify Field Lines
                 
                 let tableNoteTokens: Token[] = [];
                 const otherLinesGroups: Token[][] = [];
                 
                 // Split buffer into "line groups".
                 // A line group is a set of tokens ending with newline(s).
                 let currentGroup: Token[] = [];
                 
                 for (let k = 0; k < buffer.length; k++) {
                     const t = buffer[k];
                     
                     // We blindly optimize: split on newline unless inside `nested` brackets.
                     currentGroup.push(t);
                     
                     if (t.type === TokenType.Whitespace && t.value.includes('\n')) {
                         // Check depth
                         let brDepth = 0;
                         for (const gt of currentGroup) {
                             if (gt.type === TokenType.Symbol && gt.value === '[') brDepth++;
                             if (gt.type === TokenType.Symbol && gt.value === ']') brDepth--;
                             if (gt.type === TokenType.Symbol && gt.value === '{') brDepth++;
                             if (gt.type === TokenType.Symbol && gt.value === '}') brDepth--;
                         }
                         
                         if (brDepth === 0) {
                             // End of logical line
                             // Check if it is a Note
                             const meaningful = currentGroup.filter(x => x.type !== TokenType.Whitespace && x.type !== TokenType.Comment);
                             
                             let isNote = false;
                             if (meaningful.length >= 3) {
                                  if (meaningful[0].type === TokenType.Word && meaningful[0].value.toLowerCase() === 'note' &&
                                      meaningful[1].type === TokenType.Symbol && meaningful[1].value === ':') {
                                      isNote = true;
                                  }
                             }
                             
                             if (isNote) {
                                  // This is the table note
                                  tableNoteTokens = currentGroup;
                             } else {
                                  otherLinesGroups.push(currentGroup);
                             }
                             currentGroup = [];
                         }
                     }
                 }
                 if (currentGroup.length > 0) {
                     // Check remaining
                     const meaningful = currentGroup.filter(x => x.type !== TokenType.Whitespace && x.type !== TokenType.Comment);
                     
                     let isNote = false;
                     if (meaningful.length >= 3) {
                          if (meaningful[0].type === TokenType.Word && meaningful[0].value.toLowerCase() === 'note' &&
                              meaningful[1].type === TokenType.Symbol && meaningful[1].value === ':') {
                              isNote = true;
                          }
                     }
                     
                     if (isNote) {
                         tableNoteTokens = currentGroup;
                     } else {
                         otherLinesGroups.push(currentGroup);
                     }
                 }

                 // NEW: Trim leading and trailing empty lines (whitespace-only groups) from otherLinesGroups
                 // Note: we do not touch tableNoteTokens here.
                 
                 const isWhitespaceGroup = (g: Token[]) => g.every(t => t.type === TokenType.Whitespace);
                 
                 // Trim start
                 while (otherLinesGroups.length > 0 && isWhitespaceGroup(otherLinesGroups[0])) {
                     otherLinesGroups.shift();
                 }
                 
                 // Trim end
                 while (otherLinesGroups.length > 0 && isWhitespaceGroup(otherLinesGroups[otherLinesGroups.length - 1])) {
                     otherLinesGroups.pop();
                 }
                 
                 // 4. Print Table Note first (if exists)
                 if (tableNoteTokens.length > 0) {
                     // Ensure tokens end with newline if they don't?
                     // Usually they contain the newline token.
                     // But if it was the last line of buffer (no newline), we must add one.
                     
                     output += processTokens(tableNoteTokens, indentLevel, indentChar, indentSize, false); 
                     
                     // Rule: after table note add one empty line
                     // So we want `output` to end with `\n\n`.
                     if (output.endsWith('\n\n')) {
                         // already good
                     } else if (output.endsWith('\n')) {
                         output += '\n';
                     } else {
                         output += '\n\n';
                     }
                 } else {
                     // NEW: If no table note, add empty Note: ""
                     if (options.addNote) {
                        output += getIndent() + 'Note: ""\n\n';
                     }
                 }

                 // OPTIONAL: Sort Fields within groups
                 // 1. Normalize groups: Detach "Gap" (extra newlines) from content lines.
                 {
                      const normalized: Token[][] = [];
                      
                      for (const line of otherLinesGroups) {
                          const last = line[line.length - 1];
                          let hasExtraNewline = false;
                          
                          if (last && last.type === TokenType.Whitespace) {
                              const newlineCount = (last.value.match(/\n/g) || []).length;
                              if (newlineCount > 1) {
                                   hasExtraNewline = true;
                                   
                                   // Create stripped line (1 newline)
                                   const newLineTokens = [...line];
                                   newLineTokens[newLineTokens.length - 1] = { 
                                       ...last, 
                                       value: '\n' 
                                   };
                                   normalized.push(newLineTokens);
                                   
                                   // Add spacer lines
                                   for(let k=1; k < newlineCount; k++) {
                                       normalized.push([{ type: TokenType.Whitespace, value: '\n', line: 0, column: 0 }]);
                                   }
                              }
                          }
                          
                          if (!hasExtraNewline) {
                              normalized.push(line);
                          }
                      }
                      
                      // Replace otherLinesGroups with normalized version
                      otherLinesGroups.splice(0, otherLinesGroups.length, ...normalized);
                 }

                 // OPTIONAL: Sort Fields within groups
                 if (options.orderField) {

                     // 2. Group lines by "is content" and Sort
                     
                     // Helper to check if line is content
                     const isContentLine = (line: Token[]) => {
                         const m = line.filter(x => x.type !== TokenType.Whitespace && x.type !== TokenType.Comment);
                         return m.length > 0;
                     };
                     
                     let i = 0;
                     while(i < otherLinesGroups.length) {
                         if (isContentLine(otherLinesGroups[i])) {
                             // Start of a block
                             let j = i + 1;
                             while(j < otherLinesGroups.length && isContentLine(otherLinesGroups[j])) {
                                 j++;
                             }
                             // Range [i, j) is a content block to sort
                             const block = otherLinesGroups.slice(i, j);
                             // Sort block. Partials keep their position: when two of them define
                             // the same column the last one wins, so their order has meaning.
                             const getFirstWord = (toks: Token[]) => {
                                 const t = toks.find(x => x.type === TokenType.Word || x.type === TokenType.String);
                                 return t ? t.value.replace(/^"|"$/g, '').toLowerCase() : '';
                             };
                             const sorted = block.filter(line => !isPartialInjection(line)).sort((a, b) => {
                                 const wa = getFirstWord(a);
                                 const wb = getFirstWord(b);
                                 if (wa < wb) return -1;
                                 if (wa > wb) return 1;
                                 return 0;
                             });
                             
                             // Put back
                             for(let k=0; k<block.length; k++) {
                                 if (!isPartialInjection(block[k])) otherLinesGroups[i+k] = sorted.shift()!;
                             }
                             
                             i = j;
                         } else {
                             i++;
                         }
                     }
                 }
                 
                 // 5. Process Fields (Transform -> Align -> Print)
                 
                 // 5a. Transformation Pass
                 for (let lgIdx = 0; lgIdx < otherLinesGroups.length; lgIdx++) {
                     const lineTokens = otherLinesGroups[lgIdx];
                     // Check for Field Settings `[...]` reordering
                     // Find `[` ... `]`
                     let openBracketIdx = -1;
                     let closeBracketIdx = -1;
                     
                     for(let idx=0; idx<lineTokens.length; idx++) {
                         if (lineTokens[idx].type === TokenType.Symbol && lineTokens[idx].value === '[') openBracketIdx = idx;
                         if (lineTokens[idx].type === TokenType.Symbol && lineTokens[idx].value === ']') closeBracketIdx = idx;
                     }
                     if (openBracketIdx !== -1 && isArraySuffix(lineTokens, openBracketIdx)) openBracketIdx = -1;
                     
                     if (openBracketIdx !== -1 && closeBracketIdx !== -1 && closeBracketIdx > openBracketIdx) {
                         // Extract tokens inside
                         const inside = lineTokens.slice(openBracketIdx + 1, closeBracketIdx);
                         // Check if multiline
                         const settings: Token[][] = [];
                         let currentSetting: Token[] = [];
                         for(const t of inside) {
                             if (t.type === TokenType.Symbol && t.value === ',') {
                                 settings.push(currentSetting);
                                 currentSetting = [];
                             } else {
                                 currentSetting.push(t);
                             }
                         }
                         if (currentSetting.length > 0) settings.push(currentSetting);
                         
                         // Identify "note" setting
                         let noteIndex = -1;
                         for(let s=0; s<settings.length; s++) {
                             const sMeaningful = settings[s].filter(x => x.type !== TokenType.Whitespace && x.type !== TokenType.Comment);
                             if (sMeaningful.length > 0 && sMeaningful[0].type === TokenType.Word && sMeaningful[0].value.toLowerCase() === 'note') {
                                 noteIndex = s;
                                 break;
                             }
                         }
                         
                         if (noteIndex > 0) { // If found and NOT already first
                             // Move to front
                             const noteSetting = settings.splice(noteIndex, 1)[0];
                             settings.unshift(noteSetting);
                             
                             // Reconstruct lineTokens
                             const newInside: Token[] = [];
                             for(let s=0; s<settings.length; s++) {
                                 newInside.push(...settings[s]);
                                 if (s < settings.length - 1) {
                                     newInside.push({ type: TokenType.Symbol, value: ',', line: 0, column: 0 });
                                 }
                             }
                             
                             // Replace in lineTokens
                             lineTokens.splice(openBracketIdx + 1, closeBracketIdx - openBracketIdx - 1, ...newInside);
                         }
                     }
                     
                     // Apply "Empty Field Note" logic
                     const meaningful = lineTokens.filter(t => t.type !== TokenType.Whitespace && t.type !== TokenType.Comment);
                     // Heuristic: Is this a field? 
                     // It should have at least 2 tokens (Name, Type). 
                     // It should NOT be 'indexes'.
                     // It should NOT contain '{' (which would imply a block start like indexes { )
                     
                     // `~ Partial` is an injection, not a "name type" pair: never treat it as a field.
                     const isPartial = isPartialInjection(lineTokens);
                     if (isPartial) normalizePartialName(lineTokens);

                     let isField = false;
                     if (hasFields && !isPartial && meaningful.length >= 2) {
                         const firstWord = meaningful[0].value.toLowerCase();
                         if (firstWord !== 'indexes' && firstWord !== 'note') {
                              // Check for braces in original lineTokens to avoid sub-blocks
                              const hasBrace = lineTokens.some(t => t.type === TokenType.Symbol && t.value === '{');
                              if (!hasBrace) {
                                  isField = true;
                              }
                         }
                     }
                     
                     if (isField && options.addNote) {
                          // Find settings block
                          let openBracketIdx = -1;
                          let closeBracketIdx = -1;
                          for(let idx=0; idx<lineTokens.length; idx++) {
                              if (lineTokens[idx].type === TokenType.Symbol && lineTokens[idx].value === '[') openBracketIdx = idx;
                              if (lineTokens[idx].type === TokenType.Symbol && lineTokens[idx].value === ']') closeBracketIdx = idx;
                          }
                          if (openBracketIdx !== -1 && isArraySuffix(lineTokens, openBracketIdx)) openBracketIdx = -1;
                          
                          if (openBracketIdx !== -1 && closeBracketIdx !== -1 && closeBracketIdx > openBracketIdx) {
                              // Settings exist. Check if 'note' is present.
                              const inside = lineTokens.slice(openBracketIdx + 1, closeBracketIdx);
                              let hasNote = false;
                              
                              // Simple token scan for 'note' word
                              // Ideally we should parse comma groups, but 'note' keyword is reserved in settings.
                              for (const t of inside) {
                                  if (t.type === TokenType.Word && t.value.toLowerCase() === 'note') {
                                      hasNote = true;
                                      break;
                                  }
                              }
                              
                              if (!hasNote) {
                                  // Insert `note: ""` at the beginning of settings
                                  // We need to insert: "note", ":", "\"\"", ","
                                  const newTokens: Token[] = [
                                      { type: TokenType.Word, value: 'note', line: 0, column: 0 },
                                      { type: TokenType.Symbol, value: ':', line: 0, column: 0 },
                                      { type: TokenType.String, value: '""', line: 0, column: 0 },
                                      { type: TokenType.Symbol, value: ',', line: 0, column: 0 }
                                  ];
                                  lineTokens.splice(openBracketIdx + 1, 0, ...newTokens);
                              }
                          } else {
                              // No settings exist. Append ` [note: ""]`.
                              
                              // Find last meaningful token index
                              let lastMeaningfulIdx = -1;
                              for (let idx = lineTokens.length - 1; idx >= 0; idx--) {
                                  if (lineTokens[idx].type !== TokenType.Whitespace && lineTokens[idx].type !== TokenType.Comment) {
                                      lastMeaningfulIdx = idx;
                                      break;
                                  }
                              }
                              
                              if (lastMeaningfulIdx !== -1) {
                                  const appendTokens: Token[] = [
                                      { type: TokenType.Symbol, value: '[', line: 0, column: 0 },
                                      { type: TokenType.Word, value: 'note', line: 0, column: 0 },
                                      { type: TokenType.Symbol, value: ':', line: 0, column: 0 },
                                      { type: TokenType.String, value: '""', line: 0, column: 0 },
                                      { type: TokenType.Symbol, value: ']', line: 0, column: 0 }
                                  ];
                                  lineTokens.splice(lastMeaningfulIdx + 1, 0, ...appendTokens);
                              }
                          }
                      }

                      if (isField) {
                          // 1. Unquote field name if it is quoted
                          let nameIdx = -1;
                          for (let k = 0; k < lineTokens.length; k++) {
                              if (lineTokens[k].type !== TokenType.Whitespace && lineTokens[k].type !== TokenType.Comment) {
                                  nameIdx = k;
                                  break;
                              }
                          }
                          
                          if (nameIdx !== -1) {
                              const nameTok = lineTokens[nameIdx];
                              if ((nameTok.value.startsWith('"') && nameTok.value.endsWith('"')) ||
                                  (nameTok.value.startsWith("'") && nameTok.value.endsWith("'"))) {
                                  const unquoted = nameTok.value.slice(1, -1);
                                  // A name made only of digits is not valid without quotes
                                  if (/^[a-zA-Z0-9_]+$/.test(unquoted) && !/^[0-9]+$/.test(unquoted)) {
                                      nameTok.value = unquoted;
                                      nameTok.type = TokenType.Word;
                                  }
                              } else if (/^[0-9]+$/.test(nameTok.value)) {
                                  nameTok.value = `"${nameTok.value}"`;
                                  nameTok.type = TokenType.String;
                              }
                          }
                          
                          // 2. Quote the entire datatype (including parameters like (255))
                          // Find Settings Start `[` if exists
                          let settingsIdx = -1;
                          for (let k = 0; k < lineTokens.length; k++) {
                              if (lineTokens[k].type === TokenType.Symbol && lineTokens[k].value === '[' && !isArraySuffix(lineTokens, k)) {
                                  settingsIdx = k;
                                  break;
                              }
                          }
                          
                          let typeStart = nameIdx + 1;
                          while (typeStart < lineTokens.length && (lineTokens[typeStart].type === TokenType.Whitespace || lineTokens[typeStart].type === TokenType.Comment)) {
                              typeStart++;
                          }
                          
                          let typeEnd = settingsIdx;
                          if (typeEnd === -1) {
                              // No settings, type ends at the last meaningful token of the line
                              let lastMeaningful = -1;
                              for (let k = lineTokens.length - 1; k >= 0; k--) {
                                  if (lineTokens[k].type !== TokenType.Whitespace && lineTokens[k].type !== TokenType.Comment) {
                                      lastMeaningful = k;
                                      break;
                                  }
                              }
                              if (lastMeaningful > nameIdx) {
                                  typeEnd = lastMeaningful + 1;
                              }
                          }
                          
                          if (typeStart !== -1 && typeEnd !== -1 && typeEnd > typeStart) {
                              const typeTokens = lineTokens.slice(typeStart, typeEnd);
                              // Quoting `schema.type` as one string would lose the link to the enum
                              const schemaType = formatSchemaType(typeTokens);
                              const formattedType = schemaType ?? `"${formatDataType(typeTokens)}"`;
                              const newTypeToken: Token = {
                                  // Unknown tokens are printed verbatim
                                  type: schemaType === null ? TokenType.String : TokenType.Unknown,
                                  value: formattedType,
                                  line: lineTokens[typeStart].line,
                                  column: lineTokens[typeStart].column
                              };
                              lineTokens.splice(typeStart, typeEnd - typeStart, newTypeToken);
                          }
                      }
                 }

                 // 5b. Alignment Pass
                 const isFieldLine = (tokens: Token[]) => {
                     const m = tokens.filter(t => t.type !== TokenType.Whitespace && t.type !== TokenType.Comment);
                     if (m.length < 2) return false;
                     const first = m[0].value.toLowerCase();
                     if (first === 'indexes' || first === 'note') return false;
                     if (tokens.some(t => t.type === TokenType.Symbol && t.value === '{')) return false;
                     return true;
                 };

                 const alignFieldBlock = (blockLines: Token[][]) => {
                     // 1. Collect info suitable for alignment
                     interface RowInfo {
                         lineTokens: Token[];
                         nameTokenIdx: number;
                         typeStartIdx: number;
                         typeEndIdx: number; // exclusive
                         settingsStartIdx: number;
                         
                         nameWidth: number;
                         typeWidth: number;
                     }
                     
                     const rows: RowInfo[] = [];
                     
                     for (const line of blockLines) {
                         // Partial injections have no name/type columns to align
                         if (!hasFields || isPartialInjection(line)) continue;

                         // Find Name Token (First meaningful)
                         let nameIdx = -1;
                         for(let k=0; k<line.length; k++) {
                             if (line[k].type !== TokenType.Whitespace && line[k].type !== TokenType.Comment) {
                                 nameIdx = k;
                                 break;
                             }
                         }
                         if (nameIdx === -1) continue;
                         
                         // Find Settings Start `[`
                         let settingsIdx = -1;
                         for(let k=0; k<line.length; k++) {
                             if (line[k].type === TokenType.Symbol && line[k].value === '[') {
                                 settingsIdx = k;
                                 break;
                             }
                         }
                         
                         // Determine Type Range
                         // Type is between Name and Settings (or End of Line)
                         let typeStart = nameIdx + 1;
                         while(typeStart < line.length && (line[typeStart].type === TokenType.Whitespace || line[typeStart].type === TokenType.Comment)) {
                             typeStart++;
                         }

                         let typeEnd = settingsIdx;
                         if (typeEnd === -1) {
                             // No settings, type ends at the last meaningful token of the line
                             let lastMeaningful = -1;
                             for(let k=line.length-1; k >= 0; k--) {
                                 if (line[k].type !== TokenType.Whitespace && line[k].type !== TokenType.Comment) {
                                     lastMeaningful = k;
                                     break;
                                 }
                             }
                             
                             if (lastMeaningful > nameIdx) {
                                 typeEnd = lastMeaningful + 1; // exclusive
                             } else {
                                 continue; 
                             }
                         }
                         
                         if (typeStart >= typeEnd) continue;
                          
                         // Calculate Widths
                         const nameWidth = line[nameIdx].value.length;
                         
                         // Dry run type width
                         const typeTokens = line.slice(typeStart, typeEnd);
                         const typeStr = processTokens(typeTokens, 0, ' ', 2, false); 
                         const typeWidth = typeStr.length;
                         
                         rows.push({
                             lineTokens: line,
                             nameTokenIdx: nameIdx,
                             typeStartIdx: typeStart,
                             typeEndIdx: typeEnd,
                             settingsStartIdx: settingsIdx,
                             nameWidth,
                             typeWidth
                         });
                     }
                     
                     if (rows.length === 0) return;
                     
                     // 2. Calc Max Widths
                     const maxNameWidth = Math.max(...rows.map(r => r.nameWidth));
                     const maxTypeWidth = Math.max(...rows.map(r => r.typeWidth));
                     
                     // 3. Apply Padding
                     for (const row of rows) {
                         // Pad Name
                         const namePad = (maxNameWidth - row.nameWidth) + 1; // +1 for minimum space
                         const nameTok = row.lineTokens[row.nameTokenIdx];
                         nameTok.padRight = namePad;
                         
                         // Pad Type (Last token of type sequence)
                         // Only needed if there is something after (settings)
                         if (row.settingsStartIdx !== -1) {
                             const typePad = (maxTypeWidth - row.typeWidth) + 1;
                             // Find the last meaningful token of Type sequence
                             let lastTypeTokIdx = row.typeEndIdx - 1;
                             while(lastTypeTokIdx >= row.typeStartIdx && (row.lineTokens[lastTypeTokIdx].type === TokenType.Whitespace || row.lineTokens[lastTypeTokIdx].type === TokenType.Comment)) {
                                 lastTypeTokIdx--;
                             }
                             
                             if (lastTypeTokIdx >= row.typeStartIdx) {
                                 row.lineTokens[lastTypeTokIdx].padRight = typePad;
                             }
                         }
                     }
                 };

                 // Align by grouping (split by empty lines)
                 let currentBlock: Token[][] = [];
                 for (const line of otherLinesGroups) {
                     const isWhitespace = line.every(t => t.type === TokenType.Whitespace);
                     // console.log('Line tokens:', line.map(t => t.type + ':' + JSON.stringify(t.value)), 'isWhitespace:', isWhitespace);
                     if (isWhitespace) {
                         if (currentBlock.length > 0) {
                             alignFieldBlock(currentBlock);
                             currentBlock = [];
                         }
                     } else {
                         currentBlock.push(line);
                     }
                 }
                 if (currentBlock.length > 0) {
                     alignFieldBlock(currentBlock);
                 }

                 // 5c. Print Pass
                 for (let lgIdx = 0; lgIdx < otherLinesGroups.length; lgIdx++) {
                     const lineTokens = otherLinesGroups[lgIdx];
                     output += processTokens(lineTokens, indentLevel, indentChar, indentSize, true);
                    
                     if (lgIdx < otherLinesGroups.length - 1) {
                         if (!output.endsWith('\n')) {
                              output += '\n';
                         }
                     }
                 }
                 
                 // End block
                 indentLevel--; 
                 if (!output.endsWith('\n')) output += '\n';
                 if (!output.endsWith('\n\n')) output += '\n';
                 output += getIndent() + '}'; 
                 
                 // Rule: after table close } add on empty line
                 output += '\n'; // This ensures at least one newline after `}`
                 // To ensure "one empty line", we need two newlines total?
                 // `output` ends with `}\n`.
                 // If we add `\n`, it becomes `}\n\n`.
                 output += '\n'; 
                 
                 if (i < rawTokens.length && rawTokens[i].type === TokenType.Symbol && rawTokens[i].value === '}') {
                     i++;
                 }

                 continue; // Continue outer loop
             }
        }
        
    // Linear Loop Fallback Logic needs to use `processTokens` properly or duplicate spacing logic
    // Actually, the issue is that in the fallback loop:
    // `output += processTokens([token], ...)` 
    // `processTokens` checks `localOutput` (which is empty for that call) to decide spacing.
    // It doesn't know about `output`'s tail.
    
    // Fix: We must pass `output` context to `processTokens`, or handle spacing BEFORE calling `processTokens`.
    
    // Easier Fix: Centralize "appendToken" logic.
    
    // Let's rewrite the main loop to handle spacing explicitly before appending.
    
    // But `processTokens` handles a list.
    
    // Let's modify `processTokens` to accept `previousChar` or `needsSpaceCheck`?
    
    // Actually, `processTokens` is used for buffered content (Table block).
    // The main loop handles non-buffered content.
    
    // The previous implementation was:
    /*
        if (output.length > 0) {
            let needsSpace = true;
            // ... checks ...
            if (needsSpace) output += ' ';
        }
        output += token.value;
    */
    
    // In the new implementation:
    /*
        const singleTokenList = [token];
        output += processTokens(singleTokenList, ...);
    */
   
    // `processTokens` internal logic:
    // `if (localOutput.length > 0) { check space }`
    // Since `singleTokenList` has 1 item, `localOutput` is empty initially, so NO SPACE is added.
    
    // We need to restore the spacing logic in the main loop for the fallback case.
    // AND ensuring `processTokens` handles its internal list correctly.
    
    // Let's fix the Main Loop Fallback first.

        // --- Fallback: Standard Linear Processing for non-Table content ---
        
        // Handle whitespace first
        if (token.type === TokenType.Whitespace) {
            const newlines = (token.value.match(/\n/g) || []).length;
            if (newlines > 0) {
                 const toPrint = Math.min(newlines, 2); 
                 if (!output.endsWith('\n')) {
                    output += '\n'.repeat(toPrint);
                 } else {
                    if (toPrint > 1 && !output.endsWith('\n\n')) {
                        output += '\n';
                    }
                 }
            }
            i++;
            continue;
        }

        // Apply spacing based on GLOBAL `output`
        if (token.type === TokenType.Symbol && token.value === '}') {
             indentLevel--;
             if (indentLevel < 0) indentLevel = 0;
        }

        if (output.endsWith('\n')) {
             output += getIndent();
        } else if (output.length > 0) {
            let needsSpace = true;
            const lastChar = output[output.length - 1];
            if (lastChar === ' ' || lastChar === '\n' || lastChar === '(' || lastChar === '[' || lastChar === '.') {
                needsSpace = false;
            }
            if (token.type === TokenType.Symbol) {
                 if (token.value === ',' || token.value === ']' || token.value === ')' || token.value === '.' || token.value === ':') {
                     needsSpace = false;
                 }
                 // Ref: > or < logic?
            }
            if (needsSpace) output += ' ';
        }
        
        // Output with Keyword Normalization
        switch (token.type) {
            case TokenType.Word:
                // Global Keyword PascalCase
                // `table` and `ref` are keywords only at the start of a top-level statement;
                // anywhere else they are names (of tables, columns, enum values...)
                if (indentLevel === 0 && startsLine(rawTokens, i)) {
                    // table -> Table
                    if (token.value.toLowerCase() === 'table') {
                        token.value = 'Table';
                    }
                    
                    // ref -> Ref
                    if (token.value.toLowerCase() === 'ref') {
                        token.value = 'Ref';
                    }
                }
                
                // note -> Note (if followed by colon?)
                if (token.value.toLowerCase() === 'note') {
                     // Check next token for `:`
                     let nextIdx = i + 1;
                     while(nextIdx < rawTokens.length && (rawTokens[nextIdx].type === TokenType.Whitespace || rawTokens[nextIdx].type === TokenType.Comment)) {
                         nextIdx++;
                     }
                     if (nextIdx < rawTokens.length && rawTokens[nextIdx].type === TokenType.Symbol && rawTokens[nextIdx].value === ':') {
                         token.value = 'Note';
                     }
                }
                
                output += token.value;
                break;
                
            case TokenType.String:
                let val = token.value;
                if (val.startsWith("'") && !val.startsWith("'''")) {
                    const content = val.slice(1, -1);
                    const escaped = content.replace(/"/g, '\\"');
                    val = `"${escaped}"`;
                }
                output += val;
                break;
            default:
                output += token.value;
                break;
        }
        
        if (token.type === TokenType.Symbol && token.value === '{') {
            indentLevel++;
        }
        
        i++;
    }

    return output.trim() + '\n';
}

// ... helper functions ...

const BLOCK_KEYWORDS = ['table', 'tablepartial', 'tablegroup', 'enum', 'ref', 'project', 'note'];

// Returns the lowercased keyword that opens the block whose `{` is at braceIdx, or ''.
// Only a word that starts a line (outside `[...]` settings) counts, so that names such as
// `table_a` in `Ref: b.id > table_a.id` are not mistaken for a keyword.
function findBlockKeyword(tokens: Token[], braceIdx: number): string {
    let bracketDepth = 0;
    for (let k = braceIdx - 1; k >= 0; k--) {
        const t = tokens[k];
        if (t.type === TokenType.Symbol) {
            if (t.value === '{' || t.value === '}') return '';
            if (t.value === ']') bracketDepth++;
            if (t.value === '[') bracketDepth--;
        }
        if (t.type !== TokenType.Word || bracketDepth > 0) continue;

        const word = t.value.toLowerCase();
        if (!BLOCK_KEYWORDS.includes(word)) continue;

        if (startsLine(tokens, k)) return word;
    }
    return '';
}

// True if only spaces and comments precede the token on its line, or it directly follows a `}`.
function startsLine(tokens: Token[], idx: number): boolean {
    let p = idx - 1;
    while (p >= 0 && (tokens[p].type === TokenType.Comment ||
        (tokens[p].type === TokenType.Whitespace && !tokens[p].value.includes('\n')))) p--;
    return p < 0 || tokens[p].type === TokenType.Whitespace || tokens[p].value === '}';
}

// True when the `[` at openIdx belongs to an array type (`int[]`, `int[3]`) rather than settings.
// The parser requires it to touch the type: `int []` is a field with empty settings.
function isArraySuffix(line: Token[], openIdx: number): boolean {
    const prev = line[openIdx - 1];
    if (!prev || prev.type === TokenType.Whitespace || prev.type === TokenType.Comment) return false;
    const inside = line[openIdx + 1];
    if (inside && inside.value === ']') return true;
    return inside !== undefined && /^[0-9]+$/.test(inside.value) && line[openIdx + 2]?.value === ']';
}

// Returns a schema-qualified type (`my.status`, `"my schema".status`) as written, or null if the
// type is not schema-qualified.
function formatSchemaType(tokens: Token[]): string | null {
    const parts = tokens.filter(t => t.type !== TokenType.Whitespace && t.type !== TokenType.Comment);
    if (parts.length < 3 || parts[1].type !== TokenType.Symbol || parts[1].value !== '.') return null;
    return parts.map(t => t.value === ',' ? ', ' : t.value).join('');
}

// True for a table partial injection line: `~ PartialName`
function isPartialInjection(line: Token[]): boolean {
    const first = line.find(t => t.type !== TokenType.Whitespace && t.type !== TokenType.Comment);
    return first !== undefined && first.value === '~';
}

// DBML only accepts a bare identifier after `~`, so unquote the name when it is a valid one
// (letters, digits and underscores, but not digits only). Other quoted names are left alone.
function normalizePartialName(line: Token[]): void {
    const isGap = (t: Token) => t.type === TokenType.Whitespace || t.type === TokenType.Comment;

    let start = line.findIndex(t => t.value === '~') + 1;
    while (start < line.length && isGap(line[start])) start++;
    if (start >= line.length) return;

    let name = line[start].value;
    const quoted = /^"([\p{L}\p{M}0-9_]+)"$/u.exec(name);
    if (quoted && !/^[0-9]+$/.test(quoted[1])) name = quoted[1];

    // Unknown tokens are printed verbatim; a Word such as `table` would be re-cased to `Table`.
    line[start] = { ...line[start], type: TokenType.Unknown, value: name };
}

function processTokens(
    tokens: Token[], 
    baseIndentLevel: number, 
    indentChar: string, 
    indentSize: number, 
    isInsideTable: boolean
): string {
    
    let localOutput = '';
    const oneIndent = indentChar.repeat(indentSize);
    
    // Stack of indentation strings. Start with base indent.
    const indentStack: string[] = [oneIndent.repeat(Math.max(0, baseIndentLevel))];
    
    // Helper to get current indentation
    const getCurrentIndent = () => indentStack[indentStack.length - 1];
    
    const checkArrayMultiline = (startIdx: number): boolean => {
         let depth = 1;
         let hasComma = false;
         for (let k = startIdx + 1; k < tokens.length; k++) {
             if (tokens[k].type === TokenType.Symbol && tokens[k].value === '[') depth++;
             if (tokens[k].type === TokenType.Symbol && tokens[k].value === ']') depth--;
             if (depth === 1 && tokens[k].type === TokenType.Symbol && tokens[k].value === ',') hasComma = true;
             if (depth === 0) return hasComma;
         }
         return false;
    };
    
    const multilineArrayStack: boolean[] = [];

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        
        // Whitespace handling
        if (token.type === TokenType.Whitespace) {
            const newlines = (token.value.match(/\n/g) || []).length;
            if (newlines > 0) {
                 const toPrint = Math.min(newlines, 2); 
                 if (!localOutput.endsWith('\n')) {
                    localOutput += '\n'.repeat(toPrint);
                 } else {
                    if (toPrint > 1 && !localOutput.endsWith('\n\n')) {
                        localOutput += '\n';
                    }
                 }
            }
            continue;
        }

        // Spacing/Indent Logic
        if (localOutput.length === 0 || localOutput.endsWith('\n')) {
             if (token.value !== '}') {
                 localOutput += getCurrentIndent();
             }
        } else {
             // Not start of line
            let needsSpace = true;
            const lastChar = localOutput[localOutput.length - 1];
             if (lastChar === ' ' || lastChar === '\n' || lastChar === '(' || lastChar === '[' || lastChar === '.') {
                needsSpace = false;
            }
            if (token.type === TokenType.Symbol) {
                 if (token.value === ',' || token.value === ']' || token.value === ')' || token.value === '.' || token.value === ':') {
                     needsSpace = false;
                 }
            }
            if (needsSpace) localOutput += ' ';
        }

        switch (token.type) {
             case TokenType.Symbol:
                 if (token.value === '{') {
                      localOutput += '{\n';
                      indentStack.push(getCurrentIndent() + oneIndent);
                 } else if (token.value === '}') {
                      if (!localOutput.endsWith('\n')) localOutput += '\n';
                      if (indentStack.length > 1) indentStack.pop();
                      localOutput += getCurrentIndent() + '}';
                 } else if (token.value === '[') {
                      const isMultiline = checkArrayMultiline(i);
                      multilineArrayStack.push(isMultiline);
                      
                      const preBracketLength = localOutput.length;
                      const lastNewline = localOutput.lastIndexOf('\n');
                      
                      localOutput += '[';
                      
                      if (isMultiline) {
                          // Calculate visual column for Anchor
                          let visualColOfBracket = 0;
                          for(let c=lastNewline + 1; c < preBracketLength; c++) {
                               if (localOutput[c] === '\t') visualColOfBracket += (indentSize - (visualColOfBracket % indentSize));
                               else visualColOfBracket += 1;
                          }
                          
                          const anchorIndent = ' '.repeat(visualColOfBracket);
                          // Push Anchor first (for the closing bracket)
                          indentStack.push(anchorIndent);
                          // Push Anchor + Indent (for the content)
                          indentStack.push(anchorIndent + oneIndent);
                          
                          localOutput += '\n'; 
                      }
                 } else if (token.value === ']') {
                       const isMultiline = multilineArrayStack.pop();
                       if (isMultiline) {
                           // We are currently at Content Indent level (top of stack).
                           // But for the closing bracket, we want to go back to Anchor Indent level.
                           
                           // First, remove Content Indent from stack
                           indentStack.pop();
                           
                           // Now top of stack is Anchor Indent.
                           const anchorIndent = getCurrentIndent();
                           
                           // Check what's currently on the last line.
                           // The main loop might have already added indentation (Content Indent).
                           const lastNewline = localOutput.lastIndexOf('\n');
                           const lastLineFormatted = localOutput.substring(lastNewline + 1);
                           
                           if (lastLineFormatted.trim().length === 0) {
                               // usage-case: The line is empty or just contains the indentation added by the loop.
                               // We should replace that indentation with our Anchor Indent.
                               localOutput = localOutput.substring(0, lastNewline + 1) + anchorIndent;
                           } else {
                               // There is content on this line. We need a new line.
                               localOutput += '\n' + anchorIndent;
                           }
                           
                           localOutput += ']';
                           
                           // Finally, pop the Anchor Indent so we return to previous base indent
                           indentStack.pop();
                       } else {
                           localOutput += ']';
                       }
                 } else if (token.value === ',') {
                      localOutput += ',';
                      const currentMultiline = multilineArrayStack.length > 0 && multilineArrayStack[multilineArrayStack.length - 1];
                      if (currentMultiline) localOutput += '\n';
                 } else {
                      localOutput += token.value;
                 }
                 break;
             
             case TokenType.Word:
                   // Handle keyword PascalCase
                   // `ref` and `note` are keywords only before a colon; otherwise they are names
                   const lower = token.value.toLowerCase();
                   if (lower === 'ref' || lower === 'note') {
                        // Peek locally inside tokens list
                         let nextIdx = i + 1;
                         while(nextIdx < tokens.length && (tokens[nextIdx].type === TokenType.Whitespace || tokens[nextIdx].type === TokenType.Comment)) {
                             nextIdx++;
                         }
                         if (nextIdx < tokens.length && tokens[nextIdx].type === TokenType.Symbol && tokens[nextIdx].value === ':') {
                             token.value = lower === 'ref' ? 'Ref' : 'Note';
                         }
                   }
                   localOutput += token.value;
                   break;

             case TokenType.String:
                let val = token.value;
                if (val.startsWith("'") && !val.startsWith("'''")) {
                    const content = val.slice(1, -1);
                    const escaped = content.replace(/"/g, '\\"');
                    val = `"${escaped}"`;
                }
                localOutput += val;
                break;
                
             default:
                  localOutput += token.value;
                  break;
        }
        
        if (token.padRight) {
             localOutput += ' '.repeat(token.padRight);
        }
    }
    
    return localOutput;
}

function formatDataType(tokens: Token[]): string {
    let result = '';
    for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i];
        if (t.type === TokenType.Whitespace || t.type === TokenType.Comment) {
            continue;
        }
        
        let val = t.value;
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        
        if (result.length > 0) {
            const lastChar = result[result.length - 1];
            let needsSpace = true;
            
            if (t.type === TokenType.Symbol && (val === '(' || val === ')' || val === ',' || val === '[' || val === ']')) {
                needsSpace = false;
            }
            if (lastChar === '(' || lastChar === '[' || lastChar === '.') {
                needsSpace = false;
            }
            
            if (needsSpace) {
                result += ' ';
            }
        }
        result += val;
    }
    return result;
}
