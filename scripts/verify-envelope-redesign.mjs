import fs from 'fs';

function verifyFile(filePath, isJsx) {
  console.log(`Checking ${filePath}...`);
  const content = fs.readFileSync(filePath, 'utf8');

  // Check 1: Prominent Name Box exists before amount box
  const nameBoxIdx = isJsx 
    ? content.indexOf('Top Prominent Name Box') 
    : content.indexOf('Top Prominent Name Box');
  const amountBoxIdx = isJsx 
    ? content.indexOf('Total Payment Amount Box') 
    : content.indexOf('Total Payment Amount Box');
  const metaRowsIdx = isJsx 
    ? content.indexOf('Shifted Metadata Detail Rows') 
    : content.indexOf('Shifted Metadata Detail Rows');

  if (nameBoxIdx === -1) throw new Error(`${filePath}: Missing Prominent Name Box`);
  if (amountBoxIdx === -1) throw new Error(`${filePath}: Missing Total Payment Amount Box`);
  if (metaRowsIdx === -1) throw new Error(`${filePath}: Missing Shifted Metadata Detail Rows`);

  if (!(nameBoxIdx < amountBoxIdx && amountBoxIdx < metaRowsIdx)) {
    throw new Error(`${filePath}: Layout sequence is incorrect! Expected Name Box -> Payment Amount -> Metadata Rows`);
  }

  // Check 2: Color and typography
  if (!content.includes('#700c2f')) {
    throw new Error(`${filePath}: Missing #700c2f amount text color`);
  }

  // Check 3: Metadata row contents
  const row1Fields = ['Contract Type & Rate:', 'Total Extra Hours:', 'Date of Print:'];
  for (const f of row1Fields) {
    const normalized = content.replace(/&amp;/g, '&');
    if (!normalized.includes(f)) {
      throw new Error(`${filePath}: Missing field in Row 1: ${f}`);
    }
  }

  const row2Fields = ['Submitted By (HoD):', 'Approved By:'];
  for (const f of row2Fields) {
    if (!content.includes(f)) {
      throw new Error(`${filePath}: Missing field in Row 2: ${f}`);
    }
  }

  console.log(`PASS: ${filePath} satisfies all layout, ordering, and styling rules.`);
}

verifyFile('src/components/payroll/CashSlipsModal.tsx', true);
verifyFile('src/lib/utils/printCashSlips.ts', false);
console.log('\nALL CASH PAYOUT ENVELOPE VERIFICATIONS PASSED!');

