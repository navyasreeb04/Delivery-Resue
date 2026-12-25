interface DiscoveryViewProps {
  markdown: string;
}

export function DiscoveryView({ markdown }: DiscoveryViewProps) {
  const blocks = markdown.split('\n\n').filter((b) => b.trim().length > 0);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Main Discovery Note (docs/discovery.md) */}
      <article className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
        <div className="border-b border-slate-200 pb-4">
          <p className="font-mono text-xs text-emerald-700">docs/discovery.md</p>
          <h2 className="font-display text-2xl font-bold text-slate-900 mt-1">
            Discovery Note & 5-Day Pilot Scope
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Prepared for Ritu Malhotra (Ops Head), Karan (TMS Engineering), and Fatima (NDR Desk Lead)
          </p>
        </div>

        <div className="space-y-4 text-sm text-slate-700 leading-relaxed">
          {blocks.map((block, i) => {
            const trimmed = block.trim();
            if (trimmed.startsWith('# ')) {
              return null;
            }
            if (trimmed.startsWith('## ')) {
              return (
                <h3 key={i} className="font-display text-lg font-semibold text-slate-900 pt-3">
                  {trimmed.replace(/^##\s+/, '')}
                </h3>
              );
            }
            if (trimmed === '---') {
              return <hr key={i} className="border-slate-200" />;
            }
            if (trimmed.startsWith('|')) {
              const lines = trimmed.split('\n').filter((l) => !/^\|[\s:|-]+\|$/.test(l.trim()));
              const headers = lines[0]
                .split('|')
                .map((c) => c.trim())
                .filter(Boolean);
              const rows = lines.slice(1).map((line) =>
                line
                  .split('|')
                  .map((c) => c.trim())
                  .filter(Boolean)
              );
              return (
                <div key={i} className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <tr>
                        {headers.map((h, hi) => (
                          <th key={hi} className="text-left px-3.5 py-2.5 font-semibold">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((row, ri) => (
                        <tr key={ri}>
                          {row.map((cell, ci) => (
                            <td key={ci} className="px-3.5 py-2.5 text-slate-700 align-top">
                              {cell.replace(/\*\*/g, '').replace(/`/g, '')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            }
            if (trimmed.split('\n').every((l) => l.trim().startsWith('- ') || /^\d+\.\s/.test(l.trim()))) {
              const items = trimmed.split('\n');
              return (
                <ul key={i} className="list-disc pl-5 space-y-1.5 text-slate-700">
                  {items.map((it, ii) => (
                    <li key={ii}>
                      {it
                        .replace(/^(-\s+|\d+\.\s+)/, '')
                        .replace(/\*\*/g, '')
                        .replace(/`/g, '')}
                    </li>
                  ))}
                </ul>
              );
            }
            return (
              <p key={i} className="text-slate-700">
                {trimmed.replace(/\*\*/g, '').replace(/`/g, '')}
              </p>
            );
          })}
        </div>
      </article>

      {/* Judge & Ops Head Walkthrough Guide */}
      <aside className="lg:col-span-4 space-y-4">
        <div className="bg-[#18211C] text-[#F4F1EA] rounded-2xl p-6 space-y-3 border border-[#26332C]">
          <p className="font-mono text-xs text-[#C89B52]">Executive Walkthrough Prep</p>
          <h3 className="font-display text-xl font-normal">Handling a Wrong Reschedule with Ritu</h3>
          <ol className="space-y-2.5 text-xs text-[#C2CBC5] leading-relaxed list-decimal pl-4">
            <li>Own the incident directly — no blaming the model or courier.</li>
            <li>Pause automated writes on that AWB and inspect the immutable shipment timeline + masked transcript.</li>
            <li>Pinpoint root cause: ambiguous phrasing (“kal” vs “parso”), IST vs UTC offset, or missing confirmation.</li>
            <li>Fix the live slot with the hub manager immediately so the rider isn’t penalized.</li>
            <li>Add the failed transcript into the 300-case eval suite before re-enabling auto-writes.</li>
          </ol>
        </div>

        <div className="bg-[#FAF8F4] border border-[#DFD9CD] rounded-2xl p-6 space-y-3">
          <h3 className="font-display text-lg font-normal text-[#161614]">Automated Evaluation Hooks</h3>
          <p className="text-xs text-[#66635B] leading-relaxed">
            This server exposes the exact grading endpoints gated by <span className="font-mono">EVAL_HOOKS_ENABLED</span>:
          </p>
          <div className="space-y-2 text-[11px] font-mono bg-white border border-[#DFD9CD] rounded-xl p-3.5 text-[#161614]">
            <p className="break-all">POST /api/eval/conversations</p>
            <p className="text-[#66635B]">{"{ \"awb\", \"tms_api_key\" }"}</p>
            <hr className="border-[#EAE5DC] my-1.5" />
            <p className="break-all">POST /api/eval/conversations/:id/messages</p>
            <p className="text-[#66635B]">{"{ \"text\" }"}</p>
          </div>
          <p className="text-xs text-[#66635B]">
            Every TMS write attaches a deterministic <span className="font-mono">Idempotency-Key</span> header so lost responses never double-book a shipment.
          </p>
        </div>
      </aside>
    </div>
  );
}
