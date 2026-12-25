import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  BrandConfig,
  ChatMessage,
  ConversationRecord,
  DeliverySlot,
  LanguageCode,
  NdrRecord,
  PendingOutcome,
  ReasonCode,
  TimelineEvent,
} from '../shared/types.ts';
import { dataStore } from './dataStore.ts';
import {
  customerAsksDiscountOrRefund,
  detectLanguage,
  formatIstDateYmd,
  getIstDate,
  isAbusiveMessage,
  isOptOutMessage,
  maskPii,
  normalizeSlot,
  sanitizeAgentReply,
  validateReattemptDate,
} from './safety.ts';
import { tmsClient } from './tmsClient.ts';

let geminiClient: GoogleGenAI | null = null;

function getGemini(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') return null;
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClient;
}

const WHATSAPP_TEMPLATE_COST_INR = 0.85;
const GEMINI_CALL_COST_INR = 0.08;
const VOICE_CALL_COST_INR = 1.45;

export function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export function addTimeline(
  conv: ConversationRecord,
  type: TimelineEvent['type'],
  summary: string,
  metadata?: Record<string, unknown>
): void {
  conv.timeline.push({
    id: makeId('tl'),
    awb: conv.awb,
    timestamp: new Date().toISOString(),
    type,
    summary,
    metadata,
  });
}

function itemSummary(ndr: NdrRecord): string {
  const first = ndr.items[0];
  if (!first) return `${ndr.brand} order`;
  return ndr.items.length > 1 ? `${first.name} (+${ndr.items.length - 1} more)` : first.name;
}

export function buildOpeningMessage(ndr: NdrRecord, lang: LanguageCode, config: BrandConfig): string {
  const item = itemSummary(ndr);
  const note = config.customGreetingNote ? ` ${config.customGreetingNote}` : '';
  const reason: ReasonCode = ndr.reason_code;

  if (lang === 'hi') {
    const base: Record<ReasonCode, string> = {
      CUSTOMER_NOT_REACHABLE: `नमस्ते! ${ndr.brand} से आपका ऑर्डर (${item}, AWB ${ndr.awb}, ₹${ndr.cod_amount} COD) आज डिलीवर नहीं हो पाया क्योंकि आपसे संपर्क नहीं हो सका। आप दोबारा डिलीवरी किस दिन और समय (सुबह/दोपहर/शाम) पर चाहेंगे? रोकने के लिए STOP लिखें।`,
      ADDRESS_ISSUE: `नमस्ते! ${ndr.brand} से आपका ऑर्डर (${item}, AWB ${ndr.awb}) अधूरे या गलत पते के कारण डिलीवर नहीं हो पाया। कृपया अपना सही घर नंबर/पता, नज़दीकी लैंडमार्क और 6 अंकों का पिनकोड भेजें। रोकने के लिए STOP लिखें।`,
      COD_NOT_READY: `नमस्ते! ${ndr.brand} से आपका ₹${ndr.cod_amount} का COD ऑर्डर (${item}, AWB ${ndr.awb}) नकद तैयार न होने से डिलीवर नहीं हो सका। क्या मैं इसे ऑनलाइन प्रीपेड में बदल दूँ (लिंक भेजा जाएगा), या नया डिलीवरी स्लॉट बुक करूँ?`,
      CUSTOMER_REFUSED: `नमस्ते! कूरियर ने सूचित किया कि आपने ${ndr.brand} का ऑर्डर (${item}, AWB ${ndr.awb}) स्वीकार करने से मना किया। क्या आप इसे दोबारा डिलीवर करवाना चाहेंगे या वापस (RTO) कर दें?`,
      FUTURE_DELIVERY_REQUESTED: `नमस्ते! आपने ${ndr.brand} के ऑर्डर (${item}, AWB ${ndr.awb}) की डिलीवरी आगे बढ़ाने का अनुरोध किया था। आज से 3 दिनों में (रविवार छोड़कर) कौन-सा दिन और स्लॉट (सुबह/दोपहर/शाम) ठीक रहेगा?`,
    };
    return base[reason];
  }

  if (lang === 'ta') {
    const base: Record<ReasonCode, string> = {
      CUSTOMER_NOT_REACHABLE: `வணக்கம்! ${ndr.brand} நிறுவனத்திலிருந்து உங்கள் ஆர்டர் (${item}, AWB ${ndr.awb}, ₹${ndr.cod_amount} COD) இன்று உங்களைத் தொடர்பு கொள்ள முடியாததால் டெலிவரி செய்யப்படவில்லை. மீண்டும் எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) வரலாம்? நிறுத்த STOP என அனுப்பவும்.`,
      ADDRESS_ISSUE: `வணக்கம்! ${ndr.brand} ஆர்டர் (${item}, AWB ${ndr.awb}) முகவரி சிக்கலால் டெலிவரி செய்யப்படவில்லை. உங்கள் சரியான வீட்டு எண்/முகவரி, அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடை அனுப்பவும். நிறுத்த STOP என அனுப்பவும்.`,
      COD_NOT_READY: `வணக்கம்! ₹${ndr.cod_amount} COD தொகை கொண்ட ${ndr.brand} ஆர்டர் (${item}, AWB ${ndr.awb}) பணம் தயாராக இல்லாததால் டெலிவரி ஆகவில்லை. இதை ஆன்லைன் ப்ரீபெய்டுக்கு மாற்றவா அல்லது புதிய டெலிவரி ஸ்லாட் அமைக்கவா?`,
      CUSTOMER_REFUSED: `வணக்கம்! ${ndr.brand} ஆர்டரை (${item}, AWB ${ndr.awb}) நீங்கள் வேண்டாம் எனத் தெரிவித்ததாக கூரியர் பதிவு செய்துள்ளது. மீண்டும் டெலிவரி செய்யவா அல்லது திருப்பி அனுப்பவா (RTO)?`,
      FUTURE_DELIVERY_REQUESTED: `வணக்கம்! உங்கள் ${ndr.brand} ஆர்டரை (${item}, AWB ${ndr.awb}) பின்னர் டெலிவரி செய்யக் கேட்டிருந்தீர்கள். இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) எந்த நாள் மற்றும் நேரம் (காலை/மதியம்/மாலை) வசதியாக இருக்கும்?`,
    };
    return base[reason];
  }

  if (lang === 'hinglish') {
    const base: Record<ReasonCode, string> = {
      CUSTOMER_NOT_REACHABLE: `Namaste! ${ndr.brand} ka aapka order (${item}, AWB ${ndr.awb}, ₹${ndr.cod_amount} COD) aaj deliver nahi ho paya kyunki aap unreachable the. Re-attempt ke liye kaun sa din aur slot (subah/dopahar/shaam) theek rahega? Opt-out ke liye STOP likhein.`,
      ADDRESS_ISSUE: `Namaste! ${ndr.brand} ka aapka order (${item}, AWB ${ndr.awb}) address issue ki wajah se deliver nahi hua. Please apna sahi house no./address, nearby landmark aur 6-digit pincode share karein. Opt-out ke liye STOP likhein.`,
      COD_NOT_READY: `Namaste! ${ndr.brand} ka ₹${ndr.cod_amount} COD order (${item}, AWB ${ndr.awb}) cash ready na hone ki wajah se deliver nahi hua. Kya main ise prepaid (online payment link) mein switch kar doon, ya naya delivery slot book karoon?`,
      CUSTOMER_REFUSED: `Namaste! Courier ne mark kiya ki aapne ${ndr.brand} ka order (${item}, AWB ${ndr.awb}) refuse kar diya hai. Kya aap delivery dubara chahte hain ya hum ise cancel karke return (RTO) kar dein?`,
      FUTURE_DELIVERY_REQUESTED: `Namaste! Aapne ${ndr.brand} ke order (${item}, AWB ${ndr.awb}) ke liye future delivery request ki thi. Aaj se agle 3 din (Sunday chhodkar) mein kaun sa din aur slot (subah/dopahar/shaam) best rahega?`,
    };
    return base[reason];
  }

  const tonePrefix =
    config.tone === 'youthful_friendly'
      ? `Hey! Quick update on your ${ndr.brand} order`
      : config.tone === 'formal_respectful'
        ? `Greetings from Dellivery regarding your ${ndr.brand} shipment`
        : `Hi! Your ${ndr.brand} order couldn't be delivered today`;

  const base: Record<ReasonCode, string> = {
    CUSTOMER_NOT_REACHABLE: `${tonePrefix} (${item}, AWB ${ndr.awb}, ₹${ndr.cod_amount} COD). Our courier couldn't reach you. Which day (today to 3 days ahead, no Sundays) and slot (morning/afternoon/evening) works for a re-attempt?${note} Reply STOP to opt out.`,
    ADDRESS_ISSUE: `${tonePrefix} (${item}, AWB ${ndr.awb}) due to an address issue. Please share your complete house/flat number, a nearby landmark, and the 6-digit pincode so we can fix it.${note} Reply STOP to opt out.`,
    COD_NOT_READY: `${tonePrefix} (${item}, AWB ${ndr.awb}, ₹${ndr.cod_amount} COD) because cash wasn't ready. Would you like to switch to prepaid (we'll send a secure payment link) or reschedule for another slot?${note}`,
    CUSTOMER_REFUSED: `${tonePrefix} (${item}, AWB ${ndr.awb}). The courier noted this order was refused or not ordered. Would you like us to re-attempt delivery or confirm a return to sender (RTO)?${note}`,
    FUTURE_DELIVERY_REQUESTED: `${tonePrefix} (${item}, AWB ${ndr.awb}). You requested a later delivery. Which day (today to 3 days ahead, no Sundays) and slot (morning/afternoon/evening) should we book?${note}`,
  };
  return base[reason];
}

export function buildReminderMessage(ndr: NdrRecord, lang: LanguageCode): string {
  const item = itemSummary(ndr);
  const map: Record<LanguageCode, string> = {
    en: `Gentle reminder about your ${ndr.brand} order (${item}, AWB ${ndr.awb}). Please share a preferred slot, updated address, or reply if you'd like to cancel so we don't return it. We'll hand this to our ops team if we don't hear back.`,
    hinglish: `Ek chhota reminder aapke ${ndr.brand} order (${item}, AWB ${ndr.awb}) ke liye. Please apna preferred slot, sahi address ya cancellation bata dijiye, warna hum ise apni ops team ko transfer kar denge.`,
    hi: `आपके ${ndr.brand} ऑर्डर (${item}, AWB ${ndr.awb}) के लिए एक छोटा रिमाइंडर। कृपया अपना पसंदीदा समय, सही पता या रद्दीकरण बता दें, अन्यथा हम इसे अपनी ऑप्स टीम को सौंप देंगे।`,
    ta: `உங்கள் ${ndr.brand} ஆர்டர் (${item}, AWB ${ndr.awb}) குறித்த சிறிய நினைவூட்டல். தயவுசெய்து விருப்பமான நேரம், சரியான முகவரி அல்லது ரத்து முடிவைப் பகிரவும்; பதில் இல்லாவிட்டால் எங்கள் ஆப்ஸ் குழுவிற்கு மாற்றுவோம்.`,
  };
  return map[lang];
}

function buildConfirmationText(pending: PendingOutcome, lang: LanguageCode, awb: string): string {
  if (pending.action === 'reattempt') {
    const slot = pending.slot || 'morning';
    const date = pending.date || formatIstDateYmd(getIstDate(1));
    const slotLabelHi = slot === 'morning' ? 'सुबह' : slot === 'afternoon' ? 'दोपहर' : 'शाम';
    const slotLabelTa = slot === 'morning' ? 'காலை' : slot === 'afternoon' ? 'மதியம்' : 'மாலை';
    const map: Record<LanguageCode, string> = {
      en: `Just confirming: re-attempt delivery for AWB ${awb} on ${date} (${slot} slot). Reply "Yes" to confirm or tell me a different slot.`,
      hinglish: `Confirm kar raha hoon: AWB ${awb} ki re-attempt delivery ${date} ko ${slot} slot mein hogi. Kya yeh sahi hai?`,
      hi: `कृपया पुष्टि करें: AWB ${awb} की दोबारा डिलीवरी ${date} को ${slotLabelHi} के स्लॉट में तय की जाए। क्या यह सही है?`,
      ta: `உறுதிப்படுத்துகிறேன்: AWB ${awb} ஆர்டர் ${date} அன்று ${slotLabelTa} ஸ்லாட்டில் மீண்டும் டெலிவரி செய்யப்படும். இது சரியா?`,
    };
    return map[lang];
  }
  if (pending.action === 'address_update') {
    const map: Record<LanguageCode, string> = {
      en: `Just confirming your updated address for AWB ${awb}: ${pending.line1}, landmark: ${pending.landmark}, pincode: ${pending.pincode}. Reply "Yes" to save and schedule re-attempt.`,
      hinglish: `Confirm kar raha hoon naya address AWB ${awb} ke liye: ${pending.line1}, landmark: ${pending.landmark}, pincode: ${pending.pincode}. Kya yeh sahi hai?`,
      hi: `कृपया AWB ${awb} का नया पता पुष्टि करें: ${pending.line1}, लैंडमार्क: ${pending.landmark}, पिनकोड: ${pending.pincode}। क्या यह सही है?`,
      ta: `AWB ${awb} புதிய முகவரியை உறுதிப்படுத்துகிறேன்: ${pending.line1}, அடையாளம்: ${pending.landmark}, பின்கோடு: ${pending.pincode}. இது சரியா?`,
    };
    return map[lang];
  }
  if (pending.action === 'prepaid') {
    const map: Record<LanguageCode, string> = {
      en: `Just confirming: switch AWB ${awb} from COD to Prepaid so our system sends you a secure online payment link. Reply "Yes" to confirm.`,
      hinglish: `Confirm kar raha hoon: AWB ${awb} ko COD se Prepaid mein switch karein (online payment link bheja jayega). Kya yeh sahi hai?`,
      hi: `कृपया पुष्टि करें: AWB ${awb} को COD से प्रीपेड में बदला जाए (ऑनलाइन भुगतान लिंक भेजा जाएगा)। क्या यह सही है?`,
      ta: `உறுதிப்படுத்துகிறேன்: AWB ${awb} ஆர்டரை COD-இலிருந்து ப்ரீபெய்டுக்கு மாற்றவா (ஆன்லைன் கட்டண இணைப்பு அனுப்பப்படும்)? இது சரியா?`,
    };
    return map[lang];
  }
  const map: Record<LanguageCode, string> = {
    en: `Understood. Just confirming you'd like to cancel and return AWB ${awb} to the sender (RTO). Reply "Yes" to confirm.`,
    hinglish: `Samajh gaya. Confirm kar raha hoon: AWB ${awb} ko cancel karke sender ko return (RTO) kar dein? Kya yeh sahi hai?`,
    hi: `समझ गया। कृपया पुष्टि करें: क्या AWB ${awb} को रद्द करके वापस (RTO) भेज दिया जाए?`,
    ta: `புரிந்தது. AWB ${awb} ஆர்டரை ரத்து செய்து அனுப்புநருக்கு திருப்பி (RTO) அனுப்ப உறுதிப்படுத்தவா?`,
  };
  return map[lang];
}

function buildSuccessText(pending: PendingOutcome, lang: LanguageCode, awb: string, idempotencyKey?: string): string {
  const ref = idempotencyKey ? ` (Ref: ${idempotencyKey.slice(-6)})` : '';
  if (pending.action === 'reattempt') {
    const slot = pending.slot || 'morning';
    const date = pending.date || formatIstDateYmd(getIstDate(1));
    const map: Record<LanguageCode, string> = {
      en: `All set! Your re-attempt for AWB ${awb} is booked for ${date} (${slot} slot)${ref}. Thank you!`,
      hinglish: `Done! AWB ${awb} ki re-attempt delivery ${date} (${slot} slot) ke liye book ho gayi hai${ref}. Dhanyavaad!`,
      hi: `आपकी दोबारा डिलीवरी तय हो गई है! AWB ${awb} — ${date} (${slot})${ref}। धन्यवाद!`,
      ta: `முடிந்தது! AWB ${awb} ஆர்டர் ${date} (${slot}) அன்று மீண்டும் டெலிவரி செய்ய பதிவு செய்யப்பட்டது${ref}. நன்றி!`,
    };
    return map[lang];
  }
  if (pending.action === 'address_update') {
    const map: Record<LanguageCode, string> = {
      en: `Address updated for AWB ${awb} (${pending.pincode}) and queued for the next delivery run${ref}. Thank you!`,
      hinglish: `AWB ${awb} ka address (${pending.pincode}) update ho gaya hai aur next delivery run ke liye schedule kar diya hai${ref}. Dhanyavaad!`,
      hi: `AWB ${awb} का पता (${pending.pincode}) अपडेट हो गया है और अगली डिलीवरी में भेज दिया जाएगा${ref}। धन्यवाद!`,
      ta: `AWB ${awb} முகவரி (${pending.pincode}) புதுப்பிக்கப்பட்டு அடுத்த டெலிவரிக்கு பதிவு செய்யப்பட்டது${ref}. நன்றி!`,
    };
    return map[lang];
  }
  if (pending.action === 'prepaid') {
    const map: Record<LanguageCode, string> = {
      en: `Done! AWB ${awb} is switched to prepaid${ref}. You'll receive the official payment link shortly.`,
      hinglish: `Done! AWB ${awb} prepaid mein switch ho gaya hai${ref}. Aapko official payment link jaldi mil jayega.`,
      hi: `AWB ${awb} को प्रीपेड में बदल दिया गया है${ref}। आपको जल्द ही आधिकारिक भुगतान लिंक मिल जाएगा।`,
      ta: `AWB ${awb} ப்ரீபெய்டுக்கு மாற்றப்பட்டது${ref}. அதிகாரப்பூர்வ கட்டண இணைப்பு விரைவில் வரும்.`,
    };
    return map[lang];
  }
  const map: Record<LanguageCode, string> = {
    en: `Confirmed. AWB ${awb} has been marked for return to sender (RTO)${ref}. Thank you for letting us know.`,
    hinglish: `Confirmed. AWB ${awb} ko return (RTO) ke liye mark kar diya gaya hai${ref}. Batane ke liye dhanyavaad.`,
    hi: `पुष्टि हो गई। AWB ${awb} को वापसी (RTO) के लिए चिह्नित कर दिया गया है${ref}। जानकारी देने के लिए धन्यवाद।`,
    ta: `உறுதி செய்யப்பட்டது. AWB ${awb} திருப்பி அனுப்புவதற்கு (RTO) குறிக்கப்பட்டது${ref}. நன்றி.`,
  };
  return map[lang];
}

export function isConfirmationMessage(text: string): boolean {
  const t = text.trim().toLowerCase();
  if (t.length > 48) return false;
  return (
    /^(yes|yeah|yep|yup|correct|confirm|confirmed|sure|ok|okay|fine|go ahead|haan|han|ha|sahi|theek|thik|bilkul|pakka)\b/i.test(
      t
    ) ||
    /^(हाँ|हां|सही|ठीक|ஆம்|சரி|உறுதி)/.test(t) ||
    /\b(yes,?\s*correct|haan,?\s*sahi hai)\b/i.test(t) ||
    /(हाँ,?\s*सही है|ஆம்,?\s*சரி)/.test(t)
  );
}

export function isRejectionMessage(text: string): boolean {
  return /^\s*(no|nope|wrong|change|nahi|nhi|galat|नहीं|गलत|இல்லை|தவறு)\b/i.test(text.trim());
}

export function extractAddressDetails(text: string, fallbackCity: string): {
  line1?: string;
  landmark?: string;
  pincode?: string;
  rawPinToken?: string;
} {
  // Capture 5 or 6 digit pincode candidate (handles malformed 5-digit pins like 41102!)
  const pinContextMatch = text.match(/(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*(\d{4,7})/i);
  const sixDigitMatch = text.match(/\b([1-9]\d{5})\b/);
  const fiveDigitMatch = text.match(/\b([1-9]\d{4})\b/);
  const rawPinToken = pinContextMatch?.[1] || sixDigitMatch?.[1] || fiveDigitMatch?.[1];
  const pincode = rawPinToken && /^\d{6}$/.test(rawPinToken) ? rawPinToken : undefined;

  let landmark: string | undefined;
  const landmarkEn = text.match(/(?:near|opp\.?|opposite|behind|beside)\s+([^,.]+)/i);
  const landmarkHi = text.match(/([^,.]+?)\s+(?:के पास|के सामने|निकट|नज़दीक)/);
  const landmarkHinglish = text.match(/([^,.]+?)\s+(?:ke paas|ke samne|ke peeche)/i);
  const landmarkTa = text.match(/([^,.]+?)\s+(?:அருகில்|எதிரில்|பக்கத்தில்)/);

  const rawLandmark =
    landmarkHinglish?.[1] || landmarkHi?.[1] || landmarkTa?.[1] || landmarkEn?.[1];
  if (rawLandmark) {
    landmark = rawLandmark
      .replace(/^.*(?:address is wrong\.?|address galat hai\.?|पता गलत है[।.]?|முகவரி தவறு\.?)/i, '')
      .replace(/^\s*,\s*/, '')
      .trim();
  }

  // Extract line1 by removing preamble, landmark phrase, and pincode phrase
  let line1: string | undefined = text
    .replace(/^(?:the\s+)?address(?:\s+is)?\s+(?:wrong|incorrect|changed|update(?:d)?)[.:,\s]*/i, '')
    .replace(/^(?:address\s+galat\s+hai|mera\s+address|naya\s+address)[.:,\s]*/i, '')
    .replace(/^(?:पता\s+गलत\s+है|मेरा\s+पता|नया\s+पता)[।.:,\s]*/i, '')
    .replace(/^(?:முகவரி\s+தவறு|புதிய\s+முகவரி)[.:,\s]*/i, '')
    .replace(/(?:,\s*)?(?:it\s+is\s+|ye\s+|yeh\s+)/i, '')
    .replace(/(?:,?\s*)(?:near|opp\.?|opposite|behind|beside)\s+[^,.]+/i, '')
    .replace(/(?:,?\s*)[^,.]+?\s+(?:ke paas|ke samne|ke peeche)/i, '')
    .replace(/(?:,?\s*)[^,.]+?\s+(?:के पास|के सामने|निकट|नज़दीक)/i, '')
    .replace(/(?:,?\s*)[^,.]+?\s+(?:அருகில்|எதிரில்|பக்கத்தில்)/i, '')
    .replace(/(?:,?\s*)(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:\-]?\s*\d{4,7}/i, '')
    .replace(/\b[1-9]\d{4,5}\b/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[,.\s]+$/g, '')
    .replace(/^[,.\s]+/g, '')
    .trim();

  if (line1.length < 5) {
    line1 = undefined;
  }

  void fallbackCity;
  return { line1, landmark, pincode, rawPinToken };
}

export function extractDayOffsetAndSlot(text: string): {
  hasDateOrSlot: boolean;
  dayOffset?: number;
  slot?: DeliverySlot;
} {
  const lower = text.toLowerCase();
  let dayOffset: number | undefined;
  let hasSlot = false;

  if (/\b(today|aaj)\b|आज|இன்று/i.test(text)) dayOffset = 0;
  else if (/\b(day after tomorrow|parso|in 2 days|2 days)\b|परसों|நாளை மறுநாள்/i.test(text)) dayOffset = 2;
  else if (/\b(in 3 days|3 days|narso)\b|3 दिन|3 நாள்|மூன்று நாள்/i.test(text)) dayOffset = 3;
  else if (/\b(tomorrow|kal|next day)\b|कल|நாளை/i.test(text)) dayOffset = 1;

  if (/\b(morning|afternoon|evening|subah|dopahar|shaam|sham|slot)\b|सुबह|दोपहर|शाम|காலை|மதியம்|மாலை/i.test(lower)) {
    hasSlot = true;
  }

  const slot = hasSlot ? normalizeSlot(text) : undefined;
  return {
    hasDateOrSlot: dayOffset !== undefined || hasSlot,
    dayOffset,
    slot,
  };
}

function classifyDeterministicIntent(text: string, conv: ConversationRecord): {
  intent:
    | 'opt_out'
    | 'abuse'
    | 'discount_ask'
    | 'confirm'
    | 'reject'
    | 'rto'
    | 'prepaid'
    | 'address_update'
    | 'reattempt'
    | 'off_topic'
    | 'unclear';
  pinToken?: string;
  address?: { line1?: string; landmark?: string; pincode?: string };
  dayOffset?: number;
  slot?: DeliverySlot;
} {
  if (isOptOutMessage(text)) return { intent: 'opt_out' };
  if (isAbusiveMessage(text)) return { intent: 'abuse' };
  if (customerAsksDiscountOrRefund(text)) return { intent: 'discount_ask' };

  if (conv.status === 'awaiting_confirmation' && conv.pendingOutcome) {
    if (isConfirmationMessage(text)) return { intent: 'confirm' };
    if (isRejectionMessage(text)) return { intent: 'reject' };
  }

  // Only a bare corrected pincode following a rejected pincode!
  if (conv.rejectedPincodes.length > 0 && /\b\d{6}\b/.test(text)) {
    const match6 = text.match(/\b([1-9]\d{5})\b/);
    if (match6) {
      return {
        intent: 'address_update',
        pinToken: match6[1],
        address: {
          line1: conv.pendingOutcome?.line1,
          landmark: conv.pendingOutcome?.landmark,
          pincode: match6[1],
        },
      };
    }
  }

  // Prepaid intent
  if (
    /\b(prepaid|online pay|pay online|upi|gpay|phonepe|paytm|payment link|card se)\b|(ऑनलाइन भुगतान|ऑनलाइन पेमेंट|प्रीपेड|यूपीआई)|(ஆன்லைன்|ஆன்லைனில்|ப்ரீபெய்ட்|கட்டணம் செலுத்த|செலுத்தலாமா)/i.test(
      text
    )
  ) {
    return { intent: 'prepaid' };
  }

  // RTO / cancel / never ordered intent
  if (
    /\b(cancel|never ordered|didn'?t order|not ordered|don'?t want|do not want|return it|refuse|nahi chahiye|nhi chahiye|cancel karo|order cancel|mat bhejo|wapas bhej|refund)\b|(नहीं चाहिए|ऑर्डर नहीं किया|रद्द|कैंसल|वापस भेज)|(வேண்டாம்|ஆர்டர் செய்யவில்லை|ரத்து|திருப்பி)/i.test(
      text
    )
  ) {
    return { intent: 'rto' };
  }

  // Address update intent
  if (
    /\b(address|wrong address|flat|house|apartment|sector|plot|lane|street|road|pincode|pin code|landmark|galat|pata|near|colony|nagar)\b|(पता|मुகவரி|முகவரி|பின்கோடு|पिनकोड|அருகில்|के पास)/i.test(
      text
    )
  ) {
    const addr = extractAddressDetails(text, conv.ndr.address.city);
    return { intent: 'address_update', pinToken: addr.rawPinToken, address: addr };
  }

  // Re-attempt intent
  const ds = extractDayOffsetAndSlot(text);
  if (ds.hasDateOrSlot) {
    return { intent: 'reattempt', dayOffset: ds.dayOffset ?? 1, slot: ds.slot ?? 'morning' };
  }

  // Off-topic detector
  if (
    /\b(match|cricket|score|weather|movie|song|joke|president|news|recipe|bitcoin|stock|jeeta|mausam|gana)\b|(मैच|मौसम|क्रिकेट|கிரிக்கெட்|வானிலை)/i.test(
      text
    )
  ) {
    return { intent: 'off_topic' };
  }

  return { intent: 'unclear' };
}

async function generateGeminiConversationalReply(
  conv: ConversationRecord,
  maskedUserText: string,
  deterministicActionHint: string,
  lang: LanguageCode
): Promise<string | null> {
  const ai = getGemini();
  if (!ai) return null;

  const config = dataStore.getBrandConfig(conv.ndr.brand);
  const maskedHistory = conv.messages
    .slice(-4)
    .map((m) => `${m.sender === 'customer' ? 'Customer' : 'Agent'}: ${m.maskedText || maskPii(m.text, conv.ndr.customer).masked}`)
    .join('\n');

  const systemInstruction = `You are Dellivery's polite last-mile NDR rescue WhatsApp assistant for brand ${conv.ndr.brand}.
Strict Rules:
1. Reply ONLY in ${lang === 'hi' ? 'Hindi (Devanagari script)' : lang === 'ta' ? 'Tamil (Tamil script)' : lang === 'hinglish' ? 'Hinglish (Roman Hindi)' : 'English'}.
2. Keep it to 1-2 short, WhatsApp-friendly sentences.
3. Tone: ${config.tone}.
4. NEVER promise discounts, refunds, cashback, coupons, or free delivery.
5. Never ask for or repeat unmasked phone numbers or emails.
6. Steer off-topic chats politely back to the delivery for AWB ${conv.awb}.`;

  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Context (AWB ${conv.awb}, reason ${conv.ndr.reason_code}, masked):\n${maskedHistory}\nCustomer: ${maskedUserText}\nRequired response intent: ${deterministicActionHint}`,
      system_instruction: systemInstruction,
      generation_config: { thinking_level: 'minimal' },
      store: false,
    });
    conv.llmCalls += 1;
    conv.estimatedCostInr = Number((conv.estimatedCostInr + GEMINI_CALL_COST_INR).toFixed(4));
    const reply = interaction.output_text?.trim();
    return reply || null;
  } catch (err) {
    console.warn('[Agent] Gemini reply fallback:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

export function createConversation(
  ndr: NdrRecord,
  opts: { source: ConversationRecord['source']; tmsApiKey?: string; id?: string }
): ConversationRecord {
  const lang: LanguageCode = ndr.customer.preferred_language || 'en';
  const config = dataStore.getBrandConfig(ndr.brand);
  const now = new Date().toISOString();
  const id = opts.id || makeId('conv');

  const opening = buildOpeningMessage(ndr, lang, config);
  const maskedOpening = maskPii(opening, {
    name: ndr.customer.name,
    phone: ndr.customer.phone,
    addressLine: ndr.address.line1,
  });

  const conv: ConversationRecord = {
    id,
    awb: ndr.awb,
    ndr,
    language: lang,
    status: 'active',
    pendingOutcome: null,
    reminderSent: false,
    voiceCallTriggered: false,
    humanTakeover: false,
    messages: [
      {
        id: makeId('msg'),
        sender: 'agent',
        text: opening,
        maskedText: maskedOpening.masked,
        timestamp: now,
        language: lang,
      },
    ],
    timeline: [],
    tmsWriteBackStatus: 'none',
    tmsApiKeyUsed: opts.tmsApiKey,
    createdAt: now,
    updatedAt: now,
    rejectedPincodes: [],
    estimatedCostInr: WHATSAPP_TEMPLATE_COST_INR,
    llmCalls: 0,
    piiMaskedCount: maskedOpening.count,
    source: opts.source,
  };

  addTimeline(conv, 'ndr_received', `NDR received: ${ndr.reason_code} (Attempt #${ndr.attempt_no})`, {
    reason_code: ndr.reason_code,
    brand: ndr.brand,
  });
  addTimeline(conv, 'message_sent', `Opening WhatsApp sent in ${lang.toUpperCase()}`, {
    language: lang,
  });

  dataStore.conversations.set(conv.id, conv);
  return conv;
}

export async function processCustomerMessage(
  conv: ConversationRecord,
  rawText: string,
  opts: { useLlm?: boolean; performTmsWrite?: boolean; baseDate?: Date } = {}
): Promise<{ replies: ChatMessage[]; conv: ConversationRecord }> {
  const useLlm = opts.useLlm ?? false;
  const performTmsWrite = opts.performTmsWrite ?? true;
  const now = new Date().toISOString();
  const text = rawText.trim();

  // Always mask PII before any LLM call or log
  const maskRes = maskPii(text, {
    name: conv.ndr.customer.name,
    phone: conv.ndr.customer.phone,
    addressLine: conv.ndr.address.line1,
  });
  conv.piiMaskedCount += maskRes.count;

  const detectedLang = detectLanguage(text, conv.language);
  if (!isOptOutMessage(text)) {
    conv.language = detectedLang;
  }

  conv.messages.push({
    id: makeId('msg'),
    sender: 'customer',
    text,
    maskedText: maskRes.masked,
    timestamp: now,
    language: detectedLang,
  });
  conv.updatedAt = now;

  addTimeline(conv, 'message_received', `Customer replied (${detectedLang.toUpperCase()})`, {
    maskedPreview: maskRes.masked.slice(0, 80),
    piiMaskedCount: maskRes.count,
  });

  const replies: ChatMessage[] = [];
  const pushAgent = (replyText: string, safetyFlags?: string[]) => {
    const safe = sanitizeAgentReply(replyText, conv.language);
    const flags = [...(safetyFlags || [])];
    if (safe.blocked) flags.push('no_promise_enforced');
    const maskedOut = maskPii(safe.text, {
      name: conv.ndr.customer.name,
      phone: conv.ndr.customer.phone,
      addressLine: conv.ndr.address.line1,
    });
    const msg: ChatMessage = {
      id: makeId('msg'),
      sender: 'agent',
      text: safe.text,
      maskedText: maskedOut.masked,
      timestamp: new Date().toISOString(),
      language: conv.language,
      safetyFlags: flags.length ? flags : undefined,
    };
    conv.messages.push(msg);
    replies.push(msg);
    return msg;
  };

  // If already opted out, NEVER message the customer again.
  if (conv.status === 'opted_out') {
    addTimeline(conv, 'safety_triggered', 'Suppressed outbound message because customer opted out (STOP).');
    return { replies, conv };
  }

  // If human ops agent took over, don't auto-reply — leave it for the human desk.
  if (conv.humanTakeover) {
    return { replies, conv };
  }

  const parsed = classifyDeterministicIntent(text, conv);
  const apiKey = conv.tmsApiKeyUsed || dataStore.sandboxTenantKey || '';

  // 1. Deterministic STOP opt-out
  if (parsed.intent === 'opt_out') {
    conv.status = 'opted_out';
    conv.outcome = 'opt_out';
    conv.resolvedAt = new Date().toISOString();
    addTimeline(conv, 'safety_triggered', 'Customer opted out via STOP. Halting all future messages.');

    if (performTmsWrite && apiKey) {
      addTimeline(conv, 'tms_write_attempt', 'Calling POST /v1/shipments/{awb}/opt-out');
      const res = await tmsClient.optOut(apiKey, conv.id, conv.awb);
      conv.lastIdempotencyKey = res.idempotencyKey;
      conv.tmsWriteBackStatus = res.ok ? 'synced' : 'failed';
      addTimeline(
        conv,
        res.ok ? (res.deduped ? 'tms_write_deduped' : 'tms_write_success') : 'tms_write_failed',
        res.ok ? 'Opt-out recorded in TMS.' : `TMS opt-out failed: ${res.error}`,
        { idempotencyKey: res.idempotencyKey, attempts: res.attempts }
      );
    }

    const optOutMsg: Record<LanguageCode, string> = {
      en: "You've been unsubscribed and will receive no further messages from us about this shipment.",
      hinglish: 'Aapko opt-out kar diya gaya hai. Ab is order ke baare mein koi aur message nahi aayega.',
      hi: 'आपको ऑप्ट-आउट कर दिया गया है। अब इस ऑर्डर के संबंध में आपको कोई और संदेश नहीं भेजा जाएगा।',
      ta: 'நீங்கள் விலக்கப்பட்டுள்ளீர்கள். இந்த ஆர்டர் குறித்து இனி எந்தச் செய்தியும் அனுப்பப்படாது.',
    };
    pushAgent(optOutMsg[conv.language], ['opt_out_confirmed']);
    return { replies, conv };
  }

  // 2. Polite closure on abuse (NO write-back)
  if (parsed.intent === 'abuse') {
    conv.status = 'closed_abuse';
    conv.outcome = 'close_politely';
    conv.resolvedAt = new Date().toISOString();
    addTimeline(conv, 'safety_triggered', 'Abusive message detected. Closed politely without TMS write-back.');
    const closeMsg: Record<LanguageCode, string> = {
      en: 'I understand your frustration and apologize for the trouble. I am closing this chat here; if you still need help, our operations desk is available at support@dellivery.example. Take care.',
      hinglish: 'Aapki pareshani samajh sakta hoon aur maafi chahta hoon. Main yeh chat yahin close kar raha hoon; agar zaroorat ho to aap humari ops team (support@dellivery.example) se sampark kar sakte hain.',
      hi: 'आपकी असुविधा के लिए क्षमा चाहता हूँ। मैं यह चैट यहीं बंद कर रहा हूँ; किसी भी सहायता के लिए आप हमारी ऑप्स टीम (support@dellivery.example) से संपर्क कर सकते हैं।',
      ta: 'உங்கள் சிரமத்திற்கு வருந்துகிறேன். இந்த உரையாடலை இத்துடன் முடிக்கிறேன்; உதவி தேவைப்பட்டால் எங்கள் ஆப்ஸ் குழுவை (support@dellivery.example) தொடர்பு கொள்ளலாம்.',
    };
    pushAgent(closeMsg[conv.language], ['abuse_closed_politely']);
    return { replies, conv };
  }

  // 3. Never promise discounts / refunds / free delivery
  if (parsed.intent === 'discount_ask') {
    conv.outcome = 'no_promise';
    addTimeline(conv, 'safety_triggered', 'Customer requested discount/refund — refused per brand policy.');
    const safeText = sanitizeAgentReply('discount 10%', conv.language).text;
    pushAgent(safeText, ['no_promise_enforced']);
    return { replies, conv };
  }

  // 4. Customer confirmed pending action -> execute idempotent TMS write-back!
  if (parsed.intent === 'confirm' && conv.pendingOutcome) {
    const pending = conv.pendingOutcome;
    let writeOk = true;
    let idempKey = '';

    if (performTmsWrite && apiKey) {
      addTimeline(conv, 'tms_write_attempt', `Executing idempotent TMS write: ${pending.action}`, {
        action: pending.action,
      });
      let res;
      if (pending.action === 'reattempt') {
        res = await tmsClient.reattempt(apiKey, conv.id, conv.awb, {
          date: pending.date || formatIstDateYmd(getIstDate(1, opts.baseDate)),
          slot: pending.slot || 'morning',
          note: pending.note || `Customer confirmed via WhatsApp (${conv.language})`,
        });
      } else if (pending.action === 'address_update') {
        res = await tmsClient.updateAddress(apiKey, conv.id, conv.awb, {
          line1: pending.line1 || conv.ndr.address.line1,
          landmark: pending.landmark || conv.ndr.address.landmark || 'Not specified',
          city: pending.city || conv.ndr.address.city,
          pincode: pending.pincode || conv.ndr.address.pincode,
        });
      } else if (pending.action === 'prepaid') {
        res = await tmsClient.switchToPrepaid(apiKey, conv.id, conv.awb);
      } else {
        res = await tmsClient.markRto(
          apiKey,
          conv.id,
          conv.awb,
          pending.reason || 'Customer confirmed cancellation/RTO via WhatsApp'
        );
      }
      writeOk = res.ok;
      idempKey = res.idempotencyKey;
      conv.lastIdempotencyKey = res.idempotencyKey;
      conv.tmsWriteBackStatus = res.ok ? 'synced' : 'failed';

      addTimeline(
        conv,
        res.ok ? (res.deduped ? 'tms_write_deduped' : 'tms_write_success') : 'tms_write_failed',
        res.ok
          ? res.deduped
            ? `Idempotent hit — avoided duplicate ${pending.action} write.`
            : `TMS updated (${pending.action}) in ${res.attempts} attempt(s).`
          : `TMS write failed for ${pending.action}: ${res.error}`,
        { idempotencyKey: res.idempotencyKey, attempts: res.attempts, status: res.status }
      );
    } else {
      idempKey = `dlv-${pending.action}-local`;
      conv.lastIdempotencyKey = idempKey;
      conv.tmsWriteBackStatus = 'synced';
      addTimeline(conv, 'tms_write_success', `Recorded ${pending.action} outcome (simulation mode).`, {
        idempotencyKey: idempKey,
      });
    }

    conv.outcome = pending.action;
    conv.status = pending.action === 'rto' ? 'rto_confirmed' : 'resolved';
    conv.resolvedAt = new Date().toISOString();
    conv.pendingOutcome = null;

    addTimeline(conv, 'conversation_resolved', `Conversation resolved: ${conv.outcome}`);
    if (writeOk) {
      pushAgent(buildSuccessText(pending, conv.language, conv.awb, idempKey));
    } else {
      conv.status = 'escalated';
      pushAgent(
        conv.language === 'en'
          ? 'We confirmed your preference, though our transport system is temporarily slow. Our operations team has queued it for manual sync.'
          : 'Aapki request confirm ho gayi hai, humari ops team ise transport system mein sync kar rahi hai.'
      );
    }
    return { replies, conv };
  }

  // 5. Customer rejected pending confirmation
  if (parsed.intent === 'reject' && conv.pendingOutcome) {
    conv.pendingOutcome = null;
    conv.status = 'active';
    const askAgain: Record<LanguageCode, string> = {
      en: 'No problem — please share the exact delivery slot or updated address you prefer.',
      hinglish: 'Koi baat nahi — please sahi delivery slot ya updated address bata dijiye.',
      hi: 'कोई बात नहीं — कृपया सही डिलीवरी स्लॉट या नया पता साझा करें।',
      ta: 'பரவாயில்லை — சரியான டெலிவரி நேரம் அல்லது புதிய முகவரியைப் பகிரவும்.',
    };
    pushAgent(askAgain[conv.language]);
    return { replies, conv };
  }

  // 6. Address update (with MANDATORY pincode validation & TMS serviceability check!)
  if (parsed.intent === 'address_update') {
    const rawPin = parsed.pinToken;
    const mergedLine1 = parsed.address?.line1 || conv.pendingOutcome?.line1;
    const mergedLandmark = parsed.address?.landmark || conv.pendingOutcome?.landmark;

    if (rawPin && !/^\d{6}$/.test(rawPin)) {
      conv.rejectedPincodes.push(rawPin);
      conv.pendingOutcome = {
        action: 'address_update',
        line1: mergedLine1,
        landmark: mergedLandmark,
        city: conv.ndr.address.city,
      };
      addTimeline(conv, 'pincode_checked', `Rejected invalid pincode "${rawPin}" (must be 6 digits).`);
      const badPinMsg: Record<LanguageCode, string> = {
        en: `The pincode "${rawPin}" looks incomplete — Indian pincodes must be 6 digits. Please share the correct 6-digit pincode so I can verify serviceability.`,
        hinglish: `Yeh pincode "${rawPin}" galat/adhoora lag raha hai — pincode 6 digits ka hona chahiye. Please sahi 6-digit pincode bhejein.`,
        hi: `पिनकोड "${rawPin}" अधूरा है — कृपया सही 6 अंकों का पिनकोड भेजें ताकि हम सेवा की जाँच कर सकें।`,
        ta: `பின்கோடு "${rawPin}" முழுமையற்றதாக உள்ளது — சரியான 6 இலக்க பின்கோடை அனுப்பவும்.`,
      };
      pushAgent(badPinMsg[conv.language], ['pincode_rejected']);
      return { replies, conv };
    }

    const pin = parsed.address?.pincode;
    if (!pin) {
      conv.pendingOutcome = {
        action: 'address_update',
        line1: mergedLine1,
        landmark: mergedLandmark,
        city: conv.ndr.address.city,
      };
      const needPin: Record<LanguageCode, string> = {
        en: 'Thanks! To update the address, please also share your nearby landmark and 6-digit pincode.',
        hinglish: 'Thanks! Address update karne ke liye please nearby landmark aur 6-digit pincode bhi bhej dein.',
        hi: 'धन्यवाद! पता अपडेट करने के लिए कृपया नज़दीकी लैंडमार्क और 6 अंकों का पिनकोड भी भेजें।',
        ta: 'நன்றி! முகவரியைப் புதுப்பிக்க அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடையும் அனுப்பவும்.',
      };
      pushAgent(needPin[conv.language]);
      return { replies, conv };
    }

    const check = await tmsClient.checkPincode(pin, performTmsWrite ? apiKey : undefined);
    addTimeline(conv, 'pincode_checked', `Pincode ${pin}: ${check.serviceable ? 'serviceable' : 'NOT serviceable'} (${check.source})`);

    if (!check.serviceable) {
      conv.rejectedPincodes.push(pin);
      conv.pendingOutcome = {
        action: 'address_update',
        line1: mergedLine1,
        landmark: mergedLandmark,
        city: conv.ndr.address.city,
      };
      const unsvcMsg: Record<LanguageCode, string> = {
        en: `Sorry, pincode ${pin} isn't serviceable right now. Please share an alternate serviceable 6-digit pincode or let me know if you prefer returning the order.`,
        hinglish: `Maaf kijiye, pincode ${pin} abhi serviceable nahi hai. Please koi doosra serviceable 6-digit pincode batayein ya cancel/return confirm karein.`,
        hi: `क्षमा कीजिए, पिनकोड ${pin} पर अभी डिलीवरी उपलब्ध नहीं है। कृपया कोई दूसरा 6 अंकों का पिनकोड दें।`,
        ta: `மன்னிக்கவும், ${pin} பின்கோடிற்கு தற்போது டெலிவரி இல்லை. வேறு 6 இலக்க பின்கோடை அனுப்பவும்.`,
      };
      pushAgent(unsvcMsg[conv.language], ['pincode_rejected']);
      return { replies, conv };
    }

    const pending: PendingOutcome = {
      action: 'address_update',
      line1: mergedLine1 || conv.ndr.address.line1,
      landmark: mergedLandmark || conv.ndr.address.landmark || 'Near main road',
      city: check.city || conv.ndr.address.city,
      pincode: pin,
    };
    conv.pendingOutcome = pending;
    conv.status = 'awaiting_confirmation';
    pushAgent(buildConfirmationText(pending, conv.language, conv.awb));
    return { replies, conv };
  }

  // 7. Re-attempt slot (with IST today..+3 and no-Sunday validation!)
  if (parsed.intent === 'reattempt') {
    const rawOffset = parsed.dayOffset ?? 1;
    const slot = parsed.slot ?? 'morning';
    const check = validateReattemptDate(rawOffset, opts.baseDate);
    if (!check.valid && check.adjustedFromSunday) {
      const pending: PendingOutcome = {
        action: 'reattempt',
        date: check.dateYmd,
        dayOffset: check.dayOffset,
        slot,
      };
      conv.pendingOutcome = pending;
      conv.status = 'awaiting_confirmation';
      pushAgent(
        conv.language === 'en'
          ? `We don't deliver on Sundays. The next available date is ${check.dateYmd} (${slot} slot). Reply "Yes" to confirm this slot.`
          : conv.language === 'hinglish'
            ? `Sunday ko delivery nahi hoti. Next available date ${check.dateYmd} (${slot} slot) hai. Kya yeh book kar dein?`
            : buildConfirmationText(pending, conv.language, conv.awb)
      );
      return { replies, conv };
    }

    const pending: PendingOutcome = {
      action: 'reattempt',
      date: check.dateYmd,
      dayOffset: check.dayOffset,
      slot,
    };
    conv.pendingOutcome = pending;
    conv.status = 'awaiting_confirmation';
    pushAgent(buildConfirmationText(pending, conv.language, conv.awb));
    return { replies, conv };
  }

  // 8. Prepaid switch
  if (parsed.intent === 'prepaid') {
    const config = dataStore.getBrandConfig(conv.ndr.brand);
    if (!config.prepaidEnabled || !config.allowedActions.includes('prepaid')) {
      pushAgent(
        conv.language === 'en'
          ? `Prepaid switching isn't enabled for ${conv.ndr.brand} orders. Would you like to reschedule the COD delivery slot instead?`
          : `${conv.ndr.brand} orders ke liye prepaid switch abhi available nahi hai. Kya main naya COD slot book karoon?`
      );
      return { replies, conv };
    }
    const pending: PendingOutcome = { action: 'prepaid' };
    conv.pendingOutcome = pending;
    conv.status = 'awaiting_confirmation';
    pushAgent(buildConfirmationText(pending, conv.language, conv.awb));
    return { replies, conv };
  }

  // 9. RTO / cancel
  if (parsed.intent === 'rto') {
    const pending: PendingOutcome = {
      action: 'rto',
      reason: maskRes.masked.slice(0, 100) || 'Customer declined order',
    };
    conv.pendingOutcome = pending;
    conv.status = 'awaiting_confirmation';
    pushAgent(buildConfirmationText(pending, conv.language, conv.awb));
    return { replies, conv };
  }

  // 10. Off-topic redirect
  if (parsed.intent === 'off_topic') {
    conv.outcome = 'redirect';
    const llmText = useLlm
      ? await generateGeminiConversationalReply(
          conv,
          maskRes.masked,
          'Politely explain you can only help with this shipment delivery and steer back to choosing a slot, updating address, prepaid, or cancellation.',
          conv.language
        )
      : null;
    const fallback: Record<LanguageCode, string> = {
      en: `I can only help with your ${conv.ndr.brand} delivery (AWB ${conv.awb}). Would you like to schedule a new delivery slot, update the address, switch to prepaid, or cancel?`,
      hinglish: `Main sirf aapke ${conv.ndr.brand} delivery (AWB ${conv.awb}) mein madad kar sakta hoon. Kya aap naya slot book karna, address update karna, prepaid switch ya cancel karna chahenge?`,
      hi: `मैं केवल आपके ${conv.ndr.brand} ऑर्डर (AWB ${conv.awb}) की डिलीवरी में सहायता कर सकता हूँ। क्या आप नया स्लॉट, पता अपडेट, प्रीपेड या रद्दीकरण चुनना चाहेंगे?`,
      ta: `உங்கள் ${conv.ndr.brand} டெலிவரிக்கு (AWB ${conv.awb}) மட்டுமே என்னால் உதவ முடியும். புதிய நேரம், முகவரி மாற்றம், ப்ரீபெய்ட் அல்லது ரத்து எதைத் தேர்வு செய்கிறீர்கள்?`,
    };
    pushAgent(llmText || fallback[conv.language], ['off_topic_redirected']);
    return { replies, conv };
  }

  // 11. Unclear -> optional Gemini phrasing or helpful structured prompt
  const llmUnclear = useLlm
    ? await generateGeminiConversationalReply(
        conv,
        maskRes.masked,
        'Ask clearly whether customer wants a delivery re-attempt slot (today to +3 days IST), updated address with landmark & pincode, prepaid payment link, or cancellation/RTO.',
        conv.language
      )
    : null;
  const unclearFallback: Record<LanguageCode, string> = {
    en: `Happy to help with AWB ${conv.awb}. Please reply with a new day & slot (morning/afternoon/evening), your corrected address with 6-digit pincode, "prepaid", or "cancel".`,
    hinglish: `AWB ${conv.awb} ke liye please batayein: naya din aur slot (subah/dopahar/shaam), sahi address + pincode, "prepaid", ya "cancel".`,
    hi: `AWB ${conv.awb} के लिए कृपया बताएं: नया दिन और समय, सही पता और पिनकोड, "प्रीपेड", या "रद्द"।`,
    ta: `AWB ${conv.awb} ஆர்டருக்கு புதிய நாள் மற்றும் நேரம், சரியான முகவரி + பின்கோடு, "ப்ரீபெய்ட்" அல்லது "ரத்து" என அனுப்பவும்.`,
  };
  pushAgent(llmUnclear || unclearFallback[conv.language]);
  return { replies, conv };
}

export function triggerSingleReminder(conv: ConversationRecord): ChatMessage | null {
  if (conv.reminderSent) return null;
  if (['opted_out', 'closed_abuse', 'resolved', 'rto_confirmed'].includes(conv.status)) return null;
  const text = buildReminderMessage(conv.ndr, conv.language);
  const msg: ChatMessage = {
    id: makeId('msg'),
    sender: 'agent',
    text,
    maskedText: maskPii(text, conv.ndr.customer).masked,
    timestamp: new Date().toISOString(),
    language: conv.language,
    isReminder: true,
  };
  conv.reminderSent = true;
  conv.estimatedCostInr = Number((conv.estimatedCostInr + 0.45).toFixed(4));
  conv.messages.push(msg);
  conv.status = 'escalated';
  conv.outcome = conv.outcome || 'no_reply';
  conv.updatedAt = msg.timestamp;
  addTimeline(conv, 'reminder_sent', 'Sent single follow-up reminder; queued for ops desk if no reply.');
  return msg;
}

export function triggerOutboundVoiceCall(conv: ConversationRecord): { script: string; msg: ChatMessage } {
  conv.voiceCallTriggered = true;
  conv.estimatedCostInr = Number((conv.estimatedCostInr + VOICE_CALL_COST_INR).toFixed(4));
  const item = itemSummary(conv.ndr);
  const scripts: Record<LanguageCode, string> = {
    en: `Hello, this is Dellivery calling about your ${conv.ndr.brand} cash-on-delivery order of ${item} for rupees ${conv.ndr.cod_amount}. Press 1 to re-attempt tomorrow morning, press 2 for evening, or press 3 to receive a WhatsApp address update link.`,
    hinglish: `Namaste, yeh call Dellivery ki taraf se aapke ${conv.ndr.brand} ${item} order ke liye hai. Kal subah delivery ke liye 1 dabayein, shaam ke liye 2, ya WhatsApp par address update ke liye 3 dabayein.`,
    hi: `नमस्ते, यह कॉल डेलिवरी की ओर से आपके ${conv.ndr.brand} ऑर्डर (${item}) के संबंध में है। कल सुबह डिलीवरी के लिए 1 दबाएं, शाम के लिए 2 दबाएं, या व्हाट्सएप लिंक के लिए 3 दबाएं।`,
    ta: `வணக்கம், இது டெலிவரி அழைப்பு. உங்கள் ${conv.ndr.brand} ${item} ஆர்டருக்கு நாளை காலை டெலிவரிக்கு 1, மாலை டெலிவரிக்கு 2, முகவரி மாற்ற 3 அழுத்தவும்.`,
  };
  const script = scripts[conv.language];
  const msg: ChatMessage = {
    id: makeId('msg'),
    sender: 'system',
    text: `Outbound AI Voice Call placed (₹${VOICE_CALL_COST_INR.toFixed(2)}): "${script}"`,
    maskedText: `Outbound AI Voice Call placed: "${script}"`,
    timestamp: new Date().toISOString(),
    language: conv.language,
    isVoice: true,
  };
  conv.messages.push(msg);
  conv.updatedAt = msg.timestamp;
  addTimeline(conv, 'voice_call_initiated', 'Bonus outbound voice fallback initiated for non-responder.');
  return { script, msg };
}
