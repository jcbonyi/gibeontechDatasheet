import {
  INDIVIDUAL_MONTHLY_KPI_TARGETS,
  nameMatchesKpiPerson,
  type IndividualMonthlyKpiTarget,
} from '@/lib/individualMonthlyKpis';
import { normalizeRegNoKey } from '@/lib/syncDatasheetFromProduction';
import { isOpenStatus, normalizeStatus } from '@/lib/status';
import { SLA_DAYS } from '@/lib/tracking';
import { formatMoney } from '@/lib/productionConfig';

export type AwardProductionRow = {
  production_date: string;
  registration_number?: string | null;
  amount?: number | null;
  status?: string | null;
  done_by_name?: string | null;
  seen_by_name?: string | null;
};

export type AwardDatasheetRow = {
  status?: string | null;
  reg_no?: string | null;
  assigned_to_name?: string | null;
  date_of_instruction?: string | null;
  is_overdue?: boolean;
};

export type AwardWinner = {
  key: string;
  label: string;
  detail: string;
};

export type MonthlyAward = {
  id: string;
  title: string;
  rule: string;
  winners: AwardWinner[];
  emptyReason: string | null;
};

export type MonthlyAwardsResult = {
  periodKey: string;
  monthLabel: string;
  scoredMonthLabel: string;
  fromDate: string;
  toDate: string;
  awards: MonthlyAward[];
};

type PersonMonth = {
  target: IndividualMonthlyKpiTarget;
  doneAmount: number;
  doneJobs: number;
  seenJobs: number;
  attainment: number;
};

function iso(d: Date): string {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

function monthBounds(year: number, month0: number, asOf: Date, fullMonth = false) {
  const from = new Date(year, month0, 1);
  const current = !fullMonth && year === asOf.getFullYear() && month0 === asOf.getMonth();
  const to = current ? asOf : new Date(year, month0 + 1, 0);
  return {
    key: `${year}-${String(month0 + 1).padStart(2, '0')}`,
    fromDate: iso(from),
    toDate: iso(to),
    label: from.toLocaleString('en-GB', { month: 'long', year: 'numeric' }),
  };
}

export function resolveAwardMonths(periodKey?: string | null, asOf = new Date()) {
  let y = asOf.getFullYear();
  let m = asOf.getMonth();
  if (periodKey && /^\d{4}-\d{2}$/.test(periodKey)) {
    y = Number(periodKey.slice(0, 4));
    m = Number(periodKey.slice(5, 7)) - 1;
  }
  // Rewards use completed months only. The award month itself is excluded.
  const priorWindow = [3, 2, 1].map((back) => {
    const d = new Date(y, m - back, 1);
    return monthBounds(d.getFullYear(), d.getMonth(), asOf, true);
  });
  const priorMonth = priorWindow[2];
  return {
    selected: monthBounds(y, m, asOf),
    priorMonth,
    priorWindow,
    loadFrom: priorWindow[0].fromDate,
    loadTo: priorMonth.toDate,
  };
}

function inRange(date: string, from: string, to: string): boolean {
  const d = date.slice(0, 10);
  return d >= from && d <= to;
}

function matchesPerson(
  name: string | null | undefined,
  target: IndividualMonthlyKpiTarget,
): boolean {
  return nameMatchesKpiPerson(name, target);
}

function doneAttainment(target: IndividualMonthlyKpiTarget, doneAmount: number): number {
  return target.targetAmount > 0 ? (doneAmount / target.targetAmount) * 100 : 0;
}

function seenAttainment(target: IndividualMonthlyKpiTarget, seenJobs: number): number | null {
  if (target.targetSeen == null || target.targetSeen <= 0) return null;
  return (seenJobs / target.targetSeen) * 100;
}

function attainmentFor(target: IndividualMonthlyKpiTarget, doneAmount: number, seenJobs: number): number {
  const valuePct = doneAttainment(target, doneAmount);
  const seenPct = seenAttainment(target, seenJobs);
  if (seenPct == null) return valuePct;
  return (valuePct + seenPct) / 2;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function trackSwing(scores: number[]) {
  const rounded = scores.map(round1);
  const min = Math.min(...rounded);
  const max = Math.max(...rounded);
  return {
    min,
    swing: round1(max - min),
    scores: rounded,
    qualifies: min >= 75,
  };
}

function personMonth(
  target: IndividualMonthlyKpiTarget,
  rows: AwardProductionRow[],
  from: string,
  to: string,
): PersonMonth {
  let doneAmount = 0;
  let doneJobs = 0;
  let seenJobs = 0;
  for (const r of rows) {
    if (r.status === 'cancelled') continue;
    if (!inRange(String(r.production_date || ''), from, to)) continue;
    if (matchesPerson(r.done_by_name, target)) {
      doneJobs += 1;
      doneAmount += Number(r.amount) || 0;
    }
    if (matchesPerson(r.seen_by_name, target)) seenJobs += 1;
  }
  doneAmount = Math.round(doneAmount * 100) / 100;
  return {
    target,
    doneAmount,
    doneJobs,
    seenJobs,
    attainment: Math.round(attainmentFor(target, doneAmount, seenJobs) * 10) / 10,
  };
}

function winnersBy(
  people: { key: string; label: string; score: number; detail: string }[],
  direction: 'high' | 'low',
): AwardWinner[] {
  if (!people.length) return [];
  const best =
    direction === 'high'
      ? Math.max(...people.map((p) => p.score))
      : Math.min(...people.map((p) => p.score));
  return people
    .filter((p) => p.score === best)
    .map((p) => ({ key: p.key, label: p.label, detail: p.detail }));
}

function daysBetween(fromIso: string, toIso: string): number | null {
  const a = fromIso.slice(0, 10);
  const b = toIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) return null;
  const da = new Date(`${a}T00:00:00`);
  const db = new Date(`${b}T00:00:00`);
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}

export function buildMonthlyAwards(
  production: AwardProductionRow[],
  datasheets: AwardDatasheetRow[],
  periodKey?: string | null,
  asOf = new Date(),
): MonthlyAwardsResult {
  const months = resolveAwardMonths(periodKey, asOf);
  const selected = months.selected;
  const priorMonth = months.priorMonth;
  const roster = INDIVIDUAL_MONTHLY_KPI_TARGETS;

  const previous = roster.map((t) =>
    personMonth(t, production, priorMonth.fromDate, priorMonth.toDate),
  );

  const topProducer = winnersBy(
    previous
      .filter((p) => p.doneAmount > 0)
      .map((p) => ({
        key: p.target.key,
        label: p.target.label,
        score: p.doneAmount,
        detail: `${priorMonth.label} · ${formatMoney(p.doneAmount)} · ${p.doneJobs} job${p.doneJobs === 1 ? '' : 's'}`,
      })),
    'high',
  );

  const topSeen = winnersBy(
    previous
      .filter((p) => p.seenJobs > 0)
      .map((p) => ({
        key: p.target.key,
        label: p.target.label,
        score: p.seenJobs,
        detail: `${priorMonth.label} · ${p.seenJobs} instruction${p.seenJobs === 1 ? '' : 's'} seen`,
      })),
    'high',
  );

  const histories = roster.map((t) =>
    months.priorWindow.map((m) => personMonth(t, production, m.fromDate, m.toDate)),
  );

  const improved = histories
    .map((hist) => {
      const [m1, m2, m3] = hist;
      const baselineAmount = (m1.doneAmount + m2.doneAmount) / 2;
      const baselineOk = baselineAmount >= m3.target.targetAmount * 0.1 || m1.doneJobs + m2.doneJobs >= 1;
      const baseline = (m1.attainment + m2.attainment) / 2;
      const gain = Math.round((m3.attainment - baseline) * 10) / 10;
      return { hist: m3, gain, baseline, baselineOk };
    })
    .filter((r) => r.baselineOk && r.gain > 0);

  const mostImproved = winnersBy(
    improved.map((r) => ({
      key: r.hist.target.key,
      label: r.hist.target.label,
      score: r.gain,
      detail: `+${r.gain} pts · ${priorMonth.label} ${r.hist.attainment}% vs prior avg ${Math.round(r.baseline * 10) / 10}%`,
    })),
    'high',
  );

  const consistencyHistories = histories;
  const consistencyLabels = months.priorWindow.map((m) =>
    new Date(`${m.fromDate}T00:00:00`).toLocaleString('en-GB', { month: 'short' }),
  );

  const consistent = consistencyHistories
    .map((hist) => {
      const target = hist[0].target;
      const done = trackSwing(hist.map((h) => doneAttainment(target, h.doneAmount)));
      const seenScores = hist.map((h) => seenAttainment(target, h.seenJobs));
      const seen =
        seenScores[0] != null ? trackSwing(seenScores.map((s) => s as number)) : null;
      const tracks = [
        done.qualifies ? { name: 'Done', scores: done.scores, swing: done.swing } : null,
        seen?.qualifies ? { name: 'Seen', scores: seen.scores, swing: seen.swing } : null,
      ].filter((t): t is { name: string; scores: number[]; swing: number } => t != null);
      if (!tracks.length) return null;
      const bestSwing = Math.min(...tracks.map((t) => t.swing));
      const best = tracks.filter((t) => t.swing === bestSwing);
      const names = best.map((t) => t.name).join(' and ');
      const scoreText = best
        .map((t) => {
          const monthsText = t.scores.map((s, i) => `${consistencyLabels[i]} ${s}%`).join(' / ');
          return best.length > 1 ? `${t.name} ${monthsText}` : monthsText;
        })
        .join(' · ');
      return {
        key: target.key,
        label: target.label,
        swing: bestSwing,
        detail: `${names} · Swing ${bestSwing} pts · ${scoreText}`,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r != null);

  const mostConsistent = winnersBy(
    consistent.map((r) => ({
      key: r.key,
      label: r.label,
      score: r.swing,
      detail: r.detail,
    })),
    'low',
  );

  const instructionIndex = new Map<string, { date: string }[]>();
  for (const ds of datasheets) {
    const reg = normalizeRegNoKey(ds.reg_no);
    const doi = String(ds.date_of_instruction || '').slice(0, 10);
    if (!reg || !doi) continue;
    const list = instructionIndex.get(reg) || [];
    list.push({ date: doi });
    instructionIndex.set(reg, list);
  }

  const turnaround = roster.map((t) => {
    let matched = 0;
    let within = 0;
    for (const r of production) {
      if (r.status === 'cancelled') continue;
      if (!inRange(String(r.production_date || ''), priorMonth.fromDate, priorMonth.toDate)) continue;
      if (!matchesPerson(r.done_by_name, t)) continue;
      const reg = normalizeRegNoKey(r.registration_number);
      const options = instructionIndex.get(reg) || [];
      const prodDate = String(r.production_date).slice(0, 10);
      const prior = options
        .filter((o) => o.date <= prodDate)
        .sort((a, b) => b.date.localeCompare(a.date))[0];
      if (!prior) continue;
      const days = daysBetween(prior.date, prodDate);
      if (days == null || days < 0) continue;
      matched += 1;
      if (days <= SLA_DAYS) within += 1;
    }
    const rate = matched > 0 ? Math.round((within / matched) * 1000) / 10 : 0;
    return { target: t, matched, within, rate };
  });

  const bestTurnaround = winnersBy(
    turnaround
      .filter((p) => p.matched >= 5)
      .map((p) => ({
        key: p.target.key,
        label: p.target.label,
        score: p.rate,
        detail: `${priorMonth.label} · ${p.rate}% within ${SLA_DAYS} days · ${p.within}/${p.matched} matched files`,
      })),
    'high',
  );

  const queue = roster.map((t) => {
    let pending = 0;
    let overdue = 0;
    for (const ds of datasheets) {
      const status = normalizeStatus(String(ds.status || ''));
      if (!isOpenStatus(status)) continue;
      if (!matchesPerson(ds.assigned_to_name, t)) continue;
      const instructed = String(ds.date_of_instruction || '').slice(0, 10);
      if (instructed && instructed > priorMonth.toDate) continue;
      pending += 1;
      const age = instructed ? daysBetween(instructed, priorMonth.toDate) : null;
      if (age != null && age > SLA_DAYS) overdue += 1;
    }
    return { target: t, pending, overdue };
  });

  const cleanest = (() => {
    if (!queue.length) return [];
    const minPending = Math.min(...queue.map((q) => q.pending));
    const tied = queue.filter((q) => q.pending === minPending);
    const minOverdue = Math.min(...tied.map((q) => q.overdue));
    return tied
      .filter((q) => q.overdue === minOverdue)
      .map((q) => ({
        key: q.target.key,
        label: q.target.label,
        detail: `${q.pending} pending · ${q.overdue} overdue · as at ${priorMonth.label}`,
      }));
  })();

  const awards: MonthlyAward[] = [
    {
      id: 'top-producer',
      title: 'Top producer',
      rule: `Highest Done By value in ${priorMonth.label}`,
      winners: topProducer,
      emptyReason: topProducer.length ? null : `No Done By production in ${priorMonth.label}.`,
    },
    {
      id: 'top-seen',
      title: 'Top Seen',
      rule: `Highest Seen By count in ${priorMonth.label}`,
      winners: topSeen,
      emptyReason: topSeen.length ? null : `No Seen By production in ${priorMonth.label}.`,
    },
    {
      id: 'most-improved',
      title: 'Most improved',
      rule: `Largest rise in target attainment in ${priorMonth.label}, compared with the average of the two months before it, with a minimum prior baseline`,
      winners: mostImproved,
      emptyReason: mostImproved.length
        ? null
        : 'No one improved against a sufficient prior baseline.',
    },
    {
      id: 'most-consistent',
      title: 'Most consistent',
      rule: 'Lowest swing in Seen or Done target attainment across the 3 months before this award month, and at least 75% of that target in each month',
      winners: mostConsistent,
      emptyReason: mostConsistent.length
        ? null
        : 'No one stayed at or above 75% of Seen or Done target in each of the 3 months before this award month.',
    },
    {
      id: 'best-turnaround',
      title: 'Best turnaround',
      rule: `Highest share of ${priorMonth.label} Done By files closed within the ${SLA_DAYS}-day SLA, minimum 5 matched files`,
      winners: bestTurnaround,
      emptyReason: bestTurnaround.length
        ? null
        : `No one has at least 5 Done By files from ${priorMonth.label} matched to an instruction date.`,
    },
    {
      id: 'cleanest-queue',
      title: 'Cleanest queue',
      rule: `Lowest still-open tasks instructed by the end of ${priorMonth.label}; ties go to fewer overdue tasks as at that month end`,
      winners: cleanest,
      emptyReason: cleanest.length ? null : 'No assigned queue data.',
    },
  ];

  return {
    periodKey: selected.key,
    monthLabel: selected.label,
    scoredMonthLabel: priorMonth.label,
    fromDate: months.priorWindow[0].fromDate,
    toDate: priorMonth.toDate,
    awards,
  };
}
