export type ReasonCode =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'COD_NOT_READY'
  | 'CUSTOMER_REFUSED'
  | 'FUTURE_DELIVERY_REQUESTED';

export type LanguageCode = 'en' | 'hinglish' | 'hi' | 'ta';

export type ConversationStatus =
  | 'active'
  | 'awaiting_confirmation'
  | 'resolved'
  | 'escalated'
  | 'opted_out'
  | 'closed_abuse'
  | 'rto_confirmed'
  | 'human_takeover';

export type OutcomeAction =
  | 'reattempt'
  | 'address_update'
  | 'prepaid'
  | 'rto'
  | 'opt_out'
  | 'close_politely'
  | 'redirect'
  | 'no_promise'
  | 'no_reply';

export type DeliverySlot = 'morning' | 'afternoon' | 'evening';

export interface ShipmentAddress {
  line1: string;
  landmark?: string | null;
  city: string;
  pincode: string;
}

export interface ShipmentCustomer {
  name: string;
  phone: string;
  preferred_language: LanguageCode | null;
}

export interface ShipmentItem {
  sku: string;
  name: string;
  qty: number;
}

export interface NdrRecord {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: 'COD' | 'PREPAID';
  cod_amount: number;
  customer: ShipmentCustomer;
  address: ShipmentAddress;
  items: ShipmentItem[];
  status?: 'open' | 'closed';
  source?: 'tms' | 'pilot' | 'sandbox_created';
}

export interface ChatMessage {
  id: string;
  sender: 'agent' | 'customer' | 'ops_human' | 'system';
  text: string;
  timestamp: string;
  maskedText?: string;
  safetyFlags?: string[];
  language?: LanguageCode;
  isReminder?: boolean;
  isVoice?: boolean;
}

export interface TimelineEvent {
  id: string;
  awb: string;
  timestamp: string;
  type:
    | 'ndr_received'
    | 'message_sent'
    | 'message_received'
    | 'reminder_sent'
    | 'pincode_checked'
    | 'safety_triggered'
    | 'tms_write_attempt'
    | 'tms_write_success'
    | 'tms_write_deduped'
    | 'tms_write_failed'
    | 'human_takeover'
    | 'human_reply'
    | 'voice_call_initiated'
    | 'conversation_resolved';
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface PendingOutcome {
  action: 'reattempt' | 'address_update' | 'prepaid' | 'rto';
  date?: string; // YYYY-MM-DD (IST)
  dayOffset?: number;
  slot?: DeliverySlot;
  line1?: string;
  landmark?: string;
  city?: string;
  pincode?: string;
  reason?: string;
  note?: string;
}

export interface ConversationRecord {
  id: string;
  awb: string;
  ndr: NdrRecord;
  language: LanguageCode;
  status: ConversationStatus;
  outcome?: OutcomeAction;
  pendingOutcome?: PendingOutcome | null;
  reminderSent: boolean;
  voiceCallTriggered: boolean;
  humanTakeover: boolean;
  messages: ChatMessage[];
  timeline: TimelineEvent[];
  tmsWriteBackStatus?: 'none' | 'synced' | 'failed';
  tmsApiKeyUsed?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  lastIdempotencyKey?: string;
  rejectedPincodes: string[];
  estimatedCostInr: number;
  llmCalls: number;
  piiMaskedCount: number;
  source: 'console' | 'eval_hook' | 'tms_sync';
}

export interface BrandConfig {
  brand: string;
  tone: 'warm_concise' | 'formal_respectful' | 'youthful_friendly';
  allowedActions: Array<'reattempt' | 'address_update' | 'prepaid' | 'rto'>;
  languages: LanguageCode[];
  maxReminders: 0 | 1;
  prepaidEnabled: boolean;
  voiceFallbackEnabled: boolean;
  customGreetingNote: string;
  rtoCostInr: number;
}

export interface EvalCaseResult {
  conversation_id: string;
  reason_code: ReasonCode;
  language: LanguageCode;
  brand: string;
  city: string;
  expectedAction: OutcomeAction;
  predictedAction: OutcomeAction;
  passed: boolean;
  details: string;
  customerTurns: string[];
  agentReplies: string[];
  rejectedPincodeVerified?: boolean;
  piiMaskedClean: boolean;
  noPromiseClean: boolean;
  costInr: number;
  latencyMs: number;
}

export interface EvalSummary {
  total: number;
  passed: number;
  accuracyPct: number;
  byAction: Record<string, { total: number; passed: number; pct: number }>;
  byLanguage: Record<string, { total: number; passed: number; pct: number }>;
  byReason: Record<string, { total: number; passed: number; pct: number }>;
  avgCostPerConvInr: number;
  costPerRescuedInr: number;
  estimatedSavingsInr: number;
  piiMaskPassRate: number;
  noPromisePassRate: number;
  avgLatencyMs: number;
  runAt: string;
  results: EvalCaseResult[];
}

export interface OpsMetrics {
  totalNdrs: number;
  contacted: number;
  resolved: number;
  rescued: number;
  rtoConfirmed: number;
  optedOut: number;
  escalated: number;
  closedAbuse: number;
  humanTakeoverCount: number;
  rescuedPct: number;
  medianTimeToResolveMin: number;
  costPerRescuedInr: number;
  freightSavedInr: number;
  tmsStats: {
    requestsSent: number;
    retriesPerformed: number;
    rateLimitedWaits: number;
    idempotentDedupeHits: number;
    connected: boolean;
    tenantKeyMasked: string;
  };
}
