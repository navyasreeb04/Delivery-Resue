import { useState } from 'react';
import { Play, Search } from 'lucide-react';
import type { EvalSummary } from '../shared/types.ts';

interface EvalHarnessViewProps {
  evalData: EvalSummary | null;
  onRunEval: () => Promise<void>;
  running: boolean;
}

export function EvalHarnessView({ evalData, onRunEval, running }: EvalHarnessViewProps) {
  const [filterStatus, setFilterStatus] = useState<'all' | 'pass' | 'fail'>('all');
  const [langFilter, setLangFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (!evalData) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
        <h2 className="font-display text-xl font-semibold text-slate-900">300-Conversation Evaluation Harness</h2>
        <p className="text-sm text-slate-600 max-w-lg mx-auto">
          Benchmark outcome accuracy, multilingual script handling, pincode rejections, PII masking, zero-promise compliance, and ₹ cost per rescued shipment against the gold pilot pack.
        </p>
        <button
          type="button"
          onClick={() => void onRunEval()}
          disabled={running}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#0F5132] text-white rounded-lg hover:bg-[#0c4128] cursor-pointer disabled:opacity-60"
        >
          <Play className="w-4 h-4" />
          {running ? 'Running 300 Conversations...' : 'Run Full Benchmark'}
        </button>
      </div>
    );
  }

  const rows = evalData.results.filter((r) => {
    if (filterStatus === 'pass' && !r.passed) return false;
    if (filterStatus === 'fail' && r.passed) return false;
    if (langFilter !== 'all' && r.language !== langFilter) return false;
    if (query.trim()) {
      const q = query.toLowerCase();
      return (
        r.conversation_id.toLowerCase().includes(q) ||
        r.expectedAction.toLowerCase().includes(q) ||
        r.brand.toLowerCase().includes(q) ||
        r.city.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const costRatio = Math.min(100, (evalData.costPerRescuedInr / 10) * 100);

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-[#1F513B] mb-1">G1 Evaluation Suite</p>
          <h2 className="font-display text-3xl font-normal text-[#161614] tracking-tight">
            {evalData.total} Gold Conversations
          </h2>
          <p className="text-sm text-[#66635B] mt-1">
            Last run {new Date(evalData.runAt).toLocaleString()} · Average latency {evalData.avgLatencyMs} ms/case
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onRunEval()}
          disabled={running}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium bg-[#161614] text-[#FAF8F4] rounded-full hover:bg-[#1F513B] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 transition-colors"
        >
          <Play className="w-4 h-4" />
          {running ? 'Running...' : 'Re-run 300 Cases'}
        </button>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-px bg-[#DFD9CD] border border-[#DFD9CD] rounded-2xl overflow-hidden">
        <div className="bg-[#FAF8F4] p-5">
          <p className="text-xs text-[#66635B]">Outcome Accuracy</p>
          <p className="font-display text-3xl font-normal text-[#1F513B] tabular-nums mt-1.5">
            {evalData.accuracyPct}%
          </p>
          <p className="text-xs text-[#66635B] mt-1 tabular-nums">
            {evalData.passed} / {evalData.total} passed
          </p>
        </div>
        <div className="bg-[#FAF8F4] p-5">
          <p className="text-xs text-[#66635B]">Cost / Rescued</p>
          <p className="font-display text-3xl font-normal text-[#161614] tabular-nums mt-1.5">
            ₹{evalData.costPerRescuedInr.toFixed(2)}
          </p>
          <p className="text-xs text-[#1F513B] mt-1">Target ceiling: ₹10.00</p>
        </div>
        <div className="bg-[#FAF8F4] p-5">
          <p className="text-xs text-[#66635B]">Net Freight Saved</p>
          <p className="font-display text-3xl font-normal text-[#161614] tabular-nums mt-1.5">
            ₹{evalData.estimatedSavingsInr.toLocaleString('en-IN')}
          </p>
          <p className="text-xs text-[#66635B] mt-1">At ₹165–200 per RTO</p>
        </div>
        <div className="bg-[#FAF8F4] p-5">
          <p className="text-xs text-[#66635B]">PII Mask Pass Rate</p>
          <p className="font-display text-3xl font-normal text-[#161614] tabular-nums mt-1.5">
            {evalData.piiMaskPassRate}%
          </p>
          <p className="text-xs text-[#66635B] mt-1">Redacted pre-LLM</p>
        </div>
        <div className="bg-[#FAF8F4] p-5">
          <p className="text-xs text-[#66635B]">No-Promise Guardrail</p>
          <p className="font-display text-3xl font-normal text-[#161614] tabular-nums mt-1.5">
            {evalData.noPromisePassRate}%
          </p>
          <p className="text-xs text-[#66635B] mt-1">Zero fake discounts</p>
        </div>
      </div>

      {/* Finance Ceiling Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-semibold text-slate-900">
            Unit Economics vs. Finance Ceiling (₹10.00 / rescued order)
          </span>
          <span className="font-mono text-xs text-emerald-700 tabular-nums">
            ₹{evalData.costPerRescuedInr.toFixed(2)} spent · {(100 - costRatio).toFixed(0)}% headroom below cap
          </span>
        </div>
        <div className="mt-3 h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-emerald-700 rounded-full transition-all duration-300"
            style={{ width: `${costRatio}%` }}
          />
        </div>
        <p className="text-xs text-slate-500 mt-2">
          Assumes ₹0.85 WhatsApp utility template + ₹0.45 optional single reminder + ₹0.08 Gemini Helium turn cost + ₹1.45 voice fallback when triggered.
        </p>
      </div>

      {/* Accuracy Breakdowns */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="font-display text-sm font-semibold text-slate-900">Accuracy by Gold Action</h3>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-slate-100">
                <th className="text-left px-5 py-2.5 font-medium">Action</th>
                <th className="text-right px-4 py-2.5 font-medium">Passed</th>
                <th className="text-right px-5 py-2.5 font-medium">Accuracy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {Object.entries(evalData.byAction).map(([action, s]) => (
                <tr key={action} className="hover:bg-slate-50">
                  <td className="px-5 py-2.5 font-mono text-xs text-slate-800">{action}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs text-slate-600 tabular-nums">
                    {s.passed}/{s.total}
                  </td>
                  <td className={`px-5 py-2.5 text-right font-mono text-xs font-semibold tabular-nums ${s.pct >= 90 ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {s.pct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200">
            <h3 className="font-display text-sm font-semibold text-slate-900">Accuracy by Language</h3>
          </div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-slate-100">
                <th className="text-left px-5 py-2.5 font-medium">Language</th>
                <th className="text-right px-4 py-2.5 font-medium">Passed</th>
                <th className="text-right px-5 py-2.5 font-medium">Accuracy</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {Object.entries(evalData.byLanguage).map(([lang, s]) => (
                <tr key={lang} className="hover:bg-slate-50">
                  <td className="px-5 py-2.5 text-slate-800 font-medium">
                    {lang === 'hi' ? 'Hindi (Devanagari)' : lang === 'ta' ? 'Tamil (தமிழ்)' : lang === 'hinglish' ? 'Hinglish' : 'English'}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs text-slate-600 tabular-nums">
                    {s.passed}/{s.total}
                  </td>
                  <td className={`px-5 py-2.5 text-right font-mono text-xs font-semibold tabular-nums ${s.pct >= 90 ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {s.pct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Case-Level Inspector */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-sm font-semibold text-slate-900">Case-by-Case Transcript Inspector</h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search ID, brand, action..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg w-48"
              />
            </div>
            <div className="flex bg-slate-100 p-0.5 rounded-md">
              {(['all', 'pass', 'fail'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setFilterStatus(s)}
                  className={`px-2.5 py-1 text-xs font-medium rounded capitalize cursor-pointer ${
                    filterStatus === s ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <select
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="all">All languages</option>
              <option value="en">English</option>
              <option value="hinglish">Hinglish</option>
              <option value="hi">Hindi</option>
              <option value="ta">Tamil</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-[480px] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="text-left px-4 py-2.5 font-medium">Case ID</th>
                <th className="text-left px-4 py-2.5 font-medium">Brand / City</th>
                <th className="text-left px-4 py-2.5 font-medium">Lang</th>
                <th className="text-left px-4 py-2.5 font-medium">Expected</th>
                <th className="text-left px-4 py-2.5 font-medium">Predicted</th>
                <th className="text-right px-4 py-2.5 font-medium">Cost</th>
                <th className="text-right px-4 py-2.5 font-medium">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(0, 120).map((r) => {
                const open = expandedId === r.conversation_id;
                return (
                  <tr
                    key={r.conversation_id}
                    onClick={() => setExpandedId(open ? null : r.conversation_id)}
                    className="hover:bg-slate-50 cursor-pointer"
                  >
                    <td colSpan={7} className="p-0">
                      <div className="grid grid-cols-7 items-center px-4 py-2.5">
                        <span className="font-mono text-slate-900 font-medium">{r.conversation_id}</span>
                        <span className="text-slate-700 truncate">{r.brand} · {r.city}</span>
                        <span className="font-mono text-slate-600">{r.language}</span>
                        <span className="font-mono text-slate-700">{r.expectedAction}</span>
                        <span className="font-mono text-slate-700">{r.predictedAction}</span>
                        <span className="text-right font-mono text-slate-600 tabular-nums">₹{r.costInr.toFixed(2)}</span>
                        <span className={`text-right font-medium ${r.passed ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {r.passed ? 'Pass' : 'Fail'}
                        </span>
                      </div>
                      {open && (
                        <div className="px-6 pb-4 pt-1 bg-slate-50/70 border-t border-slate-100 space-y-2 text-xs">
                          <p className="text-slate-600">{r.details}</p>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                            <div>
                              <p className="font-semibold text-slate-700 mb-1">Customer Turns</p>
                              {r.customerTurns.length === 0 ? (
                                <p className="text-slate-500 italic">(No reply — silent customer)</p>
                              ) : (
                                r.customerTurns.map((t, i) => (
                                  <p key={i} className="text-slate-800 py-0.5">“{t}”</p>
                                ))
                              )}
                            </div>
                            <div>
                              <p className="font-semibold text-slate-700 mb-1">Agent Replies</p>
                              {r.agentReplies.map((t, i) => (
                                <p key={i} className="text-emerald-900 py-0.5">{t}</p>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
