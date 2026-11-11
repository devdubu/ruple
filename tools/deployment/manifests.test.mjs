import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { pinImages } from './set-images.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const baseDirectory = path.join(root, 'infra/k8s/base');
const read = (file) => readFileSync(path.join(root, file), 'utf8');
const manifestFiles = readdirSync(baseDirectory).filter((file) => file !== 'kustomization.yaml');
const resources = manifestFiles.flatMap((file) => parseAllDocuments(read(`infra/k8s/base/${file}`)).map((doc) => doc.toJS()));
const byKind = (kind) => resources.filter((resource) => resource.kind === kind);
const apis = byKind('Deployment').filter((deployment) => deployment.metadata.name !== 'web');

test('the base kustomization lists every manifest file', () => {
  assert.deepEqual(parse(read('infra/k8s/base/kustomization.yaml')).resources.sort(), manifestFiles.sort());
});

test('every workload meets the restricted pod profile and has a memory limit', () => {
  assert.equal(byKind('Deployment').length, 4);
  for (const deployment of byKind('Deployment')) {
    const { name } = deployment.metadata;
    const spec = deployment.spec.template.spec;
    assert.equal(spec.automountServiceAccountToken, false, name);
    assert.equal(spec.enableServiceLinks, false, name);
    assert.equal(spec.nodeSelector['parasix.io/role'], 'app', name);
    assert.equal(spec.securityContext.runAsNonRoot, true, name);
    assert.notEqual(spec.securityContext.runAsUser, 0, name);
    assert.equal(spec.securityContext.seccompProfile.type, 'RuntimeDefault', name);
    assert.equal(spec.containers.length, 1, name);
    const [container] = spec.containers;
    assert.equal(container.securityContext.allowPrivilegeEscalation, false, name);
    assert.equal(container.securityContext.readOnlyRootFilesystem, true, name);
    assert.deepEqual(container.securityContext.capabilities.drop, ['ALL'], name);
    assert.ok(container.resources.requests.memory && container.resources.limits.memory, name);
    assert.ok(container.resources.limits.cpu, name);
    assert.ok(container.readinessProbe && container.livenessProbe, name);
  }
});

test('every workload pulls with the ruple-registry secret the cluster keeps', () => {
  for (const deployment of byKind('Deployment')) {
    assert.deepEqual(deployment.spec.template.spec.imagePullSecrets, [{ name: 'ruple-registry' }], deployment.metadata.name);
  }
});

test('services stay closed: production mode, deny auth, no stored secrets', () => {
  assert.equal(byKind('Secret').length, 0);
  assert.equal(apis.length, 3);
  for (const deployment of apis) {
    const env = Object.fromEntries(deployment.spec.template.spec.containers[0].env.map(({ name, value }) => [name, value]));
    assert.equal(env.APP_ENV, 'production', deployment.metadata.name);
    assert.equal(env.AUTH_MODE, 'deny', deployment.metadata.name);
  }
});

test('traffic is denied by default and each workload opens exactly one path', () => {
  const policies = byKind('NetworkPolicy');
  const deny = policies.find((policy) => policy.metadata.name === 'default-deny');
  assert.deepEqual(deny.spec.podSelector, {});
  assert.deepEqual(deny.spec.policyTypes, ['Ingress', 'Egress']);
  assert.equal(deny.spec.ingress, undefined);
  assert.equal(deny.spec.egress, undefined);
  for (const deployment of byKind('Deployment')) {
    const { name } = deployment.metadata;
    const allow = policies.filter((policy) => policy.spec.podSelector.matchLabels?.app === name
      && policy.spec.policyTypes.includes('Ingress'));
    assert.equal(allow.length, 1, name);
    const port = deployment.spec.template.spec.containers[0].ports[0].containerPort;
    assert.deepEqual(allow[0].spec.ingress[0].ports, [{ port, protocol: 'TCP' }], name);
    const callers = allow[0].spec.ingress[0].from;
    assert.equal(callers.length, 1, name);
    if (name === 'web') {
      assert.equal(callers[0].podSelector.matchLabels['app.kubernetes.io/name'], 'traefik');
      assert.equal(callers[0].namespaceSelector.matchLabels['kubernetes.io/metadata.name'], 'kube-system');
    } else {
      assert.deepEqual(callers[0], { podSelector: { matchLabels: { app: 'web' } } }, name);
    }
  }
});

test('outbound traffic stops at DNS, plus web reaching the APIs', () => {
  const egress = byKind('NetworkPolicy').filter((policy) => policy.spec.egress);
  assert.deepEqual(egress.map((policy) => policy.metadata.name).sort(), ['allow-dns', 'allow-web-to-apis']);
  const dns = egress.find((policy) => policy.metadata.name === 'allow-dns');
  assert.equal(dns.spec.egress[0].to[0].namespaceSelector.matchLabels['kubernetes.io/metadata.name'], 'kube-system');
  assert.deepEqual(dns.spec.egress[0].ports.map(({ port }) => port), [53, 53]);
  const web = egress.find((policy) => policy.metadata.name === 'allow-web-to-apis');
  assert.deepEqual(web.spec.podSelector.matchLabels, { app: 'web' });
  assert.deepEqual(web.spec.egress[0].to[0].podSelector.matchExpressions[0].values.sort(), apis.map((api) => api.metadata.name).sort());
});

test('the web proxy targets only the deployed services on their service ports', () => {
  const upstreams = [...read('infra/deployment/nginx.conf').matchAll(/proxy_pass http:\/\/([a-z-]+):(\d+)\//g)]
    .map(([, name, port]) => `${name}:${port}`).sort();
  const services = byKind('Service').filter((service) => service.metadata.name !== 'web')
    .map((service) => `${service.metadata.name}:${service.spec.ports[0].port}`).sort();
  assert.deepEqual(upstreams, services);
});

test('the web server types the map worker as a script and opens the policy to the map host only', () => {
  assert.match(read('infra/deployment/nginx.conf'), /location ~ \\\.mjs\$ \{\s+types \{ \}\s+default_type text\/javascript;/);
  const policy = read('infra/deployment/headers.inc').match(/Content-Security-Policy "([^"]+)"/)[1];
  assert.match(policy, /(^|; )connect-src 'self' https:\/\/tiles\.openfreemap\.org;/);
  assert.equal(policy.match(/https:/g).length, 1);
});

test('pinning replaces every placeholder with a registry image and digest, and refuses a missing digest', () => {
  const text = read('infra/k8s/overlays/dev/kustomization.yaml');
  const digest = `sha256:${'a'.repeat(64)}`;
  const pinned = parse(pinImages(text, 'ghcr.io/example/ruple', () => digest));
  assert.deepEqual(pinned.images.find((image) => image.name === 'ruple-web'),
    { name: 'ruple-web', newName: 'ghcr.io/example/ruple/web', digest });
  assert.ok(pinned.images.every((image) => image.newTag === undefined && image.digest === digest));
  assert.equal(pinned.namespace, 'ruple-dev');
  assert.throws(() => pinImages(text, 'ghcr.io/example/ruple', () => undefined), /No published digest/);
});

test('the dev overlay maps every image to a digest or the failing placeholder', () => {
  const overlay = parse(read('infra/k8s/overlays/dev/kustomization.yaml'));
  assert.equal(overlay.namespace, 'ruple-dev');
  const images = byKind('Deployment').map((deployment) => deployment.spec.template.spec.containers[0].image).sort();
  assert.deepEqual(overlay.images.map((image) => image.name).sort(), images);
  for (const image of overlay.images) {
    if (image.newTag === 'unpublished') continue;
    assert.equal(image.newTag, undefined, image.name);
    assert.match(image.digest ?? '', /^sha256:[0-9a-f]{64}$/, image.name);
    assert.ok(image.newName, image.name);
  }
});
