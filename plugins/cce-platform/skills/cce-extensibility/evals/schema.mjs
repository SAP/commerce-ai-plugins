// SPDX-License-Identifier: Apache-2.0
// Dependency-free validator for the OpenAPI 3.0 schema subset used by the bundled
// Core contracts. Errors follow the ajv shape ({ instancePath, keyword, params,
// message }) with allErrors semantics. Annotation keywords (description, example,
// readOnly, discriminator, ...) are ignored, as ajv does with strict: false.
import { isDeepStrictEqual } from 'node:util';

const DATE_TIME = /^\d\d\d\d-[0-1]\d-[0-3]\d[t\s](?:[0-2]\d:[0-5]\d:[0-5]\d|23:59:60)(?:\.\d+)?(?:z|[+-]\d\d(?::?\d\d)?)$/i;
const UUID = /^(?:urn:uuid:)?[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const FORMATS = {
  'date-time': value => DATE_TIME.test(value) && !Number.isNaN(Date.parse(value.replace(/^(\S+)\s/, '$1T').replace(/:60(?=[.zZ+-])/, ':59'))),
  uuid: value => UUID.test(value),
  'uri-reference': value => !/[\s\\<>"{}|^`]/.test(value) && URL.canParse(value, 'http://base.invalid/'),
  int32: () => true, int64: () => true, float: () => true, double: () => true,
};
const pointer = segment => String(segment).replaceAll('~', '~0').replaceAll('/', '~1');
const decode = segment => decodeURIComponent(segment).replaceAll('~1', '/').replaceAll('~0', '~');
const typeOf = value => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
const matchesType = (value, type) => type === 'integer' ? Number.isInteger(value)
  : type === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : typeOf(value) === type;

export function resolveRef(root, ref) {
  if (!ref.startsWith('#')) throw new Error('Only local $ref values are supported: ' + ref);
  let node = root;
  for (const segment of ref.slice(1).split('/').filter(Boolean)) {
    node = node?.[decode(segment)];
    if (node === undefined) throw new Error("can't resolve reference " + ref);
  }
  return node;
}

// Returns a validate(data) function with ajv-compatible `.errors`.
export function compile(schema, root = schema) {
  function check(node, data, path, errors) {
    if (node === true || node === undefined) return;
    if (node === false) { errors.push({ instancePath: path, keyword: 'false schema', params: {}, message: 'boolean schema is false' }); return; }
    const fail = (keyword, params, message) => errors.push({ instancePath: path, keyword, params, message });
    if (node.$ref) { check(resolveRef(root, node.$ref), data, path, errors); return; }
    if (node.type && !(node.nullable && data === null)) {
      const types = [].concat(node.type);
      if (!types.some(type => matchesType(data, type))) { fail('type', { type: node.type }, 'must be ' + types.join(',')); }
    }
    if (node.enum && !node.enum.some(value => isDeepStrictEqual(value, data))) fail('enum', { allowedValues: node.enum }, 'must be equal to one of the allowed values');
    if (typeof data === 'number') {
      const exclusive = node.exclusiveMinimum === true;
      if (typeof node.minimum === 'number' && (exclusive ? data <= node.minimum : data < node.minimum)) {
        fail(exclusive ? 'exclusiveMinimum' : 'minimum', { comparison: exclusive ? '>' : '>=', limit: node.minimum }, 'must be ' + (exclusive ? '>' : '>=') + ' ' + node.minimum);
      }
      if (typeof node.exclusiveMinimum === 'number' && data <= node.exclusiveMinimum) fail('exclusiveMinimum', { comparison: '>', limit: node.exclusiveMinimum }, 'must be > ' + node.exclusiveMinimum);
      const exclusiveMax = node.exclusiveMaximum === true;
      if (typeof node.maximum === 'number' && (exclusiveMax ? data >= node.maximum : data > node.maximum)) {
        fail(exclusiveMax ? 'exclusiveMaximum' : 'maximum', { comparison: exclusiveMax ? '<' : '<=', limit: node.maximum }, 'must be ' + (exclusiveMax ? '<' : '<=') + ' ' + node.maximum);
      }
      if (typeof node.exclusiveMaximum === 'number' && data >= node.exclusiveMaximum) fail('exclusiveMaximum', { comparison: '<', limit: node.exclusiveMaximum }, 'must be < ' + node.exclusiveMaximum);
    }
    if (typeof data === 'string') {
      const length = [...data].length;
      if (node.minLength !== undefined && length < node.minLength) fail('minLength', { limit: node.minLength }, 'must NOT have fewer than ' + node.minLength + ' characters');
      if (node.maxLength !== undefined && length > node.maxLength) fail('maxLength', { limit: node.maxLength }, 'must NOT have more than ' + node.maxLength + ' characters');
      if (node.pattern !== undefined && !new RegExp(node.pattern, 'u').test(data)) fail('pattern', { pattern: node.pattern }, 'must match pattern "' + node.pattern + '"');
      if (node.format !== undefined) {
        const format = FORMATS[node.format];
        if (!format) throw new Error('unknown format "' + node.format + '"');
        if (!format(data)) fail('format', { format: node.format }, 'must match format "' + node.format + '"');
      }
    }
    if (Array.isArray(data)) {
      if (node.minItems !== undefined && data.length < node.minItems) fail('minItems', { limit: node.minItems }, 'must NOT have fewer than ' + node.minItems + ' items');
      if (node.maxItems !== undefined && data.length > node.maxItems) fail('maxItems', { limit: node.maxItems }, 'must NOT have more than ' + node.maxItems + ' items');
      if (node.items !== undefined) data.forEach((item, index) => check(node.items, item, path + '/' + index, errors));
    }
    if (typeOf(data) === 'object') {
      for (const name of node.required ?? []) {
        if (!Object.hasOwn(data, name)) fail('required', { missingProperty: name }, "must have required property '" + name + "'");
      }
      const properties = node.properties ?? {};
      for (const [name, value] of Object.entries(data)) {
        if (Object.hasOwn(properties, name)) check(properties[name], value, path + '/' + pointer(name), errors);
        else if (node.additionalProperties === false) fail('additionalProperties', { additionalProperty: name }, 'must NOT have additional properties');
        else if (typeof node.additionalProperties === 'object') check(node.additionalProperties, value, path + '/' + pointer(name), errors);
      }
    }
    for (const branch of node.allOf ?? []) check(branch, data, path, errors);
    for (const keyword of ['anyOf', 'oneOf']) {
      if (!node[keyword]) continue;
      const branchErrors = [], passing = [];
      node[keyword].forEach((branch, index) => {
        const local = [];
        check(branch, data, path, local);
        if (local.length) branchErrors.push(...local); else passing.push(index);
      });
      if (keyword === 'anyOf' ? passing.length > 0 : passing.length === 1) continue;
      errors.push(...branchErrors);
      if (keyword === 'anyOf') fail('anyOf', {}, 'must match a schema in anyOf');
      else fail('oneOf', { passingSchemas: passing.length ? passing : null }, 'must match exactly one schema in oneOf');
    }
    if (node.not !== undefined) {
      const local = [];
      check(node.not, data, path, local);
      if (!local.length) fail('not', {}, 'must NOT be valid');
    }
  }
  const validate = data => {
    const errors = [];
    check(schema, data, '', errors);
    validate.errors = errors.length ? errors : null;
    return !errors.length;
  };
  return validate;
}

export function errorsText(errors, { separator = ', ' } = {}) {
  return errors?.length ? errors.map(error => 'data' + error.instancePath + ' ' + error.message).join(separator) : 'No errors';
}
