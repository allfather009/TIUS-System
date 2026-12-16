import { getIqdPerUsd } from '@/lib/utils/currency';

export interface DepartmentTeacherRow {
  index: number;
  name: string;
  academicTitle: string;
  hours: number;
  amountFormatted: string;
  cashSplitFormatted: string;
  priorCycleLabels?: string[];
}

export interface DepartmentRosterGroup {
  departmentId: string;
  departmentName: string;
  facultyCount: number;
  totalHours: number;
  subtotalAmountFormatted: string;
  subtotalCashSplitFormatted: string;
  teachers: DepartmentTeacherRow[];
}

export interface DepartmentRosterPrintData {
  cycleName: string;
  cycleStatus: string;
  exchangeRate: number;
  currency: 'USD' | 'IQD';
  printDate: string;
  departmentGroups: DepartmentRosterGroup[];
  grandTotalTeachers: number;
  grandTotalHours: number;
  grandTotalAmountFormatted: string;
  grandTotalCashSplitFormatted: string;
}

export interface DepartmentSummaryRow {
  index: number;
  departmentName: string;
  facultyCount: number;
  hours: number;
  subtotalFormatted: string;
  cashSplitFormatted: string;
}

export interface DepartmentSummaryPrintData {
  cycleName: string;
  cycleStatus: string;
  exchangeRate: number;
  currency: 'USD' | 'IQD';
  printDate: string;
  departments: DepartmentSummaryRow[];
  totalFacultyCount: number;
  totalHours: number;
  totalAmountFormatted: string;
  totalCashSplitFormatted: string;
}

/**
 * Print Window for Tab 1: Cash Disbursal Sign-Off Roster
 * Renders ONE single University Header at the top, lists each department's table
 * continuously directly one after another (no page breaks between departments),
 * and ends with ONE University Grand Total summary bar and ONE 3-column authorization block.
 */
export function printDepartmentRosterWindow(data: DepartmentRosterPrintData) {
  const printWindow = window.open('', '_blank', 'width=1000,height=950');
  if (!printWindow) {
    alert('Please allow pop-ups to print the Departmental Cash Disbursal Sign-Off Sheets.');
    return;
  }

  const formattedRate = data.exchangeRate.toLocaleString('en-US');

  const departmentsHtml = data.departmentGroups
    .map((group) => {
      const rowsHtml =
        group.teachers.length > 0
          ? group.teachers
              .map(
                (t) => `
              <tr class="roster-row">
                <td style="text-align: center; font-weight: 700; color: #64748b; font-size: 10px;">${t.index}</td>
                <td>
                  <div style="font-weight: 700; color: #0f172a; font-size: 11px;">${t.name}</div>
                  <div style="font-size: 9.5px; color: #64748b; margin-top: 1px;">${t.academicTitle}</div>
                  ${
                    t.priorCycleLabels && t.priorCycleLabels.length > 0
                      ? `<div style="margin-top: 3px;"><span style="display:inline-block;padding:1px 5px;border-radius:4px;background:#f1f5f9;color:#475569;border:1px solid #e2e8f0;font-size:8.5px;font-weight:600;">Includes prior-cycle hours</span></div>`
                      : ''
                  }
                </td>
                <td style="text-align: center; font-weight: 700; color: #721c3b; font-size: 11px;">
                  ${t.hours.toFixed(1)} hrs
                </td>
                <td style="text-align: right;">
                  <div style="font-weight: 800; color: #540225; font-size: 11px;">${t.amountFormatted}</div>
                  ${t.cashSplitFormatted ? `<div style="font-size: 9px; color: #78350f; font-weight: 600;">(${t.cashSplitFormatted})</div>` : ''}
                </td>
                <td class="blank-sign-cell date-cell"></td>
                <td class="blank-sign-cell sig-cell"></td>
              </tr>
            `
              )
              .join('')
          : `
            <tr>
              <td colspan="6" style="padding: 20px; text-align: center; color: #64748b; font-style: italic;">
                No approved faculty claims found for this department.
              </td>
            </tr>
          `;

      return `
        <div class="dept-block">
          <!-- Department Banner Bar -->
          <div class="dept-banner">
            <div class="dept-banner-name">DEPARTMENT: ${group.departmentName.toUpperCase()}</div>
            <div class="dept-banner-meta">
              <span>Faculty Beneficiaries: <strong>${group.teachers.length}</strong></span>
              <span>•</span>
              <span>Department Subtotal: <strong>${group.subtotalAmountFormatted}</strong> ${
        group.subtotalCashSplitFormatted ? `(${group.subtotalCashSplitFormatted})` : ''
      }</span>
            </div>
          </div>

          <!-- Department Sign-Off Table -->
          <div class="table-container">
            <table>
              <thead>
                <tr>
                  <th style="width: 34px; text-align: center;">#</th>
                  <th style="width: 30%; text-align: left;">Faculty Member &amp; Title</th>
                  <th style="width: 12%; text-align: center;">Approved Hours</th>
                  <th style="width: 22%; text-align: right;">Net Payable Amount</th>
                  <th style="width: 16%; text-align: center;">Date Received</th>
                  <th style="width: 20%; text-align: center;">Recipient Signature</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
              <tfoot>
                <tr>
                  <td style="text-align: center;">–</td>
                  <td style="color: #0f172a; font-weight: 800;">
                    Department Subtotal (${group.teachers.length} Faculty Members)
                  </td>
                  <td style="text-align: center; color: #721c3b; font-size: 11px; font-weight: 800;">
                    ${group.totalHours.toFixed(1)} hrs
                  </td>
                  <td style="text-align: right;">
                    <div style="font-size: 11.5px; color: #540225; font-weight: 900;">${group.subtotalAmountFormatted}</div>
                    ${
                      group.subtotalCashSplitFormatted
                        ? `<div style="font-size: 9px; color: #78350f; font-weight: 700;">(${group.subtotalCashSplitFormatted})</div>`
                        : ''
                    }
                  </td>
                  <td colspan="2" style="text-align: center; font-size: 8.5px; color: #64748b; font-style: italic;">
                    Confirmed Treasury Cash Envelope Release
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      `;
    })
    .join('');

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
            font-size: 10.5px;
            line-height: 1.35;
            padding: 12mm 14mm;
            margin: 0;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .page-container {
            width: 100%;
            max-width: 194mm;
            margin: 0 auto;
            display: flex;
            flex-direction: column;
            gap: 12px;
          }
          .header {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            border-bottom: 2.5px solid #540225;
            padding-bottom: 8px;
            gap: 12px;
          }
          .header-left {
            display: flex;
            align-items: center;
            gap: 12px;
            flex: 1;
          }
          .tiu-logo {
            width: 44px;
            height: 44px;
            object-fit: contain;
          }
          .univ-title {
            font-size: 13.5px;
            font-weight: 900;
            color: #540225;
            letter-spacing: -0.2px;
            text-transform: uppercase;
          }
          .doc-title {
            font-size: 10.5px;
            font-weight: 700;
            color: #1e293b;
            margin-top: 1px;
          }
          .doc-subtitle {
            font-size: 9px;
            color: #64748b;
            margin-top: 1px;
          }
          .header-right {
            border: 1px solid #cbd5e1;
            background: #f8fafc;
            border-radius: 6px;
            padding: 6px 10px;
            font-size: 9px;
            display: flex;
            flex-direction: column;
            gap: 2px;
            text-align: right;
            min-width: 190px;
          }
          .meta-row {
            display: flex;
            justify-content: space-between;
            gap: 8px;
          }
          .meta-key {
            color: #64748b;
            font-weight: 600;
            text-transform: uppercase;
            font-size: 8px;
          }
          .meta-val {
            color: #0f172a;
            font-weight: 700;
          }

          /* Departments List */
          .departments-container {
            display: flex;
            flex-direction: column;
            gap: 0;
          }
          .dept-block {
            margin-bottom: 16px;
          }

          /* Department Banner Bar */
          .dept-banner {
            background: #540225;
            color: #ffffff;
            border-radius: 6px 6px 0 0;
            padding: 6px 12px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            font-size: 10px;
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .dept-banner-name {
            font-weight: 900;
            letter-spacing: 0.5px;
          }
          .dept-banner-meta {
            font-size: 9px;
            display: flex;
            align-items: center;
            gap: 8px;
            color: #fce7f3;
          }
          .dept-banner-meta strong {
            color: #ffffff;
          }
          
          /* Table Styles */
          .table-container {
            border: 1.5px solid #334155;
            border-top: none;
            border-radius: 0 0 6px 6px;
            overflow: hidden;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 10px;
          }
          thead {
            display: table-header-group;
          }
          tfoot {
            display: table-footer-group;
          }
          thead th {
            background: #f1f5f9;
            color: #0f172a;
            font-weight: 800;
            text-transform: uppercase;
            font-size: 8.5px;
            letter-spacing: 0.3px;
            padding: 7px 6px;
            border-bottom: 1.5px solid #334155;
            border-right: 1px solid #cbd5e1;
          }
          thead th:last-child {
            border-right: none;
          }
          tbody td {
            padding: 6px;
            border-bottom: 1px solid #cbd5e1;
            border-right: 1px solid #cbd5e1;
            vertical-align: middle;
          }
          tbody td:last-child {
            border-right: none;
          }
          tr {
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .roster-row {
            height: 46px;
          }
          .blank-sign-cell {
            background: #ffffff !important;
            vertical-align: middle;
          }
          .date-cell {
            min-width: 115px;
            width: 115px;
          }
          .sig-cell {
            min-width: 185px;
            width: 185px;
          }
          tfoot td {
            background: #f8fafc;
            border-top: 2px solid #334155;
            border-right: 1px solid #cbd5e1;
            padding: 7px 6px;
            font-weight: 800;
          }
          tfoot td:last-child {
            border-right: none;
          }

          /* University Grand Total Summary Bar */
          .grand-total-bar {
            background: #f8fafc;
            border: 1.5px solid #540225;
            border-radius: 6px;
            padding: 8px 12px;
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-top: 4px;
            break-inside: avoid;
            page-break-inside: avoid;
          }
          .grand-total-title {
            font-weight: 900;
            font-size: 10px;
            color: #540225;
            letter-spacing: 0.3px;
          }
          .grand-total-metrics {
            font-size: 9px;
            display: flex;
            align-items: center;
            gap: 8px;
            color: #334155;
          }
          .grand-total-metrics strong {
            color: #0f172a;
          }

          /* Single Final Authorization Block */
          .sig-section {
            margin-top: 8px;
            border: 1px solid #cbd5e1;
            border-radius: 6px;
            background: #f8fafc;
            padding: 9px 12px;
            page-break-inside: avoid;
            break-inside: avoid;
          }
          .sig-title {
            font-size: 8.5px;
            font-weight: 800;
            color: #475569;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            margin-bottom: 8px;
            text-align: center;
          }
          .sig-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 16px;
          }
          .sig-col {
            display: flex;
            flex-direction: column;
            gap: 2px;
          }
          .sig-role {
            font-size: 8.5px;
            font-weight: 800;
            color: #1e293b;
          }
          .sig-line {
            height: 26px;
            border-bottom: 1.5px solid #334155;
            margin-bottom: 3px;
          }
          .sig-name {
            font-size: 8px;
            color: #475569;
            font-weight: 600;
          }
          .sig-date {
            font-size: 7.5px;
            color: #64748b;
            margin-top: 1px;
          }

          .doc-footer {
            text-align: center;
            font-size: 8px;
            color: #94a3b8;
            border-top: 1px dashed #cbd5e1;
            padding-top: 5px;
            margin-top: 2px;
          }

          @media print {
            @page {
              size: A4 portrait;
              margin: 0;
            }
            body {
              background: none !important;
              padding: 12mm 14mm !important;
              margin: 0 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .page-container {
              padding: 0 !important;
              max-width: 100% !important;
            }
          }
        </style>
      </head>
      <body>
        <div class="page-container">
          <!-- 1. Single Formal University Header at the very top -->
          <div class="header">
            <div class="header-left">
              <img
                src="/tiu-logo.png"
                onerror="this.src='https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w'"
                alt="TIU Crest"
                class="tiu-logo"
              />
              <div>
                <div class="univ-title">Tishk International University – Sulaimani</div>
                <div class="doc-title">Directorate of Finance &amp; Accounting • Extra Hours Cash Disbursal &amp; Signature Roster</div>
                <div class="doc-subtitle">Official Physical Cash Disbursal &amp; Faculty Acknowledgment Record</div>
              </div>
            </div>
            <div class="header-right">
              <div class="meta-row">
                <span class="meta-key">Billing Cycle:</span>
                <span class="meta-val">${data.cycleName}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Cycle Status:</span>
                <span class="meta-val" style="color: #047857;">${data.cycleStatus}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Exchange Rate:</span>
                <span class="meta-val">${formattedRate} IQD / $100</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Print Date:</span>
                <span class="meta-val">${data.printDate}</span>
              </div>
            </div>
          </div>

          <!-- 2. Continuous Department Sections -->
          <div class="departments-container">
            ${departmentsHtml}
          </div>

          <!-- 3. Single University Grand Total Summary Bar -->
          <div class="grand-total-bar">
            <div class="grand-total-title">UNIVERSITY GRAND TOTAL (ALL DEPARTMENTS)</div>
            <div class="grand-total-metrics">
              <span>Departments: <strong>${data.departmentGroups.length} Units</strong></span>
              <span>•</span>
              <span>Faculty Beneficiaries: <strong>${data.grandTotalTeachers} Members</strong></span>
              <span>•</span>
              <span>Approved Hours: <strong>${data.grandTotalHours.toFixed(1)} hrs</strong></span>
              <span>•</span>
              <span>Total Disbursal: <strong style="color: #540225; font-size: 11px;">${data.grandTotalAmountFormatted}</strong> ${
                data.grandTotalCashSplitFormatted ? `<span style="color: #78350f; font-weight: 700;">(${data.grandTotalCashSplitFormatted})</span>` : ''
              }</span>
            </div>
          </div>

          <!-- 4. Single Official Cash Disbursal Authorization Block at the very bottom -->
          <div class="sig-section">
            <div class="sig-title">OFFICIAL CASH DISBURSAL AUTHORIZATION &amp; CLEARANCE</div>
            <div class="sig-grid">
              <div class="sig-col">
                <div class="sig-role">Prepared By (Payroll Accountant)</div>
                <div class="sig-line"></div>
                <div class="sig-name">Accountant • University Treasury</div>
                <div class="sig-date">Date: ______ / ______ / 2026</div>
              </div>
              <div class="sig-col">
                <div class="sig-role">Verified By (Academic Coordinator)</div>
                <div class="sig-line"></div>
                <div class="sig-name">Central Academic Affairs &amp; Admin</div>
                <div class="sig-date">Date: ______ / ______ / 2026</div>
              </div>
              <div class="sig-col">
                <div class="sig-role">Approved By (Director of Finance)</div>
                <div class="sig-line"></div>
                <div class="sig-name">Directorate of Finance &amp; Accounting</div>
                <div class="sig-date">Date: ______ / ______ / 2026</div>
              </div>
            </div>
          </div>

          <!-- 5. Footer Notice -->
          <div class="doc-footer">
            Tishk International University – Sulaimani • Directorate of Finance &amp; Accounting • Extra Hours Cash Disbursal Roster (Printed: ${data.printDate})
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

/**
 * Print Window for Tab 2: Departmental Executive Summary
 */
export function printDepartmentSummaryWindow(data: DepartmentSummaryPrintData) {
  const printWindow = window.open('', '_blank', 'width=1000,height=950');
  if (!printWindow) {
    alert('Please allow pop-ups to print the Departmental Executive Summary.');
    return;
  }

  const formattedRate = data.exchangeRate.toLocaleString('en-US');

  const rowsHtml =
    data.departments.length > 0
      ? data.departments
          .map(
            (d) => `
          <tr style="height: 36px;">
            <td style="text-align: center; font-weight: 700; color: #64748b; font-size: 10px;">${d.index}</td>
            <td style="font-weight: 700; color: #0f172a; font-size: 11px;">${d.departmentName}</td>
            <td style="text-align: center; font-weight: 600; color: #334155; font-size: 10.5px;">${d.facultyCount}</td>
            <td style="text-align: center; font-weight: 700; color: #721c3b; font-size: 11px;">
              ${d.hours.toFixed(1)} hrs
            </td>
            <td style="text-align: right; font-weight: 800; color: #540225; font-size: 11px;">
              ${d.subtotalFormatted}
            </td>
            <td style="text-align: right; font-size: 10px; color: #78350f; font-weight: 600;">
              ${d.cashSplitFormatted || '—'}
            </td>
          </tr>
        `
          )
          .join('')
      : `
      <tr>
        <td colspan="6" style="padding: 20px; text-align: center; color: #64748b; font-style: italic;">
          No departmental data recorded for this cycle.
        </td>
      </tr>
    `;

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
            font-size: 10.5px;
            line-height: 1.35;
            padding: 12mm 14mm;
            margin: 0;
            -webkit-print-color-adjust: exact;
            print-color-adjust: exact;
          }
          .page-container {
            width: 100%;
            max-width: 194mm;
            margin: 0 auto;
            display: flex;
            flex-direction: column;
            gap: 14px;
          }
          .header {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            border-bottom: 2.5px solid #540225;
            padding-bottom: 8px;
            gap: 12px;
          }
          .header-left {
            display: flex;
            align-items: center;
            gap: 12px;
            flex: 1;
          }
          .tiu-logo {
            width: 44px;
            height: 44px;
            object-fit: contain;
          }
          .univ-title {
            font-size: 14px;
            font-weight: 900;
            color: #540225;
            letter-spacing: -0.2px;
            text-transform: uppercase;
          }
          .doc-title {
            font-size: 10.5px;
            font-weight: 700;
            color: #1e293b;
            margin-top: 1px;
          }
          .doc-subtitle {
            font-size: 9px;
            color: #64748b;
            margin-top: 1px;
          }
          .header-right {
            border: 1px solid #cbd5e1;
            background: #f8fafc;
            border-radius: 6px;
            padding: 6px 10px;
            font-size: 9px;
            display: flex;
            flex-direction: column;
            gap: 2px;
            text-align: right;
            min-width: 190px;
          }
          .meta-row {
            display: flex;
            justify-content: space-between;
            gap: 8px;
          }
          .meta-key {
            color: #64748b;
            font-weight: 600;
            text-transform: uppercase;
            font-size: 8px;
          }
          .meta-val {
            color: #0f172a;
            font-weight: 700;
          }

          /* Summary Key Metrics Cards */
          .metrics-grid {
            display: grid;
            grid-template-columns: repeat(4, 1fr);
            gap: 10px;
          }
          .metric-card {
            background: #f8fafc;
            border: 1px solid #cbd5e1;
            border-radius: 6px;
            padding: 8px 10px;
          }
          .metric-label {
            font-size: 8px;
            text-transform: uppercase;
            font-weight: 800;
            color: #64748b;
            letter-spacing: 0.4px;
          }
          .metric-val {
            font-size: 14px;
            font-weight: 900;
            color: #0f172a;
            margin-top: 2px;
          }
          .metric-sub {
            font-size: 8.5px;
            color: #78350f;
            font-weight: 600;
            margin-top: 1px;
          }
          
          /* Table Styles */
          .table-container {
            border: 1.5px solid #334155;
            border-radius: 6px;
            overflow: hidden;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            font-size: 10px;
          }
          thead th {
            background: #f1f5f9;
            color: #0f172a;
            font-weight: 800;
            text-transform: uppercase;
            font-size: 8.5px;
            letter-spacing: 0.3px;
            padding: 8px 8px;
            border-bottom: 1.5px solid #334155;
            border-right: 1px solid #cbd5e1;
          }
          thead th:last-child {
            border-right: none;
          }
          tbody td {
            padding: 7px 8px;
            border-bottom: 1px solid #cbd5e1;
            border-right: 1px solid #cbd5e1;
            vertical-align: middle;
          }
          tbody td:last-child {
            border-right: none;
          }
          tfoot td {
            background: #f8fafc;
            border-top: 2px solid #334155;
            border-right: 1px solid #cbd5e1;
            padding: 8px;
            font-weight: 800;
          }
          tfoot td:last-child {
            border-right: none;
          }

          /* Signature Block */
          .sig-section {
            margin-top: 10px;
            border: 1px solid #cbd5e1;
            border-radius: 6px;
            background: #f8fafc;
            padding: 10px 12px;
            page-break-inside: avoid;
            break-inside: avoid;
          }
          .sig-title {
            font-size: 8.5px;
            font-weight: 800;
            color: #475569;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            margin-bottom: 10px;
            text-align: center;
          }
          .sig-grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            gap: 16px;
          }
          .sig-col {
            display: flex;
            flex-direction: column;
            gap: 2px;
          }
          .sig-role {
            font-size: 8.5px;
            font-weight: 800;
            color: #1e293b;
          }
          .sig-line {
            height: 26px;
            border-bottom: 1.5px solid #334155;
            margin-bottom: 4px;
          }
          .sig-name {
            font-size: 8px;
            color: #475569;
            font-weight: 600;
          }
          .sig-date {
            font-size: 7.5px;
            color: #64748b;
            margin-top: 1px;
          }

          .doc-footer {
            text-align: center;
            font-size: 8px;
            color: #94a3b8;
            border-top: 1px dashed #cbd5e1;
            padding-top: 6px;
            margin-top: 4px;
          }

          @media print {
            @page {
              size: A4 portrait;
              margin: 0;
            }
            body {
              background: none !important;
              padding: 12mm 14mm !important;
              margin: 0 !important;
              -webkit-print-color-adjust: exact !important;
              print-color-adjust: exact !important;
            }
            .page-container {
              padding: 0 !important;
              max-width: 100% !important;
            }
          }
        </style>
      </head>
      <body>
        <div class="page-container">
          <!-- 1. Formal University Header -->
          <div class="header">
            <div class="header-left">
              <img
                src="/tiu-logo.png"
                onerror="this.src='https://lh3.googleusercontent.com/aida-public/AB6AXuDoDDRqJXEliwiAbQj3HE8fZbuJHyNLm4oXuQQ5QO7nQeR8qOdesMMJqIyGvqtkCY9Rjzbsq1raOKhc9i3B1hmX-CKY9ZP_pb0ev_safjontFAUkVZbtIPdFcN0LFfGLhBh695WC0f-958s-4dkfKqnb-dqpdihEqMy9cF7CHQFDpWItxiA4tI327j1Yut7rDKyJsZsz6UFPox71r5RXf4cWZ-uwLT2qmPnLstL1KjH8AKbnjNDjRdJpgmI0MtJb09N4w'"
                alt="TIU Crest"
                class="tiu-logo"
              />
              <div>
                <div class="univ-title">Tishk International University – Sulaimani</div>
                <div class="doc-title">Directorate of Finance &amp; Human Resource Administration • Sulaimani Campus</div>
                <div class="doc-subtitle">Official Departmental Extra Hours Remuneration Summary</div>
              </div>
            </div>
            <div class="header-right">
              <div class="meta-row">
                <span class="meta-key">Billing Cycle:</span>
                <span class="meta-val">${data.cycleName}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Cycle Status:</span>
                <span class="meta-val" style="color: #047857;">${data.cycleStatus}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Exchange Rate:</span>
                <span class="meta-val">${formattedRate} IQD / $100</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Print Date:</span>
                <span class="meta-val">${data.printDate}</span>
              </div>
            </div>
          </div>

          <!-- 2. Institutional Totals Metric Cards -->
          <div class="metrics-grid">
            <div class="metric-card">
              <div class="metric-label">Total Extra Hours Billed</div>
              <div class="metric-val">${data.totalHours.toFixed(1)} hrs</div>
            </div>
            <div class="metric-card">
              <div class="metric-label">Total Gross Disbursal</div>
              <div class="metric-val" style="color: #540225;">${data.totalAmountFormatted}</div>
              ${data.totalCashSplitFormatted ? `<div class="metric-sub">(${data.totalCashSplitFormatted})</div>` : ''}
            </div>
            <div class="metric-card">
              <div class="metric-label">Eligible Faculty Members</div>
              <div class="metric-val">${data.totalFacultyCount} Teachers</div>
            </div>
            <div class="metric-card">
              <div class="metric-label">Academic Departments</div>
              <div class="metric-val">${data.departments.length} Units</div>
            </div>
          </div>

          <!-- 3. Departmental Breakdown Table -->
          <div class="table-container">
            <table>
              <thead>
                <tr>
                  <th style="width: 34px; text-align: center;">#</th>
                  <th style="width: 30%; text-align: left;">Department / Academic Unit</th>
                  <th style="width: 14%; text-align: center;">Eligible Faculty Count</th>
                  <th style="width: 14%; text-align: center;">Total Approved Hours</th>
                  <th style="width: 21%; text-align: right;">Gross Payable Amount</th>
                  <th style="width: 21%; text-align: right;">Physical Cash Breakdown ($100 Bills + IQD)</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
              <tfoot>
                <tr>
                  <td style="text-align: center;">–</td>
                  <td style="color: #0f172a; font-weight: 800;">Total University Disbursal</td>
                  <td style="text-align: center;">${data.totalFacultyCount}</td>
                  <td style="text-align: center; color: #721c3b; font-size: 11px; font-weight: 800;">${data.totalHours.toFixed(1)} hrs</td>
                  <td style="text-align: right; color: #540225; font-size: 12px; font-weight: 900;">${data.totalAmountFormatted}</td>
                  <td style="text-align: right; color: #78350f; font-size: 9.5px; font-weight: 700;">
                    ${data.totalCashSplitFormatted || '—'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <!-- 4. 3-Column Formal Accounting Clearance Block -->
          <div class="sig-section">
            <div class="sig-title">OFFICIAL INSTITUTIONAL CLEARANCE &amp; AUTHORIZATION</div>
            <div class="sig-grid">
              <div class="sig-col">
                <div class="sig-role">Prepared By (Payroll Accountant)</div>
                <div class="sig-line"></div>
                <div class="sig-name">Accountant • University Treasury</div>
                <div class="sig-date">Date: ______ / ______ / 2026</div>
              </div>
              <div class="sig-col">
                <div class="sig-role">Verified By (Academic Coordinator)</div>
                <div class="sig-line"></div>
                <div class="sig-name">Central Academic Affairs &amp; Admin</div>
                <div class="sig-date">Date: ______ / ______ / 2026</div>
              </div>
              <div class="sig-col">
                <div class="sig-role">Approved By (Director of Finance)</div>
                <div class="sig-line"></div>
                <div class="sig-name">Directorate of Finance &amp; Accounting</div>
                <div class="sig-date">Date: ______ / ______ / 2026</div>
              </div>
            </div>
          </div>

          <!-- 5. Footer Notice -->
          <div class="doc-footer">
            Tishk International University – Sulaimani • Directorate of Finance &amp; Human Resource Administration (Printed: ${data.printDate})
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
