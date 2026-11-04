'use client';

import React, { useState, useEffect } from 'react';
import { X, Coins, Lock } from 'lucide-react';

interface CurrencySettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  exchangeRate: number;
  onSave: (exchangeRate: number) => void;
  financeCanEditExchange?: boolean;
}

export function CurrencySettingsModal({
  isOpen,
  onClose,
  exchangeRate: initialExchangeRate,
  onSave,
  financeCanEditExchange = true,
}: CurrencySettingsModalProps) {
  const [exchangeRate, setExchangeRate] = useState<number>(initialExchangeRate);

  useEffect(() => {
    if (isOpen) {
      setExchangeRate(initialExchangeRate);
    }
  }, [isOpen, initialExchangeRate]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="w-full max-w-md max-h-[88vh] flex flex-col bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden my-auto text-left animate-in zoom-in-95 duration-200">
        {/* 1. Pinned Top Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shadow-xs shrink-0 border border-emerald-100">
              <Coins className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-headline font-bold text-base text-[#0b1c30] leading-tight">Currency Settings</h2>
              <p className="text-[11px] text-slate-500 font-medium leading-tight">Manage IQD exchange rate</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2. Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 bg-white">
          {financeCanEditExchange ? (
            /* ── Editable State ── */
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">Exchange Rate</label>
              <div className="relative">
                <input
                  type="number"
                  value={exchangeRate}
                  onChange={(e) => setExchangeRate(Number(e.target.value))}
                  className="w-full h-10 pl-3.5 pr-16 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#721c3b]/30 transition-all font-mono"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-slate-400">
                  IQD / $100
                </span>
              </div>
              <p className="text-[11px] text-slate-500">Set the conversion rate used to display Dinar values globally.</p>
            </div>
          ) : (
            /* ── Locked State ── */
            <div className="flex flex-col items-center justify-center py-4 space-y-3">
              <div className="w-12 h-12 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center border border-amber-200">
                <Lock className="w-6 h-6" />
              </div>
              <div className="text-center space-y-1 max-w-xs">
                <p className="text-xs font-bold text-slate-800">Exchange Rate Locked</p>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Exchange rate configuration is currently managed by Central Administration. Contact a Super Admin to modify this setting.
                </p>
              </div>
              <div className="px-4 py-2 rounded-xl bg-slate-50 border border-slate-200 text-center">
                <span className="text-[10px] text-slate-400 uppercase tracking-wider font-bold">Current Rate</span>
                <p className="text-base font-headline font-bold text-slate-700 mt-0.5">
                  {(initialExchangeRate / 100).toLocaleString()} IQD / $1
                </p>
              </div>
            </div>
          )}
        </div>

        {/* 3. Pinned Bottom Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-slate-100 bg-slate-50/80 flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200/50 rounded-xl transition-colors cursor-pointer"
          >
            {financeCanEditExchange ? 'Cancel' : 'Close'}
          </button>
          {financeCanEditExchange && (
            <button
              type="button"
              onClick={() => {
                onSave(exchangeRate);
                onClose();
              }}
              className="px-5 py-2 text-xs font-bold text-white bg-[#540225] hover:bg-[#721c3b] rounded-xl shadow-xs transition-all flex items-center gap-2 cursor-pointer"
            >
              Save Settings
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
