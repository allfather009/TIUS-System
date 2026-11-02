import fs from 'fs';
import readline from 'readline';

const rl = readline.createInterface({
  input: fs.createReadStream('C:/Users/l/.gemini/antigravity/brain/a28a7711-12f5-453f-adf5-7bee6583e73b/.system_generated/logs/transcript_full.jsonl'),
  crlfDelay: Infinity
});

rl.on('line', (line) => {
  try {
    const data = JSON.parse(line);
    if (data.type === 'USER_INPUT' && data.content && data.content.includes('FIX SUBMISSIONS OUTBOX')) {
      console.log('=== FOUND USER PROMPT ===');
      console.log(data.content);
    }
  } catch(e) {}
});

