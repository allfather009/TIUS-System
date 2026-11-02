import fs from 'fs';
const text = fs.readFileSync('src/app/coordinator/page.tsx', 'utf8');
const lines = text.split('\n');
lines.forEach((l, i) => {
  if (l.includes('extractRejectionNote')) {
    console.log(`${i + 1}: ${l}`);
  }
});

