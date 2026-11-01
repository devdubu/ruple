import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { deploy, publish, receiptFile } from './delivery.mjs';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'ruple-delivery-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'source');
  const remote = path.join(root, 'github.git');
  mkdirSync(cwd);
  git(cwd, 'init', '--initial-branch=master');
  git(cwd, 'config', 'user.name', 'Delivery test');
  git(cwd, 'config', 'user.email', 'delivery@example.invalid');
  writeFileSync(path.join(cwd, 'app.txt'), 'first\n');
  git(cwd, 'add', 'app.txt');
  git(cwd, 'commit', '-m', 'fixture: first');
  git(root, 'init', '--bare', '--initial-branch=master', remote);
  const env = {
    ...process.env,
    GITLAB_CI: 'true',
    CI_COMMIT_REF_PROTECTED: 'true',
    CI_DEFAULT_BRANCH: 'master',
    CI_COMMIT_BRANCH: 'master',
    CI_PIPELINE_SOURCE: 'push',
    CI_PROJECT_ID: '110',
    CI_PIPELINE_ID: '123',
    CI_JOB_ID: '456',
    CI_COMMIT_SHA: git(cwd, 'rev-parse', 'HEAD'),
    RUPLE_DEPLOY_ENVIRONMENT: 'fixture',
    RUPLE_GITHUB_TOKEN: 'fixture',
  };
  return { root, cwd, remote, env };
}

function succeed(f) {
  return deploy([process.execPath, '-e', 'process.exit(0)'], f);
}

function changeReceipt(f, update) {
  const file = path.join(f.cwd, receiptFile);
  const record = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...record, ...update }));
}

test('deploy success publishes the exact detached commit, not a newer branch tip or extra refs', (t) => {
  const f = fixture(t);
  const deployed = f.env.CI_COMMIT_SHA;
  git(f.cwd, 'tag', '-a', 'not-published', '-m', 'not published');
  writeFileSync(path.join(f.cwd, 'app.txt'), 'second\n');
  git(f.cwd, 'commit', '-am', 'fixture: not deployed');
  git(f.cwd, 'branch', 'not-published');
  git(f.cwd, 'config', 'push.followTags', 'true');
  git(f.cwd, 'checkout', '--detach', deployed);
  succeed(f);
  const record = publish(f);
  assert.equal(record.sourceSha, deployed);
  assert.equal(git(f.root, '--git-dir', f.remote, 'rev-parse', 'refs/heads/master'), deployed);
  assert.equal(git(f.root, '--git-dir', f.remote, 'for-each-ref', '--format=%(refname)'), 'refs/heads/master');
  assert.doesNotThrow(() => publish(f));
});

test('failed and interrupted deployment removes an earlier success result and blocks publish', (t) => {
  const f = fixture(t);
  for (const command of [
    [process.execPath, '-e', 'process.exit(7)'],
    [process.execPath, '-e', 'process.kill(process.pid, "SIGTERM")'],
    ['ruple-command-that-does-not-exist'],
  ]) {
    succeed(f);
    assert.throws(() => deploy(command, f), /실패하거나 중단/);
    assert.equal(existsSync(path.join(f.cwd, receiptFile)), false);
    assert.throws(() => publish(f), /배포 성공 결과가 없습니다/);
  }
  assert.equal(git(f.root, '--git-dir', f.remote, 'for-each-ref'), '');
});

test('missing, malformed and unsuccessful deployment results cannot publish', (t) => {
  const f = fixture(t);
  assert.throws(() => publish(f), /배포 성공 결과가 없습니다/);
  mkdirSync(path.dirname(path.join(f.cwd, receiptFile)), { recursive: true });
  for (const text of ['not-json', 'null', '{}', '{"status":"failed"}']) {
    writeFileSync(path.join(f.cwd, receiptFile), text);
    assert.throws(() => publish(f), /성공|형식/);
  }
});

test('a receipt from another project, pipeline, commit or environment is rejected', (t) => {
  const f = fixture(t);
  for (const [key, value] of Object.entries({
    projectId: '111', pipelineId: '124', sourceSha: '0'.repeat(40), environment: 'elsewhere',
  })) {
    succeed(f);
    changeReceipt(f, { [key]: value });
    assert.throws(() => publish(f), new RegExp(key));
  }
});

test('unprotected refs, feature branches and MR pipelines cannot deploy or publish', (t) => {
  const f = fixture(t);
  for (const update of [
    { GITLAB_CI: 'false' },
    { CI_COMMIT_REF_PROTECTED: 'false' },
    { CI_COMMIT_BRANCH: 'feature' },
    { CI_COMMIT_BRANCH: '' },
    { CI_PIPELINE_SOURCE: 'merge_request_event' },
    { CI_PIPELINE_SOURCE: 'schedule' },
    { CI_COMMIT_SHA: '0'.repeat(40) },
  ]) {
    const options = { ...f, env: { ...f.env, ...update } };
    assert.throws(() => succeed(options));
    assert.throws(() => publish(options));
  }
  assert.equal(git(f.root, '--git-dir', f.remote, 'for-each-ref'), '');
});

test('a deployment command that changes tracked source cannot create a success result', (t) => {
  const f = fixture(t);
  assert.throws(() => deploy([
    process.execPath, '-e', 'require("node:fs").writeFileSync("app.txt", "changed")',
  ], f), /추적 파일/);
  assert.equal(existsSync(path.join(f.cwd, receiptFile)), false);
});

test('missing credentials fail without publishing and preserve the deployment result', (t) => {
  const f = fixture(t);
  succeed(f);
  assert.throws(() => publish({ ...f, env: { ...f.env, RUPLE_GITHUB_TOKEN: '' } }), /RUPLE_GITHUB_TOKEN/);
  assert.equal(existsSync(path.join(f.cwd, receiptFile)), true);
  assert.equal(git(f.root, '--git-dir', f.remote, 'for-each-ref'), '');
});

test('HTTP authentication uses askpass and a rejected transfer preserves deployment success', async (t) => {
  const f = fixture(t);
  f.env.RUPLE_GITHUB_TOKEN = 'auth-probe-only';
  const probe = path.join(f.root, 'authentication-observed');
  const server = spawn(process.execPath, ['--input-type=module', '-e', `
    import http from 'node:http';
    import { writeFileSync } from 'node:fs';
    const expected = 'Basic ' + Buffer.from('x-access-token:' + process.env.RUPLE_GITHUB_TOKEN).toString('base64');
    http.createServer((request, response) => {
      if (request.headers.authorization === expected) {
        writeFileSync(process.env.PROBE_FILE, request.url);
        response.writeHead(503);
      } else {
        response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="local-fixture"' });
      }
      response.end();
    }).listen(0, '127.0.0.1', function () { console.log(this.address().port); });
  `], { env: { ...f.env, PROBE_FILE: probe }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => server.kill());
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Local authentication fixture did not start')), 5000);
    server.once('error', (error) => { clearTimeout(timeout); reject(error); });
    server.stdout.once('data', (data) => { clearTimeout(timeout); resolve(data.toString().trim()); });
  });
  succeed(f);
  const before = readFileSync(path.join(f.cwd, receiptFile), 'utf8');
  assert.throws(() => publish({ ...f, remote: `http://127.0.0.1:${port}/fixture.git` }), /GitHub 전송에 실패/);
  assert.equal(existsSync(probe), true);
  assert.equal(readFileSync(probe, 'utf8'), '/fixture.git/info/refs?service=git-receive-pack');
  assert.equal(readFileSync(path.join(f.cwd, receiptFile), 'utf8'), before);
  assert.equal(git(f.cwd, 'config', '--local', '--list').includes(f.env.RUPLE_GITHUB_TOKEN), false);
});

test('a stale retry cannot rewind GitHub, while a later successful deployment can advance it', (t) => {
  const f = fixture(t);
  succeed(f);
  publish(f);
  const first = f.env.CI_COMMIT_SHA;
  writeFileSync(path.join(f.cwd, 'app.txt'), 'second\n');
  git(f.cwd, 'commit', '-am', 'fixture: second');
  const second = git(f.cwd, 'rev-parse', 'HEAD');
  f.env = { ...f.env, CI_COMMIT_SHA: second, CI_PIPELINE_ID: '124' };
  succeed(f);
  publish(f);
  git(f.cwd, 'checkout', '--detach', first);
  f.env = { ...f.env, CI_COMMIT_SHA: first, CI_PIPELINE_ID: '123' };
  succeed(f);
  assert.throws(() => publish(f), /GitHub 전송에 실패/);
  assert.equal(git(f.root, '--git-dir', f.remote, 'rev-parse', 'master'), second);
  assert.equal(existsSync(path.join(f.cwd, receiptFile)), true);
});
