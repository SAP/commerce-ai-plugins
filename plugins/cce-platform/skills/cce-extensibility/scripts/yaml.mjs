// SPDX-License-Identifier: Apache-2.0
// Dependency-free reader for the YAML subset used by the bundled OpenAPI contracts:
// block mappings/sequences, plain/quoted/block scalars and single-line flow collections.
// Anchors, aliases, tags, complex keys and multi-line flow collections are rejected.

export class YamlError extends Error {
  constructor(reason, line, column) {
    super(reason + ' (' + (line + 1) + ':' + (column + 1) + ')');
    this.reason = reason;
    this.mark = { line, column };
  }
}

const NULL = /^(?:~|null|Null|NULL)$/;
const TRUE = /^(?:true|True|TRUE)$/;
const FALSE = /^(?:false|False|FALSE)$/;
const INT = /^[-+]?(?:0|[1-9][0-9]*)$/;
const FLOAT = /^[-+]?(?:[0-9]+)?(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/;

function resolvePlain(raw) {
  if (raw === '' || NULL.test(raw)) return null;
  if (TRUE.test(raw)) return true;
  if (FALSE.test(raw)) return false;
  if (/^[-+]?0x[0-9a-fA-F_]+$/.test(raw)) return Number.parseInt(raw.replaceAll('_', ''), 16);
  if (/^[-+]?0o[0-7_]+$/.test(raw)) return (raw.startsWith('-') ? -1 : 1) * Number.parseInt(raw.replace(/^[-+]?0o/, '').replaceAll('_', ''), 8);
  if (INT.test(raw)) return Number(raw);
  if (/^[-+]?\.(?:inf|Inf|INF)$/.test(raw)) return raw.startsWith('-') ? -Infinity : Infinity;
  if (/^\.(?:nan|NaN|NAN)$/.test(raw)) return Number.NaN;
  if (/[0-9]/.test(raw) && FLOAT.test(raw)) return Number(raw);
  return raw;
}

const ESCAPES = { '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
  ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };

export function parseYaml(text, { onWarning } = {}) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.length > 1 && lines.at(-1) === '') lines.pop();
  let index = 0;

  const fail = (reason, line = index, column = 0) => { throw new YamlError(reason, line, column); };
  const indentOf = (line) => line.length - line.trimStart().length;
  const blank = (line) => /^\s*(?:#.*)?$/.test(line);
  for (const [number, line] of lines.entries()) if (/^ *\t/.test(line) && !blank(line)) fail('tab characters must not be used in indentation', number, 0);

  function nextContent() {
    while (index < lines.length && blank(lines[index])) index++;
    if (index < lines.length && /^(?:---|\.\.\.)(?:\s|$)/.test(lines[index])) {
      if (lines[index].startsWith('...') || index > 0 && lines.slice(0, index).some(line => !blank(line))) fail('multiple documents are not supported');
      lines[index] = lines[index].slice(3);
      return nextContent();
    }
    return index < lines.length ? index : -1;
  }

  // Strip a trailing comment from a plain/flow remainder outside quotes.
  function stripComment(value) {
    let quote = null;
    for (let position = 0; position < value.length; position++) {
      const character = value[position];
      if (quote) {
        if (quote === '"' && character === '\\') position++;
        else if (character === quote) quote = null;
      } else if (character === '"' || character === "'") {
        if (position === 0 || /[\s[{,:]/.test(value[position - 1])) quote = character;
      } else if (character === '#' && (position === 0 || /\s/.test(value[position - 1]))) return value.slice(0, position).trimEnd();
    }
    return value.trimEnd();
  }

  // Locate a block mapping separator (": " or ":" at end) outside quotes.
  function mappingKey(content) {
    if (content.startsWith('"') || content.startsWith("'")) {
      const quote = content[0];
      let position = 1;
      for (; position < content.length; position++) {
        if (quote === '"' && content[position] === '\\') { position++; continue; }
        if (content[position] === quote) {
          if (quote === "'" && content[position + 1] === "'") { position++; continue; }
          break;
        }
      }
      if (position >= content.length) return null;
      const after = content.slice(position + 1).trimStart();
      if (!after.startsWith(':') || !(after.length === 1 || /\s/.test(after[1]))) return null;
      const key = quote === '"' ? doubleQuoted(content.slice(1, position)) : content.slice(1, position).replaceAll("''", "'");
      return { key, rest: after.slice(1) };
    }
    if (/^[[{]/.test(content) || /^(?:[?&*!|>%@`]|- |-$)/.test(content)) return null;
    for (let position = 0; position < content.length; position++) {
      if (content[position] === '#' && position > 0 && /\s/.test(content[position - 1])) return null;
      if (content[position] === ':' && (position + 1 === content.length || /\s/.test(content[position + 1]))) {
        const raw = content.slice(0, position).trimEnd();
        return { key: String(resolvePlain(raw)), rest: content.slice(position + 1) };
      }
    }
    return null;
  }

  function doubleQuoted(body, line = index) {
    let result = '';
    for (let position = 0; position < body.length; position++) {
      const character = body[position];
      if (character !== '\\') { result += character; continue; }
      const code = body[++position];
      if (code in ESCAPES) result += ESCAPES[code];
      else if (code === 'x' || code === 'u' || code === 'U') {
        const length = { x: 2, u: 4, U: 8 }[code];
        const hex = body.slice(position + 1, position + 1 + length);
        if (!new RegExp('^[0-9a-fA-F]{' + length + '}$').test(hex)) fail('invalid escape sequence', line);
        result += String.fromCodePoint(Number.parseInt(hex, 16));
        position += length;
      } else fail('unknown escape sequence', line);
    }
    return result;
  }

  // Multi-line quoted scalar starting at column `start` of the current line.
  function quoted(start, parentIndent) {
    const quote = lines[index][start];
    const segments = [];
    let line = index, text = lines[index].slice(start + 1), first = true;
    for (;;) {
      let position = 0, closed = -1;
      for (; position < text.length; position++) {
        if (quote === '"' && text[position] === '\\') { position++; continue; }
        if (text[position] === quote) {
          if (quote === "'" && text[position + 1] === "'") { position++; continue; }
          closed = position; break;
        }
      }
      if (closed >= 0) {
        segments.push({ text: first ? text.slice(0, closed) : text.slice(0, closed).trimStart(), first });
        const rest = stripComment(text.slice(closed + 1));
        if (rest.trim()) fail('unexpected content after quoted scalar', line, start);
        index = line + 1;
        break;
      }
      segments.push({ text: first ? text : text.trimStart(), first });
      first = false;
      if (++line >= lines.length) fail('unexpected end of the stream within a quoted scalar', line - 1, start);
      text = lines[line];
      if (text.trim() && indentOf(text) <= parentIndent) {
        // Recoverable only for an escaped double-quoted continuation ("...\ / \ ..."),
        // which the bundled Core specs contain; anything else is fatal.
        const escaped = quote === '"' && lines[line - 1].trimEnd().endsWith('\\') && text.trimStart().startsWith('\\ ');
        const warning = new YamlError('deficient indentation', line, indentOf(text));
        if (!escaped) throw warning;
        onWarning?.(warning);
      }
    }
    // Fold: line breaks become spaces, empty lines become newlines; an escaped
    // line break in double quotes joins without a space.
    let result = '', pendingBreaks = 0, joinNext = false;
    for (const [number, segment] of segments.entries()) {
      let part = segment.text;
      const last = number === segments.length - 1;
      if (!segment.first && !part.trim() && !last) { pendingBreaks++; continue; }
      if (number > 0) {
        if (joinNext) joinNext = false;
        else result += pendingBreaks ? '\n'.repeat(pendingBreaks) : ' ';
        pendingBreaks = 0;
      }
      if (!last) {
        if (quote === '"' && /(?:^|[^\\])(?:\\\\)*\\$/.test(part)) { part = part.slice(0, -1); joinNext = true; }
        else part = part.replace(/[ \t]+$/, '');
      }
      result += quote === '"' ? doubleQuoted(part, index) : part.replaceAll("''", "'");
    }
    return result;
  }

  function blockScalar(header, parentIndent) {
    const match = /^([|>])([-+]?)([1-9]?)([-+]?)\s*(?:#.*)?$/.exec(header);
    if (!match || (match[2] && match[4])) fail('invalid block scalar header');
    const folded = match[1] === '>', chomp = match[2] || match[4];
    let contentIndent = match[3] ? parentIndent + Number(match[3]) : null;
    const body = [];
    index++;
    while (index < lines.length) {
      const line = lines[index];
      if (!line.trim()) { body.push(contentIndent !== null && line.length > contentIndent ? line.slice(contentIndent) : ''); index++; continue; }
      const indent = indentOf(line);
      if (contentIndent === null) {
        if (indent <= parentIndent) break;
        contentIndent = indent;
      }
      if (indent < contentIndent) break;
      body.push(line.slice(contentIndent));
      index++;
    }
    let trailing = 0;
    while (body.length && body.at(-1) === '') { body.pop(); trailing++; }
    let text = '';
    if (!folded) text = body.join('\n');
    else {
      // YAML folding: a single break between two normal lines becomes a space; with
      // n empty lines in between it becomes n newlines; around more-indented lines
      // (leading whitespace) every break is preserved.
      let previous = null, empty = 0;
      for (const line of body) {
        if (line === '') { empty++; continue; }
        if (previous !== null) {
          const normal = !/^\s/.test(previous) && !/^\s/.test(line);
          text += normal ? (empty ? '\n'.repeat(empty) : ' ') : '\n'.repeat(empty + 1);
        } else text += '\n'.repeat(empty);
        text += line;
        previous = line;
        empty = 0;
      }
    }
    if (chomp === '-') return text;
    if (chomp === '+') return body.length ? text + '\n'.repeat(trailing + 1) : '\n'.repeat(trailing);
    return body.length ? text + '\n' : '';
  }

  function plainMultiline(first, parentIndent) {
    const parts = [first];
    let breaks = 0;
    index++;
    while (index < lines.length) {
      const line = lines[index];
      if (blank(line) && !/^\s*#/.test(line)) { breaks++; index++; continue; }
      if (indentOf(line) <= parentIndent || /^\s*#/.test(line)) break;
      const content = stripComment(line.trim());
      if (mappingKey(content)) fail('mapping values are not allowed in a multi-line plain scalar', index, indentOf(line));
      parts.push((breaks ? '\n'.repeat(breaks) : ' ') + content);
      breaks = 0;
      index++;
    }
    return parts.join('');
  }

  function flow(text, line, column) {
    let position = 0;
    const space = () => { while (position < text.length && /\s/.test(text[position])) position++; };
    function scalarToken(inMapping) {
      const character = text[position];
      if (character === '"' || character === "'") {
        let end = position + 1;
        for (; end < text.length; end++) {
          if (character === '"' && text[end] === '\\') { end++; continue; }
          if (text[end] === character) {
            if (character === "'" && text[end + 1] === "'") { end++; continue; }
            break;
          }
        }
        if (end >= text.length) fail('unterminated quoted scalar in flow collection', line, column + position);
        const body = text.slice(position + 1, end);
        position = end + 1;
        return { value: character === '"' ? doubleQuoted(body, line) : body.replaceAll("''", "'"), quoted: true };
      }
      let end = position;
      while (end < text.length && !/[,\]}]/.test(text[end]) && !(text[end] === ':' && (inMapping || /[\s,\]}]/.test(text[end + 1] ?? ' ')) && /[\s,\]}]/.test(text[end + 1] ?? ' '))) end++;
      const raw = text.slice(position, end).trim();
      position = end;
      return { value: resolvePlain(raw), raw, quoted: false };
    }
    function value(inMapping = false) {
      space();
      const character = text[position];
      if (character === '[') {
        position++;
        const items = [];
        for (;;) {
          space();
          if (text[position] === ']') { position++; return items; }
          items.push(value());
          space();
          if (text[position] === ',') { position++; continue; }
          if (text[position] === ']') { position++; return items; }
          fail('missed comma between flow collection entries', line, column + position);
        }
      }
      if (character === '{') {
        position++;
        const object = {};
        for (;;) {
          space();
          if (text[position] === '}') { position++; return object; }
          const keyToken = /[[{]/.test(text[position]) ? fail('complex keys are not supported', line, column + position) : scalarToken(true);
          const key = keyToken.quoted ? keyToken.value : String(keyToken.value);
          space();
          let item = null;
          if (text[position] === ':') { position++; item = value(true); }
          if (Object.hasOwn(object, key)) fail('duplicated mapping key', line, column + position);
          object[key] = item;
          space();
          if (text[position] === ',') { position++; continue; }
          if (text[position] === '}') { position++; return object; }
          fail('missed comma between flow collection entries', line, column + position);
        }
      }
      if (character === undefined) fail('unexpected end of flow collection', line, column + position);
      return scalarToken(inMapping).value;
    }
    const result = value();
    space();
    if (position < text.length) fail('unexpected content after flow collection', line, column + position);
    return result;
  }

  // Parse the value that follows "key:" or "- " (rest of the line), owned by indent `parentIndent`.
  function inlineValue(rest, column, parentIndent) {
    const trimmed = rest.trimStart();
    const start = column + (rest.length - trimmed.length);
    const content = stripComment(trimmed);
    if (!content) {
      index++;
      const next = nextContent();
      if (next < 0) return null;
      const indent = indentOf(lines[next]);
      if (indent > parentIndent) return block(indent);
      if (indent === parentIndent && /^-(?:\s|$)/.test(lines[next].slice(indent)) && !inSequence.has(parentIndent)) return sequence(indent);
      return null;
    }
    if (/^[&*!]/.test(content)) fail('anchors, aliases and tags are not supported', index, start);
    if (content[0] === '|' || content[0] === '>') return blockScalar(content, parentIndent);
    if (content[0] === '"' || content[0] === "'") return quoted(start, parentIndent);
    if (content[0] === '[' || content[0] === '{') {
      const result = flow(content, index, start);
      index++;
      return result;
    }
    const startLine = index;
    const raw = plainMultiline(content, parentIndent);
    return index - startLine > 1 ? raw : resolvePlain(raw);
  }

  const inSequence = new Set();

  function mapping(indent) {
    const object = {};
    for (;;) {
      const next = nextContent();
      if (next < 0) break;
      const line = lines[next];
      const current = indentOf(line);
      if (current < indent) break;
      if (current > indent) fail('bad indentation of a mapping entry', next, current);
      const entry = mappingKey(line.slice(indent));
      if (!entry) {
        if (/^-(?:\s|$)/.test(line.slice(indent))) break;
        fail('can not read a block mapping entry; a multiline key may not be an implicit key', next, indent);
      }
      if (entry.key === '<<') fail('merge keys are not supported', next, indent);
      if (Object.hasOwn(object, entry.key)) fail('duplicated mapping key', next, indent);
      const column = line.length - entry.rest.length;
      object[entry.key] = inlineValue(entry.rest, column, indent);
    }
    return object;
  }

  function sequence(indent) {
    const items = [];
    inSequence.add(indent);
    try {
      for (;;) {
        const next = nextContent();
        if (next < 0) break;
        const line = lines[next];
        const current = indentOf(line);
        if (current < indent) break;
        if (current > indent || !/^-(?:\s|$)/.test(line.slice(indent))) {
          if (current === indent) break;
          fail('bad indentation of a sequence entry', next, current);
        }
        const rest = line.slice(indent + 1);
        const content = rest.trimStart();
        if (!content || content.startsWith('#')) { items.push(inlineValue('', indent + 1, indent)); continue; }
        const column = indent + 1 + (rest.length - content.length);
        if (mappingKey(content) || /^-(?:\s|$)/.test(content)) {
          // Compact nested collection: re-read this line as if the dash were a space.
          lines[next] = ' '.repeat(column) + content;
          items.push(block(column));
        } else items.push(inlineValue(rest, indent + 1, indent));
      }
    } finally { inSequence.delete(indent); }
    return items;
  }

  function block(indent) {
    const content = lines[index].slice(indent);
    if (/^-(?:\s|$)/.test(content)) return sequence(indent);
    if (mappingKey(content)) return mapping(indent);
    return inlineValue(content, indent, indent - 1);
  }

  const first = nextContent();
  if (first < 0) return null;
  if (indentOf(lines[first]) !== 0) fail('the document root must not be indented', first, indentOf(lines[first]));
  const result = block(0);
  const trailing = nextContent();
  if (trailing >= 0) fail('end of the stream or a document separator is expected', trailing, indentOf(lines[trailing]));
  return result;
}
