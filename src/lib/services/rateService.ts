import { createClient } from '@/lib/supabase/client';
import { AcademicRate } from '@/types/database';
import { getIqdPerUsd } from '@/lib/utils/currency';
import { recordAuditLog, resolveClientActor } from './auditService';

export const DEFAULT_ACADEMIC_RATES: AcademicRate[] = [
  { id: 'a1111111-1111-1111-1111-111111111111', title: 'Professor', hourly_rate: 19.736842, hourly_rate_iqd: 30000, is_active: true },
  { id: 'a3333333-3333-3333-3333-333333333333', title: 'Assistant Professor', hourly_rate: 13.815789, hourly_rate_iqd: 21000, is_active: true },
  { id: 'a5555555-5555-5555-5555-555555555555', title: 'Lecturer', hourly_rate: 14.473684, hourly_rate_iqd: 22000, is_active: true },
  { id: 'a6666666-6666-6666-6666-666666666666', title: 'Assistant Lecturer', hourly_rate: 9.868421, hourly_rate_iqd: 15000, is_active: true },
  { id: 'a2222222-2222-2222-2222-222222222222', title: 'Associate Professor', hourly_rate: 8.223684, hourly_rate_iqd: 12500, is_active: true },
  { id: 'a7777777-7777-7777-7777-777777777777', title: 'Teaching Assistant / Lab Lead', hourly_rate: 6.907895, hourly_rate_iqd: 10500, is_active: true },
  { id: 'a4444444-4444-4444-4444-444444444444', title: 'Senior Clinical Lecturer', hourly_rate: 6.578947, hourly_rate_iqd: 10000, is_active: true },
];

const LOCAL_STORAGE_RATES_KEY = 'tius_academic_rates_cache_v2';

export async function getAcademicRates(): Promise<AcademicRate[]> {
  // If in browser, prefer our server-side API route which bypasses RLS and formats precision
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/admin/rates', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (json.success && Array.isArray(json.data) && json.data.length > 0) {
          localStorage.setItem(LOCAL_STORAGE_RATES_KEY, JSON.stringify(json.data));
          return json.data;
        }
      }
    } catch {
      // fallback to direct supabase
    }
  }

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('academic_rates')
      .select('*')
      .order('hourly_rate', { ascending: false });

    if (!error && data && data.length > 0) {
      const mapped = data.map((r: Record<string, unknown>) => ({
        id: String(r.id),
        title: String(r.title),
        hourly_rate: Number(r.hourly_rate),
        hourly_rate_iqd: r.hourly_rate_iqd !== undefined && r.hourly_rate_iqd !== null ? Number(r.hourly_rate_iqd) : null,
        is_active: r.is_active !== undefined && r.is_active !== null ? Boolean(r.is_active) : true,
        created_at: r.created_at ? String(r.created_at) : undefined,
        updated_at: r.updated_at ? String(r.updated_at) : undefined,
      }));
      if (typeof window !== 'undefined') {
        localStorage.setItem(LOCAL_STORAGE_RATES_KEY, JSON.stringify(mapped));
      }
      return mapped;
    }
  } catch (err) {
    console.warn('Supabase academic_rates query notice:', err);
  }

  // Fallback to localStorage or standard TIUS rates
  if (typeof window !== 'undefined') {
    try {
      const cached = localStorage.getItem(LOCAL_STORAGE_RATES_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((r: AcademicRate) => ({
            ...r,
            is_active: r.is_active !== undefined ? Boolean(r.is_active) : true,
          }));
        }
      }
    } catch {
      // ignore
    }
  }

  return DEFAULT_ACADEMIC_RATES;
}

export async function updateAcademicRate(
  id: string,
  newHourlyRate: number,
  isActive?: boolean,
  actor?: { id?: string | null; name?: string; role?: string; email?: string | null },
  hourlyRateIqd?: number
): Promise<{ success: boolean; error?: string; rate?: AcademicRate }> {
  // Route through server-side API to bypass RLS and guarantee exact precision + audit logging
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/admin/rates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id,
          hourly_rate: newHourlyRate,
          hourly_rate_iqd: hourlyRateIqd,
          is_active: isActive,
          actor,
        }),
      });

      const json = await res.json();
      if (res.ok && json.success && json.rate) {
        const updatedRate = json.rate as AcademicRate;
        try {
          const cached = JSON.parse(localStorage.getItem(LOCAL_STORAGE_RATES_KEY) || '[]');
          const idx = cached.findIndex((r: AcademicRate) => r.id === id);
          if (idx >= 0) cached[idx] = updatedRate;
          localStorage.setItem(LOCAL_STORAGE_RATES_KEY, JSON.stringify(cached));
        } catch { /* ignore */ }

        return { success: true, rate: updatedRate };
      } else {
        return { success: false, error: json.error || 'Failed to update academic rate' };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to call rates API';
      return { success: false, error: msg };
    }
  }

  // Direct Supabase fallback for non-browser / server scripts
  const now = new Date().toISOString();
  const updatePayload: Record<string, unknown> = {
    hourly_rate: newHourlyRate,
    updated_at: now,
  };
  if (typeof hourlyRateIqd === 'number') {
    updatePayload.hourly_rate_iqd = hourlyRateIqd;
  }
  if (typeof isActive === 'boolean') {
    updatePayload.is_active = isActive;
  }

  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('academic_rates')
      .update(updatePayload)
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      return { success: false, error: error.message };
    }

    if (data) {
      const updatedRate: AcademicRate = {
        id: String(data.id),
        title: String(data.title),
        hourly_rate: Number(data.hourly_rate),
        hourly_rate_iqd: data.hourly_rate_iqd !== null ? Number(data.hourly_rate_iqd) : null,
        is_active: Boolean(data.is_active),
        created_at: String(data.created_at),
        updated_at: String(data.updated_at),
      };
      return { success: true, rate: updatedRate };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to update rate';
    return { success: false, error: msg };
  }

  return { success: true };
}

export async function toggleAcademicRateStatus(
  id: string,
  isActive: boolean,
  actor?: { id?: string | null; name?: string; role?: string; email?: string | null }
): Promise<{ success: boolean; error?: string; rate?: AcademicRate }> {
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/admin/rates', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, is_active: isActive, actor }),
      });
      const json = await res.json();
      if (res.ok && json.success && json.rate) {
        return { success: true, rate: json.rate };
      }
      return { success: false, error: json.error || 'Failed to toggle status' };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to toggle rate status';
      return { success: false, error: msg };
    }
  }

  return updateAcademicRate(id, 0, isActive, actor);
}

export async function createAcademicRate(
  title: string,
  hourlyRate: number,
  isActive: boolean = true,
  actor?: { id?: string | null; name?: string; role?: string; email?: string | null },
  hourlyRateIqd?: number
): Promise<{ success: boolean; error?: string; rate?: AcademicRate }> {
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/admin/rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          hourly_rate: hourlyRate,
          hourly_rate_iqd: hourlyRateIqd,
          is_active: isActive,
          actor,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success && json.rate) {
        return { success: true, rate: json.rate };
      }
      return { success: false, error: json.error || 'Failed to create academic rate' };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create rate tier';
      return { success: false, error: msg };
    }
  }

  return { success: false, error: 'Cannot create rate offline' };
}

export async function deleteAcademicRate(
  id: string,
  actor?: { id?: string | null; name?: string; role?: string; email?: string | null }
): Promise<{ success: boolean; error?: string }> {
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch(`/api/admin/rates?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (res.ok && json.success) {
        return { success: true };
      }
      return { success: false, error: json.error || 'Failed to delete academic rate' };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete rate';
      return { success: false, error: msg };
    }
  }

  return { success: true };
}

export function getRateForTitle(title: string, rates: AcademicRate[]): number {
  if (!title) return 13.82;
  const match = rates.find(
    (r) => r.title.toLowerCase().trim() === title.toLowerCase().trim()
  );
  if (match) return match.hourly_rate;

  const t = title.toLowerCase();
  if (t.includes('professor') && !t.includes('assistant') && !t.includes('associate')) return 19.74;
  if (t.includes('assistant professor')) return 13.82;
  if (t.includes('lecturer') && !t.includes('assistant') && !t.includes('clinical')) return 14.47;
  if (t.includes('assistant lecturer')) return 9.87;
  if (t.includes('associate')) return 8.22;
  if (t.includes('teaching assistant') || t.includes('research assistant') || t.includes('demonstrator') || t.includes('lab lead')) return 6.91;
  if (t.includes('clinical')) return 6.58;

  return 13.82;
}

export interface CanonicalRateMember {
  academic_title?: string | null;
  role?: string | null;
  hourly_rate?: number | null;
}

export interface CanonicalRateTier {
  title: string;
  hourly_rate: number;
  hourly_rate_iqd?: number | null;
  is_active?: boolean;
}

export function getRateIqdForTitle(
  title: string,
  rates?: CanonicalRateTier[],
  exchangeRate?: number | null
): number {
  if (!title) return 20000;
  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  if (rates && rates.length > 0) {
    const normalized = title.toLowerCase().trim();
    const activeMatch = rates.find(
      (r) => r.is_active !== false && r.title && r.title.toLowerCase().trim() === normalized
    );
    const match =
      activeMatch ||
      rates.find((r) => r.title && r.title.toLowerCase().trim() === normalized);
    if (match) {
      if (match.hourly_rate_iqd != null && Number(match.hourly_rate_iqd) > 0) {
        return Math.round(Number(match.hourly_rate_iqd));
      }
      if (Number(match.hourly_rate) > 1000) {
        return Math.round(Number(match.hourly_rate));
      }
      if (Number(match.hourly_rate) > 0) {
        return Math.round(Number(match.hourly_rate) * iqdPerUsd);
      }
    }
  }

  const t = title.toLowerCase();
  if (t.includes('professor') && !t.includes('assistant') && !t.includes('associate')) return 30000;
  if (t.includes('assistant professor')) return 21000;
  if (t.includes('lecturer') && !t.includes('assistant') && !t.includes('clinical')) return 22000;
  if (t.includes('assistant lecturer')) return 15000;
  if (t.includes('associate')) return 12500;
  if (t.includes('teaching assistant') || t.includes('research assistant') || t.includes('demonstrator') || t.includes('lab lead')) return 10500;
  if (t.includes('clinical')) return 10000;

  return 20000;
}

/**
 * Canonical Hourly Rate Lookup in IQD (single source of truth across API, Workload, Finance, Reports, and Slips):
 * 1. Locked claim snapshot rate (`lockedRateIqd > 0`)
 * 2. Exact case-insensitive match in `academicRates` (preferring `is_active !== false`) by `member.academic_title`
 *    (`hourly_rate_iqd > 0` -> IQD, `hourly_rate > 1000` -> IQD, `hourly_rate > 0` -> `hourly_rate * iqdPerUsd`)
 * 3. `member.hourly_rate > 1000` -> IQD
 * 4. `member.hourly_rate > 0` -> `member.hourly_rate * iqdPerUsd`
 * 5. `getRateIqdForTitle(member.academic_title || member.role || 'Lecturer', academicRates, exchangeRate)`
 */
export function resolveCanonicalHourlyRateIqd(
  member?: CanonicalRateMember | null,
  academicRates: CanonicalRateTier[] = [],
  exchangeRate?: number | null,
  lockedRateIqd?: number | null
): number {
  if (lockedRateIqd != null && Number(lockedRateIqd) > 0) {
    return Math.round(Number(lockedRateIqd));
  }

  const iqdPerUsd = getIqdPerUsd(exchangeRate);
  const rawTitle = (member?.academic_title || '').trim();

  if (rawTitle && academicRates && academicRates.length > 0) {
    const normalizedTitle = rawTitle.toLowerCase();
    const activeMatch = academicRates.find(
      (r) => r.is_active !== false && r.title && r.title.toLowerCase().trim() === normalizedTitle
    );
    const match =
      activeMatch ||
      academicRates.find((r) => r.title && r.title.toLowerCase().trim() === normalizedTitle);

    if (match) {
      if (match.hourly_rate_iqd != null && Number(match.hourly_rate_iqd) > 0) {
        return Math.round(Number(match.hourly_rate_iqd));
      }
      if (Number(match.hourly_rate) > 1000) {
        return Math.round(Number(match.hourly_rate));
      }
      if (Number(match.hourly_rate) > 0) {
        return Math.round(Number(match.hourly_rate) * iqdPerUsd);
      }
    }
  }

  if (member?.hourly_rate != null && Number(member.hourly_rate) > 1000) {
    return Math.round(Number(member.hourly_rate));
  }

  if (member?.hourly_rate != null && Number(member.hourly_rate) > 0) {
    return Math.round(Number(member.hourly_rate) * iqdPerUsd);
  }

  return getRateIqdForTitle(rawTitle || member?.role || 'Lecturer', academicRates, exchangeRate);
}
