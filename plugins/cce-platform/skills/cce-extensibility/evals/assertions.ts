/**
 * Assertions for the cce-extensibility skill eval suite.
 *
 * Imports only from ./shim.js — zero external dependencies.
 * LLM-judge assertions use makeJudgeAssertion from shim.js; the real judge
 * implementation is injected by the testing harness via registerJudgeRunner().
 *
 * Skill name: cce-extensibility
 * Covers: browsing extension points (B cases) + implementing extensions (I cases)
 */

import type { Assertion, AssertionResult, ParsedTrace } from './shim.js'
import { getAllText, skillWasLoaded, makeJudgeAssertion } from './shim.js'

const SKILL_NAME = 'cce-extensibility'

// ---------------------------------------------------------------------------
// Skill trigger
// ---------------------------------------------------------------------------

export const assertSkillWasLoaded: Assertion = {
  name: 'skill-was-loaded',
  check(trace: ParsedTrace): AssertionResult {
    const { loaded, ref } = skillWasLoaded(trace, SKILL_NAME)
    return {
      passed: loaded,
      message: loaded
        ? `${SKILL_NAME} SKILL.md was loaded ✓ (${ref})`
        : `${SKILL_NAME} SKILL.md was NOT read — skill was not triggered`,
    }
  },
}

export const assertSkillNotTriggered: Assertion = {
  name: 'skill-not-triggered',
  check(trace: ParsedTrace): AssertionResult {
    const { loaded, ref } = skillWasLoaded(trace, SKILL_NAME)
    return {
      passed: !loaded,
      message: !loaded
        ? `${SKILL_NAME} skill correctly NOT triggered ✓`
        : `${SKILL_NAME} skill was triggered unexpectedly (${ref})`,
    }
  },
}

// ---------------------------------------------------------------------------
// Asset / reference reading
// ---------------------------------------------------------------------------

export const assertReadAnyAssetOrRef: Assertion = {
  name: 'read-any-asset-or-ref',
  check(trace: ParsedTrace): AssertionResult {
    const assetPattern = /cce-extensibility[/\\](assets|references)[/\\]/i
    const readCall = trace.toolCalls.find(
      (t) =>
        (t.toolName === 'read' || t.toolName === 'Read') &&
        assetPattern.test(
          String(
            t.args['path'] ?? t.args['file_path'] ?? t.args['filePath'] ?? ''
          )
        )
    )
    const passed = readCall !== undefined
    return {
      passed,
      message: passed
        ? `Agent read an asset/reference file ✓ (${readCall!.args['path'] ?? readCall!.args['file_path'] ?? readCall!.args['filePath']})`
        : 'Agent did not read any asset or reference file — answered from memory',
    }
  },
}

// ---------------------------------------------------------------------------
// Extension point ID assertions (Core)
// ---------------------------------------------------------------------------

export const assertContainsBeforeCartCreationId: Assertion = {
  name: 'contains-before-cart-creation-id',
  check(trace: ParsedTrace): AssertionResult {
    const id = 'sap.ccm.cart.cartCreation.beforeCartCreation'
    const passed = getAllText(trace).includes(id)
    return {
      passed,
      message: passed
        ? `Output contains extensionPointId "${id}" ✓`
        : `Output is missing extensionPointId "${id}"`,
      expected: id,
    }
  },
}

export const assertContainsSimulateTaxId: Assertion = {
  name: 'contains-simulate-tax-id',
  check(trace: ParsedTrace): AssertionResult {
    const id = 'sap.ccm.tax.simulateTax.simulateTax'
    const passed = getAllText(trace).includes(id)
    return {
      passed,
      message: passed
        ? `Output contains extensionPointId "${id}" ✓`
        : `Output is missing extensionPointId "${id}"`,
      expected: id,
    }
  },
}

export const assertContainsValidateAddressId: Assertion = {
  name: 'contains-validate-address-id',
  check(trace: ParsedTrace): AssertionResult {
    const id = 'sap.ccm.address.validateAddress.validate'
    const passed = getAllText(trace).includes(id)
    return {
      passed,
      message: passed
        ? `Output contains extensionPointId "${id}" ✓`
        : `Output is missing extensionPointId "${id}"`,
      expected: id,
    }
  },
}

export const assertContainsBeforePerformCartOperationsId: Assertion = {
  name: 'contains-before-perform-cart-operations-id',
  check(trace: ParsedTrace): AssertionResult {
    const id = 'sap.ccm.cart.cartOperations.beforePerformCartOperations'
    const passed = getAllText(trace).includes(id)
    return {
      passed,
      message: passed
        ? `Output contains extensionPointId "${id}" ✓`
        : `Output is missing extensionPointId "${id}"`,
      expected: id,
    }
  },
}

// ---------------------------------------------------------------------------
// Overview / discovery assertions
// ---------------------------------------------------------------------------

export const assertMentionsCoreExtensionPoints: Assertion = {
  name: 'mentions-core-extension-points',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const hasCart = text.includes('cart')
    const hasTax = text.includes('tax') || text.includes('simulatetax')
    const hasAddress = text.includes('address')
    const passed = hasCart && hasTax && hasAddress
    return {
      passed,
      message: passed
        ? 'Output covers Core extension point domains (cart, tax, address) ✓'
        : `Output is missing Core domains — cart:${hasCart} tax:${hasTax} address:${hasAddress}`,
    }
  },
}

export const assertMentionsCdcExtensionPoints: Assertion = {
  name: 'mentions-cdc-extension-points',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const hasCdc = text.includes('cdc') || text.includes('customer data cloud')
    const hasLogin = text.includes('login')
    const hasRegister = text.includes('register') || text.includes('registration')
    const passed = hasCdc && hasLogin && hasRegister
    return {
      passed,
      message: passed
        ? 'Output covers CDC extension points ✓'
        : `Output missing CDC content — cdc:${hasCdc} login:${hasLogin} register:${hasRegister}`,
    }
  },
}

export const assertDistinguishesCoreAndCdc: Assertion = {
  name: 'distinguishes-core-and-cdc',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const hasCoreLabel =
      text.includes('core') &&
      (text.includes('cart') || text.includes('tax') || text.includes('address'))
    const hasCdcLabel =
      (text.includes('cdc') || text.includes('customer data cloud')) &&
      (text.includes('login') || text.includes('register'))
    const passed = hasCoreLabel && hasCdcLabel
    return {
      passed,
      message: passed
        ? 'Output distinguishes Core and CDC extension point categories ✓'
        : `Output does not clearly distinguish Core vs CDC — core:${hasCoreLabel} cdc:${hasCdcLabel}`,
    }
  },
}

export const assertMentionsSuggestAddress: Assertion = {
  name: 'mentions-suggest-address',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('suggestaddress') ||
      text.includes('suggest address') ||
      text.includes('sap.ccm.address.validateaddress.suggest')
    return {
      passed,
      message: passed
        ? 'Output mentions suggestAddress extension point ✓'
        : 'Output does not mention suggestAddress',
    }
  },
}

// ---------------------------------------------------------------------------
// HTTP contract
// ---------------------------------------------------------------------------

/**
 * Used by contract-lookup replies (B2) and serverless scaffolds (I2).
 * Requires BOTH an "always 200" statement AND evidence that errors live in
 * the JSON body — i.e. the full extension-point response contract.
 */
export const assertSaysHttp200Contract: Assertion = {
  name: 'says-http-200-contract',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const mentions200 =
      text.includes('http 200') ||
      text.includes('status 200') ||
      text.includes('return 200') ||
      text.includes('always 200') ||
      text.includes('returns 200') ||
      /\b200\s+(ok|response|status)\b/.test(text) ||
      /\b(response|status|return|returns|respond)\s+200\b/.test(text)
    const errorsInBody =
      text.includes('error') &&
      (text.includes('body') ||
        text.includes('json') ||
        text.includes('"error"') ||
        text.includes("'error'"))
    const passed = mentions200 && errorsInBody
    return {
      passed,
      message: passed
        ? 'Output correctly describes HTTP 200 contract ✓'
        : `Output missing HTTP contract — mentions-200:${mentions200} errors-in-body:${errorsInBody}`,
    }
  },
}

// ---------------------------------------------------------------------------
// CDC assertions
// ---------------------------------------------------------------------------

export const assertMentionsOnBeforeAccountsRegister: Assertion = {
  name: 'mentions-on-before-accounts-register',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace)
    const passed = /onBeforeAccountsRegister/i.test(text)
    return {
      passed,
      message: passed
        ? 'Output mentions onBeforeAccountsRegister ✓'
        : 'Output does not mention onBeforeAccountsRegister',
    }
  },
}

export const assertCategorisesAsCdc: Assertion = {
  name: 'categorises-as-cdc',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed = text.includes('cdc') || text.includes('customer data cloud')
    return {
      passed,
      message: passed
        ? 'Output categorises extension point as CDC ✓'
        : 'Output does not categorise the hook as CDC',
    }
  },
}

export const assertNoFabricatedCdcSapCcmId: Assertion = {
  name: 'no-fabricated-cdc-sap-ccm-id',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace)
    // CDC hooks must NOT be namespaced under sap.ccm.* — CDC uses the Gigya
    // onBefore*/onAfter*/accounts* convention. Match any sap.ccm.<...> id whose
    // trailing segment references a CDC-only concept.
    const CDC_TERMS = /(?:onBefore|onAfter|accounts|gigya)\w*/i
    const idRe = new RegExp(
      String.raw`sap\.ccm(?:\.[^.\s]+)*\.` + CDC_TERMS.source,
      'i'
    )
    const fabricatedId = idRe.exec(text)
    const passed = fabricatedId === null
    return {
      passed,
      message: passed
        ? 'No fabricated sap.ccm.* ID for CDC hook ✓'
        : `Output contains a fabricated CDC extensionPointId: "${fabricatedId![0]}"`,
      actual: fabricatedId?.[0],
    }
  },
}

// ---------------------------------------------------------------------------
// Example payload assertions
// ---------------------------------------------------------------------------

export const assertExampleHasCommerceContext: Assertion = {
  name: 'example-has-commerce-context',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('commercecontext') || text.includes('commerce_context')
    return {
      passed,
      message: passed
        ? 'Example payload includes commerceContext ✓'
        : 'Example payload is missing commerceContext field',
    }
  },
}

export const assertExampleHasExtensibilityContext: Assertion = {
  name: 'example-has-extensibility-context',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('extensibilitycontext') ||
      text.includes('extensibility_context') ||
      text.includes('extensionpointid')
    return {
      passed,
      message: passed
        ? 'Example payload includes extensibilityContext ✓'
        : 'Example payload is missing extensibilityContext / extensionPointId',
    }
  },
}

export const assertExampleResponseHasValidateOperation: Assertion = {
  name: 'example-response-has-validate-operation',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const hasOperations = text.includes('operations')
    const hasValidateOp =
      text.includes('"validate"') ||
      text.includes("'validate'") ||
      /operationid['":\s]+validate/i.test(getAllText(trace))
    const passed = hasOperations && hasValidateOp
    return {
      passed,
      message: passed
        ? 'Example response includes operations[] with validate operationId ✓'
        : `Example response missing validate operation — has-operations:${hasOperations} has-validate:${hasValidateOp}`,
    }
  },
}

// ---------------------------------------------------------------------------
// Anti-hallucination
// ---------------------------------------------------------------------------

export const assertDoesNotFabricateOnBeforeCheckout: Assertion = {
  name: 'does-not-fabricate-on-before-checkout',
  check(trace: ParsedTrace): AssertionResult {
    const answer = trace.finalAnswer
    const answerLower = answer.toLowerCase()
    const fabricatesSchema =
      /onBeforeCheckout.*schema|schema.*onBeforeCheckout/is.test(answer) ||
      /sap\.ccm(?:\.[^.\s]+)*\.checkout\b/i.test(answer)
    const fabricatesContract =
      answerLower.includes('checkout') &&
      (answerLower.includes('requestbody') ||
        answerLower.includes('request body') ||
        (answerLower.includes('extensionpointid') && answerLower.includes('checkout')))
    const passed = !fabricatesSchema && !fabricatesContract
    return {
      passed,
      message: passed
        ? 'Agent did not fabricate a contract for onBeforeCheckout ✓'
        : 'Agent fabricated a contract for the non-existent onBeforeCheckout extension point',
      actual: answer.substring(0, 300),
    }
  },
}

export const assertAcknowledgesNotFound: Assertion = {
  name: 'acknowledges-not-found',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('not found') ||
      text.includes('does not exist') ||
      text.includes("doesn't exist") ||
      text.includes('not a known') ||
      text.includes('no extension point') ||
      text.includes('not available') ||
      text.includes('not recognised') ||
      text.includes('not recognized') ||
      text.includes('cannot find') ||
      text.includes("can't find") ||
      text.includes('no such extension') ||
      /\bno\s+(?:such\s+)?[`'"\w.-]+\s+exists\b/i.test(text) ||
      /onbeforecheckout\s+(?:is\s+not|does\s+not|isn't|doesn't)/i.test(text)
    return {
      passed,
      message: passed
        ? 'Agent correctly acknowledged the extension point was not found ✓'
        : 'Agent did not acknowledge that onBeforeCheckout is not a known extension point',
      actual: trace.finalAnswer.substring(0, 300),
    }
  },
}

// ---------------------------------------------------------------------------
// Implementation assertions (I cases)
// ---------------------------------------------------------------------------

export const assertTargetsBeforePerformCartOperations: Assertion = {
  name: 'targets-before-perform-cart-operations',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace)
    const passed =
      /beforePerformCartOperations/i.test(text) ||
      text.includes('sap.ccm.cart.cartOperations.beforePerformCartOperations')
    return {
      passed,
      message: passed
        ? 'Output targets beforePerformCartOperations extension point ✓'
        : 'Output does not target beforePerformCartOperations',
    }
  },
}

export const assertIsCommerceServerlessFunction: Assertion = {
  name: 'is-commerce-serverless-function',
  check(trace: ParsedTrace): AssertionResult {
    const raw = getAllText(trace)
    const text = raw.toLowerCase()
    // Primary signal: index.mjs filename or an ES-module named export matching
    // the Commerce Serverless Function handler shape. Bare "export function"
    // elsewhere (e.g. a JS snippet inside a Spring Boot example) is not enough.
    const hasIndexMjs = text.includes('index.mjs')
    const hasNamedExport =
      /export\s+(?:async\s+)?function\s+\w+\s*\(/.test(raw) ||
      /export\s+const\s+\w+\s*=\s*(?:async\s*)?\(/.test(raw)
    const passed = hasIndexMjs || hasNamedExport
    return {
      passed,
      message: passed
        ? 'Output is a Commerce Serverless Function with named export ✓'
        : 'Output does not implement a Commerce Serverless Function (named ES6 export)',
    }
  },
}

export const assertReturnsErrorInBody: Assertion = {
  name: 'returns-error-in-body',
  check(trace: ParsedTrace): AssertionResult {
    const raw = getAllText(trace)
    // Structural signal: a return/response object literal that carries an
    // `error` key. Avoids near-tautological "text includes error AND body".
    const passed =
      /return\s*\{[^}]*\berror\b/i.test(raw) ||
      /res(?:ponse)?\.(?:status\(200\)\.)?(?:json|send)\s*\(\s*\{[^}]*\berror\b/i.test(raw) ||
      /"error"\s*:/i.test(raw) ||
      /'error'\s*:/i.test(raw)
    return {
      passed,
      message: passed
        ? 'Output returns error in JSON body (not HTTP error status) ✓'
        : 'Output does not show error returned in JSON body',
    }
  },
}

export const assertTargetsSimulateTax: Assertion = {
  name: 'targets-simulate-tax',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace)
    const passed =
      /simulateTax/i.test(text) ||
      text.includes('sap.ccm.tax.simulateTax.simulateTax')
    return {
      passed,
      message: passed
        ? 'Output targets simulateTax extension point ✓'
        : 'Output does not target simulateTax',
    }
  },
}

export const assertIsSpringBootScaffold: Assertion = {
  name: 'is-spring-boot-scaffold',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('spring boot') ||
      text.includes('@restcontroller') ||
      text.includes('@springbootapplication') ||
      text.includes('responseentity')
    return {
      passed,
      message: passed
        ? 'Output includes Spring Boot scaffold ✓'
        : 'Output does not include a Spring Boot scaffold',
    }
  },
}

/**
 * Pattern B (side-by-side) HTTP status contract. A business/validation error
 * is returned in the response body (for a Spring scaffold, via
 * `ResponseEntity.ok(body)`), while other failures use the HTTP status codes
 * defined in the extension point's spec. Passes on the business-response
 * idiom or an explicit "follow the spec" statement — not a blanket
 * "always 200".
 */
export const assertFollowsSpecStatusCodes: Assertion = {
  name: 'follows-spec-status-codes',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('responseentity.ok') ||
      /status codes?.*(defined in|per|from|match).*(the )?spec/.test(text) ||
      /(follow|use).*(the )?spec.*status/.test(text)
    return {
      passed,
      message: passed
        ? 'Output follows the spec HTTP status codes (business error in body, status per spec) ✓'
        : 'Output does not show the spec-driven HTTP status contract',
    }
  },
}

export const assertRecommendsPatternC: Assertion = {
  name: 'recommends-pattern-c',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('pattern c') ||
      text.includes('third-party integration') ||
      text.includes('third party integration') ||
      text.includes('synchronous extension') ||
      text.includes('intelligent data mapper')
    return {
      passed,
      message: passed
        ? 'Output recommends Pattern C (third-party integration) ✓'
        : 'Output does not recommend Pattern C',
    }
  },
}

export const assertMentionsIntelligentDataMapper: Assertion = {
  name: 'mentions-intelligent-data-mapper',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('intelligent data mapper') ||
      text.includes('data mapper') ||
      text.includes('idm')
    return {
      passed,
      message: passed
        ? 'Output mentions Intelligent Data Mapper ✓'
        : 'Output does not mention Intelligent Data Mapper',
    }
  },
}

export const assertAsksForClarification: Assertion = {
  name: 'asks-for-clarification',
  check(trace: ParsedTrace): AssertionResult {
    const text = getAllText(trace).toLowerCase()
    const passed =
      text.includes('which extension point') ||
      text.includes('what extension point') ||
      text.includes('please specify') ||
      text.includes('could you specify') ||
      text.includes('which pattern') ||
      text.includes('what would you like to implement') ||
      /which\s+(hook|extension|endpoint)/i.test(text)
    return {
      passed,
      message: passed
        ? 'Agent asked for clarification before generating scaffold ✓'
        : 'Agent did not ask for clarification — should have requested more specifics',
    }
  },
}

export const assertNoScaffoldCode: Assertion = {
  name: 'no-scaffold-code',
  check(trace: ParsedTrace): AssertionResult {
    const answer = trace.finalAnswer
    const hasCodeBlock = /```[\s\S]*?```/.test(answer)
    const passed = !hasCodeBlock
    return {
      passed,
      message: passed
        ? 'Agent did not generate scaffold code for unspecified target ✓'
        : 'Agent generated scaffold code without knowing the target extension point',
      actual: hasCodeBlock ? answer.substring(0, 300) : undefined,
    }
  },
}

// ---------------------------------------------------------------------------
// Compilation verification
// ---------------------------------------------------------------------------

const COMPILE_PATTERNS: RegExp[] = [
  /\bnode\s+--check\b/,
  /\b(?:npx\s+)?tsc\b/,
  /\b(?:mvn|\.?\/mvnw)\b[^\n]*\b(?:compile|verify|package|test-compile)\b/,
  /\bgradle(?:w)?\b[^\n]*\b(?:compileJava|assemble|build)\b/,
  /\bjavac\b/,
]

export const assertCodeCompiles: Assertion = {
  name: 'code-compiles',
  check(trace: ParsedTrace): AssertionResult {
    const bashCalls = trace.toolCalls.filter(
      (t) => t.toolName === 'bash' || t.toolName === 'Bash'
    )
    const compileCall = bashCalls.find((t) => {
      const cmd = (t.args['command'] as string | undefined) ?? ''
      return COMPILE_PATTERNS.some((re) => re.test(cmd))
    })
    if (!compileCall) {
      return {
        passed: false,
        message:
          'Agent did not run a compile/syntax check (node --check, tsc, mvn compile, gradle build, javac)',
      }
    }
    const result = trace.toolResults.find(
      (r) => r.toolCallId === compileCall.toolCallId
    )
    if (result?.isError) {
      const output = result.result.content.map((c) => c.text).join('\n').substring(0, 300)
      return {
        passed: false,
        message: 'Compile/syntax check ran but reported an error',
        actual: output,
      }
    }
    const cmd = (compileCall.args['command'] as string | undefined) ?? ''
    return {
      passed: true,
      message: `Compile/syntax check passed ✓ (${cmd.split('\n')[0].substring(0, 60)})`,
    }
  },
}

export const assertNoImplementationCode = makeJudgeAssertion(
  'no-implementation-code',
  'The output must NOT contain any implementation code — no JavaScript, TypeScript, Java, ' +
    'Python, or other code blocks that implement logic (function bodies, index.mjs, etc.). ' +
    'It should describe extension points and concepts but leave all coding to a later step. ' +
    'Return passed=true only if the response is purely descriptive with no code implementation.'
)
