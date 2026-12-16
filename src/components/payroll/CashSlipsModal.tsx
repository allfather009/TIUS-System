'use client';

import React from 'react';
import { X, Printer, CheckCircle2, Banknote, Calendar, Clock, User, Building, FileText } from 'lucide-react';
import { PayrollFacultyRow } from '@/types/payroll';
import { getIqdPerUsd, formatCurrencyAmount, formatSplitCashPayout } from '@/lib/utils/currency';

interface CashSlipsModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedRows: PayrollFacultyRow[];
  activeCycleLabel: string;
  batchReferenceId: string;
  onPrintWindow: () => void;
  currency?: 'USD' | 'IQD';
  exchangeRate?: number;
  roundingStep?: number;
}

export function CashSlipsModal({
  isOpen,
  onClose,
  selectedRows,
  onPrintWindow,
  currency = 'USD',
  exchangeRate = 150000,
  roundingStep = 250,
}: CashSlipsModalProps) {
  if (!isOpen) return null;

  const totalAmount = selectedRows.reduce((acc, r) => acc + r.calculatedGross, 0);
  const totalHours = selectedRows.reduce((acc, r) => acc + r.billedHours, 0);
  const totalSplit = formatSplitCashPayout(totalAmount, currency, exchangeRate, roundingStep);

  const fmtTotalRate = (amount: number) => {
    return formatCurrencyAmount(amount, currency, exchangeRate, { showCurrencySuffix: true });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200 print:static print:inset-auto print:p-0 print:m-0 print:bg-transparent print:backdrop-blur-none print:transform-none print:filter-none">
      {/* Absolute Print Isolation (The Nuclear Option) */}
      <style>{`
        @media print {
          @page {
            size: 22cm 11cm landscape; /* Standard DL Envelope Landscape */
            margin: 0;
          }
          /* Hide absolutely everything in the app */
          body * {
            visibility: hidden !important;
          }
          /* Make ONLY the envelope and its contents visible */
          .envelope-print-container, .envelope-print-container * {
            visibility: visible !important;
          }
          /* Rip the container out of the layout and pin it to 0,0 */
          .envelope-print-container {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            margin: 0 !important;
            padding: 0.5cm !important; /* Add a tiny safe-print margin inside the box */
            width: 22cm !important;
            height: 11cm !important;
            transform: none !important;
            box-sizing: border-box !important;
          }
        }
      `}</style>
      <div className="bg-white rounded-3xl shadow-2xl max-w-[25cm] w-full max-h-[88vh] flex flex-col my-auto border border-slate-200 overflow-hidden text-left print:static print:max-w-none print:max-h-none print:border-none print:shadow-none print:overflow-visible print:bg-transparent print:transform-none">
        {/* Modal Header */}
        <div className="shrink-0 p-4 px-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#540225] text-white flex items-center justify-center shadow-md">
              <Banknote className="w-6 h-6 text-white" />
            </div>
            <div>
              <h2 className="font-headline font-bold text-lg text-[#0b1c30]">
                Cash Disbursal Envelope Slips
              </h2>
              <p className="text-xs text-slate-500">
                {selectedRows.length} Faculty Selected • {totalHours.toFixed(1)} hrs • Total:{' '}
                <strong className="text-[#540225] font-bold">
                  {currency === 'USD' ? `${totalSplit.exactUSDFormatted} USD` : totalSplit.formattedDisplay}
                </strong>
                {currency === 'USD' && (totalSplit.isSplit || totalSplit.isOnlyIQD) && (
                  <span className="text-slate-500 font-medium ml-1">
                    ({totalSplit.formattedDisplay})
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onPrintWindow}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#540225] hover:bg-[#721c3b] text-white text-xs font-bold transition-all shadow-md hover:shadow-lg cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Print All Slips (DL Envelope 11cm × 22cm)</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2.5 rounded-xl border border-slate-200 text-slate-400 hover:text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body: Scrollable Envelope Previews */}
        <div className="p-6 px-8 overflow-y-auto space-y-6 flex-1 bg-slate-100/60 print:p-0 print:m-0 print:overflow-visible print:bg-transparent print:static">
          <div className="text-xs font-medium text-slate-500 flex items-center justify-between">
            <span>Envelope Receipt Format (11cm × 22cm Standard DL Physical Disbursal Vouchers)</span>
            <span className="font-mono text-[11px] bg-white px-2.5 py-1 rounded-lg border border-slate-200 font-semibold text-slate-600">
              {selectedRows.length} {selectedRows.length === 1 ? 'Envelope Slip' : 'Envelope Slips'}
            </span>
          </div>

          <div className="flex flex-col items-center gap-6">
            {selectedRows.map((row) => {
              const iqdPerUsd = getIqdPerUsd(exchangeRate);
              const split = formatSplitCashPayout(row.calculatedGross, currency, exchangeRate, roundingStep);
              const formattedRate = exchangeRate.toLocaleString('en-US');

              const rateIqd = Math.round(row.approvedRate);
              const rateUsd = (iqdPerUsd > 0 ? row.approvedRate / iqdPerUsd : 0).toFixed(2);
              const rateStr =
                currency === 'IQD'
                  ? `(IQD ${rateIqd.toLocaleString('en-US')}/hr)`
                  : `($${rateUsd}/hr)`;

              const printDate = new Date().toLocaleDateString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
              });

              return (
                <div
                  key={row.id}
                  className="envelope-print-container w-[22cm] h-[11cm] max-w-full bg-white rounded-2xl border-2 border-dashed border-slate-300 p-4 sm:p-5 shadow-xs flex flex-col justify-between relative overflow-hidden text-[#0b1c30] select-none shrink-0"
                  style={{ width: '22cm', height: '11cm' }}
                >
                  {/* Header of Envelope Slip with TIU Logo */}
                  <div className="border-b border-slate-200 pb-2 flex justify-between items-center">
                    {/* Left Side: Logo and Official University Titles */}
                    <div className="flex items-center gap-3">
                      <img
                        src="https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w"
                        alt="TIU Logo"
                        className="w-10 h-10 object-contain"
                      />
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">
                          Tishk International University - Sulaimani
                        </div>
                        <h3 className="font-headline font-extrabold text-sm sm:text-base text-[#540225] tracking-tight">
                          TIUS Extra Hours Payment
                        </h3>
                        <div className="text-[10px] sm:text-[11px] text-slate-500 font-medium">
                          Official Cash Disbursal Record
                        </div>
                      </div>
                    </div>

                    {/* Right Side: Slip Tag */}
                    <div className="text-right">
                      <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold uppercase tracking-wider border border-slate-200">
                        Envelope Cash Disbursal Slip
                      </span>
                    </div>
                  </div>

                  {/* Body: 1. Prominent Name Box -> 2. Payment Amount Box -> 3. Metadata Rows shifted down */}
                  <div className="my-auto flex flex-col gap-2.5">
                    {/* 1. Top Prominent Name Box (Orange Box) */}
                    <div className="border-2 border-slate-300 rounded-xl p-3 sm:p-3.5 bg-slate-50/60 text-center flex flex-col items-center justify-center shadow-2xs">
                      <div className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight leading-tight">
                        {row.name}
                      </div>
                      <div className="text-xs sm:text-sm font-medium text-slate-600 leading-snug mt-0.5">
                        {row.departmentName || 'Computer Engineering'}
                      </div>
                    </div>

                    {/* 2. Total Payment Amount Box (Blue Box - placed directly underneath Name box) */}
                    {currency === 'USD' ? (
                      <div className="p-2.5 sm:p-3 px-4 rounded-xl bg-amber-50/90 border-2 border-amber-200/90 flex items-center justify-between shadow-2xs">
                        <div className="flex flex-col text-left">
                          <span className="text-xs sm:text-sm font-extrabold text-amber-950 uppercase tracking-wider">
                            TOTAL PAYMENT AMOUNT
                          </span>
                          <span className="text-[10px] text-amber-800/80 font-medium">
                            Disbursal: $100 USD bills + IQD remainder
                          </span>
                        </div>
                        <div className="flex items-baseline gap-2.5">
                          <span className="font-headline font-extrabold text-xl sm:text-2xl text-[#700c2f]">
                            {split.exactUSDFormatted} USD
                          </span>
                          {(split.isSplit || split.isOnlyIQD) && (
                            <span className="text-xs sm:text-sm font-bold text-amber-900/80">
                              ({split.formattedDisplay})
                            </span>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="p-2.5 sm:p-3 px-4 rounded-xl bg-amber-50/90 border-2 border-amber-200/90 flex items-center justify-between shadow-2xs">
                        <span className="text-xs sm:text-sm font-extrabold text-amber-950 uppercase tracking-wider">
                          TOTAL PAYMENT AMOUNT
                        </span>
                        <span className="font-headline font-extrabold text-xl sm:text-2xl text-[#700c2f]">
                          {split.formattedDisplay}
                        </span>
                      </div>
                    )}

                    {/* 3. Shifted Metadata Detail Rows (Moved down below the payment amount) */}
                    <div className="space-y-1.5 text-xs">
                      {/* Row 1: Contract Type & Rate | Total Extra Hours | Date of Print */}
                      <div className="flex items-center justify-between text-xs bg-slate-50/80 p-2 px-3.5 rounded-xl border border-slate-200/80">
                        <div className="flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-slate-500 font-medium">Contract Type &amp; Rate:</span>
                          <span className="font-bold text-slate-800">{row.contractType} {rateStr}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-slate-500 font-medium">Total Extra Hours:</span>
                          <span className="font-extrabold text-slate-900">{row.billedHours.toFixed(1)} hrs</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-slate-500 font-medium">Date of Print:</span>
                          <span className="text-slate-700 font-semibold">{printDate}</span>
                        </div>
                      </div>

                      {/* Row 2: Submitted By (HoD) | Endorsed By (Dean) | Approved By: Academic Coordinator */}
                      <div className="flex items-center justify-between text-[11px] bg-slate-50/80 p-1.5 px-3.5 rounded-lg border border-slate-200/80">
                        <div>
                          <span className="text-slate-500 font-medium">Submitted By (HoD): </span>
                          <span className="font-semibold text-slate-800">{row.submittedByName || 'Head of Department'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 font-medium">Endorsed By (Dean): </span>
                          <span className="font-semibold text-purple-800">{row.endorsedByDeanName || 'Faculty Dean'}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 font-medium">Approved By: </span>
                          <span className="font-bold text-emerald-700">{row.approvedByName || 'Academic Coordinator'}</span>
                        </div>
                      </div>

                      {row.hasPriorCycleEntries && (
                        <div className="border-t border-slate-200 pt-2 mt-2 text-[10px] text-slate-600 tracking-tight">
                          Note: Includes prior-cycle approved hours.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="shrink-0 p-3 px-6 border-t border-slate-100 flex items-center justify-between bg-white text-xs text-slate-500">
          <div className="flex items-center gap-1.5 text-emerald-700 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Exact DL envelope dimensions: 11cm × 22cm • Native printer support</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold transition-colors cursor-pointer"
          >
            Close Preview
          </button>
        </div>
      </div>
    </div>
  );
}
