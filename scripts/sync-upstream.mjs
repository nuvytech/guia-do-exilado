// Usage (workflow sync-upstream.yml): node scripts/sync-upstream.mjs
// Merges zahduk/guia-do-exilado (upstream/main) into a sync/upstream branch and opens the PR. On a conflict it does NOT open a
// PR: it aborts the merge, writes the conflicted files (and how far behind the edition is) to the job summary and exits 1, so the
// red run says what to resolve instead of only "failed". Env: SYNC_UPSTREAM_URL (default: the original), SYNC_NO_PUBLISH=1 (merge
// only: no push, no PR; used by scripts/test-sync-upstream.mjs), GITHUB_STEP_SUMMARY.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const ORIGINAL = 'https://github.com/zahduk/guia-do-exilado.git';
const BRANCH = 'sync/upstream';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitOk = (cwd, ...args) => {
  try {
    execFileSync('git', args, { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

// Files left unmerged, each with how many conflict hunks it has (0 = a delete/rename conflict, which has no markers).
export function conflicted(cwd) {
  const names = git(cwd, 'diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
  return names.map((file) => {
    let hunks = 0;
    try {
      hunks = (fs.readFileSync(`${cwd}/${file}`, 'utf8').match(/^<{7} /gm) ?? []).length;
    } catch {
      // deleted on one side: no file to count in
    }
    return { file, hunks };
  });
}

// { state: 'up-to-date' } | { state: 'merged', behind } | { state: 'conflict', behind, files }
export function merge({ cwd, url = ORIGINAL }) {
  git(cwd, 'config', 'user.name', 'github-actions[bot]');
  git(cwd, 'config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  if (!gitOk(cwd, 'remote', 'get-url', 'upstream')) git(cwd, 'remote', 'add', 'upstream', url);
  git(cwd, 'fetch', 'upstream', 'main', '--tags', '--force');
  if (gitOk(cwd, 'merge-base', '--is-ancestor', 'upstream/main', 'HEAD')) return { state: 'up-to-date' };
  const behind = Number(git(cwd, 'rev-list', '--count', 'HEAD..upstream/main'));
  git(cwd, 'checkout', '-B', BRANCH);
  if (gitOk(cwd, 'merge', '--no-edit', 'upstream/main')) return { state: 'merged', behind };
  const files = conflicted(cwd);
  git(cwd, 'merge', '--abort');
  return { state: 'conflict', behind, files };
}

export function summary(r) {
  if (r.state !== 'conflict') return '';
  const lines = r.files.map((f) => `- \`${f.file}\` (${f.hunks ? f.hunks + ' conflict hunk' + (f.hunks > 1 ? 's' : '') : 'deleted or renamed on one side'})`);
  return [
    '## Sincronização parada por conflito',
    '',
    `A edição NuvyTech está **${r.behind} commits atrás** do original e o merge de \`upstream/main\` tem **${r.files.length} arquivos em conflito**. Nenhum PR foi aberto, e os usuários seguem sem as correções do original.`,
    '',
    ...lines,
    '',
    'Para resolver: `git fetch upstream && git checkout -B sync/upstream origin/main && git merge upstream/main`, resolva, rode `npm run build` e `npm test`, abra o PR e publique `vX.Y.Z-nuvy.1`.',
    '',
  ].join('\n');
}

function main() {
  const r = merge({ cwd: process.cwd(), url: process.env.SYNC_UPSTREAM_URL || ORIGINAL });
  if (r.state === 'up-to-date') {
    console.log('Já está em dia.');
    return 0;
  }
  if (r.state === 'conflict') {
    const text = summary(r);
    console.log(text);
    console.log(`::error title=Conflito com o original::${r.files.length} arquivos em conflito, ${r.behind} commits atrás. Veja o resumo da execução.`);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    return 1;
  }
  if (process.env.SYNC_NO_PUBLISH === '1') return 0;
  const cwd = process.cwd();
  git(cwd, 'push', '-f', 'origin', BRANCH);
  const gh = (...args) => execFileSync('gh', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    gh('pr', 'view', BRANCH);
  } catch {
    gh(
      'pr', 'create', '--base', 'main', '--head', BRANCH,
      '--title', 'Sincronizar com o Guia do Exilado original',
      '--body', 'Correções novas de zahduk/guia-do-exilado. Depois de mesclar, suba a versão (ex.: vX.Y.Z-nuvy.1) e crie a tag para gerar a Release.',
    );
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
