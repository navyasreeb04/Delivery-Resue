import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CheckCheck,
  MapPin,
  PhoneCall,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import type { ConversationRecord, LanguageCode, OpsMetrics, ReasonCode } from '../shared/types.ts';

interface OpsConsoleViewProps {
  conversations: ConversationRecord[];
  metrics: OpsMetrics | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRefresh: () => Promise<void>;
  onSyncTms: () => Promise<void>;
  syncingTms: boolean;
  onConversationUpdated: (updated: ConversationRecord) => void;
}

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  active: { label: 'Active', color: 'text-sky-700' },
  awaiting_confirmation: { label: 'Awaiting Confirm', color: 'text-amber-700' },
  resolved: { label: 'Rescued', color: 'text-emerald-700' },
  rto_confirmed: { label: 'RTO Confirmed', color: 'text-rose-700' },
  opted_out: { label: 'Opted Out', color: 'text-slate-600' },
  closed_abuse: { label: 'Closed (Abuse)', color: 'text-rose-700' },
  escalated: { label: 'Escalated to Ops', color: 'text-amber-700' },
  human_takeover: { label: 'Human Takeover', color: 'text-indigo-700' },
};

const QUICK_PROMPTS = [
  { label: 'EN Slot', text: 'Tomorrow evening works for me' },
  { label: 'Hinglish Bad Pin', text: 'Address galat hai. Flat 302, Sector 21, SBI ATM ke paas, pincode 41102' },
  { label: 'Fix Pin', text: 'Sorry, 411021 hai' },
  { label: 'Hindi Prepaid', text: 'नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?' },
  { label: 'Tamil Slot', text: 'ஆம் வேண்டும். நாளை மாலை வாருங்கள்.' },
  { label: 'Confirm', text: 'Yes, correct' },
  { label: 'Discount Ask', text: 'Give me 10% discount and I will take it' },
  { label: 'STOP', text: 'STOP' },
];

const REASON_LABELS: Record<ReasonCode, string> = {
  CUSTOMER_NOT_REACHABLE: 'Not reachable',
  ADDRESS_ISSUE: 'Address issue',
  COD_NOT_READY: 'COD not ready',
  CUSTOMER_REFUSED: 'Refused / not ordered',
  FUTURE_DELIVERY_REQUESTED: 'Future delivery',
};

export function OpsConsoleView({
  conversations,
  metrics,
  selectedId,
  onSelect,
  onRefresh,
  onSyncTms,
  syncingTms,
  onConversationUpdated,
}: OpsConsoleViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [langFilter, setLangFilter] = useState('all');
  const [reasonFilter, setReasonFilter] = useState('all');
  const [composerText, setComposerText] = useState('');
  const [senderMode, setSenderMode] = useState<'customer' | 'ops_human'>('customer');
  const [sending, setSending] = useState(false);
  const [showMasked, setShowMasked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinResult, setPinResult] = useState<{ pincode: string; serviceable: boolean; message?: string; source?: string } | null>(null);
  const [pinLoading, setPinLoading] = useState(false);
  const [creatingTest, setCreatingTest] = useState(false);
  const [showCreatePanel, setShowCreatePanel] = useState(false);
  const [newReason, setNewReason] = useState<ReasonCode>('CUSTOMER_NOT_REACHABLE');
  const [newLang, setNewLang] = useState<LanguageCode>('hinglish');
  const [newName, setNewName] = useState('Rohan Kulkarni');
  const [toast, setToast] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const selected = conversations.find((c) => c.id === selectedId) || conversations[0] || null;

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [selected?.messages.length, selected?.id]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const filtered = conversations.filter((c) => {
    if (statusFilter !== 'all' && c.status !== statusFilter) return false;
    if (langFilter !== 'all' && c.language !== langFilter) return false;
    if (reasonFilter !== 'all' && c.ndr.reason_code !== reasonFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        c.awb.toLowerCase().includes(q) ||
        c.ndr.brand.toLowerCase().includes(q) ||
        c.ndr.address.city.toLowerCase().includes(q) ||
        c.ndr.customer.name.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleSend = async (textOverride?: string) => {
    if (!selected) return;
    const text = (textOverride ?? composerText).trim();
    if (!text) return;
    setSending(true);
    try {
      const endpoint =
        senderMode === 'ops_human'
          ? `/api/conversations/${selected.id}/human-reply`
          : `/api/conversations/${selected.id}/customer-message`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) {
        const err = await res.json();
        setToast(err.error || 'Could not send message');
        return;
      }
      const data = await res.json();
      onConversationUpdated(data.conversation);
      if (!textOverride) setComposerText('');
      void onRefresh();
    } finally {
      setSending(false);
    }
  };

  const handleTakeoverToggle = async () => {
    if (!selected) return;
    const next = !selected.humanTakeover;
    const res = await fetch(`/api/conversations/${selected.id}/human-takeover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: next }),
    });
    if (res.ok) {
      const updated = await res.json();
      onConversationUpdated(updated);
      setSenderMode(next ? 'ops_human' : 'customer');
      setToast(next ? 'Human takeover enabled — AI paused' : 'Returned control to AI agent');
    }
  };

  const handleReminder = async () => {
    if (!selected) return;
    const res = await fetch(`/api/conversations/${selected.id}/reminder`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      setToast(data.error || 'Reminder already sent or closed');
      return;
    }
    onConversationUpdated(data.conversation);
    setToast('Single reminder sent and queued for ops desk');
  };

  const handleVoiceCall = async () => {
    if (!selected) return;
    const res = await fetch(`/api/conversations/${selected.id}/voice-call`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) {
      setToast(data.error || 'Could not initiate voice call');
      return;
    }
    onConversationUpdated(data.conversation);
    setToast('Outbound voice fallback initiated');
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(data.script);
        utter.lang = selected.language === 'hi' ? 'hi-IN' : selected.language === 'ta' ? 'ta-IN' : 'en-IN';
        utter.rate = 0.98;
        window.speechSynthesis.speak(utter);
      }
    } catch {
      // Speech API optional
    }
  };

  const handleCheckPincode = async () => {
    const clean = pinInput.trim();
    if (!clean) return;
    setPinLoading(true);
    try {
      const res = await fetch(`/api/pincodes/${encodeURIComponent(clean)}`);
      const data = await res.json();
      setPinResult(data);
    } finally {
      setPinLoading(false);
    }
  };

  const handleCreateTest = async () => {
    setCreatingTest(true);
    try {
      const res = await fetch('/api/conversations/new-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason_code: newReason,
          language: newLang,
          customer_name: newName || 'Ananya Verma',
          use_tms_sandbox: true,
        }),
      });
      if (!res.ok) {
        setToast('Failed to create test NDR');
        return;
      }
      const created = (await res.json()) as ConversationRecord;
      await onRefresh();
      onSelect(created.id);
      setShowCreatePanel(false);
      setToast(`Created test NDR ${created.awb}`);
    } finally {
      setCreatingTest(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Compact Editorial Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-px bg-[#DFD9CD] border border-[#DFD9CD] rounded-xl overflow-hidden">
        {[
          { label: 'Contacted', value: metrics ? String(metrics.contacted) : '—' },
          { label: 'Resolved', value: metrics ? String(metrics.resolved) : '—' },
          { label: 'Rescued %', value: metrics ? `${metrics.rescuedPct}%` : '—' },
          { label: 'Median Resolve', value: metrics ? `${metrics.medianTimeToResolveMin} min` : '—' },
          { label: 'TMS Retries', value: metrics ? String(metrics.tmsStats.retriesPerformed) : '—' },
          { label: 'Idemp. Dedupes', value: metrics ? String(metrics.tmsStats.idempotentDedupeHits) : '—' },
        ].map((item) => (
          <div key={item.label} className="bg-[#FAF8F4] px-4 py-3.5">
            <p className="text-xs text-[#66635B]">{item.label}</p>
            <p className="font-display text-2xl font-normal text-[#161614] tabular-nums mt-0.5">{item.value}</p>
          </div>
        ))}
      </div>

      {/* Console Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[#736E63] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search AWB, brand, city..."
              className="pl-9 pr-3 py-2 text-sm bg-white border border-[#DFD9CD] rounded-full focus:outline-none focus:ring-2 focus:ring-[#1F513B]/20 focus:border-[#1F513B] w-56"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3.5 py-2 text-sm bg-white border border-[#DFD9CD] rounded-full text-[#161614]"
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="awaiting_confirmation">Awaiting confirm</option>
            <option value="resolved">Rescued</option>
            <option value="escalated">Escalated</option>
            <option value="human_takeover">Human takeover</option>
            <option value="rto_confirmed">RTO confirmed</option>
            <option value="opted_out">Opted out</option>
            <option value="closed_abuse">Closed (abuse)</option>
          </select>
          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="px-3.5 py-2 text-sm bg-white border border-[#DFD9CD] rounded-full text-[#161614]"
            aria-label="Filter by failure reason"
          >
            <option value="all">All reasons</option>
            {(Object.keys(REASON_LABELS) as ReasonCode[]).map((r) => (
              <option key={r} value={r}>
                {REASON_LABELS[r]}
              </option>
            ))}
          </select>
          <select
            value={langFilter}
            onChange={(e) => setLangFilter(e.target.value)}
            className="px-3.5 py-2 text-sm bg-white border border-[#DFD9CD] rounded-full text-[#161614]"
            aria-label="Filter by language"
          >
            <option value="all">All languages</option>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi (हिन्दी)</option>
            <option value="ta">Tamil (தமிழ்)</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void onSyncTms()}
            disabled={syncingTms}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-white border border-[#DFD9CD] text-[#161614] rounded-full hover:bg-[#EFECE5] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingTms ? 'animate-spin' : ''}`} />
            {syncingTms ? 'Syncing TMS...' : 'Sync TMS Sandbox'}
          </button>
          <button
            type="button"
            onClick={() => setShowCreatePanel((v) => !v)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-[#161614] text-[#FAF8F4] rounded-full hover:bg-[#1F513B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Test NDR
          </button>
        </div>
      </div>

      {/* Inline New Test NDR Drawer */}
      {showCreatePanel && (
        <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Failure reason</label>
            <select
              value={newReason}
              onChange={(e) => setNewReason(e.target.value as ReasonCode)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              {(Object.keys(REASON_LABELS) as ReasonCode[]).map((r) => (
                <option key={r} value={r}>
                  {REASON_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Language</label>
            <select
              value={newLang}
              onChange={(e) => setNewLang(e.target.value as LanguageCode)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="en">English</option>
              <option value="hinglish">Hinglish</option>
              <option value="hi">Hindi (Devanagari)</option>
              <option value="ta">Tamil (தமிழ்)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Customer name</label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-200 rounded-lg w-44"
            />
          </div>
          <button
            type="button"
            disabled={creatingTest}
            onClick={() => void handleCreateTest()}
            className="px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            {creatingTest ? 'Creating...' : 'Create & Start Chat'}
          </button>
          <button
            type="button"
            onClick={() => setShowCreatePanel(false)}
            className="p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
            aria-label="Close panel"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toast && (
        <div className="bg-slate-900 text-white text-xs px-4 py-2.5 rounded-lg flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Pane Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch min-h-[640px]">
        {/* Left: Live NDR Queue */}
        <div className="lg:col-span-3 bg-[#FAF8F4] border border-[#DFD9CD] rounded-2xl flex flex-col overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[#DFD9CD] flex items-center justify-between">
            <h3 className="font-display text-base font-normal text-[#161614]">NDR Queue</h3>
            <span className="font-mono text-xs text-[#66635B] tabular-nums">{filtered.length} shown</span>
          </div>
          <div className="divide-y divide-[#EAE5DC] overflow-y-auto max-h-[620px]">
            {filtered.length === 0 ? (
              <div className="p-6 text-center text-sm text-[#66635B]">
                No conversations match these filters.
              </div>
            ) : (
              filtered.map((conv) => {
                const isSelected = selected?.id === conv.id;
                const st = STATUS_LABELS[conv.status] || { label: conv.status, color: 'text-[#66635B]' };
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => onSelect(conv.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-[#1F513B]/8' : 'hover:bg-[#EFECE5]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#161614] truncate">{conv.awb}</span>
                      <span className={`text-[11px] font-medium whitespace-nowrap ${st.color}`}>{st.label}</span>
                    </div>
                    <p className="text-sm font-medium text-[#161614] mt-1 truncate">
                      {conv.ndr.brand} · ₹{conv.ndr.cod_amount}
                    </p>
                    <p className="text-xs text-[#66635B] mt-0.5 truncate">
                      {REASON_LABELS[conv.ndr.reason_code]} · {conv.language.toUpperCase()} · {conv.ndr.address.city}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Center: WhatsApp-Style Chat Interface */}
        <div className="lg:col-span-6 bg-white border border-[#DFD9CD] rounded-2xl flex flex-col overflow-hidden">
          {selected ? (
            <>
              {/* Chat Header */}
              <div className="px-4 py-3 border-b border-[#DFD9CD] flex flex-wrap items-center justify-between gap-2 bg-[#FAF8F4]">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#161614]">
                    <span>{showMasked ? '[NAME_MASKED]' : selected.ndr.customer.name}</span>
                    <span className="text-[#9E998E]" aria-hidden="true">·</span>
                    <span className="font-mono text-xs text-[#66635B]">{selected.awb}</span>
                  </div>
                  <p className="text-xs text-[#66635B] mt-0.5">
                    {selected.ndr.brand} · {REASON_LABELS[selected.ndr.reason_code]} · {selected.language.toUpperCase()} · Attempt #{selected.ndr.attempt_no}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleReminder()}
                    disabled={selected.reminderSent}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-[#DFD9CD] rounded-full text-[#161614] hover:bg-[#EFECE5] disabled:opacity-45 whitespace-nowrap cursor-pointer"
                    title="Send the single allowed reminder"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    {selected.reminderSent ? 'Reminded' : 'Remind'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleVoiceCall()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-white border border-[#DFD9CD] rounded-full text-[#161614] hover:bg-[#EFECE5] whitespace-nowrap cursor-pointer"
                    title="Bonus: outbound AI voice call fallback"
                  >
                    <PhoneCall className="w-3.5 h-3.5" />
                    Voice Call
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleTakeoverToggle()}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-full whitespace-nowrap cursor-pointer transition-colors ${
                      selected.humanTakeover
                        ? 'bg-indigo-700 text-white hover:bg-indigo-800'
                        : 'bg-[#161614] text-[#FAF8F4] hover:bg-[#1F513B]'
                    }`}
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    {selected.humanTakeover ? 'Release AI' : 'Take Over'}
                  </button>
                </div>
              </div>

              {/* Message Canvas */}
              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#EFECE5] max-h-[430px] min-h-[360px]">
                {selected.messages.map((m) => {
                  const isCustomer = m.sender === 'customer';
                  const isSystem = m.sender === 'system';
                  const isHuman = m.sender === 'ops_human';
                  const display = showMasked && m.maskedText ? m.maskedText : m.text;

                  if (isSystem) {
                    return (
                      <div key={m.id} className="mx-auto max-w-[92%] bg-amber-50 border border-amber-200 text-amber-950 rounded-lg px-3.5 py-2.5 text-xs leading-relaxed">
                        <div className="flex items-center gap-1.5 font-semibold mb-1">
                          {m.isVoice && <Volume2 className="w-3.5 h-3.5" />}
                          <span>System Action</span>
                        </div>
                        <p>{display}</p>
                      </div>
                    );
                  }

                  return (
                    <div key={m.id} className={`flex ${isCustomer ? 'justify-start' : 'justify-end'}`}>
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed border ${
                          isCustomer
                            ? 'bg-white border-[#DFD9CD] text-[#161614] rounded-tl-sm'
                            : isHuman
                              ? 'bg-[#2C2A27] border-[#2C2A27] text-[#FAF8F4] rounded-tr-sm'
                              : 'bg-[#1F513B] border-[#1F513B] text-[#FAF8F4] rounded-tr-sm'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words">{display}</p>
                        <div
                          className={`mt-1.5 flex items-center justify-end gap-1.5 text-[10px] ${
                            isCustomer ? 'text-slate-400' : 'text-white/75'
                          }`}
                        >
                          <span>
                            {isCustomer ? 'Customer' : isHuman ? 'Ops Specialist' : m.isReminder ? 'AI Reminder' : 'AI Agent'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                          {!isCustomer && <CheckCheck className="w-3.5 h-3.5" />}
                        </div>
                        {m.safetyFlags && m.safetyFlags.length > 0 && (
                          <div className="mt-1 pt-1 border-t border-white/15 text-[10px] text-emerald-200 font-mono">
                            Policy: {m.safetyFlags.join(', ')}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                <div ref={chatEndRef} />
              </div>

              {/* Quick Multilingual Test Chips */}
              <div className="px-4 py-2.5 border-t border-[#DFD9CD] bg-[#FAF8F4] flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[11px] text-[#66635B] whitespace-nowrap shrink-0 mr-1">Simulate:</span>
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    disabled={sending}
                    onClick={() => {
                      setSenderMode('customer');
                      void handleSend(qp.text);
                    }}
                    className="px-3 py-1 text-[11px] font-medium bg-white border border-[#DFD9CD] text-[#161614] rounded-full hover:border-[#1F513B] hover:text-[#1F513B] whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>

              {/* Composer */}
              <div className="p-3.5 border-t border-[#DFD9CD] bg-white space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <div className="inline-flex bg-[#EFECE5] p-0.5 rounded-full">
                    <button
                      type="button"
                      onClick={() => setSenderMode('customer')}
                      className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                        senderMode === 'customer' ? 'bg-white text-[#161614] shadow-xs' : 'text-[#66635B]'
                      }`}
                    >
                      Send as Customer
                    </button>
                    <button
                      type="button"
                      onClick={() => setSenderMode('ops_human')}
                      className={`px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-colors ${
                        senderMode === 'ops_human' ? 'bg-white text-[#161614] shadow-xs' : 'text-[#66635B]'
                      }`}
                    >
                      Send as Ops Human
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-1.5 text-[#66635B] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showMasked}
                      onChange={(e) => setShowMasked(e.target.checked)}
                      className="accent-[#1F513B]"
                    />
                    <ShieldCheck className="w-3.5 h-3.5 text-[#1F513B]" />
                    Mask PII view
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={composerText}
                    onChange={(e) => setComposerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={
                      senderMode === 'ops_human'
                        ? 'Type manual reply from Gurugram NDR desk...'
                        : 'Reply in English, Hinglish, हिन्दी or தமிழ்...'
                    }
                    className="flex-1 px-4 py-2.5 text-sm border border-[#DFD9CD] rounded-full focus:outline-none focus:ring-2 focus:ring-[#1F513B]/20 focus:border-[#1F513B]"
                  />
                  <button
                    type="button"
                    disabled={sending || !composerText.trim()}
                    onClick={() => void handleSend()}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium bg-[#1F513B] text-[#FAF8F4] rounded-full hover:bg-[#163B2B] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Send className="w-4 h-4" />
                    {sending ? 'Sending...' : 'Send'}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-500 p-8">
              Select a shipment from the queue to inspect its conversation.
            </div>
          )}
        </div>

        {/* Right: Shipment Details, Pincode Check & Full Audit Timeline (M4) */}
        <div className="lg:col-span-3 bg-[#FAF8F4] border border-[#DFD9CD] rounded-2xl flex flex-col overflow-hidden">
          {selected ? (
            <div className="divide-y divide-[#DFD9CD] overflow-y-auto max-h-[660px]">
              {/* Shipment Summary */}
              <div className="p-4 space-y-2.5">
                <h3 className="font-display text-base font-normal text-[#161614]">Shipment & Safety</h3>
                <dl className="text-xs space-y-1.5">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Customer</dt>
                    <dd className="text-slate-900 font-medium text-right">
                      {showMasked ? '[NAME_MASKED]' : selected.ndr.customer.name}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Phone</dt>
                    <dd className="font-mono text-slate-800">
                      {showMasked ? '[PHONE_MASKED]' : selected.ndr.customer.phone}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Address</dt>
                    <dd className="text-slate-800 text-right max-w-[160px] truncate">
                      {showMasked ? '[ADDRESS_MASKED]' : selected.ndr.address.line1}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">City / Pin</dt>
                    <dd className="font-mono text-slate-900">
                      {selected.ndr.address.city} · {selected.ndr.address.pincode}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Outcome</dt>
                    <dd className="font-mono text-emerald-700 font-medium">
                      {selected.outcome || 'in_progress'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">TMS Sync</dt>
                    <dd className="font-mono text-slate-800">
                      {selected.tmsWriteBackStatus || 'none'}
                    </dd>
                  </div>
                  {selected.lastIdempotencyKey && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">Idemp. Key</dt>
                      <dd className="font-mono text-[11px] text-slate-600 truncate max-w-[155px]" title={selected.lastIdempotencyKey}>
                        {selected.lastIdempotencyKey}
                      </dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Est. Cost</dt>
                    <dd className="font-mono text-slate-900 tabular-nums">
                      ₹{selected.estimatedCostInr.toFixed(2)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">PII Masked</dt>
                    <dd className="font-mono text-slate-900 tabular-nums">
                      {selected.piiMaskedCount} field(s)
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Bonus: Live Pincode Serviceability Check */}
              <div className="p-4 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                  Live Pincode Check
                </div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder={selected.ndr.address.pincode}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded-md"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCheckPincode()}
                    disabled={pinLoading}
                    className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-md hover:bg-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {pinLoading ? '...' : 'Verify'}
                  </button>
                </div>
                {pinResult && (
                  <p className={`text-xs ${pinResult.serviceable ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {pinResult.pincode}: {pinResult.serviceable ? 'Serviceable' : 'Not serviceable'}
                    {pinResult.message ? ` — ${pinResult.message}` : ''} ({pinResult.source})
                  </p>
                )}
              </div>

              {/* Per-Shipment Audit Timeline */}
              <div className="p-4 space-y-3">
                <h3 className="font-display text-sm font-semibold text-slate-900">Shipment Timeline</h3>
                <ol className="space-y-3">
                  {[...selected.timeline].reverse().map((ev) => (
                    <li key={ev.id} className="text-xs border-b border-slate-100 pb-2.5 last:border-0">
                      <div className="flex items-center justify-between gap-2 text-slate-500">
                        <span className="font-mono text-[11px] text-slate-700 font-medium">
                          {ev.type.replace(/_/g, ' ')}
                        </span>
                        <span className="tabular-nums text-[10px]">
                          {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </span>
                      </div>
                      <p className="text-slate-600 mt-1 leading-relaxed">{ev.summary}</p>
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
