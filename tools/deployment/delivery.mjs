import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const receiptFile = 'local-artifacts/deployment/success.json';
const githubRepository = 'https://github.com/devdubu/ruple.git';

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.error || result.status !== 0) throw new Error(`Git 조회에 실패했습니다: ${args[0]}`);
  return result.stdout.trim();
}

function context(cwd, env) {
  if (env.GITLAB_CI !== 'true' || env.CI_COMMIT_REF_PROTECTED !== 'true') {
    throw new Error('GitLab의 보호된 브랜치에서만 실행할 수 있습니다.');
  }
  if (!env.CI_DEFAULT_BRANCH || env.CI_COMMIT_BRANCH !== env.CI_DEFAULT_BRANCH) {
    throw new Error('기본 브랜치의 배포만 GitHub에 반영할 수 있습니다.');
  }
  if (!['push', 'web'].includes(env.CI_PIPELINE_SOURCE)) {
    throw new Error('기본 브랜치 push 또는 수동 실행 파이프라인만 허용합니다.');
  }
  for (const name of ['CI_PROJECT_ID', 'CI_PIPELINE_ID', 'CI_JOB_ID']) {
    if (!/^[1-9]\d*$/.test(env[name] ?? '')) throw new Error(`${name} 값이 필요합니다.`);
  }
  if (!env.RUPLE_DEPLOY_ENVIRONMENT?.trim()) throw new Error('배포 환경을 지정해야 합니다.');
  if (!/^[0-9a-f]{40}$/.test(env.CI_COMMIT_SHA ?? '')) throw new Error('배포 커밋 식별자가 올바르지 않습니다.');
  if (git(cwd, ['rev-parse', 'HEAD']) !== env.CI_COMMIT_SHA) {
    throw new Error('체크아웃한 커밋과 파이프라인의 배포 커밋이 다릅니다.');
  }
  if (git(cwd, ['status', '--porcelain', '--untracked-files=no'])) {
    throw new Error('추적 파일에 변경이 있습니다. 체크아웃한 커밋 그대로 실행해야 합니다.');
  }
  return {
    projectId: env.CI_PROJECT_ID,
    pipelineId: env.CI_PIPELINE_ID,
    sourceSha: env.CI_COMMIT_SHA,
    environment: env.RUPLE_DEPLOY_ENVIRONMENT,
  };
}

// 실제 배포 명령과 readiness 검증을 모두 수행하는 명령을 전달합니다.
// GitOps 선언 변경이나 이미지 게시만 성공한 명령을 배포 명령으로 사용하지 않습니다.
export function deploy(command, { cwd = process.cwd(), env = process.env } = {}) {
  const receipt = path.join(cwd, receiptFile);
  rmSync(receipt, { force: true });
  const deployment = context(cwd, env);
  if (!command.length || command[0].startsWith('-')) throw new Error('실제 배포 명령이 필요합니다.');
  const result = spawnSync(command[0], command.slice(1), { cwd, env, stdio: 'inherit' });
  if (result.error || result.status !== 0) {
    throw new Error('배포 명령이 실패하거나 중단됐습니다. 성공 결과를 만들지 않습니다.');
  }
  context(cwd, env);
  const record = {
    version: 1,
    status: 'succeeded',
    ...deployment,
    deployJobId: env.CI_JOB_ID,
    completedAt: new Date().toISOString(),
  };
  mkdirSync(path.dirname(receipt), { recursive: true });
  const pending = `${receipt}.${process.pid}.tmp`;
  writeFileSync(pending, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  renameSync(pending, receipt);
  return record;
}

export function publish({ cwd = process.cwd(), env = process.env, remote = githubRepository } = {}) {
  const deployment = context(cwd, env);
  let record;
  try {
    record = JSON.parse(readFileSync(path.join(cwd, receiptFile), 'utf8'));
  } catch {
    throw new Error('배포 성공 결과가 없습니다. GitHub 전송을 중단합니다.');
  }
  if (!record || record.version !== 1 || record.status !== 'succeeded'
      || !/^[1-9]\d*$/.test(record.deployJobId ?? '')
      || !Number.isFinite(Date.parse(record.completedAt))) {
    throw new Error('배포 성공 결과의 형식이 올바르지 않습니다.');
  }
  for (const [key, value] of Object.entries(deployment)) {
    if (record[key] !== value) throw new Error(`현재 배포와 성공 결과의 ${key} 값이 다릅니다.`);
  }
  if (git(cwd, ['rev-parse', '--is-shallow-repository']) !== 'false') {
    throw new Error('전체 이력이 필요합니다. GitLab 작업에 GIT_DEPTH: "0"을 설정하세요.');
  }
  if (!env.RUPLE_GITHUB_TOKEN || /\s/.test(env.RUPLE_GITHUB_TOKEN)) {
    throw new Error('보호된 GitLab 변수 RUPLE_GITHUB_TOKEN을 설정해야 합니다.');
  }
  const ref = `refs/heads/${env.CI_DEFAULT_BRANCH}`;
  git(cwd, ['check-ref-format', ref]);
  const scratch = mkdtempSync(path.join(tmpdir(), 'ruple-github-'));
  try {
    const askpass = path.join(scratch, 'askpass.sh');
    writeFileSync(askpass, `#!/bin/sh
case "$1" in
  *Username*) printf '%s\\n' 'x-access-token' ;;
  *Password*) printf '%s\\n' "$RUPLE_GITHUB_TOKEN" ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 });
    const result = spawnSync('git', [
      '-c', 'credential.helper=',
      '-c', 'http.followRedirects=false',
      '-c', 'push.followTags=false',
      'push', '--porcelain', '--no-follow-tags', remote, `${deployment.sourceSha}:${ref}`,
    ], {
      cwd,
      env: { ...env, LC_ALL: 'C', GIT_ASKPASS: askpass, GIT_TERMINAL_PROMPT: '0' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (result.error || result.status !== 0) {
      throw new Error('GitHub 전송에 실패했습니다. 인증·연결·브랜치 이력을 확인한 뒤 후속 작업만 재실행하세요. 배포 성공 결과는 유지됩니다.');
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return { sourceSha: deployment.sourceSha, ref };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action, separator, ...command] = process.argv.slice(2);
    if (action === 'deploy' && separator === '--') {
      const result = deploy(command);
      console.log(`배포 성공 결과 기록: ${result.sourceSha}`);
    } else if (action === 'publish' && separator === undefined) {
      const result = publish();
      console.log(`GitHub 전송 완료: ${result.sourceSha} -> ${result.ref}`);
    } else {
      throw new Error('사용법: delivery.mjs deploy -- <명령> [인자...] 또는 delivery.mjs publish');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
