import { getIqdPerUsd } from '@/lib/utils/currency';

export interface TeacherMonthlySlipPrintData {
  teacherName: string;
  staffId: string;
  department: string;
  academicTitle: string;
  contractType: string;
  hourlyRateFormatted: string;
  slipNumber: string;
  activeCycleName: string;
  printDate: string;
  items: Array<{
    courseCode: string;
    deliverable: string;
    date: string;
    sessionType: string;
    hours: number;
    hourlyRateFormatted: string;
    subtotalFormatted: string;
    priorCycleLabel?: string;
  }>;
  totalApprovedHours: number;
  totalGrossFormatted: string;
  currency: 'USD' | 'IQD';
  exchangeRate: number;
  splitCash: {
    exactUSDFormatted: string;
    formattedDisplay: string;
    isSplit: boolean;
    isOnlyIQD: boolean;
    isOnlyUSD: boolean;
  };
  hodName?: string;
  deanName?: string;
  coordinatorName?: string;
}

export function printTeacherMonthlySlipWindow(slip: TeacherMonthlySlipPrintData) {
  const printWindow = window.open('', '_blank', 'width=920,height=980');
  if (!printWindow) {
    alert('Please allow pop-ups to print the monthly remuneration statement.');
    return;
  }

  const iqdPerUsd = getIqdPerUsd(slip.exchangeRate);
  const formattedRate = slip.exchangeRate.toLocaleString('en-US');

  const rowsHtml = slip.items.length > 0
    ? slip.items
        .map(
          (item) => `
          <tr>
            <td style="padding: 7px 10px; border-bottom: 1px solid #e2e8f0;">
              <div style="font-weight: 700; color: #0f172a; font-size: 11.5px;">${item.courseCode}</div>
              <div style="font-size: 10px; color: #64748b; margin-top: 2px;">${item.deliverable}</div>
            </td>
            <td style="padding: 7px 10px; border-bottom: 1px solid #e2e8f0;">
              <div style="color: #334155; font-size: 11px; font-weight: 500;">${item.date}</div>
              <div style="font-size: 9.5px; color: #94a3b8; margin-top: 1px;">${item.sessionType}</div>
              ${
                item.priorCycleLabel
                  ? `<div style="margin-top: 3px;"><span style="display:inline-block;padding:1px 6px;border-radius:4px;background:#f1f5f9;color:#475569;border:1px solid #e2e8f0;font-size:8.5px;font-weight:600;">${item.priorCycleLabel}</span></div>`
                  : ''
              }
            </td>
            <td style="padding: 7px 10px; border-bottom: 1px solid #e2e8f0; text-align: center; font-weight: 700; color: #721c3b; font-size: 11.5px;">
              ${item.hours.toFixed(1)} hrs
            </td>
            <td style="padding: 7px 10px; border-bottom: 1px solid #e2e8f0; text-align: right; color: #475569; font-size: 11px;">
              ${item.hourlyRateFormatted}
            </td>
            <td style="padding: 7px 10px; border-bottom: 1px solid #e2e8f0; text-align: right; font-weight: 700; color: #0f172a; font-size: 11.5px;">
              ${item.subtotalFormatted}
            </td>
          </tr>
        `
        )
        .join('')
    : `
      <tr>
        <td colspan="5" style="padding: 16px; text-align: center; color: #64748b; font-style: italic; font-size: 11px;">
          No approved deliverables found for the current billing cycle.
        </td>
      </tr>
    `;

  const cashPolicyDescription =
    slip.currency === 'USD'
      ? `Disbursed via University Finance Office at the official university exchange rate of ${formattedRate} IQD per $100 USD (${iqdPerUsd.toLocaleString('en-US')} IQD / $1 USD). Amounts in multiples of $100 are paid in USD banknotes, and any sub-$100 balance is paid in Iraqi Dinar (IQD).`
      : 'Disbursed via University Finance Office denominated strictly in Iraqi Dinar (IQD).';

  const totalPrimary =
    slip.currency === 'USD' ? `${slip.splitCash.exactUSDFormatted} USD` : slip.splitCash.formattedDisplay;
  const totalSecondary =
    slip.currency === 'USD' && (slip.splitCash.isSplit || slip.splitCash.isOnlyIQD)
      ? `(${slip.splitCash.formattedDisplay})`
      : '';

  printWindow.document.write(`
    <!DOCTYPE html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <title>&nbsp;</title>
        <style>
          * {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
          }
          body {
            background-color: #ffffff;
            color: #0f172a;
            font-size: 11px;
            line-height: 1.4;
            padding: 14mm 16mm;
            margin: 0;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .page-container {
            width: 100%;
            max-width: 194mm;
            margin: 0 auto;
            padding: 0;
            box-sizing: border-box;
            display: flex;
            flex-direction: column;
            gap: 14px;
          }
          .header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            border-bottom: 2.5px solid #540225;
            padding-bottom: 10px;
          }
          .header-left {
            display: flex;
            align-items: center;
            gap: 12px;
          }
          .tiu-logo {
            width: 48px;
            height: 48px;
            object-fit: contain;
          }
          .univ-title {
            font-size: 15px;
            font-weight: 800;
            color: #540225;
            letter-spacing: -0.2px;
            text-transform: uppercase;
          }
          .univ-subtitle {
            font-size: 11px;
            color: #475569;
            font-weight: 600;
            margin-top: 1px;
          }
          .univ-subsub {
            font-size: 9.5px;
            color: #94a3b8;
            font-weight: 500;
            margin-top: 1px;
          }
          .header-right {
            text-align: right;
            display: flex;
            flex-direction: column;
            align-items: flex-end;
            gap: 2px;
          }
          .slip-ref {
            font-family: "Courier New", Courier, monospace;
            font-size: 11px;
            font-weight: 700;
            color: #334155;
          }
          .cycle-label {
            font-size: 10px;
            color: #78350f;
            font-weight: 600;
          }

          /* 4-Column Metadata Card */
          .meta-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 8px;
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 8px;
            padding: 9px 12px;
          }
          .meta-item {
            display: flex;
            flex-direction: column;
          }
          .meta-label {
            font-size: 8.5px;
            text-transform: uppercase;
            font-weight: 800;
            color: #94a3b8;
            letter-spacing: 0.4px;
          }
          .meta-val {
            font-size: 11.5px;
            font-weight: 700;
            color: #0f172a;
            margin-top: 2px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
          }
          .meta-val-sub {
            font-size: 10.5px;
            font-weight: 600;
            color: #475569;
            margin-top: 2px;
          }

          /* Table */
          .section-title {
            font-size: 10px;
            font-weight: 800;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: #475569;
            margin-bottom: 5px;
          }
          .table-container {
            border: 1px solid #cbd5e1;
            border-radius: 8px;
            overflow: hidden;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 10.5px;
          }
          thead th {
            background: #f1f5f9;
            color: #475569;
            font-weight: 800;
            text-transform: uppercase;
            font-size: 9px;
            letter-spacing: 0.4px;
            padding: 8px 10px;
            border-bottom: 1.5px solid #cbd5e1;
          }
          tfoot td {
            background: #f8fafc;
            border-top: 2px solid #cbd5e1;
            padding: 8px 10px;
            font-weight: 700;
          }

          /* Rewritten Treasury Cash Disbursal Policy Box */
          .cash-box {
            background: #fffbeb;
            border: 1.5px solid #fde68a;
            border-radius: 8px;
            padding: 10px 14px;
          }
          .cash-title {
            font-size: 10px;
            font-weight: 800;
            color: #78350f;
            text-transform: uppercase;
            letter-spacing: 0.5px;
          }
          .cash-desc {
            font-size: 10px;
            color: #92400e;
            margin-top: 3px;
            line-height: 1.5;
            font-weight: 500;
          }

          /* Footer Notice */
          .doc-footer {
            text-align: center;
            font-size: 8.5px;
            color: #94a3b8;
            border-top: 1px dashed #cbd5e1;
            padding-top: 8px;
            margin-top: 6px;
          }

          @media print {
            @page {
              size: A4 portrait;
              margin: 0;
            }
            body {
              background: none !important;
              padding: 14mm 16mm !important;
              margin: 0 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .page-container {
              padding: 0 !important;
              max-width: 100% !important;
              page-break-after: avoid !important;
              break-after: avoid !important;
            }
          }
        </style>
      </head>
      <body>
        <div class="page-container">
          <!-- 1. Institutional Header -->
          <div class="header">
            <div class="header-left">
              <img
                src="/tiu-logo.png"
                onerror="this.src='https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w'"
                alt="TIU Logo"
                class="tiu-logo"
              />
              <div>
                <div class="univ-title">Tishk International University - Sulaimani</div>
                <div class="univ-subtitle">Official Extra Hours Remuneration Statement</div>
                <div class="univ-subsub">Directorate of Finance &amp; Academic Affairs • Monthly Payroll Disbursal Slip</div>
              </div>
            </div>
            <div class="header-right">
              <div class="slip-ref">${slip.slipNumber}</div>
              <div class="cycle-label">${slip.activeCycleName}</div>
            </div>
          </div>

          <!-- 2. Faculty Metadata Strip (4 Columns) -->
          <div class="meta-grid">
            <div class="meta-item">
              <span class="meta-label">Faculty Member</span>
              <span class="meta-val">${slip.teacherName}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">Academic Title</span>
              <span class="meta-val-sub">${slip.academicTitle}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">Department</span>
              <span class="meta-val-sub">${slip.department}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">Contract &amp; Rate</span>
              <span class="meta-val-sub">${slip.contractType} (${slip.hourlyRateFormatted})</span>
            </div>
          </div>

          <!-- 3. Deliverables Table -->
          <div>
            <div class="section-title">Approved Extra Hours Deliverables &amp; Course Distribution</div>
            <div class="table-container">
              <table>
                <thead>
                  <tr>
                    <th style="width: 32%; text-align: left;">Course Code &amp; Deliverable</th>
                    <th style="width: 28%; text-align: left;">Date / Session Breakdown</th>
                    <th style="width: 12%; text-align: center;">Approved Hours</th>
                    <th style="width: 13%; text-align: right;">Hourly Rate</th>
                    <th style="width: 15%; text-align: right;">Calculated Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml}
                </tbody>
                <tfoot>
                  <tr>
                    <td colspan="2" style="color: #334155;">Total Approved Deliverables</td>
                    <td style="text-align: center; color: #721c3b; font-size: 12px; font-weight: 800;">
                      ${slip.totalApprovedHours.toFixed(1)} hrs
                    </td>
                    <td style="text-align: right; color: #64748b; font-size: 10px;">Gross Remuneration:</td>
                    <td style="text-align: right;">
                      <div style="font-size: 13px; font-weight: 900; color: #540225;">${totalPrimary}</div>
                      ${totalSecondary ? `<div style="font-size: 9.5px; font-weight: 600; color: #78350f;">${totalSecondary}</div>` : ''}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          <!-- 4. Rewritten Treasury Cash Disbursal Policy Note -->
          <div class="cash-box">
            <div class="cash-title">TREASURY CASH DISBURSAL POLICY</div>
            <div class="cash-desc">
              ${cashPolicyDescription}
            </div>
          </div>

          <!-- 5. Document Footer Notice -->
          <div class="doc-footer">
            Tishk International University - Sulaimani • Directorate of Finance &amp; Academic Affairs • Official Computer-Generated Document (Printed: ${slip.printDate})
          </div>
        </div>

        <script>
          window.onload = function() {
            setTimeout(function() {
              window.focus();
              window.print();
            }, 300);
          };
        </script>
      </body>
    </html>
  `);

  printWindow.document.close();
}
