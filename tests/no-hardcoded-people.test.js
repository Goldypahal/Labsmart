import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BANNED_PEOPLE = ['John Doe', 'Jane Roe', 'Rajesh Verma', 'Dr. Smith', 'Vikas Kumar'];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist'].includes(entry.name)) continue;
      walk(full, out);
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.jsx')) {
      out.push(full);
    }
  }
  return out;
}

test('portals contain no hardcoded fake people names', () => {
  const hits = [];
  for (const portal of ['lab-portal/src', 'doctor-dashboard/src', 'patient-portal/src']) {
    for (const file of walk(portal)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const name of BANNED_PEOPLE) {
        if (src.includes(name)) hits.push(`${file}: ${name}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});
