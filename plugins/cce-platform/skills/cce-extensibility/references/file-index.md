# CCE Extension Point Asset File Index

This file maps each CCE extension point to its OpenAPI YAML specification.
All files are relative to `plugins/cce-platform/skills/cce-extensibility/`.

---

## Core Extension Points

Located in `assets/core/`:

| Extension Point | Description | File |
|:---|:---|:---|
| `sap.ccm.cart.cartCreation.beforeCartCreation` | Before a new cart is created | `assets/core/spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml` |
| `sap.ccm.cart.cartCreation.afterCartCreation` | After a new cart has been created | `assets/core/spi-cart-cartCreation-afterCartCreation-api-v1/spi-cart-cartCreation-afterCartCreation-api-v1.yaml` |
| `sap.ccm.cart.cartOperations.beforePerformCartOperations` | Before cart operations (add/update/remove entry) are executed | `assets/core/spi-cart-cartOperations-beforePerformCartOperations-api-v1/spi-cart-cartOperations-beforePerformCartOperations-api-v1.yaml` |
| `sap.ccm.cart.cartOperations.afterPerformCartOperations` | After cart operations have been executed | `assets/core/spi-cart-cartOperations-afterPerformCartOperations-api-v1/spi-cart-cartOperations-afterPerformCartOperations-api-v1.yaml` |
| `sap.ccm.tax.simulateTax.simulateTax` | Tax calculation for a cart | `assets/core/spi-tax-simulateTax-simulateTax-api-v1/spi-tax-simulateTax-simulateTax-api-v1.yaml` |
| `sap.ccm.calculation.performCalculation.performCalculation` | External calculation of prices, taxes, and discounts | `assets/core/spi-calculation-performCalculation-performCalculation-api-v1/spi-calculation-performCalculation-performCalculation-api-v1.yaml` |
| `sap.ccm.address.validateAddress.validate` | Address validation | `assets/core/spi-address-validateAddress-validate-api-v1/spi-address-validateAddress-validate-api-v1.yaml` |
| `sap.ccm.address.suggestAddress.suggest` | Address suggestion/autocomplete | `assets/core/spi-address-validateAddress-suggest-api-v1/spi-address-validateAddress-suggest-api-v1.yaml` |

---

## Summary

- **8 Core extension points**: 4 cart (before/after creation, before/after operations),
  1 tax, 1 calculation, 2 address (validate + suggest)
- **Total**: 8 OpenAPI YAML specifications

Only use extension points listed in this index. Do not infer or guess extension points
from naming patterns or product documentation alone.

CDC identity extension points (login, registration, password reset, etc.) are not bundled
in this skill. For CDC extensibility, refer to the official SAP Customer Data Cloud
documentation linked in `references/cce-extensibility-overview.md#official-documentation`.
