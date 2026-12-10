// Writes precache.json (every css/js/asset file) into the site folder, so the service worker can
// cache the whole app at install time and every tool works offline. Used by the Pages workflow:
//   node scripts/precache.mjs _site
import { readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] || '.';
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(join(root, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) walk(rel); else files.push(rel);
  }
};
for (const d of ['css', 'js', 'assets', 'locales']) walk(d);
files.sort();
writeFileSync(join(root, 'precache.json'), JSON.stringify(files));
console.log(`precache.json: ${files.length} files`);
