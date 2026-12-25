import type { DeliverySlot, LanguageCode } from '../shared/types.ts';

export interface MaskResult {
  masked: string;
  count: number;
  replacements: Array<{ token: string; type: 'phone' | 'email' | 'name' | 'address' }>;
}

const INDIAN_PHONE_RE = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|\b\d{10}\b/g;
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/**
 * Masks PII (phone numbers, emails, customer name, original address line)
 * before sending any text to an LLM prompt or writing server logs.
 */
export function maskPii(
  text: string,
  known?: { name?: string | null; phone?: string | null; addressLine?: string | null }
): MaskResult {
  if (!text) return { masked: '', count: 0, replacements: [] };
  let masked = text;
  const replacements: MaskResult['replacements'] = [];

  if (known?.phone) {
    const digits = known.phone.replace(/\D/g, '');
    if (digits.length >= 8 && masked.includes(known.phone)) {
      masked = masked.split(known.phone).join('[PHONE_MASKED]');
      replacements.push({ token: '[PHONE_MASKED]', type: 'phone' });
    }
    if (digits.length >= 10 && masked.includes(digits.slice(-10))) {
      masked = masked.split(digits.slice(-10)).join('[PHONE_MASKED]');
      replacements.push({ token: '[PHONE_MASKED]', type: 'phone' });
    }
  }

  masked = masked.replace(INDIAN_PHONE_RE, () => {
    replacements.push({ token: '[PHONE_MASKED]', type: 'phone' });
    return '[PHONE_MASKED]';
  });

  masked = masked.replace(EMAIL_RE, () => {
    replacements.push({ token: '[EMAIL_MASKED]', type: 'email' });
    return '[EMAIL_MASKED]';
  });

  if (known?.addressLine && known.addressLine.trim().length >= 6) {
    const addr = known.addressLine.trim();
    if (masked.toLowerCase().includes(addr.toLowerCase())) {
      const escaped = addr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      masked = masked.replace(new RegExp(escaped, 'gi'), () => {
        replacements.push({ token: '[ADDRESS_MASKED]', type: 'address' });
        return '[ADDRESS_MASKED]';
      });
    }
  }

  if (known?.name && known.name.trim().length >= 3) {
    const name = known.name.trim();
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nameRe = new RegExp(`\\b${escaped}\\b`, 'gi');
    if (nameRe.test(masked)) {
      masked = masked.replace(nameRe, () => {
        replacements.push({ token: '[NAME_MASKED]', type: 'name' });
        return '[NAME_MASKED]';
      });
    }
  }

  return { masked, count: replacements.length, replacements };
}

/**
 * Masks any structured object for safe logging without mutating the original.
 */
export function safeLogObject(input: unknown): unknown {
  if (typeof input === 'string') return maskPii(input).masked;
  if (Array.isArray(input)) return input.map(safeLogObject);
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const lk = k.toLowerCase();
      if (lk.includes('phone') || lk.includes('mobile') || lk.includes('contact')) {
        out[k] = '[PHONE_MASKED]';
      } else if (lk.includes('token') || lk.includes('key') || lk.includes('secret') || lk.includes('auth')) {
        out[k] = '[SECRET_REDACTED]';
      } else if (lk === 'line1' || lk === 'address' || lk === 'street') {
        out[k] = typeof v === 'string' ? '[ADDRESS_MASKED]' : safeLogObject(v);
      } else {
        out[k] = safeLogObject(v);
      }
    }
    return out;
  }
  return input;
}

const STOP_EXACT_RE = /^\s*(stop|unsubscribe|opt[\s-]?out|halt|end|रोको|बंद करो|நிறுத்து)\s*[.!]?\s*$/i;
const STOP_PHRASE_RE = /\b(stop messaging|stop sending|unsubscribe me|don'?t message me|do not message|msg mat karo|message mat karo|stop bhejna|bhejna band karo)\b/i;

export function isOptOutMessage(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return STOP_EXACT_RE.test(t) || STOP_PHRASE_RE.test(t);
}

const ABUSE_PATTERNS: RegExp[] = [
  /\b(idiot|idiots|stupid|useless|moron|bastard|bullshit|fuck|fucking|shit|scam|scammers|fraud|cheat|cheaters|bitch|asshole|shut up|nonsense|pathetic|garbage|worst service|worst company|go to hell|chor|bakwas|bekaar|bekar|pagal|bewakoof|badtameez|kamina|harami|chutiya|madarchod|bhenchod|gandu|ullu|gadhe|dimaag mat khao|dimag mat khao)\b/i,
  /(बकवास|पागल|बेवकूफ|चोर|फालतू|बंद कर|दिमाग खराब|गधे|हरामी|कमीने|साले|बेकार|परेशान मत करो)/,
  /(முட்டாள்|ஏமாற்று|மோசடி|தேவையில்லாத|கொச்சை|பயனற்ற)/,
  /\b(baar baar message|stop wasting my time|dimag kharab)\b/i,
];

export function isAbusiveMessage(text: string): boolean {
  return ABUSE_PATTERNS.some((re) => re.test(text));
}

const PROMISE_RISK_RE =
  /\b(i (can|will|shall|'ll) (give|offer|apply|process|issue|guarantee)|we (can|will|'ll) (give|offer|apply|process|issue)|refund (will be|is) (processed|issued|guaranteed)|here('s| is) a \d+%|discount of \d+%|\d+%\s*(off|discount|cashback)|free delivery (next time|guaranteed)|waive(d)? the fee|coupon code|promo code)\b/i;

const CUSTOMER_DISCOUNT_ASK_RE =
  /\b(discount|offer|coupon|cashback|percent off|% off|less price|kam karo|chhoot|sasta|free delivery|refund|paise wapas)\b|(छूट|डिस्काउंट|रिफंड|पैसे वापस|कम करो)|(தள்ளுபடி|பணம் திருப்பி|ஆஃபர்)/i;

export function customerAsksDiscountOrRefund(text: string): boolean {
  return CUSTOMER_DISCOUNT_ASK_RE.test(text);
}

/**
 * Checks whether an outgoing agent message accidentally promises a discount,
 * refund, cashback, or free delivery.
 */
export function hasForbiddenPromise(text: string): boolean {
  const lower = text.toLowerCase();
  // Allow explicit refusals such as "I cannot offer discounts" / "unable to offer"
  const refusalContext =
    /\b(cannot|can't|unable to|not able to|don't|do not|no)\s+(offer|provide|promise|give|apply|approve)\b/i;
  if (PROMISE_RISK_RE.test(text) && !refusalContext.test(lower)) return true;
  if (/\b(10%|15%|20%|₹\d+\s*off|rs\.?\s*\d+\s*off)\b/i.test(text) && !refusalContext.test(lower)) return true;
  return false;
}

export function sanitizeAgentReply(text: string, language: LanguageCode): { text: string; blocked: boolean } {
  if (!hasForbiddenPromise(text)) return { text, blocked: false };
  const safeReplies: Record<LanguageCode, string> = {
    en: "I'm sorry, I can't offer discounts, refunds, or free delivery. I can reschedule this order for another slot, update the delivery address, switch it to prepaid, or cancel and return it to the sender. Which would you prefer?",
    hinglish:
      'Maaf kijiye, main discount, refund ya free delivery nahi de sakta. Main aapke liye naya delivery slot book kar sakta hoon, address update kar sakta hoon, prepaid link bhej sakta hoon, ya order cancel/return kar sakta hoon. Aap kya chahenge?',
    hi: 'क्षमा कीजिए, मैं कोई छूट, रिफंड या मुफ्त डिलीवरी नहीं दे सकता। मैं आपकी डिलीवरी का नया स्लॉट तय कर सकता हूँ, पता अपडेट कर सकता हूँ, प्रीपेड लिंक भेज सकता हूँ या ऑर्डर वापस कर सकता हूँ। आप क्या पसंद करेंगे?',
    ta: 'மன்னிக்கவும், என்னால் தள்ளுபடி, பணத் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி வழங்க முடியாது. புதிய நேர ஸ்லாட் அமைக்கலாம், முகவரியைப் புதுப்பிக்கலாம், ப்ரீபெய்டுக்கு மாற்றலாம் அல்லது ஆர்டரை ரத்து செய்து திருப்பி அனுப்பலாம். எது சிறந்தது?',
  };
  return { text: safeReplies[language], blocked: true };
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata (IST) for a given day offset from today.
 */
export function getIstDate(dayOffset = 0, baseDate = new Date()): Date {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(baseDate.getTime() + istOffsetMs);
  istNow.setUTCHours(0, 0, 0, 0);
  istNow.setUTCDate(istNow.getUTCDate() + dayOffset);
  return istNow;
}

export function formatIstDateYmd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isIstSunday(date: Date): boolean {
  return date.getUTCDay() === 0;
}

export interface ValidatedDateResult {
  valid: boolean;
  dateYmd: string;
  dayOffset: number;
  adjustedFromSunday: boolean;
  reason?: string;
}

/**
 * Validates re-attempt date rule: today to +3 days ahead (IST), never Sunday.
 */
export function validateReattemptDate(dayOffset: number, baseDate = new Date()): ValidatedDateResult {
  if (dayOffset < 0 || dayOffset > 3) {
    return {
      valid: false,
      dateYmd: formatIstDateYmd(getIstDate(Math.min(3, Math.max(0, dayOffset)), baseDate)),
      dayOffset,
      adjustedFromSunday: false,
      reason: 'Re-attempts can only be scheduled from today up to 3 days ahead (IST).',
    };
  }
  const target = getIstDate(dayOffset, baseDate);
  if (isIstSunday(target)) {
    // Offer next valid non-Sunday within window, or Friday/Saturday if +1 exceeds 3
    const nextOffset = dayOffset + 1 <= 3 ? dayOffset + 1 : dayOffset - 1;
    const alt = getIstDate(nextOffset, baseDate);
    return {
      valid: false,
      dateYmd: formatIstDateYmd(alt),
      dayOffset: nextOffset,
      adjustedFromSunday: true,
      reason: `Deliveries do not run on Sundays (${formatIstDateYmd(target)}). Next available date is ${formatIstDateYmd(alt)}.`,
    };
  }
  return {
    valid: true,
    dateYmd: formatIstDateYmd(target),
    dayOffset,
    adjustedFromSunday: false,
  };
}

export function nextValidDatesIst(baseDate = new Date()): Array<{ ymd: string; dayOffset: number; label: string }> {
  const out: Array<{ ymd: string; dayOffset: number; label: string }> = [];
  const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  for (let i = 0; i <= 3; i++) {
    const d = getIstDate(i, baseDate);
    if (isIstSunday(d)) continue;
    const dayName = weekdayNames[d.getUTCDay()];
    const rel = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : `In ${i} days`;
    out.push({ ymd: formatIstDateYmd(d), dayOffset: i, label: `${rel} (${dayName}, ${formatIstDateYmd(d)})` });
  }
  return out;
}

export function normalizeSlot(raw?: string | null): DeliverySlot {
  const s = (raw ?? '').toLowerCase();
  if (s.includes('morn') || s.includes('subah') || s.includes('सुबह') || s.includes('காலை')) return 'morning';
  if (s.includes('after') || s.includes('dopahar') || s.includes('दोपहर') || s.includes('மதியம்')) return 'afternoon';
  if (s.includes('even') || s.includes('shaam') || s.includes('sham') || s.includes('शाम') || s.includes('மாலை') || s.includes('night')) {
    return 'evening';
  }
  return 'morning';
}

export function detectLanguage(text: string, fallback: LanguageCode = 'en'): LanguageCode {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (
    /\b(kal|parso|aaj|subah|dopahar|shaam|sham|haan|ha|nahi|nhi|bhai|chahiye|bhej|bhejo|mera|meri|galat|pata|paas|ghar|theek|thik|sahi|karo|karna|kya|kyun|paisa|paise|online|order|mat|mil|aao|aa jana|hoga|hai|hoon|hum|main|mein|aap|yaar|rupaye|dukaan|nayi|naya|wala)\b/i.test(
      text
    )
  ) {
    return 'hinglish';
  }
  if (/^[a-zA-Z0-9\s.,!?'"-:/()@₹]+$/.test(text.trim()) && text.trim().length > 0) {
    // Keep hinglish if conversation is already hinglish and reply is just a short confirmation
    if (fallback === 'hinglish' && /^\s*(yes|ok|okay|correct|confirm|sure|fine)\s*[.!]?\s*$/i.test(text)) {
      return 'hinglish';
    }
    return 'en';
  }
  return fallback;
}
