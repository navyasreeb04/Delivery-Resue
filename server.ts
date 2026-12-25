import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  addTimeline,
  createConversation,
  makeId,
  processCustomerMessage,
  triggerOutboundVoiceCall,
  triggerSingleReminder,
} from './src/server/agent.ts';
import { dataStore } from './src/server/dataStore.ts';
import { runEvalHarness } from './src/server/evalRunner.ts';
import { maskPii, safeLogObject } from './src/server/safety.ts';
import { tmsClient } from './src/server/tmsClient.ts';
import type { LanguageCode, ReasonCode } from './src/shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const EVAL_HOOKS_ENABLED = process.env.EVAL_HOOKS_ENABLED !== 'false';

function seedInitialDemoConversations(): void {
  if (dataStore.conversations.size > 0 || dataStore.pilotNdrs.length === 0) return;

  // Pick 6 diverse realistic NDRs from the real 2,000-row pilot pack
  const picks = [
    { ndr: dataStore.pilotNdrs.find((n) => n.reason_code === 'CUSTOMER_NOT_REACHABLE' && n.customer.preferred_language === 'en'), lang: 'en' as LanguageCode, turns: ['Tomorrow evening works for me'] },
    { ndr: dataStore.pilotNdrs.find((n) => n.reason_code === 'ADDRESS_ISSUE'), lang: 'hinglish' as LanguageCode, turns: ['Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 560038'] },
    { ndr: dataStore.pilotNdrs.find((n) => n.reason_code === 'COD_NOT_READY' && n.customer.preferred_language === 'hi'), lang: 'hi' as LanguageCode, turns: ['नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?'] },
    { ndr: dataStore.pilotNdrs.find((n) => n.customer.preferred_language === 'ta'), lang: 'ta' as LanguageCode, turns: [] },
    { ndr: dataStore.pilotNdrs.find((n) => n.reason_code === 'CUSTOMER_REFUSED'), lang: 'en' as LanguageCode, turns: ['If you give 10% discount I will buy it.'] },
    { ndr: dataStore.pilotNdrs.find((n) => n.reason_code === 'FUTURE_DELIVERY_REQUESTED'), lang: 'hinglish' as LanguageCode, turns: ['Parso subah bhej do', 'Haan sahi hai'] },
  ];

  picks.forEach((p, idx) => {
    if (!p.ndr) return;
    const ndrCopy = {
      ...p.ndr,
      customer: { ...p.ndr.customer, preferred_language: p.lang },
    };
    const conv = createConversation(ndrCopy, { source: 'console', id: `demo-${idx + 1}` });
    for (const t of p.turns) {
      // Seed synchronously via microtask chain kicked off at startup
      void processCustomerMessage(conv, t, { useLlm: false, performTmsWrite: false });
    }
    if (idx === 3) {
      triggerSingleReminder(conv);
    }
  });
}

async function startServer(): Promise<void> {
  seedInitialDemoConversations();

  // Pre-run the fast deterministic eval harness so KPI dashboards immediately show real metrics
  void runEvalHarness().catch((err) => {
    console.warn('[Startup] Initial eval harness skipped:', err);
  });

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      evalHooksEnabled: EVAL_HOOKS_ENABLED,
      tmsConnected: Boolean(dataStore.sandboxTenantKey),
      pilotNdrs: dataStore.pilotNdrs.length,
      sampleConversations: dataStore.sampleConversations.length,
    });
  });

  // =====================================================================
  // MANDATORY AUTOMATED EVALUATION HOOKS (EXACT SPECIFICATION)
  // =====================================================================
  const EvalStartSchema = z.object({
    awb: z.string().min(1).max(80),
    tms_api_key: z.string().min(1).max(256),
  });

  app.post('/api/eval/conversations', async (req, res) => {
    if (!EVAL_HOOKS_ENABLED) {
      res.status(403).json({ error: 'Eval hooks are disabled on this deployment.' });
      return;
    }
    const parsed = EvalStartSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Expected JSON body: { "awb": string, "tms_api_key": string }' });
      return;
    }
    const { awb, tms_api_key } = parsed.data;
    try {
      const ndr = await tmsClient.fetchNdrForAwb(tms_api_key, awb);
      if (!ndr) {
        res.status(404).json({ error: `NDR/shipment not found in TMS sandbox for AWB ${awb}` });
        return;
      }
      const conv = createConversation(ndr, {
        source: 'eval_hook',
        tmsApiKey: tms_api_key,
      });
      res.status(201).json({
        conversation_id: conv.id,
        messages: conv.messages.map((m) => ({ text: m.text })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start eval conversation';
      console.error('[EvalHook] Start failed:', safeLogObject({ awb, error: msg }));
      res.status(502).json({ error: msg });
    }
  });

  const EvalMsgSchema = z.object({
    text: z.string().min(1).max(2000),
  });

  app.post('/api/eval/conversations/:id/messages', async (req, res) => {
    if (!EVAL_HOOKS_ENABLED) {
      res.status(403).json({ error: 'Eval hooks are disabled on this deployment.' });
      return;
    }
    const conv = dataStore.conversations.get(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const parsed = EvalMsgSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Expected JSON body: { "text": string }' });
      return;
    }
    try {
      const { replies } = await processCustomerMessage(conv, parsed.data.text, {
        useLlm: true,
        performTmsWrite: true,
      });
      res.json({
        messages: replies.map((m) => ({ text: m.text })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to process message';
      console.error('[EvalHook] Message failed:', safeLogObject({ id: conv.id, error: msg }));
      res.status(500).json({ error: msg });
    }
  });

  // =====================================================================
  // OPS CONSOLE & DASHBOARD ROUTES
  // =====================================================================
  app.get('/api/overview', (_req, res) => {
    res.json({
      metrics: dataStore.computeMetrics(),
      dataset: dataStore.getDatasetSummary(),
      evalSummary: dataStore.latestEval
        ? {
            total: dataStore.latestEval.total,
            passed: dataStore.latestEval.passed,
            accuracyPct: dataStore.latestEval.accuracyPct,
            costPerRescuedInr: dataStore.latestEval.costPerRescuedInr,
            piiMaskPassRate: dataStore.latestEval.piiMaskPassRate,
            noPromisePassRate: dataStore.latestEval.noPromisePassRate,
          }
        : null,
    });
  });

  app.get('/api/conversations', (req, res) => {
    const status = String(req.query.status || '');
    const reason = String(req.query.reason || '');
    const lang = String(req.query.lang || '');
    const brand = String(req.query.brand || '');
    const q = String(req.query.q || '').trim().toLowerCase();

    let list = Array.from(dataStore.conversations.values());
    if (status && status !== 'all') list = list.filter((c) => c.status === status);
    if (reason && reason !== 'all') list = list.filter((c) => c.ndr.reason_code === reason);
    if (lang && lang !== 'all') list = list.filter((c) => c.language === lang);
    if (brand && brand !== 'all') list = list.filter((c) => c.ndr.brand === brand);
    if (q) {
      list = list.filter(
        (c) =>
          c.awb.toLowerCase().includes(q) ||
          c.ndr.brand.toLowerCase().includes(q) ||
          c.ndr.address.city.toLowerCase().includes(q) ||
          c.ndr.customer.name.toLowerCase().includes(q)
      );
    }

    list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

    res.json({
      conversations: list.map(({ tmsApiKeyUsed: _secret, ...rest }) => rest),
      metrics: dataStore.computeMetrics(),
    });
  });

  app.get('/api/conversations/:id', (req, res) => {
    const conv = dataStore.conversations.get(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const { tmsApiKeyUsed: _secret, ...safe } = conv;
    res.json(safe);
  });

  const StartDemoConvSchema = z.object({
    reason_code: z
      .enum([
        'CUSTOMER_NOT_REACHABLE',
        'ADDRESS_ISSUE',
        'COD_NOT_READY',
        'CUSTOMER_REFUSED',
        'FUTURE_DELIVERY_REQUESTED',
      ])
      .default('CUSTOMER_NOT_REACHABLE'),
    language: z.enum(['en', 'hinglish', 'hi', 'ta']).default('en'),
    customer_name: z.string().min(1).max(80).default('Ananya Verma'),
    use_tms_sandbox: z.boolean().default(true),
  });

  app.post('/api/conversations/new-test', async (req, res) => {
    const parsed = StartDemoConvSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid test NDR parameters' });
      return;
    }
    const { reason_code, language, customer_name, use_tms_sandbox } = parsed.data;

    let createdNdr = null;
    let apiKey = dataStore.sandboxTenantKey;

    if (use_tms_sandbox) {
      try {
        if (!apiKey) {
          const tenant = await tmsClient.createSandboxTenant('dellivery-ndr-rescue-console');
          apiKey = tenant.apiKey;
          dataStore.sandboxTenantKey = apiKey;
        }
        const raw = await tmsClient.createSandboxNdr(apiKey, {
          reason_code: reason_code as ReasonCode,
          language: language as LanguageCode,
          customer_name,
        });
        if (raw) {
          const normalized = tmsClient.normalizeNdrPayload(raw);
          if (normalized) {
            normalized.customer.preferred_language = language;
            normalized.source = 'sandbox_created';
            createdNdr = normalized;
          }
        }
      } catch (err) {
        console.warn('[Console] Sandbox NDR creation failed, using pilot template:', err instanceof Error ? err.message : String(err));
      }
    }

    if (!createdNdr) {
      const template =
        dataStore.pilotNdrs.find((n) => n.reason_code === reason_code) || dataStore.pilotNdrs[0];
      const suffix = Math.floor(100000 + Math.random() * 899999);
      createdNdr = {
        ...template,
        ndr_id: `NDRTEST${suffix}`,
        awb: `DLVTEST${suffix}`,
        attempted_at: new Date().toISOString(),
        customer: { ...template.customer, name: customer_name, preferred_language: language },
        source: 'sandbox_created' as const,
      };
    }

    const conv = createConversation(createdNdr, {
      source: use_tms_sandbox && apiKey ? 'tms_sync' : 'console',
      tmsApiKey: use_tms_sandbox && apiKey ? apiKey : undefined,
    });
    const { tmsApiKeyUsed: _secret, ...safe } = conv;
    res.status(201).json(safe);
  });

  app.post('/api/conversations/:id/customer-message', async (req, res) => {
    const conv = dataStore.conversations.get(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const parsed = EvalMsgSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Message text is required' });
      return;
    }
    const result = await processCustomerMessage(conv, parsed.data.text, {
      useLlm: true,
      performTmsWrite: Boolean(conv.tmsApiKeyUsed || dataStore.sandboxTenantKey),
    });
    const { tmsApiKeyUsed: _secret, ...safe } = result.conv;
    res.json({ replies: result.replies, conversation: safe });
  });

  app.post('/api/conversations/:id/human-takeover', (req, res) => {
    const conv = dataStore.conversations.get(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const enabled = Boolean(req.body?.enabled);
    conv.humanTakeover = enabled;
    conv.status = enabled ? 'human_takeover' : 'active';
    conv.updatedAt = new Date().toISOString();
    addTimeline(
      conv,
      'human_takeover',
      enabled
        ? 'Gurugram ops specialist took over the conversation (AI paused).'
        : 'Returned conversation control back to AI rescue agent.'
    );
    const { tmsApiKeyUsed: _secret, ...safe } = conv;
    res.json(safe);
  });

  app.post('/api/conversations/:id/human-reply', (req, res) => {
    const conv = dataStore.conversations.get(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const parsed = EvalMsgSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Reply text is required' });
      return;
    }
    if (!conv.humanTakeover) {
      conv.humanTakeover = true;
      conv.status = 'human_takeover';
    }
    const msg = {
      id: makeId('msg'),
      sender: 'ops_human' as const,
      text: parsed.data.text,
      maskedText: maskPii(parsed.data.text, conv.ndr.customer).masked,
      timestamp: new Date().toISOString(),
      language: conv.language,
    };
    conv.messages.push(msg);
    conv.updatedAt = msg.timestamp;
    addTimeline(conv, 'human_reply', 'Ops agent sent a manual WhatsApp reply.');
    const { tmsApiKeyUsed: _secret, ...safe } = conv;
    res.json({ message: msg, conversation: safe });
  });

  app.post('/api/conversations/:id/reminder', (req, res) => {
    const conv = dataStore.conversations.get(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const reminder = triggerSingleReminder(conv);
    if (!reminder) {
      res.status(400).json({ error: 'Reminder already sent or conversation is closed/opted out.' });
      return;
    }
    const { tmsApiKeyUsed: _secret, ...safe } = conv;
    res.json({ message: reminder, conversation: safe });
  });

  app.post('/api/conversations/:id/voice-call', (req, res) => {
    const conv = dataStore.conversations.get(req.params.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const result = triggerOutboundVoiceCall(conv);
    const { tmsApiKeyUsed: _secret, ...safe } = conv;
    res.json({ script: result.script, message: result.msg, conversation: safe });
  });

  // =====================================================================
  // TMS SANDBOX SYNC, PINCODE CHECK & WEBHOOKS
  // =====================================================================
  app.post('/api/tms/sync', async (req, res) => {
    try {
      const limitPages = Math.min(2, Math.max(1, Number(req.body?.pages || 1)));
      if (!dataStore.sandboxTenantKey) {
        const tenant = await tmsClient.createSandboxTenant('dellivery-ndr-rescue-console');
        dataStore.sandboxTenantKey = tenant.apiKey;
      }
      const { items, pagesFetched, error } = await tmsClient.listNdrs(dataStore.sandboxTenantKey, {
        status: 'open',
        page: 1,
        perPage: 10,
        maxPages: limitPages,
      });
      if (error && items.length === 0) {
        res.status(502).json({ error });
        return;
      }

      let added = 0;
      for (const ndr of items.slice(0, 6)) {
        const already = Array.from(dataStore.conversations.values()).some((c) => c.awb === ndr.awb);
        if (!already) {
          createConversation(ndr, {
            source: 'tms_sync',
            tmsApiKey: dataStore.sandboxTenantKey,
          });
          added += 1;
        }
      }

      res.json({
        ok: true,
        fetched: items.length,
        pagesFetched,
        added,
        metrics: dataStore.computeMetrics(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'TMS sync failed';
      res.status(502).json({ error: msg });
    }
  });

  app.get('/api/pincodes/:pincode', async (req, res) => {
    const pin = String(req.params.pincode || '').trim();
    if (!/^\d{4,7}$/.test(pin)) {
      res.status(400).json({ error: 'Provide a numeric pincode (6 digits for Indian pincodes).' });
      return;
    }
    const result = await tmsClient.checkPincode(pin, dataStore.sandboxTenantKey || undefined);
    res.json(result);
  });

  app.post('/api/webhooks/tms', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const awb = typeof body?.awb === 'string' ? body.awb : undefined;
    dataStore.webhookEvents.unshift({
      id: makeId('wh'),
      receivedAt: new Date().toISOString(),
      awb,
      type: String(body?.event || 'ndr.created'),
    });
    dataStore.webhookEvents = dataStore.webhookEvents.slice(0, 50);
    res.json({ accepted: true });
  });

  // =====================================================================
  // BRAND CONFIG (G2) & EVAL HARNESS (G1) & DISCOVERY DOC (M1)
  // =====================================================================
  app.get('/api/brands', (_req, res) => {
    res.json(Array.from(dataStore.brandConfigs.values()));
  });

  const BrandConfigSchema = z.object({
    tone: z.enum(['warm_concise', 'formal_respectful', 'youthful_friendly']).optional(),
    allowedActions: z.array(z.enum(['reattempt', 'address_update', 'prepaid', 'rto'])).min(1).optional(),
    languages: z.array(z.enum(['en', 'hinglish', 'hi', 'ta'])).min(1).optional(),
    maxReminders: z.union([z.literal(0), z.literal(1)]).optional(),
    prepaidEnabled: z.boolean().optional(),
    voiceFallbackEnabled: z.boolean().optional(),
    customGreetingNote: z.string().max(240).optional(),
    rtoCostInr: z.number().min(50).max(1000).optional(),
  });

  app.put('/api/brands/:brand', (req, res) => {
    const brandName = decodeURIComponent(req.params.brand);
    const parsed = BrandConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid brand configuration payload' });
      return;
    }
    const existing = dataStore.getBrandConfig(brandName);
    const updated = { ...existing, ...parsed.data, brand: brandName };
    dataStore.brandConfigs.set(brandName, updated);
    res.json(updated);
  });

  app.get('/api/eval/results', (_req, res) => {
    res.json(dataStore.latestEval);
  });

  app.post('/api/eval/run', async (req, res) => {
    const limit = req.body?.limit ? Math.min(300, Math.max(10, Number(req.body.limit))) : undefined;
    const summary = await runEvalHarness(limit);
    res.json(summary);
  });

  app.get('/api/docs/discovery', (_req, res) => {
    const filePath = path.resolve(process.cwd(), 'docs/discovery.md');
    if (!fs.existsSync(filePath)) {
      res.status(404).json({ error: 'docs/discovery.md not found' });
      return;
    }
    res.json({ content: fs.readFileSync(filePath, 'utf8') });
  });

  // =====================================================================
  // VITE MIDDLEWARE (DEV) OR STATIC DIST (PROD)
  // =====================================================================
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[Dellivery NDR Rescue] Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[Fatal]', err);
  process.exit(1);
});
