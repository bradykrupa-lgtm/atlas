#!/usr/bin/env node
// Stand-in for the Swift Apple Intelligence bridge, for tests on Linux.
const fs = require('fs');
if (process.argv.includes('--check')) {
  process.stdout.write(JSON.stringify({ available: true }));
  process.exit(0);
}
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  const req = JSON.parse(input);
  const size = req.instructions.length + req.prompt.length;
  fs.appendFileSync(process.env.FAKE_APPLE_LOG || '/tmp/fake-apple.log', `${size}\n`);
  if (size > 13000) { process.stdout.write(JSON.stringify({ ok: false, error: 'context' })); process.exit(3); }
  let text = 'Apple Intelligence here. This page is a long article about study habits; the main point is to space out your practice.';
  if (/summary shown above search results/.test(req.instructions)) text = 'Early decision is due November 15 [1].';
  process.stdout.write(JSON.stringify({ ok: true, text }));
});
