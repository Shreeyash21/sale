import { Injectable } from '@angular/core';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { DealCostAnalyticsRow, ExpenseClaim } from '../supabase/database.types';
import { formatINR } from '../domain/business-rules';

@Injectable({ providedIn: 'root' })
export class ExportService {
  exportDealAnalyticsPdf(rows: DealCostAnalyticsRow[], filterSummary: string): void {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(16);
    doc.text('SalesTrack — Deal-Level Cost of Acquisition & ROI Report', 40, 42);
    doc.setFontSize(10);
    doc.setTextColor(90);
    doc.text(`Generated: ${new Date().toLocaleDateString('en-IN')} | Filters: ${filterSummary}`, 40, 60);

    const totalDealVal = rows.reduce((s, r) => s + r.effective_deal_value, 0);
    const totalExp = rows.reduce((s, r) => s + r.total_linked_expense, 0);

    autoTable(doc, {
      startY: 76,
      head: [[
        'Deal Title',
        'Owner',
        'Department / Region',
        'Stage',
        'Deal Value (INR)',
        'Linked Expense (INR)',
        'Cost / Value Ratio',
        'Net ROI %',
      ]],
      body: rows.map((r) => [
        r.deal_title,
        r.owner_name,
        `${r.department_name} (${r.region})`,
        r.stage,
        formatINR(r.effective_deal_value),
        formatINR(r.total_linked_expense),
        `${r.expense_to_value_ratio}%`,
        r.net_roi !== null ? `${r.net_roi}%` : 'N/A',
      ]),
      foot: [[
        'TOTAL',
        `${rows.length} deals`,
        '',
        '',
        formatINR(totalDealVal),
        formatINR(totalExp),
        totalDealVal > 0 ? `${((totalExp / totalDealVal) * 100).toFixed(2)}%` : '0%',
        totalExp > 0 ? `${(((totalDealVal - totalExp) / totalExp) * 100).toFixed(1)}%` : 'N/A',
      ]],
      styles: { fontSize: 9, cellPadding: 6 },
      headStyles: { fillColor: [27, 27, 27], textColor: 255 },
      footStyles: { fillColor: [241, 241, 241], textColor: [0, 0, 0], fontStyle: 'bold' },
    });

    doc.save(`salestrack-deal-roi-${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  exportDealAnalyticsExcel(rows: DealCostAnalyticsRow[]): void {
    const sheetData = rows.map((r) => ({
      'Deal Title': r.deal_title,
      Owner: r.owner_name,
      Department: r.department_name,
      Region: r.region,
      Stage: r.stage,
      'Closing Date': r.closing_date ?? '',
      'Expected Value (INR)': r.expected_value,
      'Final Value (INR)': r.final_value ?? '',
      'Effective Value (INR)': r.effective_deal_value,
      'Approved/Paid Expense (INR)': r.total_linked_expense,
      'Approved Claims': r.approved_claim_count,
      'Expense to Value (%)': r.expense_to_value_ratio,
      'Net ROI (%)': r.net_roi ?? 'N/A',
    }));

    const ws = XLSX.utils.json_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Deal Cost & ROI');
    XLSX.writeFile(wb, `salestrack-deal-roi-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  exportFinanceReimbursementExcel(claims: ExpenseClaim[]): void {
    const sheetData = claims.map((c) => ({
      'Claim #': c.claim_number,
      Title: c.title,
      Employee: c.employee?.full_name ?? '',
      Department: c.employee?.department?.name ?? '',
      'Linked Deal': c.deals?.title ?? '',
      Status: c.status,
      'Total Amount (INR)': c.total_amount,
      'Payment Date': c.payments?.payment_date ?? '',
      'Payment Mode': c.payments?.payment_mode ?? '',
      'Reference #': c.payments?.reference_number ?? '',
      'Hold Reason': c.payments?.hold_reason ?? '',
    }));

    const ws = XLSX.utils.json_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Reimbursements');
    XLSX.writeFile(wb, `salestrack-finance-reimbursements-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  exportFinanceReimbursementPdf(claims: ExpenseClaim[]): void {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
    doc.setFontSize(16);
    doc.text('SalesTrack — Monthly Financial Reimbursement Report', 40, 42);
    doc.setFontSize(10);
    doc.setTextColor(90);
    doc.text(`Generated: ${new Date().toLocaleDateString('en-IN')} | Records: ${claims.length}`, 40, 60);

    autoTable(doc, {
      startY: 76,
      head: [[
        'Claim #',
        'Employee',
        'Department',
        'Status',
        'Amount (INR)',
        'Payment Mode',
        'Reference #',
        'Payment Date',
      ]],
      body: claims.map((c) => [
        c.claim_number,
        c.employee?.full_name ?? '—',
        c.employee?.department?.name ?? '—',
        c.status,
        formatINR(c.total_amount),
        c.payments?.payment_mode ?? '—',
        c.payments?.reference_number ?? '—',
        c.payments?.payment_date ?? '—',
      ]),
      styles: { fontSize: 9, cellPadding: 6 },
      headStyles: { fillColor: [27, 27, 27], textColor: 255 },
    });

    doc.save(`salestrack-finance-report-${new Date().toISOString().slice(0, 10)}.pdf`);
  }
}
