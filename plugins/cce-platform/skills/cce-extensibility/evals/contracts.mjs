// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import { loadCoreYaml, readMetadata } from '../scripts/generate-file-index.mjs';
import { compile, errorsText } from './schema.mjs';

const cache = new Map();

export function contract(file) {
  if (!/^(spi-[A-Za-z]+-[A-Za-z]+-[A-Za-z]+-api-v1)\/\1[.]yaml$/.test(file)) throw new Error('Not a bundled Core contract: ' + file);
  if (cache.has(file)) return cache.get(file);
  const text = readFileSync(new URL('../assets/core/' + file, import.meta.url), 'utf8');
  const spec = loadCoreYaml(text);
  const metadata = readMetadata(text, file);
  const operation = Object.values(spec.paths).flatMap(Object.values).find(value => value?.requestBody);
  const request = operation.requestBody.content['application/json'];
  const success = operation.responses['200'].content['application/json'];
  // Local $refs resolve against the whole OpenAPI document.
  const validator = schema => compile(schema, spec);
  const value = {
    spec, metadata, operation,
    requestExamples: Object.values(request.examples ?? {}).map(example => example.value),
    responseExamples: Object.values(success.examples ?? {}).map(example => example.value),
    request: validator(request.schema), response: validator(success.schema),
    schema(name) { return validator({ $ref: '#/components/schemas/' + name }); },
    error(validate) { return errorsText(validate.errors, { separator: '; ' }); },
  };
  cache.set(file, value);
  return value;
}

export function validatePair(file, request, response) {
  const selected = contract(file);
  if (!selected.request(request)) return { passed: false, message: 'Invalid request: ' + selected.error(selected.request) };
  if (request?.extensibilityContext?.extensionPointId !== selected.metadata.id) {
    return { passed: false, message: 'Request does not use the asset-declared extensionPointId' };
  }
  // Known source oneOf overlap: validate the exact provider branch, not an anyOf rewrite.
  const providers = {
    'spi-tax-simulateTax-simulateTax-api-v1/spi-tax-simulateTax-simulateTax-api-v1.yaml': ['simulateTax', 'UpdateTaxOperationInput'],
    'spi-address-validateAddress-validate-api-v1/spi-address-validateAddress-validate-api-v1.yaml': ['validate', 'ValidateAddressOperationInput'],
    'spi-calculation-performCalculation-performCalculation-api-v1/spi-calculation-performCalculation-performCalculation-api-v1.yaml': ['passCalculationResult', 'PassCalculationOperationInput'],
  };
  const provider = providers[file];
  if (provider) {
    if (!Array.isArray(response?.operations) || response.operations.length !== 1 || Object.hasOwn(response, 'error')) return { passed: false, message: 'Expected one meaningful provider result, without a simultaneous business error' };
    const operation = response.operations[0];
    const validate = selected.schema(provider[1]);
    if (operation?.operationId !== provider[0] || !validate(operation)) return { passed: false, message: 'Invalid selected provider result: ' + selected.error(validate) };
    if (selected.response(response)) return { passed: true, message: 'Request and provider response validate' };
    const errors = selected.response.errors;
    const overlap = errors?.some(error => error.keyword === 'oneOf' && error.instancePath === '/operations/0' && JSON.stringify(error.params.passingSchemas) === '[0,1]');
    const onlyKnownErrors = errors?.every(error =>
      (error.keyword === 'oneOf' && error.instancePath === '/operations/0' && JSON.stringify(error.params.passingSchemas) === '[0,1]') ||
      (error.keyword === 'required' && error.instancePath === '' && error.params.missingProperty === 'error') ||
      (error.keyword === 'oneOf' && error.instancePath === '' && error.params.passingSchemas === null));
    if (!overlap || !onlyKnownErrors) return { passed: false, message: 'Response fails beyond the recorded provider union overlap: ' + selected.error(selected.response) };
    return { passed: true, message: 'Request and selected provider branch validate; full response oneOf has the recorded addMessages overlap' };
  }
  if (selected.response(response)) return { passed: true, message: 'Request and response match the bundled contract' };
  return { passed: false, message: 'Invalid response: ' + selected.error(selected.response) };
}
