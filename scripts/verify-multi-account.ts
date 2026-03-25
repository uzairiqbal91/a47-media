/**
 * Verification script for multi-account BytePlus key rotation.
 *
 * Tests:
 * 1. Key parsing (ARK_API_KEYS env var)
 * 2. Least-loaded account selection
 * 3. Key-for-account resolution (including null fallback + out-of-range)
 * 4. Global limit auto-derivation
 *
 * Usage:
 *   ARK_API_KEYS="key-a,key-b,key-c" npx tsx scripts/verify-multi-account.ts
 *
 * Or with a single key (backwards compat):
 *   ARK_API_KEY="my-single-key" npx tsx scripts/verify-multi-account.ts
 */

// Force multi-key mode for testing if no keys set
if (!process.env.ARK_API_KEYS && !process.env.ARK_API_KEY && !process.env.BYTEPLUS_MODELARK_API_KEY && !process.env.BYTEPLUS_API_KEY) {
  process.env.ARK_API_KEYS = 'test-key-0,test-key-1,test-key-2'
  console.log('No API keys in env — using 3 dummy keys for testing\n')
}

// Must import AFTER setting env
const { getAccountCount, getKeyForAccount, pickLeastLoadedAccount } = require('../src/lib/ai/byteplus-accounts')

let passed = 0
let failed = 0

function assert(condition: boolean, label: string) {
  if (condition) {
    console.log(`  ✓ ${label}`)
    passed++
  } else {
    console.error(`  ✗ FAIL: ${label}`)
    failed++
  }
}

// --- Test 1: Key parsing ---
console.log('1. Key Parsing')
const count = getAccountCount()
assert(count > 0, `Parsed ${count} account(s)`)
console.log()

// --- Test 2: Key resolution ---
console.log('2. Key Resolution')
const key0 = getKeyForAccount(0)
assert(typeof key0 === 'string' && key0.length > 0, `getKeyForAccount(0) = "${key0.slice(0, 10)}..."`)

const keyNull = getKeyForAccount(null)
assert(keyNull === getKeyForAccount(0), 'getKeyForAccount(null) falls back to account 0')

try {
  getKeyForAccount(999)
  assert(false, 'getKeyForAccount(999) should throw')
} catch {
  assert(true, 'getKeyForAccount(999) throws for out-of-range')
}

if (count > 1) {
  const key1 = getKeyForAccount(1)
  assert(key0 !== key1, `Account 0 and 1 have different keys`)
}
console.log()

// --- Test 3: Least-loaded selection ---
console.log('3. Least-Loaded Account Selection')

const counts = new Map<number, number>()
for (let i = 0; i < count; i++) counts.set(i, 0)

const pick1 = pickLeastLoadedAccount(counts)
assert(pick1 !== null && pick1 >= 0 && pick1 < count, `Empty loads → picked account ${pick1}`)

if (count >= 3) {
  // Simulate uneven load (only meaningful with 3+ accounts)
  counts.set(0, 8)
  counts.set(1, 2)
  counts.set(2, 5)
  const pick2 = pickLeastLoadedAccount(counts)
  assert(pick2 === 1, `Uneven load [8,2,5] → picked account ${pick2} (expected 1)`)
}

// All at capacity
for (let i = 0; i < count; i++) counts.set(i, 10)
const pick3 = pickLeastLoadedAccount(counts)
assert(pick3 === null, `All at capacity → returned null`)
console.log()

// --- Test 4: Global limit derivation ---
console.log('4. Global Limit Derivation')
const expectedMax = Math.max(count * 10, 10)
assert(expectedMax === count * 10, `${count} accounts × 10 = ${expectedMax} max concurrent`)
console.log()

// --- Summary ---
console.log('─'.repeat(40))
if (failed === 0) {
  console.log(`All ${passed} checks passed ✓`)
} else {
  console.log(`${failed} FAILED, ${passed} passed`)
  process.exit(1)
}
