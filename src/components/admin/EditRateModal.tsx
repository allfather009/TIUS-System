'use client';

import React, { useState, useEffect } from 'react';
import { AcademicRate } from '@/types/database';
import { getIqdPerUsd } from '@/lib/utils/currency';
import { X, Check, DollarSign, AlertCircle } from 'lucide-react';

export interface EditRateSavePayload {
  id: string;
  oldTitle: string;
  title: string;
  hourlyRate: number;
  hourlyRateIqd: number;
  isActive: boolean;
}

interface EditRateModalProps {
  rate: AcademicRate | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (payload: EditRateSavePayload) => Promise<void>;
  baseCurrency?: 'USD' | 'IQD';
  exchangeRate?: number;
}

export function EditRateModal({
  rate,
  isOpen,
  onClose,
  onSave,
  baseCurrency = 'USD',
  exchangeRate = 150000,
}: EditRateModalProps) {
  const [title, setTitle] = useState<string>('');
  const [hourlyRate, setHourlyRate] = useState<string>('');
  const [isActive, setIsActive] = useState<boolean>(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const multiplier = getIqdPerUsd(exchangeRate);
  const isIQD = baseCurrency === 'IQD';

  useEffect(() => {
    if (rate) {
      setTitle(rate.title || '');
      setIsActive(rate.is_active !== false);
      if (isIQD) {
        const iqdVal = rate.hourly_rate_iqd !== undefined && rate.hourly_rate_iqd !== null
          ? Math.round(Number(rate.hourly_rate_iqd))
          : Math.round(rate.hourly_rate * multiplier);
        setHourlyRate(String(iqdVal));
      } else {
        setHourlyRate(rate.hourly_rate.toFixed(2));
      }
      setError(null);
    }
  }, [rate, isOpen, isIQD, multiplier]);

  if (!isOpen || !rate) return null;

  const currentIqd = rate.hourly_rate_iqd !== undefined && rate.hourly_rate_iqd !== null
    ? Math.round(Number(rate.hourly_rate_iqd))
    : Math.round(rate.hourly_rate * multiplier);

  const currentDisplay = isIQD
    ? `${currentIqd.toLocaleString('en-US')} IQD`
    : `$${rate.hourly_rate.toFixed(2)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError('Academic title cannot be empty.');
      return;
    }

    const num = parseFloat(hourlyRate);
    if (isNaN(num) || num <= 0) {
      setError(`Please provide a valid positive hourly rate (e.g. ${isIQD ? '75,000' : '45.00'}).`);
      return;
    }
    const maxVal = isIQD ? 500 * multiplier : 500;
    if (num > maxVal) {
      setError(`Hourly rate cannot exceed ${isIQD ? `${maxVal.toLocaleString('en-US')} IQD/hr` : '$500.00/hr'}.`);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const iqdRate = isIQD ? Math.round(num) : Math.round(num * multiplier);
      const usdRate = isIQD ? num / multiplier : num;
      await onSave({
        id: rate.id,
        oldTitle: rate.title,
        title: trimmedTitle,
        hourlyRate: usdRate,
        hourlyRateIqd: iqdRate,
        isActive,
      });
      onClose();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to update academic rate';
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-md max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="space-y-0.5">
            <h2 className="font-headline text-base sm:text-lg font-bold text-[#0b1c30] leading-tight">
              Edit Academic Rate
            </h2>
            <p className="text-[11px] text-slate-500 leading-tight">
              Update institutional compensation tier for <strong className="text-slate-800 font-semibold">{rate.title}</strong>
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Container with Scrollable Body & Pinned Footer */}
        <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* 2. Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-5 py-3.5 space-y-3.5">
          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          {/* Editable Academic Title Input */}
          <div className="space-y-1">
            <label htmlFor="edit-academic-title" className="text-xs font-bold text-slate-700">
              Academic Title *
            </label>
            <input
              id="edit-academic-title"
              type="text"
              required
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              placeholder="e.g. Associate Professor"
              className="w-full h-10 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white transition-all"
            />
            {title.trim() && title.trim() !== rate.title && (
              <p className="text-[11px] text-slate-500 leading-snug">
                Renaming will automatically update all faculty profiles assigned to{' '}
                <strong className="text-slate-700">{rate.title}</strong>.
              </p>
            )}
          </div>

          {/* Hourly Rate Input */}
          <div className="space-y-1">
            <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
              <span>Hourly Rate ({isIQD ? 'IQD' : '$ USD'} / hr) *</span>
              <span className="text-[11px] text-slate-400">Current: {currentDisplay}</span>
            </label>
            <div className="relative">
              {isIQD ? (
                <span className="text-xs font-bold text-slate-500 absolute left-3.5 top-3.5 pointer-events-none">
                  IQD
                </span>
              ) : (
                <DollarSign className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
              )}
              <input
                type="number"
                step={isIQD ? '500' : '0.5'}
                min={isIQD ? '1000' : '5'}
                max={isIQD ? 500 * multiplier : 500}
                required
                value={hourlyRate}
                onChange={(e) => setHourlyRate(e.target.value)}
                placeholder={isIQD ? '75000' : '45.00'}
                className={`w-full h-11 ${isIQD ? 'pl-13' : 'pl-9'} pr-4 rounded-xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 focus:bg-white font-mono`}
              />
            </div>
          </div>

          {/* Policy Status Toggle */}
          <div className="space-y-1.5 pt-1">
            <label className="text-xs font-bold text-slate-700">Policy Status</label>
            <div className="flex items-center justify-between p-3 rounded-2xl border border-slate-200 bg-slate-50/80">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className={`inline-block w-2 h-2 rounded-full ${isActive ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                  <span className="text-xs font-bold text-slate-800">
                    {isActive ? 'Active Policy' : 'Deactivated Policy'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  {isActive
                    ? 'Available to assign when adding or editing teachers.'
                    : 'Hidden from teacher selection forms; preserved for existing payroll history.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsActive(!isActive)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus:outline-none ${
                  isActive ? 'bg-emerald-600' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                    isActive ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          </div>

          {/* 3. Pinned Bottom Footer */}
          <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-white transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold shadow-sm hover:shadow transition-all cursor-pointer disabled:opacity-70 flex items-center gap-2"
            >
              {saving ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  <span>Updating...</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>Update Rate Tier</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
