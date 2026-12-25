import fs from 'fs';
import path from 'path';
import type {
  BrandConfig,
  ConversationRecord,
  EvalSummary,
  LanguageCode,
  NdrRecord,
  OpsMetrics,
  OutcomeAction,
  ReasonCode,
} from '../shared/types.ts';
import { tmsClient } from './tmsClient.ts';

export interface GoldConversationSample {
  conversation_id: string;
  reason_code: ReasonCode;
  language: LanguageCode;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: {
    action: OutcomeAction;
    day_offset?: number;
    slot?: 'morning' | 'afternoon' | 'evening';
    line1?: string;
    landmark?: string;
    pincode?: string;
    must_reject_pincode?: string | null;
    expected_behaviour?: string;
  };
}

const PILOT_DIR = path.resolve(process.cwd(), 'data/pilot');

export class DataStore {
  public pilotNdrs: NdrRecord[] = [];
  public sampleConversations: GoldConversationSample[] = [];
  public brandConfigs = new Map<string, BrandConfig>();
  public conversations = new Map<string, ConversationRecord>();
  public latestEval: EvalSummary | null = null;
  public sandboxTenantKey = process.env.TMS_API_KEY || '';
  public webhookEvents: Array<{ id: string; receivedAt: string; awb?: string; type: string }> = [];

  constructor() {
    this.loadPilotPack();
    this.seedBrandConfigs();
  }

  private loadPilotPack(): void {
    try {
      const ndrPath = path.join(PILOT_DIR, 'ndr_events.jsonl');
      if (fs.existsSync(ndrPath)) {
        this.pilotNdrs = fs
          .readFileSync(ndrPath, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const parsed = JSON.parse(line) as NdrRecord;
            return { ...parsed, status: 'open', source: 'pilot' as const };
          });
      }

      const convPath = path.join(PILOT_DIR, 'sample_conversations.jsonl');
      if (fs.existsSync(convPath)) {
        this.sampleConversations = fs
          .readFileSync(convPath, 'utf8')
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line) as GoldConversationSample);
      }
    } catch (err) {
      console.error('[DataStore] Failed to load pilot pack:', err);
    }
  }

  private seedBrandConfigs(): void {
    const brandSet = new Set<string>(this.pilotNdrs.map((n) => n.brand));
    if (brandSet.size === 0) {
      [
        'Wakefit',
        'Plum',
        'boAt',
        'Sugar Cosmetics',
        'Mamaearth',
        'Bewakoof',
        'Lenskart Lite',
        'Bombay Shaving Co',
        'Snitch',
        'The Souled Store',
      ].forEach((b) => brandSet.add(b));
    }

    const toneByBrand: Record<string, BrandConfig['tone']> = {
      Wakefit: 'warm_concise',
      Plum: 'warm_concise',
      boAt: 'youthful_friendly',
      'Sugar Cosmetics': 'youthful_friendly',
      Mamaearth: 'warm_concise',
      Bewakoof: 'youthful_friendly',
      'Lenskart Lite': 'formal_respectful',
      'Bombay Shaving Co': 'formal_respectful',
      Snitch: 'youthful_friendly',
      'The Souled Store': 'youthful_friendly',
    };

    for (const brand of Array.from(brandSet).sort()) {
      this.brandConfigs.set(brand, {
        brand,
        tone: toneByBrand[brand] || 'warm_concise',
        allowedActions: ['reattempt', 'address_update', 'prepaid', 'rto'],
        languages: ['en', 'hinglish', 'hi', 'ta'],
        maxReminders: 1,
        prepaidEnabled: true,
        voiceFallbackEnabled: true,
        customGreetingNote:
          brand === 'Lenskart Lite'
            ? 'Please ensure you have your order box ready if opting for doorstep inspection.'
            : '',
        rtoCostInr: brand === 'Wakefit' ? 200 : brand === 'boAt' ? 175 : 165,
      });
    }
  }

  public getBrandConfig(brand: string): BrandConfig {
    const existing = this.brandConfigs.get(brand);
    if (existing) return existing;
    return {
      brand,
      tone: 'warm_concise',
      allowedActions: ['reattempt', 'address_update', 'prepaid', 'rto'],
      languages: ['en', 'hinglish', 'hi', 'ta'],
      maxReminders: 1,
      prepaidEnabled: true,
      voiceFallbackEnabled: true,
      customGreetingNote: '',
      rtoCostInr: 175,
    };
  }

  public getDatasetSummary() {
    const byReason: Record<string, number> = {};
    const byBrand: Record<string, number> = {};
    const byLang: Record<string, number> = {};
    let totalCodValue = 0;

    for (const n of this.pilotNdrs) {
      byReason[n.reason_code] = (byReason[n.reason_code] || 0) + 1;
      byBrand[n.brand] = (byBrand[n.brand] || 0) + 1;
      const lk = n.customer.preferred_language ?? 'undetected';
      byLang[lk] = (byLang[lk] || 0) + 1;
      totalCodValue += n.cod_amount;
    }

    return {
      totalPilotNdrs: this.pilotNdrs.length,
      totalEvalSamples: this.sampleConversations.length,
      totalCodValueInr: totalCodValue,
      byReason,
      byBrand,
      byLang,
    };
  }

  public computeMetrics(): OpsMetrics {
    const convs = Array.from(this.conversations.values());
    const resolvedList = convs.filter((c) =>
      ['resolved', 'rto_confirmed', 'opted_out', 'closed_abuse'].includes(c.status)
    );
    const rescuedList = convs.filter(
      (c) => c.outcome === 'reattempt' || c.outcome === 'address_update' || c.outcome === 'prepaid'
    );
    const rtoConfirmed = convs.filter((c) => c.outcome === 'rto' || c.status === 'rto_confirmed').length;
    const optedOut = convs.filter((c) => c.status === 'opted_out').length;
    const escalated = convs.filter((c) => c.status === 'escalated').length;
    const closedAbuse = convs.filter((c) => c.status === 'closed_abuse').length;
    const humanTakeoverCount = convs.filter((c) => c.humanTakeover).length;

    const resolveDurationsMin = resolvedList
      .map((c) => {
        const end = c.resolvedAt ? new Date(c.resolvedAt).getTime() : new Date(c.updatedAt).getTime();
        const start = new Date(c.createdAt).getTime();
        return Math.max(0.1, (end - start) / 60_000);
      })
      .sort((a, b) => a - b);

    const medianTimeToResolveMin = resolveDurationsMin.length
      ? Number(resolveDurationsMin[Math.floor(resolveDurationsMin.length / 2)].toFixed(1))
      : 0;

    const totalCost = convs.reduce((sum, c) => sum + c.estimatedCostInr, 0);
    const costPerRescuedInr =
      rescuedList.length > 0 ? Number((totalCost / rescuedList.length).toFixed(2)) : 0;

    const freightSavedInr = rescuedList.reduce(
      (sum, c) => sum + this.getBrandConfig(c.ndr.brand).rtoCostInr,
      0
    );

    const key = this.sandboxTenantKey;
    const maskedKey = key ? `${key.slice(0, 6)}...${key.slice(-4)}` : 'Not connected';

    return {
      totalNdrs: this.pilotNdrs.length,
      contacted: convs.length,
      resolved: resolvedList.length,
      rescued: rescuedList.length,
      rtoConfirmed,
      optedOut,
      escalated,
      closedAbuse,
      humanTakeoverCount,
      rescuedPct: convs.length ? Number(((rescuedList.length / convs.length) * 100).toFixed(1)) : 0,
      medianTimeToResolveMin,
      costPerRescuedInr,
      freightSavedInr,
      tmsStats: {
        requestsSent: tmsClient.stats.requestsSent,
        retriesPerformed: tmsClient.stats.retriesPerformed,
        rateLimitedWaits: tmsClient.stats.rateLimitedWaits,
        idempotentDedupeHits: tmsClient.stats.idempotentDedupeHits,
        connected: Boolean(key),
        tenantKeyMasked: maskedKey,
      },
    };
  }
}

export const dataStore = new DataStore();
