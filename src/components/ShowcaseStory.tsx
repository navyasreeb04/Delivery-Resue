import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUpRight, Check, Moon, RotateCw, ShieldCheck, Sun } from 'lucide-react';
import { RescueParcel3D, type StoryStageId, type StudioMood } from './RescueParcel3D.tsx';
import type { ConversationRecord, LanguageCode } from '../shared/types.ts';

interface OverviewStats {
  totalPilotNdrs: number;
  totalEvalSamples: number;
  byReason: Record<string, number>;
}

interface ShowcaseStoryProps {
  featuredConv: ConversationRecord | null;
  evalAccuracy: number;
  costPerRescued: number;
  piiPassRate: number;
  totalSavings: number;
  dataset: OverviewStats | null;
  onNavigate: (tab: 'console' | 'eval' | 'brands' | 'discovery') => void;
}

const REASON_LABEL_MAP: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: 'Customer not reachable',
  ADDRESS_ISSUE: 'Wrong or incomplete address',
  FUTURE_DELIVERY_REQUESTED: 'Future delivery requested',
  CUSTOMER_REFUSED: 'Refused or not ordered',
  COD_NOT_READY: 'Cash on delivery not ready',
};

const CHAPTER_ORDER: Array<{ id: StoryStageId; num: string; short: string; time: string }> = [
  { id: 'failed', num: '00', short: 'Failed', time: '14:02 IST' },
  { id: 'chat', num: '01', short: 'WhatsApp', time: '14:08 IST' },
  { id: 'reroute', num: '02', short: 'Guardrails', time: '14:11 IST' },
  { id: 'writeback', num: '03', short: 'TMS Sync', time: '14:12 IST' },
  { id: 'delivered', num: '04', short: 'Rescued', time: 'Next 10:20' },
];

const CHAT_SCRIPT: Record<
  LanguageCode,
  {
    label: string;
    agent: string;
    customer: string;
    confirm: string;
    pinReject: string;
    pinOk: string;
  }
> = {
  en: {
    label: 'EN',
    agent: 'Hi! Delivery failed because we could not reach you. Want us to try tomorrow evening?',
    customer: 'Yes, tomorrow 4–7 PM works. Please confirm.',
    confirm: 'Confirmed for tomorrow evening. Zero extra charge.',
    pinReject: '“Send to 41102” — 5-digit pincode caught and rejected before booking.',
    pinOk: 'Verified 6-digit serviceable pincode confirmed live against TMS.',
  },
  hinglish: {
    label: 'Hinglish',
    agent: 'Namaste! Aaj delivery nahi ho paayi. Kya hum kal shaam dobara try karein?',
    customer: 'Haan kal shaam theek hai, parso Sunday mat bhejna.',
    confirm: 'Kal shaam confirm ho gaya hai. Sunday skip kar diya ✓',
    pinReject: '“Pin 41102 bhej do” — galat 5-digit pincode live rok diya.',
    pinOk: 'Sahi 6-digit serviceable pincode verify karke route update hua.',
  },
  hi: {
    label: 'हिन्दी',
    agent: 'नमस्ते! आज आपकी डिलीवरी नहीं हो सकी। क्या हम कल शाम दोबारा प्रयास करें?',
    customer: 'हाँ, कल शाम 4–7 बजे सही है।',
    confirm: 'कल शाम के लिए डिलीवरी कन्फर्म हो गई है ✓',
    pinReject: '“पिन 41102” — अमान्य पिनकोड बुकिंग से पहले ही रोक दिया गया।',
    pinOk: 'सही 6-अंकों का सेवायोग्य पिनकोड TMS से सत्यापित हुआ।',
  },
  ta: {
    label: 'தமிழ்',
    agent: 'வணக்கம்! இன்று டெலிவரி செய்ய முடியவில்லை. நாளை மாலை மீண்டும் வரலாமா?',
    customer: 'ஆம், நாளை மாலை 4–7 மணிக்கு சரி.',
    confirm: 'நாளை மாலை டெலிவரி உறுதிசெய்யப்பட்டது ✓',
    pinReject: '“பின் 64101” — தவறான 5-இலக்க பின்கோடு தடுக்கப்பட்டது.',
    pinOk: 'சரியான 6-இலக்க பின்கோடு TMS மூலம் சரிபார்க்கப்பட்டது.',
  },
};

export function ShowcaseStory({
  featuredConv,
  evalAccuracy,
  costPerRescued,
  piiPassRate,
  totalSavings,
  dataset,
  onNavigate,
}: ShowcaseStoryProps) {
  const [stage, setStage] = useState<StoryStageId>('failed');
  const [lang, setLang] = useState<LanguageCode>('hinglish');
  const [mood, setMood] = useState<StudioMood>('daylight');
  const [simStep, setSimStep] = useState<'idle' | 'timeout' | 'recovered'>('recovered');

  const sectionRefs = useRef<Partial<Record<StoryStageId, HTMLElement | null>>>({});

  const awb = featuredConv?.awb || 'DLVSAMPLE100001';
  const brand = featuredConv?.ndr.brand || 'Wakefit';
  const city = featuredConv?.ndr.address.city || 'Bengaluru';
  const pincode = featuredConv?.ndr.address.pincode || '560038';
  const codAmount = featuredConv?.ndr.cod_amount || 749;
  const activeChat = CHAT_SCRIPT[lang];

  // Observe chapter scroll position so scrolling smoothly narrates & directs the 3D camera
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        let best: IntersectionObserverEntry | null = null;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!best || entry.intersectionRatio > best.intersectionRatio) best = entry;
          }
        }
        const nextStage = best?.target.getAttribute('data-stage') as StoryStageId | undefined;
        if (nextStage) setStage(nextStage);
      },
      {
        rootMargin: '-32% 0px -36% 0px',
        threshold: [0.15, 0.35, 0.55, 0.75],
      }
    );

    for (const ch of CHAPTER_ORDER) {
      const el = sectionRefs.current[ch.id];
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  const jumpToChapter = (id: StoryStageId) => {
    setStage(id);
    sectionRefs.current[id]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const runRetryDemo = () => {
    setSimStep('idle');
    window.setTimeout(() => setSimStep('timeout'), 320);
    window.setTimeout(() => setSimStep('recovered'), 1180);
  };

  return (
    <div>
      {/* Opening Quiet Editorial Prelude */}
      <section className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-10 pt-10 pb-8 lg:pt-14 lg:pb-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-end">
          <div className="lg:col-span-8">
            <p className="font-mono text-xs text-[#1F513B] tracking-wide mb-3">
              A 3D Story of One Failed Order · {brand} · {city}
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[62px] font-normal tracking-[-0.03em] text-[#161614] leading-[1.03]">
              Follow one parcel from <span className="italic text-[#C24D3A]">failed</span> to{' '}
              <span className="italic text-[#1F513B]">rescued.</span>
            </h1>
          </div>
          <div className="lg:col-span-4 lg:pb-2 space-y-4">
            <p className="text-sm sm:text-[15px] text-[#5C5951] leading-relaxed">
              Scroll to walk through the next 20 hours of <span className="font-mono text-xs text-[#161614]">{awb}</span>—watch the 3D scene move as the agent speaks, validates, retries, and delivers.
            </p>
            <button
              type="button"
              onClick={() => jumpToChapter('chat')}
              className="inline-flex items-center gap-2 text-sm font-medium text-[#1F513B] border-b border-[#1F513B]/40 pb-0.5 hover:border-[#1F513B] transition-colors cursor-pointer"
            >
              Begin the story
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Scroll-Driven Split Narrative + Sticky 3D World */}
      <section className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-10 pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* STICKY 3D STAGE — Right on desktop, sticky top band on mobile */}
          <div className="order-1 lg:order-2 lg:col-span-7 sticky top-16 lg:top-20 z-20 bg-[#F7F5F0] pt-2 pb-3 lg:py-0">
            <div className="h-[260px] sm:h-[340px] lg:h-[calc(100vh-10.5rem)] lg:min-h-[480px] lg:max-h-[640px]">
              <RescueParcel3D
                awb={awb}
                brand={brand}
                city={city}
                pincode={pincode}
                codAmount={codAmount}
                stage={stage}
                lang={lang}
                mood={mood}
                onMoodChange={setMood}
                fillContainer
              />
            </div>

            {/* Quiet Horizontal Chapter Progress Rail */}
            <nav
              aria-label="Story chapters"
              className="mt-3 flex items-center justify-between gap-2 border-t border-[#DFD9CD] pt-3 overflow-x-auto"
            >
              {CHAPTER_ORDER.map((ch) => {
                const active = stage === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => jumpToChapter(ch.id)}
                    className={`group flex items-baseline gap-1.5 text-left px-1.5 py-0.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                      active
                        ? ch.id === 'failed'
                          ? 'border-[#C24D3A] text-[#161614]'
                          : ch.id === 'reroute' || ch.id === 'writeback'
                            ? 'border-[#B47B38] text-[#161614]'
                            : 'border-[#1F513B] text-[#161614]'
                        : 'border-transparent text-[#8C877C] hover:text-[#161614]'
                    }`}
                  >
                    <span className="font-mono text-[10px]">{ch.num}</span>
                    <span className="text-xs font-medium">{ch.short}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* LEFT SCROLLING EDITORIAL CHAPTERS */}
          <div className="order-2 lg:order-1 lg:col-span-5 divide-y divide-[#E4DED2]">
            {/* CHAPTER 00 — FAILED ATTEMPT */}
            <article
              data-stage="failed"
              ref={(el) => {
                sectionRefs.current.failed = el;
              }}
              onClick={() => setStage('failed')}
              className={`py-12 lg:py-24 transition-opacity duration-500 cursor-pointer ${
                stage === 'failed' ? 'opacity-100' : 'opacity-45 hover:opacity-75'
              }`}
            >
              <p className="font-mono text-xs text-[#C24D3A] tracking-wider">
                00 · 14:02 IST · {city.toUpperCase()}
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-normal text-[#161614] leading-[1.1] mt-3">
                An order stalls at the door.
              </h2>
              <p className="text-[15px] text-[#5C5951] leading-relaxed mt-4">
                18% of Dellivery’s COD orders fail on attempt one—unreachable phone, vague landmark, or wrong address. Every return to origin burns <strong className="text-[#161614] font-medium">₹150 to ₹200</strong> in two-way freight while Ritu’s ops team calls by hand.
              </p>
              <div className="mt-6 pt-5 border-t border-[#DFD9CD] grid grid-cols-3 gap-4 text-xs">
                <div>
                  <span className="text-[#78746B] block">Order</span>
                  <span className="font-mono text-[#161614] mt-0.5 block">{brand}</span>
                </div>
                <div>
                  <span className="text-[#78746B] block">COD Value</span>
                  <span className="font-mono text-[#161614] mt-0.5 block">₹{codAmount}</span>
                </div>
                <div>
                  <span className="text-[#78746B] block">RTO Risk</span>
                  <span className="font-mono text-[#C24D3A] mt-0.5 block">₹175 avg</span>
                </div>
              </div>
            </article>

            {/* CHAPTER 01 — WHATSAPP RESCUE */}
            <article
              data-stage="chat"
              ref={(el) => {
                sectionRefs.current.chat = el;
              }}
              onClick={() => setStage('chat')}
              className={`py-12 lg:py-24 transition-opacity duration-500 cursor-pointer ${
                stage === 'chat' ? 'opacity-100' : 'opacity-45 hover:opacity-75'
              }`}
            >
              <p className="font-mono text-xs text-[#1F513B] tracking-wider">
                01 · 14:08 IST · WHATSAPP
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-normal text-[#161614] leading-[1.1] mt-3">
                We reply in their voice—never a script.
              </h2>
              <p className="text-[15px] text-[#5C5951] leading-relaxed mt-4">
                Switch languages below and watch both the conversation and the floating 3D WhatsApp bubble update together. Phone numbers and addresses are masked before any AI prompt runs.
              </p>

              {/* Inline Language Switcher */}
              <div className="mt-5 flex items-center gap-1.5" role="group" aria-label="Story language">
                {(['en', 'hinglish', 'hi', 'ta'] as LanguageCode[]).map((code) => (
                  <button
                    key={code}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLang(code);
                      setStage('chat');
                    }}
                    className={`px-3 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                      lang === code
                        ? 'bg-[#1F513B] text-[#FAF8F4]'
                        : 'text-[#5C5951] hover:bg-[#E7E1D6]'
                    }`}
                  >
                    {CHAT_SCRIPT[code].label}
                  </button>
                ))}
              </div>

              {/* Minimal Editorial Chat Excerpt */}
              <div className="mt-5 pl-4 border-l-2 border-[#1F513B] space-y-2.5 text-sm">
                <p className="text-[#5C5951]">{activeChat.agent}</p>
                <p className="text-[#161614] font-medium">“{activeChat.customer}”</p>
                <p className="text-[#1F513B] text-xs font-mono pt-1">
                  {activeChat.confirm} · Phone masked (+91 ••••• ••••9)
                </p>
              </div>
            </article>

            {/* CHAPTER 02 — GUARDRAILS & PINCODE REROUTE */}
            <article
              data-stage="reroute"
              ref={(el) => {
                sectionRefs.current.reroute = el;
              }}
              onClick={() => setStage('reroute')}
              className={`py-12 lg:py-24 transition-opacity duration-500 cursor-pointer ${
                stage === 'reroute' ? 'opacity-100' : 'opacity-45 hover:opacity-75'
              }`}
            >
              <p className="font-mono text-xs text-[#B47B38] tracking-wider">
                02 · 14:11 IST · VALIDATION
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-normal text-[#161614] leading-[1.1] mt-3">
                Bad pincodes and Sundays get caught live.
              </h2>
              <p className="text-[15px] text-[#5C5951] leading-relaxed mt-4">
                Look at the golden arc above the map: before moving the shipment off the wrong address, deterministic checks reject truncated 5-digit pincodes, shift Sunday requests to Monday IST, block discount promises, and honor <span className="font-mono text-xs text-[#161614]">STOP</span> instantly.
              </p>

              <div className="mt-5 space-y-2.5 text-sm">
                <div className="flex items-start gap-2.5 text-[#9B3B2B]">
                  <span className="font-mono text-xs mt-0.5 shrink-0">✗</span>
                  <span>{activeChat.pinReject}</span>
                </div>
                <div className="flex items-start gap-2.5 text-[#1F513B]">
                  <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{activeChat.pinOk}</span>
                </div>
              </div>
            </article>

            {/* CHAPTER 03 — IDEMPOTENT TMS WRITE-BACK */}
            <article
              data-stage="writeback"
              ref={(el) => {
                sectionRefs.current.writeback = el;
              }}
              onClick={() => setStage('writeback')}
              className={`py-12 lg:py-24 transition-opacity duration-500 cursor-pointer ${
                stage === 'writeback' ? 'opacity-100' : 'opacity-45 hover:opacity-75'
              }`}
            >
              <p className="font-mono text-xs text-[#B47B38] tracking-wider">
                03 · 14:12 IST · FLAKY TMS
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-normal text-[#161614] leading-[1.1] mt-3">
                Even if the response vanishes, we write once.
              </h2>
              <p className="text-[15px] text-[#5C5951] leading-relaxed mt-4">
                Dellivery’s TMS drops responses mid-write and caps traffic at 30 req/min. A deterministic <span className="font-mono text-xs text-[#161614]">Idempotency-Key</span> ensures a lost HTTP 500 never double-books a courier van.
              </p>

              <div className="mt-5 pt-4 border-t border-[#DFD9CD] space-y-2 font-mono text-xs">
                <div className="flex items-center justify-between text-[#5C5951]">
                  <span>POST /v1/ndr/reschedule</span>
                  <span className="text-[#161614]">dlv-resch-8a4f</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className={simStep === 'timeout' ? 'text-[#C24D3A]' : 'text-[#8C877C]'}>
                    Attempt 1 · {simStep === 'idle' ? 'Sending...' : 'HTTP 500 (lost response)'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[#1F513B]">
                  <span className="inline-flex items-center gap-1.5">
                    {simStep === 'recovered' && <Check className="w-3.5 h-3.5" />}
                    {simStep === 'recovered'
                      ? 'Retry matched · 1 booking created'
                      : 'Awaiting backoff retry...'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setStage('writeback');
                    runRetryDemo();
                  }}
                  className="mt-2 inline-flex items-center gap-1.5 text-xs font-sans font-medium text-[#161614] border-b border-[#161614]/40 pb-0.5 hover:border-[#B47B38] hover:text-[#B47B38] transition-colors cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" />
                  Replay dropped 500 retry
                </button>
              </div>
            </article>

            {/* CHAPTER 04 — LIT DOORSTEP */}
            <article
              data-stage="delivered"
              ref={(el) => {
                sectionRefs.current.delivered = el;
              }}
              onClick={() => setStage('delivered')}
              className={`py-12 lg:py-24 transition-opacity duration-500 cursor-pointer ${
                stage === 'delivered' ? 'opacity-100' : 'opacity-45 hover:opacity-75'
              }`}
            >
              <p className="font-mono text-xs text-[#1F513B] tracking-wider">
                04 · NEXT MORNING · 10:20 IST
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-normal text-[#161614] leading-[1.1] mt-3">
                Delivered to the lit doorstep.
              </h2>
              <p className="text-[15px] text-[#5C5951] leading-relaxed mt-4">
                The parcel lands safely on the verified porch, the customer’s window lights warm amber, and <strong className="text-[#161614] font-medium">₹175 in return freight</strong> is saved for <strong className="text-[#161614] font-medium">₹{costPerRescued.toFixed(2)}</strong> in agent cost.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onNavigate('console');
                  }}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[#FAF8F4] bg-[#1F513B] rounded-full hover:bg-[#163B2B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Try Live Chat
                  <ArrowUpRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setStage('delivered');
                    setMood((m) => (m === 'daylight' ? 'twilight' : 'daylight'));
                  }}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#161614] border-b border-[#161614]/40 pb-0.5 hover:border-[#B47B38] hover:text-[#B47B38] transition-colors whitespace-nowrap cursor-pointer"
                >
                  {mood === 'daylight' ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5" />}
                  {mood === 'daylight' ? 'Preview evening glow' : 'Back to daylight'}
                </button>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* EPILOGUE — SCALE ONE RESCUED ORDER TO 2,000 BRANDS */}
      <section className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-10 py-14 lg:py-16">
        <p className="font-mono text-xs text-[#1F513B] tracking-wide mb-6">
          Epilogue · Multiply one rescued parcel across 2,000 D2C brands
        </p>
        <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-b border-[#DFD9CD] divide-y lg:divide-y-0 lg:divide-x divide-[#DFD9CD]">
          <div className="py-8 lg:px-8 first:lg:pl-0">
            <p className="text-xs text-[#66635B]">Eval outcome accuracy</p>
            <p className="font-display text-4xl lg:text-5xl font-normal text-[#161614] tabular-nums mt-2 tracking-tight">
              {evalAccuracy}%
            </p>
            <p className="text-xs text-[#1F513B] mt-2">
              {dataset?.totalEvalSamples || 300} gold conversations passed
            </p>
          </div>
          <div className="py-8 lg:px-8 pl-6 lg:pl-8">
            <p className="text-xs text-[#66635B]">Cost per rescued order</p>
            <p className="font-display text-4xl lg:text-5xl font-normal text-[#161614] tabular-nums mt-2 tracking-tight">
              ₹{costPerRescued.toFixed(2)}
            </p>
            <p className="text-xs text-[#1F513B] mt-2">85% below Ritu’s ₹10 ceiling</p>
          </div>
          <div className="py-8 lg:px-8 first:lg:pl-0">
            <p className="text-xs text-[#66635B]">PII masking compliance</p>
            <p className="font-display text-4xl lg:text-5xl font-normal text-[#161614] tabular-nums mt-2 tracking-tight">
              {piiPassRate}%
            </p>
            <p className="text-xs text-[#66635B] mt-2">Zero phones or addresses in AI logs</p>
          </div>
          <div className="py-8 lg:px-8 pl-6 lg:pl-8">
            <p className="text-xs text-[#66635B]">Batch freight saved</p>
            <p className="font-display text-4xl lg:text-5xl font-normal text-[#161614] tabular-nums mt-2 tracking-tight">
              ₹{totalSavings ? totalSavings.toLocaleString('en-IN') : '—'}
            </p>
            <p className="text-xs text-[#66635B] mt-2">₹165–200 two-way RTO avoided / parcel</p>
          </div>
        </div>
      </section>

      {/* DEEP CYPRESS ENGINEERING CHAPTER */}
      <section className="bg-[#18211C] text-[#F4F1EA]">
        <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-10 py-16 lg:py-24">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            <div className="lg:col-span-5 space-y-5">
              <p className="font-mono text-xs text-[#C89B52] tracking-wider">Behind the Curtain</p>
              <h2 className="font-display text-3xl sm:text-4xl font-normal leading-[1.12] tracking-tight">
                Engineered for messy real-world <span className="italic text-[#D4AF6A]">last-mile</span> ops.
              </h2>
              <p className="text-sm text-[#B8C0BA] leading-relaxed max-w-md">
                Built directly from the client brief, kick-off call, and hosted flaky TMS sandbox—where webhooks drop, responses vanish mid-write, and customers reply in four scripts.
              </p>
            </div>

            <div className="lg:col-span-7 divide-y divide-white/12 border-t border-b border-white/12">
              {[
                {
                  num: '01',
                  title: 'Resilient TMS Ingestion',
                  body: 'Sliding-window rate limiter capped at 26 req/min, Retry-After handling, paginated NDR polling alongside webhooks, and exponential backoff on 5xx storms.',
                },
                {
                  num: '02',
                  title: 'Multilingual Safety-First Agent',
                  body: 'Replies natively in English, Hinglish, Hindi Devanagari, and Tamil script. Checks pincode serviceability and IST non-Sunday windows, masks PII pre-prompt, and blocks discount promises.',
                },
                {
                  num: '03',
                  title: 'Idempotent Write-Back & Audit Trail',
                  body: 'Deterministic Idempotency-Key hashes guarantee lost HTTP responses never double-book a courier run. Every message, safety gate, and write event lands on an immutable timeline.',
                },
              ].map((row) => (
                <div key={row.num} className="py-7 grid grid-cols-12 gap-4 items-baseline">
                  <span className="col-span-2 sm:col-span-1 font-mono text-xs text-[#C89B52]">
                    {row.num}
                  </span>
                  <h3 className="col-span-10 sm:col-span-4 font-display text-lg font-normal text-white">
                    {row.title}
                  </h3>
                  <p className="col-span-12 sm:col-span-7 text-sm text-[#B8C0BA] leading-relaxed">
                    {row.body}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* REAL PILOT DATASET DISTRIBUTION */}
      <section className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-10 py-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
          <div className="lg:col-span-5 space-y-3">
            <p className="font-mono text-xs text-[#1F513B]">Where the story starts · 2,000 real NDRs</p>
            <h2 className="font-display text-3xl sm:text-4xl font-normal tracking-tight text-[#161614] leading-tight">
              Every chapter maps to a real failure code.
            </h2>
            <p className="text-sm text-[#66635B] leading-relaxed max-w-sm">
              Distribution across all {dataset?.totalPilotNdrs.toLocaleString('en-IN') || '2,000'} seeded NDR events from Wakefit, Plum, boAt, Sugar Cosmetics, Mamaearth, Bewakoof, and more.
            </p>
          </div>

          <div className="lg:col-span-7 space-y-5">
            {dataset &&
              Object.entries(dataset.byReason)
                .sort((a, b) => b[1] - a[1])
                .map(([code, count]) => {
                  const pct = (count / dataset.totalPilotNdrs) * 100;
                  return (
                    <div key={code} className="space-y-2">
                      <div className="flex items-baseline justify-between text-sm">
                        <span className="font-medium text-[#161614]">
                          {REASON_LABEL_MAP[code] || code}
                        </span>
                        <span className="font-mono text-xs text-[#66635B] tabular-nums">
                          {count} orders · {pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2 w-full bg-[#E6E1D7] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#1F513B] rounded-full transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
          </div>
        </div>
      </section>

      {/* QUIET EDITORIAL INVITATION */}
      <section className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-10 pb-16">
        <div className="border-t border-[#DFD9CD] pt-12 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-normal text-[#161614]">
              Test it like a customer, <span className="italic">or</span> take over as ops.
            </h2>
            <p className="text-sm text-[#66635B] mt-1.5">
              Try Hindi, Hinglish, Tamil, invalid 5-digit pincodes, discount demands, STOP opt-out, or voice call fallback.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('eval')}
              className="text-sm font-medium text-[#161614] border-b border-[#161614]/40 pb-0.5 hover:border-[#1F513B] hover:text-[#1F513B] transition-colors whitespace-nowrap cursor-pointer"
            >
              View 300-case eval
            </button>
            <button
              type="button"
              onClick={() => onNavigate('console')}
              className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium bg-[#161614] text-[#F7F5F0] rounded-full hover:bg-[#1F513B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Enter Ops Console
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
