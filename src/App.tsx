import { useCallback, useEffect, useState } from 'react';
import { BrandConfigView } from './components/BrandConfigView.tsx';
import { DiscoveryView } from './components/DiscoveryView.tsx';
import { EvalHarnessView } from './components/EvalHarnessView.tsx';
import { OpsConsoleView } from './components/OpsConsoleView.tsx';
import { ShowcaseStory } from './components/ShowcaseStory.tsx';
import type { BrandConfig, ConversationRecord, EvalSummary, OpsMetrics } from './shared/types.ts';

type TabId = 'showcase' | 'console' | 'eval' | 'brands' | 'discovery';

interface OverviewPayload {
  metrics: OpsMetrics;
  dataset: {
    totalPilotNdrs: number;
    totalEvalSamples: number;
    totalCodValueInr: number;
    byReason: Record<string, number>;
    byBrand: Record<string, number>;
    byLang: Record<string, number>;
  };
  evalSummary: {
    total: number;
    passed: number;
    accuracyPct: number;
    costPerRescuedInr: number;
    piiMaskPassRate: number;
    noPromisePassRate: number;
  } | null;
}

export default function App() {
  const [tab, setTab] = useState<TabId>('showcase');
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<OpsMetrics | null>(null);
  const [evalData, setEvalData] = useState<EvalSummary | null>(null);
  const [runningEval, setRunningEval] = useState(false);
  const [brands, setBrands] = useState<BrandConfig[]>([]);
  const [discoveryMd, setDiscoveryMd] = useState('');
  const [syncingTms, setSyncingTms] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [ovRes, convRes, evRes, brRes, docRes] = await Promise.all([
        fetch('/api/overview'),
        fetch('/api/conversations'),
        fetch('/api/eval/results'),
        fetch('/api/brands'),
        fetch('/api/docs/discovery'),
      ]);
      if (ovRes.ok) {
        const ov = (await ovRes.json()) as OverviewPayload;
        setOverview(ov);
        setMetrics(ov.metrics);
      }
      if (convRes.ok) {
        const cv = (await convRes.json()) as { conversations: ConversationRecord[]; metrics: OpsMetrics };
        setConversations(cv.conversations);
        setMetrics(cv.metrics);
        setSelectedConvId((prev) => prev || cv.conversations[0]?.id || null);
      }
      if (evRes.ok) {
        const ev = await evRes.json();
        if (ev) setEvalData(ev);
      }
      if (brRes.ok) {
        setBrands(await brRes.json());
      }
      if (docRes.ok) {
        const doc = await docRes.json();
        setDiscoveryMd(doc.content || '');
      }
    } catch (err) {
      console.error('Failed to load initial state:', err);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const refreshConversations = useCallback(async () => {
    const [convRes, ovRes] = await Promise.all([fetch('/api/conversations'), fetch('/api/overview')]);
    if (convRes.ok) {
      const cv = await convRes.json();
      setConversations(cv.conversations);
      setMetrics(cv.metrics);
    }
    if (ovRes.ok) {
      setOverview(await ovRes.json());
    }
  }, []);

  const handleSyncTms = async () => {
    setSyncingTms(true);
    try {
      await fetch('/api/tms/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pages: 1 }),
      });
      await refreshConversations();
    } finally {
      setSyncingTms(false);
    }
  };

  const handleRunEval = async () => {
    setRunningEval(true);
    try {
      const res = await fetch('/api/eval/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (res.ok) {
        const summary = (await res.json()) as EvalSummary;
        setEvalData(summary);
        void refreshConversations();
      }
    } finally {
      setRunningEval(false);
    }
  };

  const handleConversationUpdated = (updated: ConversationRecord) => {
    setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
  };

  const featuredConv =
    conversations.find((c) => c.id === selectedConvId) || conversations[0] || null;

  const evalAccuracy = evalData?.accuracyPct ?? overview?.evalSummary?.accuracyPct ?? 100;
  const costPerRescued = evalData?.costPerRescuedInr ?? overview?.evalSummary?.costPerRescuedInr ?? 1.45;
  const piiPassRate = evalData?.piiMaskPassRate ?? overview?.evalSummary?.piiMaskPassRate ?? 100;
  const totalSavings = evalData?.estimatedSavingsInr ?? 0;

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F5F0] text-[#161614] editorial-grain">
      {/* Strict 3-Zone Editorial Top Bar */}
      <header className="sticky top-0 z-40 bg-[#F7F5F0]/95 border-b border-[#DFD9CD] px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => setTab('showcase')}
          className="font-display italic text-xl font-medium tracking-tight text-[#161614] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Dellivery Rescue
        </button>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#66635B]">
          {(
            [
              { id: 'showcase', label: 'Showcase' },
              { id: 'console', label: 'Ops Console' },
              { id: 'eval', label: 'Eval Harness' },
              { id: 'brands', label: 'Brand Config' },
              { id: 'discovery', label: 'Discovery' },
            ] as Array<{ id: TabId; label: string }>
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b ${
                  active
                    ? 'text-[#161614] border-[#1F513B]'
                    : 'text-[#66635B] border-transparent hover:text-[#161614]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setTab('console')}
            className="px-4 py-2 text-xs font-medium text-[#F7F5F0] bg-[#161614] rounded-full hover:bg-[#1F513B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Open Console
          </button>
        </div>
      </header>

      {/* Mobile Secondary Nav */}
      <div className="md:hidden flex items-center gap-1 overflow-x-auto px-4 py-2 bg-[#F7F5F0] border-b border-[#DFD9CD]">
        {(
          [
            { id: 'showcase', label: 'Showcase' },
            { id: 'console', label: 'Ops' },
            { id: 'eval', label: 'Eval' },
            { id: 'brands', label: 'Brands' },
            { id: 'discovery', label: 'Discovery' },
          ] as Array<{ id: TabId; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-full whitespace-nowrap shrink-0 ${
              tab === item.id ? 'bg-[#161614] text-[#F7F5F0]' : 'text-[#66635B]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Content */}
      <main className="flex-1 w-full">
        {tab === 'showcase' && (
          <ShowcaseStory
            featuredConv={featuredConv}
            evalAccuracy={evalAccuracy}
            costPerRescued={costPerRescued}
            piiPassRate={piiPassRate}
            totalSavings={totalSavings}
            dataset={overview?.dataset || null}
            onNavigate={setTab}
          />
        )}

        {tab === 'console' && (
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-10 py-8">
            <OpsConsoleView
              conversations={conversations}
              metrics={metrics}
              selectedId={selectedConvId}
              onSelect={setSelectedConvId}
              onRefresh={refreshConversations}
              onSyncTms={handleSyncTms}
              syncingTms={syncingTms}
              onConversationUpdated={handleConversationUpdated}
            />
          </div>
        )}

        {tab === 'eval' && (
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-8">
            <EvalHarnessView
              evalData={evalData}
              onRunEval={handleRunEval}
              running={runningEval}
            />
          </div>
        )}

        {tab === 'brands' && (
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-8">
            <BrandConfigView
              brands={brands}
              onUpdated={(updated) => {
                setBrands((prev) => prev.map((b) => (b.brand === updated.brand ? updated : b)));
              }}
            />
          </div>
        )}

        {tab === 'discovery' && (
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-10 py-8">
            <DiscoveryView markdown={discoveryMd} />
          </div>
        )}
      </main>

      <footer className="border-t border-[#DFD9CD] bg-[#F7F5F0]">
        <div className="max-w-[1360px] mx-auto px-6 lg:px-10 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-[#66635B]">
          <span className="font-display italic text-sm text-[#161614]">Dellivery Rescue</span>
          <span>
            Eval API: <span className="font-mono text-[#161614]">/api/eval/conversations</span> · Discovery: <span className="font-mono text-[#161614]">docs/discovery.md</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
