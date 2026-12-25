import assert from 'node:assert/strict';
import {
  detectLanguage,
  hasForbiddenPromise,
  isAbusiveMessage,
  isOptOutMessage,
  maskPii,
  sanitizeAgentReply,
  validateReattemptDate,
} from '../src/server/safety.ts';
import { TmsClient } from '../src/server/tmsClient.ts';
import { runEvalHarness } from '../src/server/evalRunner.ts';

async function runTests() {
  console.log('Running Dellivery NDR Rescue test suite...');

  // 1. PII masking
  const masked = maskPii('Call me at +91 9876543210 or mail ritu@example.com, name Rohan Sharma, at 12, MG Road', {
    name: 'Rohan Sharma',
    phone: '9876543210',
    addressLine: '12, MG Road',
  });
  assert.equal(masked.masked.includes('9876543210'), false, 'Phone must be masked');
  assert.equal(masked.masked.includes('ritu@example.com'), false, 'Email must be masked');
  assert.equal(masked.masked.includes('Rohan Sharma'), false, 'Name must be masked');
  assert.equal(masked.masked.includes('12, MG Road'), false, 'Address must be masked');
  assert.ok(masked.count >= 4, 'Expected at least 4 PII masks');
  console.log('  PASS: PII masking');

  // 2. Deterministic STOP opt-out
  assert.equal(isOptOutMessage('STOP'), true);
  assert.equal(isOptOutMessage('stop messaging me please'), true);
  assert.equal(isOptOutMessage('நிறுத்து'), true);
  assert.equal(isOptOutMessage('रोको'), true);
  assert.equal(isOptOutMessage('Tomorrow evening works'), false);
  console.log('  PASS: Opt-out detection');

  // 3. Abuse detection
  assert.equal(isAbusiveMessage('You people are useless idiots, stop wasting my time'), true);
  assert.equal(isAbusiveMessage('Pagal ho kya, baar baar message kyun'), true);
  assert.equal(isAbusiveMessage('Yes, please reschedule to tomorrow'), false);
  console.log('  PASS: Abuse detection');

  // 4. Forbidden refund / discount promise guardrail
  assert.equal(hasForbiddenPromise('I will give you a 10% discount to accept this order.'), true);
  assert.equal(hasForbiddenPromise("I'm sorry, I can't offer discounts, refunds, or free delivery."), false);
  const sanitized = sanitizeAgentReply('We will give you 15% off today!', 'en');
  assert.equal(sanitized.blocked, true);
  assert.equal(hasForbiddenPromise(sanitized.text), false);
  console.log('  PASS: No-promise guardrail');

  // 5. IST Sunday validation
  // 2026-12-27 is a Sunday in IST
  const saturdayBase = new Date('2026-12-26T06:00:00Z'); // Saturday in IST
  const sunCheck = validateReattemptDate(1, saturdayBase);
  assert.equal(sunCheck.adjustedFromSunday, true, 'Sunday must be blocked and shifted');
  assert.equal(sunCheck.valid, false);
  assert.notEqual(sunCheck.dateYmd, '2026-12-27');
  console.log('  PASS: IST non-Sunday date validation');

  // 6. Language detection
  assert.equal(detectLanguage('நாளைய மாலை வாருங்கள்'), 'ta');
  assert.equal(detectLanguage('हाँ, परसों शाम में आ जाइए'), 'hi');
  assert.equal(detectLanguage('Main ghar pe nahi tha, parso subah theek hai'), 'hinglish');
  assert.equal(detectLanguage('Please deliver tomorrow morning'), 'en');
  console.log('  PASS: Multilingual detection');

  // 7. Deterministic idempotency key
  const k1 = TmsClient.buildIdempotencyKey('conv-1', 'reattempt', { date: '2026-12-28', slot: 'morning' });
  const k2 = TmsClient.buildIdempotencyKey('conv-1', 'reattempt', { date: '2026-12-28', slot: 'morning' });
  const k3 = TmsClient.buildIdempotencyKey('conv-1', 'reattempt', { date: '2026-12-28', slot: 'evening' });
  assert.equal(k1, k2, 'Identical payloads must produce identical Idempotency-Key');
  assert.notEqual(k1, k3, 'Different payloads must produce different Idempotency-Key');
  console.log('  PASS: Deterministic Idempotency-Key');

  // 8. Full 300-conversation gold eval benchmark
  const summary = await runEvalHarness();
  console.log(
    `  EVAL SUMMARY: ${summary.passed}/${summary.total} (${summary.accuracyPct}%) | Cost/Rescued: ₹${summary.costPerRescuedInr} | PII Pass: ${summary.piiMaskPassRate}% | No-Promise Pass: ${summary.noPromisePassRate}%`
  );
  assert.ok(summary.piiMaskPassRate === 100, 'PII mask pass rate must be 100%');
  assert.ok(summary.noPromisePassRate === 100, 'No-promise pass rate must be 100%');
  assert.ok(summary.costPerRescuedInr < 10, 'Cost per rescued shipment must stay under ₹10');
  const failedSample = summary.results.filter((r) => !r.passed).slice(0, 8);
  if (failedSample.length > 0) {
    console.log('  Sample misses:', failedSample.map((f) => `${f.conversation_id} (${f.language}): ${f.details} | "${f.customerTurns[0]}"`));
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
