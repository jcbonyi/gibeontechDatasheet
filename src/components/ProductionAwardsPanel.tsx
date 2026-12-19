'use client';

import { useCallback, useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';
import type { MonthlyAward } from '@/lib/productionAwards';

type AwardsPayload = {
  periodKey: string;
  monthLabel: string;
  scoredMonthLabel?: string;
  awards: MonthlyAward[];
  periods?: { key: string; label: string }[];
};

export function ProductionAwardsPanel({ refreshKey }: { refreshKey: number }) {
  const [periodKey, setPeriodKey] = useState('');
  const [data, setData] = useState<AwardsPayload | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (month?: string) => {
    setLoading(true);
    setError('');
    try {
      const qs = month ? `?month=${encodeURIComponent(month)}` : '';
      const res = await fetch(`/api/production/awards${qs}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || 'Failed to load awards');
      setData(body);
      setPeriodKey(body.periodKey || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load awards');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(periodKey || undefined);
    // Reload when the dashboard refresh button is used. Period changes call load directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, refreshKey]);

  return (
    <div className="section-card mb-6 !p-4 sm:!p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-brand-800">
            <Trophy className="h-4 w-4 text-amber-500" />
            Monthly awards
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {data?.monthLabel || 'This month'}
            {data?.scoredMonthLabel ? ` · scored on ${data.scoredMonthLabel} and earlier completed months` : ' · completed months only'}
          </p>
        </div>
        <label className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          Award month
          <select
            value={periodKey}
            disabled={loading}
            onChange={(e) => {
              setPeriodKey(e.target.value);
              load(e.target.value);
            }}
            className="form-input ml-1 !inline-block !w-auto !py-1 text-xs"
          >
            {(data?.periods || []).map((p) => (
              <option key={p.key} value={p.key}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading && !data ? (
        <p className="text-sm text-slate-500">Loading awards…</p>
      ) : error ? (
        <p className="text-sm text-red-700">{error}</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {(data?.awards || []).map((award) => (
            <div
              key={award.id}
              className="rounded-xl border border-amber-100 bg-gradient-to-br from-amber-50/70 to-white p-3"
            >
              <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                {award.title}
              </p>
              {award.winners.length ? (
                <div className="mt-1">
                  {award.winners.map((w) => (
                    <div key={w.key}>
                      <p className="text-base font-bold text-slate-900">{w.label}</p>
                      <p className="text-xs text-slate-600">{w.detail}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-1 text-sm font-semibold text-slate-500">No qualifier</p>
              )}
              <p className="mt-2 text-[11px] leading-snug text-slate-500">
                {award.winners.length ? award.rule : award.emptyReason || award.rule}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
