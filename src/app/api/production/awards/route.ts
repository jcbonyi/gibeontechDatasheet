import { NextRequest, NextResponse } from 'next/server';
import { forbidden, getAuthUser, unauthorized } from '@/lib/api';
import { handleRouteError } from '@/lib/routeErrors';
import { canAccessProduction } from '@/lib/productionPermissions';
import { listProductionEntries } from '@/lib/productionDb';
import { listDatasheets } from '@/lib/db';
import { extractTrackingFields } from '@/lib/tracking';
import { normalizeStatus } from '@/lib/status';
import { buildMonthlyAwards, resolveAwardMonths } from '@/lib/productionAwards';
import { listKpiPeriodOptions } from '@/lib/individualMonthlyKpis';

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthUser(req);
    if (!user) return unauthorized();
    if (!canAccessProduction(user)) return forbidden();

    const month = new URL(req.url).searchParams.get('month');
    const range = resolveAwardMonths(month);
    const [entries, datasheets] = await Promise.all([
      listProductionEntries({ fromDate: range.loadFrom, toDate: range.loadTo }),
      listDatasheets({ viewAll: true }),
    ]);

    const awardSheets = datasheets.map((d) => {
      const status = normalizeStatus(d.status);
      const tracking = extractTrackingFields(d.form_data, status, d);
      return {
        status,
        reg_no: d.reg_no,
        assigned_to_name: d.assigned_to_name,
        date_of_instruction: tracking.date_of_instruction,
        is_overdue: tracking.is_overdue,
      };
    });

    const result = buildMonthlyAwards(entries, awardSheets, range.selected.key);
    return NextResponse.json({
      ...result,
      periods: listKpiPeriodOptions(12),
    });
  } catch (err) {
    return handleRouteError(err, 'GET /api/production/awards');
  }
}
