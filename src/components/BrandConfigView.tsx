import { useState } from 'react';
import { Check, Save } from 'lucide-react';
import type { BrandConfig, LanguageCode } from '../shared/types.ts';

interface BrandConfigViewProps {
  brands: BrandConfig[];
  onUpdated: (updated: BrandConfig) => void;
}

const ALL_ACTIONS: Array<{ id: BrandConfig['allowedActions'][number]; label: string }> = [
  { id: 'reattempt', label: 'Re-attempt Slot' },
  { id: 'address_update', label: 'Address Update' },
  { id: 'prepaid', label: 'Switch to Prepaid' },
  { id: 'rto', label: 'Confirm RTO' },
];

const ALL_LANGS: Array<{ id: LanguageCode; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'hinglish', label: 'Hinglish' },
  { id: 'hi', label: 'Hindi (हिन्दी)' },
  { id: 'ta', label: 'Tamil (தமிழ்)' },
];

export function BrandConfigView({ brands, onUpdated }: BrandConfigViewProps) {
  const [selectedName, setSelectedName] = useState<string>(brands[0]?.brand || '');
  const active = brands.find((b) => b.brand === selectedName) || brands[0];
  const [draft, setDraft] = useState<BrandConfig | null>(active || null);
  const [saving, setSaving] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);

  const selectBrand = (b: BrandConfig) => {
    setSelectedName(b.brand);
    setDraft({ ...b });
    setSavedFlag(false);
  };

  if (!draft) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-sm text-slate-500">
        Loading brand configurations...
      </div>
    );
  }

  const toggleAction = (id: BrandConfig['allowedActions'][number]) => {
    const exists = draft.allowedActions.includes(id);
    if (exists && draft.allowedActions.length === 1) return;
    setDraft({
      ...draft,
      allowedActions: exists
        ? draft.allowedActions.filter((a) => a !== id)
        : [...draft.allowedActions, id],
    });
  };

  const toggleLang = (id: LanguageCode) => {
    const exists = draft.languages.includes(id);
    if (exists && draft.languages.length === 1) return;
    setDraft({
      ...draft,
      languages: exists ? draft.languages.filter((l) => l !== id) : [...draft.languages, id],
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/brands/${encodeURIComponent(draft.brand)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tone: draft.tone,
          allowedActions: draft.allowedActions,
          languages: draft.languages,
          maxReminders: draft.maxReminders,
          prepaidEnabled: draft.prepaidEnabled,
          voiceFallbackEnabled: draft.voiceFallbackEnabled,
          customGreetingNote: draft.customGreetingNote,
          rtoCostInr: draft.rtoCostInr,
        }),
      });
      if (res.ok) {
        const updated = (await res.json()) as BrandConfig;
        onUpdated(updated);
        setSavedFlag(true);
        setTimeout(() => setSavedFlag(false), 2500);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Brand Selector List */}
      <div className="lg:col-span-4 bg-[#FAF8F4] border border-[#DFD9CD] rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#DFD9CD]">
          <h2 className="font-display text-lg font-normal text-[#161614]">Pilot D2C Brands ({brands.length})</h2>
          <p className="text-xs text-[#66635B] mt-0.5">Select a brand to tailor tone, actions, and languages.</p>
        </div>
        <div className="divide-y divide-[#EAE5DC]">
          {brands.map((b) => {
            const isActive = b.brand === draft.brand;
            return (
              <button
                key={b.brand}
                type="button"
                onClick={() => selectBrand(b)}
                className={`w-full text-left px-5 py-3.5 transition-colors cursor-pointer ${
                  isActive ? 'bg-[#1F513B]/8' : 'hover:bg-[#EFECE5]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-[#161614]">{b.brand}</span>
                  <span className="font-mono text-xs text-[#66635B] tabular-nums">₹{b.rtoCostInr} RTO</span>
                </div>
                <p className="text-xs text-[#66635B] mt-0.5">
                  {b.tone.replace('_', ' ')} · {b.allowedActions.length} actions · {b.languages.length} languages
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Config Form */}
      <div className="lg:col-span-8 bg-white border border-[#DFD9CD] rounded-2xl p-7 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EAE5DC] pb-5">
          <div>
            <h2 className="font-display text-2xl font-normal text-[#161614]">{draft.brand}</h2>
            <p className="text-xs text-[#66635B] mt-1">
              Changes apply immediately to new WhatsApp rescue conversations and Gemini tone instructions.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium bg-[#1F513B] text-[#FAF8F4] rounded-full hover:bg-[#163B2B] cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {savedFlag ? <Check className="w-4 h-4" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving...' : savedFlag ? 'Saved' : 'Save Policy'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">Conversation Tone</label>
            <select
              value={draft.tone}
              onChange={(e) => setDraft({ ...draft, tone: e.target.value as BrandConfig['tone'] })}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="warm_concise">Warm & concise</option>
              <option value="formal_respectful">Formal & respectful</option>
              <option value="youthful_friendly">Youthful & friendly</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-2">Average RTO Freight Cost (₹)</label>
            <input
              type="number"
              min={50}
              max={1000}
              value={draft.rtoCostInr}
              onChange={(e) => setDraft({ ...draft, rtoCostInr: Number(e.target.value) || 175 })}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg tabular-nums"
            />
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-700 mb-2">Allowed Agent Actions</p>
          <div className="flex flex-wrap gap-2">
            {ALL_ACTIONS.map((a) => {
              const on = draft.allowedActions.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => toggleAction(a.id)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    on
                      ? 'bg-[#111827] border-[#111827] text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {a.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-700 mb-2">Supported Customer Languages</p>
          <div className="flex flex-wrap gap-2">
            {ALL_LANGS.map((l) => {
              const on = draft.languages.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => toggleLang(l.id)}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                    on
                      ? 'bg-emerald-700 border-emerald-700 text-white'
                      : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {l.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
          <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={draft.prepaidEnabled}
              onChange={(e) => setDraft({ ...draft, prepaidEnabled: e.target.checked })}
              className="mt-0.5 accent-emerald-700"
            />
            <div>
              <p className="text-sm font-medium text-slate-900">Allow COD-to-Prepaid switch</p>
              <p className="text-xs text-slate-500">Triggers TMS payment link when cash isn’t ready. No discounts offered.</p>
            </div>
          </label>
          <label className="flex items-start gap-3 p-3.5 border border-slate-200 rounded-lg cursor-pointer">
            <input
              type="checkbox"
              checked={draft.voiceFallbackEnabled}
              onChange={(e) => setDraft({ ...draft, voiceFallbackEnabled: e.target.checked })}
              className="mt-0.5 accent-emerald-700"
            />
            <div>
              <p className="text-sm font-medium text-slate-900">Outbound voice fallback</p>
              <p className="text-xs text-slate-500">Places one automated call (₹1.45) after a silent reminder.</p>
            </div>
          </label>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-2">Custom Opening Note (Optional)</label>
          <textarea
            rows={2}
            value={draft.customGreetingNote}
            onChange={(e) => setDraft({ ...draft, customGreetingNote: e.target.value })}
            placeholder="e.g., Please keep ID proof ready for doorstep verification."
            className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
          />
          <p className="text-xs text-slate-500 mt-1">
            Safety lock: All notes are still scanned to prevent unauthorized discount, refund, or free-delivery promises.
          </p>
        </div>
      </div>
    </div>
  );
}
