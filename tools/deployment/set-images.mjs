import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const overlay = path.join(root, 'infra/k8s/overlays/dev/kustomization.yaml');

// Pins every overlay image to the digest the published build reported, so a moved tag cannot change a deploy.
export function pinImages(text, prefix, digestOf) {
  const document = parseDocument(text);
  for (const image of document.get('images').items) {
    const name = image.get('name').replace(/^ruple-/, '');
    const digest = digestOf(name);
    if (!/^sha256:[0-9a-f]{64}$/.test(digest ?? '')) throw new Error(`No published digest for ${name}`);
    image.delete('newTag');
    image.set('newName', `${prefix}/${name}`);
    image.set('digest', digest);
  }
  return document.toString();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [prefix] = process.argv.slice(2);
  if (!prefix) throw new Error('Usage: node tools/deployment/set-images.mjs <registry-prefix>');
  const digestOf = (name) => JSON.parse(readFileSync(path.join(root, `local-artifacts/deployment/${name}.metadata.json`), 'utf8'))['containerimage.digest'];
  writeFileSync(overlay, pinImages(readFileSync(overlay, 'utf8'), prefix, digestOf));
  console.log(`Pinned images to ${prefix}`);
}
