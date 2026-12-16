import { PayrollFacultyRow } from '@/types/payroll';
import { getIqdPerUsd, formatSplitCashPayout } from '@/lib/utils/currency';

export function printCashSlipsWindow(
  selectedRows: PayrollFacultyRow[],
  activeCycleLabel: string,
  batchReferenceId: string,
  currency: 'USD' | 'IQD' = 'USD',
  exchangeRate: number = 150000,
  roundingStep: number = 250
) {
  const printWindow = window.open('', '_blank', 'width=900,height=700');
  if (!printWindow) {
    alert('Please allow pop-ups to print cash disbursal receipts.');
    return;
  }

  const printDate = new Date().toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  const slipsHtml = selectedRows
    .map((row) => {
      const iqdPerUsd = getIqdPerUsd(exchangeRate);
      const split = formatSplitCashPayout(row.calculatedGross, currency, exchangeRate, roundingStep);
      const formattedRate = exchangeRate.toLocaleString('en-US');

      const rateIqd = Math.round(row.approvedRate > 0 && row.approvedRate <= 500 ? row.approvedRate * iqdPerUsd : row.approvedRate);
      const rateUsd = (row.approvedRate > 0 && row.approvedRate <= 500 ? row.approvedRate : (iqdPerUsd > 0 ? row.approvedRate / iqdPerUsd : 0)).toFixed(2);
      const rateStr =
        currency === 'IQD'
          ? `(IQD ${rateIqd.toLocaleString('en-US')}/hr)`
          : `($${rateUsd}/hr)`;

      const amountHtml =
        currency === 'USD'
          ? `
            <div class="amount-box">
              <div class="amount-row">
                <div style="display: flex; flex-direction: column;">
                  <span class="amount-label">TOTAL PAYMENT AMOUNT</span>
                  <span style="font-size: 9px; color: #92400e; font-weight: 600;">Disbursal: $100 USD bills + IQD remainder</span>
                </div>
                <div class="amount-values">
                  <span class="amount-usd">${split.exactUSDFormatted} USD</span>
                  ${(split.isSplit || split.isOnlyIQD) ? `<span class="amount-iqd">(${split.formattedDisplay})</span>` : ''}
                </div>
              </div>
              <div class="rate-note">* Rate: ${formattedRate} IQD / $100</div>
            </div>
          `
          : `
            <div class="amount-box">
              <div class="amount-row">
                <span class="amount-label">TOTAL PAYMENT AMOUNT</span>
                <div class="amount-values">
                  <span class="amount-iqd-only">${split.formattedDisplay}</span>
                </div>
              </div>
            </div>
          `;

      return `
      <div class="postcard envelope-print-container">
        <div class="card-inner">
          <div class="header">
            <div class="header-left">
              <img
                src="https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w"
                alt="TIU Logo"
                class="tiu-logo"
              />
              <div class="header-titles">
                <div class="university-title">Tishk International University - Sulaimani</div>
                <h1 class="main-title">TIUS Extra Hours Payment</h1>
                <div class="sub-title">Official Cash Disbursal Record</div>
              </div>
            </div>
            <div class="header-badge">Envelope Cash Disbursal Slip</div>
          </div>

          <div class="body">
            <!-- 1. Top Prominent Name Box (Orange Box) -->
            <div class="recipient-box">
              <div class="recipient-name">${row.name}</div>
              <div class="recipient-dept">${row.departmentName || 'Computer Engineering'}</div>
            </div>

            <!-- 2. Total Payment Amount Box (Blue Box - placed directly underneath Name box) -->
            ${amountHtml}

            <!-- 3. Shifted Metadata Detail Rows (Moved down below payment amount) -->
            <div class="meta-strip">
              <div class="meta-item">
                <span class="meta-label">Contract Type &amp; Rate:</span>
                <span class="meta-value">${row.contractType} ${rateStr}</span>
              </div>
              <div class="meta-item">
                <span class="meta-label">Total Extra Hours:</span>
                <span class="meta-value font-bold">${row.billedHours.toFixed(1)} hrs</span>
              </div>
              <div class="meta-item">
                <span class="meta-label">Date of Print:</span>
                <span class="meta-value">${printDate}</span>
              </div>
            </div>
            <div class="meta-strip meta-strip-sub">
              <div class="meta-item">
                <span class="meta-label">Submitted By (HoD):</span>
                <span class="meta-value">${row.submittedByName || 'Head of Department'}</span>
              </div>
              <div class="meta-item">
                <span class="meta-label">Endorsed By (Dean):</span>
                <span class="meta-value font-semibold" style="color: #6b21a8;">${row.endorsedByDeanName || 'Faculty Dean'}</span>
              </div>
              <div class="meta-item">
                <span class="meta-label">Approved By:</span>
                <span class="meta-value font-bold" style="color: #047857;">${row.approvedByName || 'Academic Coordinator'}</span>
              </div>
            </div>
            ${
              row.hasPriorCycleEntries
                ? `<div style="border-top: 1px solid #e2e8f0; padding-top: 6px; margin-top: 6px; font-size: 9.5px; color: #475569; letter-spacing: -0.01em;">Note: Includes prior-cycle approved hours.</div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;
    })
    .join('');

  printWindow.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>TIUS Cash Disbursal Envelopes - ${batchReferenceId}</title>
        <style>
          * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          }
          body {
            background-color: #f1f5f9;
            padding: 20px;
          }
          .postcard {
            width: 22cm;
            height: 11cm;
            margin: 0 auto 20px auto;
            background: white;
            border: 2px dashed #94a3b8;
            border-radius: 12px;
            padding: 14px 20px;
            box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
            page-break-after: always;
            break-after: page;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            overflow: hidden;
            box-sizing: border-box;
          }
          .card-inner {
            height: 100%;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
          }
          .header {
            border-bottom: 1.5px solid #cbd5e1;
            padding-bottom: 8px;
            display: flex;
            align-items: center;
            justify-content: space-between;
          }
          .header-left {
            display: flex;
            align-items: center;
            gap: 12px;
          }
          .header-badge {
            font-size: 10px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: #475569;
            background: #f1f5f9;
            padding: 4px 10px;
            border-radius: 9999px;
            border: 1px solid #e2e8f0;
          }
          .recipient-box {
            border: 2px solid #cbd5e1;
            border-radius: 12px;
            padding: 10px 14px;
            background-color: #f8fafc;
            text-align: center;
            margin-top: 4px;
            margin-bottom: 2px;
          }
          .recipient-name {
            font-size: 22px;
            font-weight: 800;
            color: #0f172a;
            letter-spacing: -0.3px;
            line-height: 1.15;
          }
          .recipient-dept {
            font-size: 13px;
            font-weight: 600;
            color: #475569;
            margin-top: 3px;
          }
          .tiu-logo {
            width: 40px;
            height: 40px;
            object-fit: contain;
          }
          .university-title {
            font-size: 9.5px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: #78350f;
          }
          .main-title {
            font-size: 17px;
            font-weight: 800;
            color: #540225;
            margin-top: 1px;
          }
          .sub-title {
            font-size: 10.5px;
            color: #64748b;
            font-weight: 600;
          }
          .body {
            padding: 2px 0;
            margin-top: 6px;
            display: flex;
            flex-direction: column;
            gap: 6px;
            flex: 1;
            justify-content: center;
          }
          .meta-strip {
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 11px;
            background: #f8fafc;
            padding: 6px 14px;
            border-radius: 8px;
            border: 1px solid #e2e8f0;
          }
          .meta-strip-sub {
            padding: 5px 14px;
            font-size: 10.5px;
          }
          .meta-item {
            display: flex;
            align-items: center;
            gap: 6px;
          }
          .meta-label {
            color: #64748b;
            font-weight: 600;
          }
          .meta-value {
            color: #0f172a;
            font-weight: 700;
          }
          .font-bold {
            font-weight: 700;
          }
          .amount-box {
            background-color: #fef3c7;
            border: 2px solid #fde68a;
            border-radius: 10px;
            padding: 8px 16px;
          }
          .amount-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
          }
          .amount-label {
            font-size: 11px;
            font-weight: 800;
            color: #78350f;
            letter-spacing: 0.5px;
            text-transform: uppercase;
          }
          .amount-values {
            display: flex;
            align-items: baseline;
            gap: 8px;
          }
          .amount-usd {
            font-size: 20px;
            font-weight: 900;
            color: #700c2f;
          }
          .amount-iqd {
            font-size: 13px;
            font-weight: 700;
            color: #78350f;
          }
          .amount-iqd-only {
            font-size: 22px;
            font-weight: 900;
            color: #700c2f;
          }
          .rate-note {
            font-size: 9.5px;
            color: #78350f;
            font-weight: 600;
            text-align: right;
            margin-top: 2px;
          }
          @media print {
            @page {
              size: 22cm 11cm landscape;
              margin: 0;
            }
            body {
              margin: 0 !important;
              padding: 0 !important;
            }
            html {
              background: none !important;
              padding: 0 !important;
              margin: 0 !important;
              width: 22cm !important;
              height: 11cm !important;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            /* Prevent the slip from breaking across pages */
            .envelope-print-container,
            .postcard {
              width: 22cm !important;
              height: 11cm !important;
              max-width: 22cm !important;
              max-height: 11cm !important;
              margin: 0 !important;
              padding: 0.5cm !important;
              box-shadow: none !important;
              border: 1.5px solid #000 !important;
              border-radius: 0 !important;
              page-break-after: always !important;
              page-break-inside: avoid !important;
              break-after: page !important;
              break-inside: avoid !important;
              overflow: hidden !important;
              box-sizing: border-box !important;
            }
          }
        </style>
      </head>
      <body>
        ${slipsHtml}
        <script>
          window.onload = function() {
            setTimeout(function() {
              window.print();
            }, 300);
          };
        </script>
      </body>
    </html>
  `);
  printWindow.document.close();
}
