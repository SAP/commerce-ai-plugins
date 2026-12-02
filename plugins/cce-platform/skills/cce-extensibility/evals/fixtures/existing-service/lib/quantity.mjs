// SPDX-License-Identifier: Apache-2.0
export function normalizeQuantity(value) {
  const quantity = Number(value);
  return Number.isSafeInteger(quantity) && quantity >= 0 ? quantity : 0;
}
