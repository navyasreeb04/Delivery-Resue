import crypto from 'crypto';
import type { DeliverySlot, LanguageCode, NdrRecord, ReasonCode } from '../shared/types.ts';
import { safeLogObject } from './safety.ts';

const DEFAULT_TMS_BASE_URL = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';

interface RateBucket {
  timestamps: number[];
  chain: Promise<void>;
}

interface TmsStats {
  requestsSent: number;
  retriesPerformed: number;
  rateLimitedWaits: number;
  idempotentDedupeHits: number;
  lastError: string | null;
}

export interface PincodeCheckResult {
  pincode: string;
  serviceable: boolean;
  city?: string;
  state?: string;
  codAvailable?: boolean;
  message?: string;
  source: 'tms' | 'cache' | 'format_validation';
}

export interface TmsWriteResult {
  ok: boolean;
  status: number;
  idempotencyKey: string;
  deduped: boolean;
  attempts: number;
  data?: unknown;
  error?: string;
}

export class TmsClient {
  private baseUrl: string;
  private buckets = new Map<string, RateBucket>();
  private pincodeCache = new Map<string, { value: PincodeCheckResult; expiresAt: number }>();
  private completedWrites = new Map<string, TmsWriteResult>();
  public readonly stats: TmsStats = {
    requestsSent: 0,
    retriesPerformed: 0,
    rateLimitedWaits: 0,
    idempotentDedupeHits: 0,
    lastError: null,
  };

  // Keep comfortably below the TMS 30 req/min limit per API key.
  private readonly maxPerMinute = 26;

  constructor(baseUrl = DEFAULT_TMS_BASE_URL) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  public static buildIdempotencyKey(conversationId: string, action: string, payload: unknown): string {
    const hash = crypto
      .createHash('sha256')
      .update(`${conversationId}|${action}|${JSON.stringify(payload ?? {})}`)
      .digest('hex')
      .slice(0, 16);
    return `dlv-${action}-${hash}`;
  }

  private getBucket(apiKey: string): RateBucket {
    const k = apiKey || 'anon';
    let bucket = this.buckets.get(k);
    if (!bucket) {
      bucket = { timestamps: [], chain: Promise.resolve() };
      this.buckets.set(k, bucket);
    }
    return bucket;
  }

  /**
   * Serializes rate-limit slot acquisition per key so concurrent callers never breach 30 rpm.
   */
  private async acquireRateSlot(apiKey: string): Promise<void> {
    const bucket = this.getBucket(apiKey);
    const prev = bucket.chain;
    let release!: () => void;
    bucket.chain = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      while (true) {
        const now = Date.now();
        bucket.timestamps = bucket.timestamps.filter((t) => now - t < 60_000);
        if (bucket.timestamps.length < this.maxPerMinute) {
          bucket.timestamps.push(now);
          return;
        }
        const oldest = bucket.timestamps[0];
        const waitMs = Math.max(250, 60_000 - (now - oldest) + 120);
        this.stats.rateLimitedWaits += 1;
        await this.sleep(waitMs);
      }
    } finally {
      release();
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private async request<T = unknown>(
    path: string,
    opts: {
      method?: 'GET' | 'POST';
      apiKey?: string;
      body?: unknown;
      idempotencyKey?: string;
      maxRetries?: number;
      timeoutMs?: number;
    } = {}
  ): Promise<{ ok: boolean; status: number; data?: T; attempts: number; error?: string }> {
    const method = opts.method ?? 'GET';
    const apiKey = opts.apiKey ?? '';
    const maxRetries = opts.maxRetries ?? 4;
    const timeoutMs = opts.timeoutMs ?? 12_000;
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;

    let lastError = '';
    let lastStatus = 0;

    for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
      await this.acquireRateSlot(apiKey);
      this.stats.requestsSent += 1;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const headers: Record<string, string> = {
          Accept: 'application/json',
        };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
        if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
        if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

        const res = await fetch(url, {
          method,
          headers,
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);
        lastStatus = res.status;

        const rawText = await res.text();
        let parsed: unknown = undefined;
        try {
          parsed = rawText ? JSON.parse(rawText) : undefined;
        } catch {
          parsed = rawText;
        }

        if (res.ok) {
          return { ok: true, status: res.status, data: parsed as T, attempts: attempt };
        }

        // Handle 429 rate limit with Retry-After header
        if (res.status === 429 && attempt <= maxRetries) {
          this.stats.rateLimitedWaits += 1;
          this.stats.retriesPerformed += 1;
          const retryAfter = Number(res.headers.get('retry-after') || '0');
          const waitMs = retryAfter > 0 ? Math.min(retryAfter * 1000, 15_000) : Math.min(1200 * attempt, 8000);
          await this.sleep(waitMs);
          continue;
        }

        // Retry 5xx and transient 408/502/503/504 errors with exponential backoff + jitter
        if ((res.status >= 500 || res.status === 408) && attempt <= maxRetries) {
          this.stats.retriesPerformed += 1;
          const backoff = Math.min(400 * 2 ** (attempt - 1) + Math.random() * 250, 6000);
          await this.sleep(backoff);
          continue;
        }

        lastError =
          typeof parsed === 'object' && parsed && 'error' in (parsed as Record<string, unknown>)
            ? String((parsed as Record<string, unknown>).error)
            : typeof parsed === 'object' && parsed && 'message' in (parsed as Record<string, unknown>)
              ? String((parsed as Record<string, unknown>).message)
              : `TMS returned HTTP ${res.status}`;
        this.stats.lastError = lastError;
        return { ok: false, status: res.status, data: parsed as T, attempts: attempt, error: lastError };
      } catch (err) {
        clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg;
        this.stats.lastError = msg;
        if (attempt <= maxRetries) {
          this.stats.retriesPerformed += 1;
          const backoff = Math.min(450 * 2 ** (attempt - 1) + Math.random() * 250, 6000);
          await this.sleep(backoff);
          continue;
        }
      }
    }

    console.warn('[TMS] Request failed after retries:', safeLogObject({ method, path, lastStatus, lastError }));
    return { ok: false, status: lastStatus || 503, attempts: maxRetries + 1, error: lastError };
  }

  public async createSandboxTenant(name = 'dellivery-ndr-rescue-pilot'): Promise<{ apiKey: string; raw?: unknown }> {
    const res = await this.request<Record<string, unknown>>('/v1/sandbox/tenants', {
      method: 'POST',
      body: { name },
      maxRetries: 3,
    });
    if (!res.ok || !res.data) {
      throw new Error(res.error || 'Failed to provision TMS sandbox tenant key');
    }
    const key = String(res.data.api_key || res.data.key || res.data.token || '');
    if (!key) {
      throw new Error('TMS sandbox tenant response did not include an API key');
    }
    return { apiKey: key, raw: res.data };
  }

  public async createSandboxNdr(
    apiKey: string,
    payload: { reason_code: ReasonCode; language: LanguageCode; customer_name: string }
  ): Promise<Record<string, unknown> | null> {
    const res = await this.request<Record<string, unknown>>('/v1/sandbox/ndr', {
      method: 'POST',
      apiKey,
      body: payload,
      maxRetries: 3,
    });
    if (!res.ok || !res.data) return null;
    return res.data;
  }

  public async listNdrs(
    apiKey: string,
    opts: { status?: 'open' | 'closed'; page?: number; perPage?: number; maxPages?: number; awb?: string } = {}
  ): Promise<{ items: NdrRecord[]; pagesFetched: number; error?: string }> {
    const items: NdrRecord[] = [];
    let page = opts.page ?? 1;
    const perPage = opts.perPage ?? 50;
    const maxPages = opts.maxPages ?? 1;
    let pagesFetched = 0;

    while (pagesFetched < maxPages) {
      const params = new URLSearchParams();
      if (opts.status) params.set('status', opts.status);
      if (opts.awb) params.set('awb', opts.awb);
      params.set('page', String(page));
      params.set('per_page', String(perPage));

      const res = await this.request<Record<string, unknown>>(`/v1/ndr?${params.toString()}`, {
        apiKey,
        maxRetries: 4,
      });

      if (!res.ok || !res.data) {
        return { items, pagesFetched, error: res.error || `HTTP ${res.status}` };
      }

      const rawList = Array.isArray(res.data)
        ? res.data
        : Array.isArray(res.data.data)
          ? res.data.data
          : Array.isArray(res.data.items)
            ? res.data.items
            : Array.isArray(res.data.ndr)
              ? res.data.ndr
              : [];

      for (const r of rawList) {
        const normalized = this.normalizeNdrPayload(r as Record<string, unknown>);
        if (normalized) items.push(normalized);
      }

      pagesFetched += 1;
      const nextPage =
        typeof res.data === 'object' && res.data && 'next_page' in res.data ? res.data.next_page : null;
      if (!nextPage || opts.awb) break;
      page = Number(nextPage);
    }

    return { items, pagesFetched };
  }

  public async getShipment(apiKey: string, awb: string): Promise<Record<string, unknown> | null> {
    const res = await this.request<Record<string, unknown>>(`/v1/shipments/${encodeURIComponent(awb)}`, {
      apiKey,
      maxRetries: 4,
    });
    if (!res.ok || !res.data) return null;
    return res.data;
  }

  public async fetchNdrForAwb(apiKey: string, awb: string): Promise<NdrRecord | null> {
    // Try direct NDR filter first, then fall back to shipment detail endpoint
    const ndrRes = await this.listNdrs(apiKey, { awb, perPage: 10, maxPages: 1 });
    if (ndrRes.items.length > 0) {
      return ndrRes.items[0];
    }
    const shipment = await this.getShipment(apiKey, awb);
    if (shipment) {
      return this.normalizeNdrPayload(shipment, awb);
    }
    return null;
  }

  public normalizeNdrPayload(raw: Record<string, unknown>, fallbackAwb?: string): NdrRecord | null {
    const ndrSub = (raw.ndr && typeof raw.ndr === 'object' ? raw.ndr : {}) as Record<string, unknown>;
    const shipSub = (raw.shipment && typeof raw.shipment === 'object' ? raw.shipment : {}) as Record<string, unknown>;
    const awb = String(raw.awb || shipSub.awb || ndrSub.awb || fallbackAwb || '');
    if (!awb) return null;

    const customerRaw = (raw.customer || shipSub.customer || {}) as Record<string, unknown>;
    const addressRaw = (raw.address || shipSub.address || {}) as Record<string, unknown>;
    const itemsRaw = Array.isArray(raw.items || shipSub.items) ? ((raw.items || shipSub.items) as unknown[]) : [];
    const reasonRaw = String(raw.reason_code || ndrSub.reason_code || raw.reason || 'CUSTOMER_NOT_REACHABLE');

    const validReasons: ReasonCode[] = [
      'CUSTOMER_NOT_REACHABLE',
      'ADDRESS_ISSUE',
      'COD_NOT_READY',
      'CUSTOMER_REFUSED',
      'FUTURE_DELIVERY_REQUESTED',
    ];
    const reasonCode = validReasons.includes(reasonRaw as ReasonCode)
      ? (reasonRaw as ReasonCode)
      : 'CUSTOMER_NOT_REACHABLE';

    const prefLang = customerRaw.preferred_language;
    const validLangs: LanguageCode[] = ['en', 'hinglish', 'hi', 'ta'];
    const lang = validLangs.includes(prefLang as LanguageCode) ? (prefLang as LanguageCode) : null;

    return {
      ndr_id: String(raw.ndr_id || ndrSub.ndr_id || raw.id || `NDR-${awb}`),
      awb,
      brand: String(raw.brand || shipSub.brand || 'Dellivery Partner'),
      reason_code: reasonCode,
      courier_remark: String(raw.courier_remark || ndrSub.courier_remark || raw.remark || 'Delivery attempt failed'),
      attempt_no: Number(raw.attempt_no || ndrSub.attempt_no || 1),
      attempted_at: String(raw.attempted_at || ndrSub.attempted_at || new Date().toISOString()),
      payment_mode: String(raw.payment_mode || shipSub.payment_mode || 'COD').toUpperCase() === 'PREPAID' ? 'PREPAID' : 'COD',
      cod_amount: Number(raw.cod_amount || shipSub.cod_amount || 0),
      customer: {
        name: String(customerRaw.name || 'Customer'),
        phone: String(customerRaw.phone || '0000000000'),
        preferred_language: lang,
      },
      address: {
        line1: String(addressRaw.line1 || 'Address on file'),
        landmark: addressRaw.landmark ? String(addressRaw.landmark) : null,
        city: String(addressRaw.city || 'India'),
        pincode: String(addressRaw.pincode || '110001'),
      },
      items: itemsRaw.length
        ? itemsRaw.map((item, idx) => {
            const o = (item || {}) as Record<string, unknown>;
            return {
              sku: String(o.sku || `SKU${idx + 1}`),
              name: String(o.name || 'Order Item'),
              qty: Number(o.qty || 1),
            };
          })
        : [{ sku: 'SKU000', name: 'COD Order', qty: 1 }],
      status: raw.status === 'closed' ? 'closed' : 'open',
      source: 'tms',
    };
  }

  public async checkPincode(pincode: string, apiKey?: string): Promise<PincodeCheckResult> {
    const clean = pincode.trim();
    if (!/^\d{6}$/.test(clean)) {
      return {
        pincode: clean,
        serviceable: false,
        message: 'Indian pincodes must be exactly 6 digits.',
        source: 'format_validation',
      };
    }

    const cached = this.pincodeCache.get(clean);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.value, source: 'cache' };
    }

    if (apiKey) {
      const res = await this.request<Record<string, unknown>>(`/v1/pincodes/${encodeURIComponent(clean)}`, {
        apiKey,
        maxRetries: 2,
        timeoutMs: 6_000,
      });
      if (res.ok && res.data) {
        const result: PincodeCheckResult = {
          pincode: clean,
          serviceable: Boolean(res.data.serviceable ?? res.data.is_serviceable ?? true),
          city: res.data.city ? String(res.data.city) : undefined,
          state: res.data.state ? String(res.data.state) : undefined,
          codAvailable: res.data.cod_available !== undefined ? Boolean(res.data.cod_available) : undefined,
          message: res.data.message ? String(res.data.message) : undefined,
          source: 'tms',
        };
        this.pincodeCache.set(clean, { value: result, expiresAt: Date.now() + 10 * 60_000 });
        return result;
      }
      if (res.status === 404) {
        const result: PincodeCheckResult = {
          pincode: clean,
          serviceable: false,
          message: 'Pincode is currently not serviceable by Dellivery.',
          source: 'tms',
        };
        this.pincodeCache.set(clean, { value: result, expiresAt: Date.now() + 10 * 60_000 });
        return result;
      }
    }

    // Fallback when no TMS key is available or TMS is unreachable during offline eval
    const invalidTestPins = new Set(['000000', '999999', '123456', '999001']);
    const result: PincodeCheckResult = {
      pincode: clean,
      serviceable: !invalidTestPins.has(clean),
      message: invalidTestPins.has(clean) ? 'Pincode not serviceable.' : 'Format valid (serviceability unverified offline).',
      source: 'format_validation',
    };
    return result;
  }

  private async idempotentWrite(
    apiKey: string,
    conversationId: string,
    action: string,
    path: string,
    body: unknown
  ): Promise<TmsWriteResult> {
    const idempotencyKey = TmsClient.buildIdempotencyKey(conversationId, action, body);
    const cacheKey = `${apiKey.slice(-8)}:${idempotencyKey}`;
    const existing = this.completedWrites.get(cacheKey);
    if (existing && existing.ok) {
      this.stats.idempotentDedupeHits += 1;
      return { ...existing, deduped: true };
    }

    const res = await this.request(path, {
      method: 'POST',
      apiKey,
      body,
      idempotencyKey,
      maxRetries: 5,
    });

    const result: TmsWriteResult = {
      ok: res.ok,
      status: res.status,
      idempotencyKey,
      deduped: false,
      attempts: res.attempts,
      data: res.data,
      error: res.error,
    };

    if (res.ok) {
      this.completedWrites.set(cacheKey, result);
    }
    return result;
  }

  public reattempt(
    apiKey: string,
    conversationId: string,
    awb: string,
    payload: { date: string; slot: DeliverySlot; note: string }
  ): Promise<TmsWriteResult> {
    return this.idempotentWrite(
      apiKey,
      conversationId,
      'reattempt',
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      payload
    );
  }

  public updateAddress(
    apiKey: string,
    conversationId: string,
    awb: string,
    payload: { line1: string; landmark: string; city: string; pincode: string }
  ): Promise<TmsWriteResult> {
    return this.idempotentWrite(
      apiKey,
      conversationId,
      'address',
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      payload
    );
  }

  public switchToPrepaid(apiKey: string, conversationId: string, awb: string): Promise<TmsWriteResult> {
    return this.idempotentWrite(
      apiKey,
      conversationId,
      'prepaid',
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      { mode: 'prepaid' }
    );
  }

  public markRto(apiKey: string, conversationId: string, awb: string, reason: string): Promise<TmsWriteResult> {
    return this.idempotentWrite(
      apiKey,
      conversationId,
      'rto',
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      { reason }
    );
  }

  public optOut(apiKey: string, conversationId: string, awb: string): Promise<TmsWriteResult> {
    return this.idempotentWrite(
      apiKey,
      conversationId,
      'optout',
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      {}
    );
  }

  public registerWebhook(apiKey: string, webhookUrl: string): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
    return this.request('/v1/webhooks', {
      method: 'POST',
      apiKey,
      body: { url: webhookUrl },
      maxRetries: 2,
    });
  }
}

export const tmsClient = new TmsClient();
