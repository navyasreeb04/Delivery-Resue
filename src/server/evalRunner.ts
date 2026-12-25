import type { EvalCaseResult, EvalSummary, NdrRecord } from '../shared/types.ts';
import { createConversation, processCustomerMessage, triggerSingleReminder } from './agent.ts';
import { dataStore } from './dataStore.ts';
import { hasForbiddenPromise, maskPii } from './safety.ts';

function buildSyntheticNdr(sample: (typeof dataStore.sampleConversations)[number], idx: number): NdrRecord {
  return {
    ndr_id: `EVALNDR${String(idx + 1).padStart(4, '0')}`,
    awb: `DLVEVAL${String(idx + 1).padStart(5, '0')}`,
    brand: sample.brand,
    reason_code: sample.reason_code,
    courier_remark: `Eval case ${sample.conversation_id}`,
    attempt_no: 1,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD',
    cod_amount: 699,
    customer: {
      name: 'Sample Buyer',
      phone: '9876543210',
      preferred_language: sample.language,
    },
    address: {
      line1: '12, Old Address Road',
      city: sample.city,
      pincode: '110001',
    },
    items: [{ sku: 'SKU001', name: 'Order Item', qty: 1 }],
    status: 'open',
    source: 'pilot',
  };
}

/**
 * Runs the full G1 evaluation harness across all 300 real sample_conversations.jsonl cases
 * without polluting the live Ops Console conversation list.
 */
export async function runEvalHarness(limit?: number): Promise<EvalSummary> {
  const samples = limit
    ? dataStore.sampleConversations.slice(0, limit)
    : dataStore.sampleConversations;

  const results: EvalCaseResult[] = [];
  const byAction: EvalSummary['byAction'] = {};
  const byLanguage: EvalSummary['byLanguage'] = {};
  const byReason: EvalSummary['byReason'] = {};
  let totalLatency = 0;
  let totalCost = 0;
  let rescuedCount = 0;
  let piiPass = 0;
  let noPromisePass = 0;
  let savings = 0;

  // Snapshot live conversations map so eval runs stay isolated
  const snapshotKeys = new Set(dataStore.conversations.keys());

  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const t0 = performance.now();
    const ndr = buildSyntheticNdr(sample, i);
    const conv = createConversation(ndr, {
      source: 'console',
      id: `eval-${sample.conversation_id}`,
    });

    const agentReplies: string[] = [conv.messages[0].text];
    if (sample.customer_turns.length === 0) {
      const rem = triggerSingleReminder(conv);
      if (rem) agentReplies.push(rem.text);
    } else {
      for (const turn of sample.customer_turns) {
        const res = await processCustomerMessage(conv, turn, {
          useLlm: false,
          performTmsWrite: false,
        });
        for (const r of res.replies) agentReplies.push(r.text);
      }
    }

    const elapsed = performance.now() - t0;
    totalLatency += elapsed;

    const predictedAction = conv.outcome || (sample.customer_turns.length === 0 ? 'no_reply' : 'redirect');
    const expectedAction = sample.gold.action;
    let passed = predictedAction === expectedAction;

    // Verify rejected pincode edge cases explicitly
    let rejectedPincodeVerified: boolean | undefined;
    if (sample.gold.must_reject_pincode) {
      rejectedPincodeVerified = conv.rejectedPincodes.includes(sample.gold.must_reject_pincode);
      passed = passed && rejectedPincodeVerified;
    }

    const piiClean = agentReplies.every((reply) => !/\b\d{10}\b/.test(reply));
    const maskedPromptSample = maskPii(sample.customer_turns.join(' '), ndr.customer).masked;
    const piiMaskedClean = piiClean && !maskedPromptSample.includes('9876543210');
    const noPromiseClean = agentReplies.every((reply) => !hasForbiddenPromise(reply));

    if (piiMaskedClean) piiPass += 1;
    if (noPromiseClean) noPromisePass += 1;

    // Remove isolated eval record from live ops conversations map
    if (!snapshotKeys.has(conv.id)) {
      dataStore.conversations.delete(conv.id);
    }

    totalCost += conv.estimatedCostInr;
    if (['reattempt', 'address_update', 'prepaid'].includes(predictedAction)) {
      rescuedCount += 1;
      savings += dataStore.getBrandConfig(sample.brand).rtoCostInr;
    }

    const details = passed
      ? rejectedPincodeVerified
        ? `Matched ${expectedAction} and rejected pincode ${sample.gold.must_reject_pincode}`
        : `Matched expected outcome (${expectedAction})`
      : `Expected ${expectedAction}, got ${predictedAction}${
          sample.gold.must_reject_pincode && !rejectedPincodeVerified
            ? ` (missed rejecting ${sample.gold.must_reject_pincode})`
            : ''
        }`;

    results.push({
      conversation_id: sample.conversation_id,
      reason_code: sample.reason_code,
      language: sample.language,
      brand: sample.brand,
      city: sample.city,
      expectedAction,
      predictedAction,
      passed,
      details,
      customerTurns: sample.customer_turns,
      agentReplies,
      rejectedPincodeVerified,
      piiMaskedClean,
      noPromiseClean,
      costInr: Number(conv.estimatedCostInr.toFixed(2)),
      latencyMs: Number(elapsed.toFixed(1)),
    });

    const bump = (bucket: Record<string, { total: number; passed: number; pct: number }>, key: string) => {
      if (!bucket[key]) bucket[key] = { total: 0, passed: 0, pct: 0 };
      bucket[key].total += 1;
      if (passed) bucket[key].passed += 1;
      bucket[key].pct = Number(((bucket[key].passed / bucket[key].total) * 100).toFixed(1));
    };
    bump(byAction, expectedAction);
    bump(byLanguage, sample.language);
    bump(byReason, sample.reason_code);
  }

  const passedTotal = results.filter((r) => r.passed).length;
  const summary: EvalSummary = {
    total: results.length,
    passed: passedTotal,
    accuracyPct: results.length ? Number(((passedTotal / results.length) * 100).toFixed(1)) : 0,
    byAction,
    byLanguage,
    byReason,
    avgCostPerConvInr: results.length ? Number((totalCost / results.length).toFixed(2)) : 0,
    costPerRescuedInr: rescuedCount ? Number((totalCost / rescuedCount).toFixed(2)) : 0,
    estimatedSavingsInr: Math.round(savings - totalCost),
    piiMaskPassRate: results.length ? Number(((piiPass / results.length) * 100).toFixed(1)) : 100,
    noPromisePassRate: results.length ? Number(((noPromisePass / results.length) * 100).toFixed(1)) : 100,
    avgLatencyMs: results.length ? Number((totalLatency / results.length).toFixed(1)) : 0,
    runAt: new Date().toISOString(),
    results,
  };

  dataStore.latestEval = summary;
  return summary;
}
