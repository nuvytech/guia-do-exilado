// Usage: node --no-warnings scripts/test-sync-upstream.mjs
// Weekly sync with the original (scripts/sync-upstream.mjs) in throwaway git repos: already up to date, clean merge, and a
// conflict (must abort the merge, leave the tree clean, and list the conflicted files). Nothing touches the network or GitHub.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collector } from './fixtures/test-harness.mjs';
import { merge, summary } from './sync-upstream.mjs';

const { ok, same, done } = collector('sincronização com o original');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gde-sync-'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (cwd, file, text) => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
};
const commit = (cwd, msg) => {
  git(cwd, 'add', '-A');
  git(cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', msg);
};

// A fresh pair: "upstream" (the original) and "fork" (this repository), sharing one first commit.
function pair(name) {
  const up = path.join(tmp, name + '-upstream');
  const fork = path.join(tmp, name + '-fork');
  fs.mkdirSync(up);
  git(up, 'init', '-q', '-b', 'main');
  write(up, 'a.txt', 'um\ndois\ntres\n');
  write(up, 'b.txt', 'b\n');
  commit(up, 'início');
  git(tmp, 'clone', '-q', up, fork);
  return { up, fork };
}

try {
  // 1. Nothing new in the original.
  {
    const { up, fork } = pair('em-dia');
    same(merge({ cwd: fork, url: up }), { state: 'up-to-date' }, 'sem novidade no original: em dia');
    same(git(fork, 'branch', '--list', 'sync/upstream'), '', 'em dia não cria o branch de sincronização');
  }

  // 2. New commits that do not touch what the fork changed: merged, nothing to resolve.
  {
    const { up, fork } = pair('limpo');
    write(fork, 'nuvy.txt', 'só da edição\n');
    commit(fork, 'edição');
    write(up, 'b.txt', 'b novo\n');
    commit(up, 'correção 1');
    write(up, 'c.txt', 'c\n');
    commit(up, 'correção 2');
    const r = merge({ cwd: fork, url: up });
    same({ state: r.state, behind: r.behind }, { state: 'merged', behind: 2 }, 'merge limpo');
    same(git(fork, 'rev-parse', '--abbrev-ref', 'HEAD'), 'sync/upstream', 'merge limpo deixa o branch de sincronização');
    ok(fs.existsSync(path.join(fork, 'nuvy.txt')) && fs.readFileSync(path.join(fork, 'c.txt'), 'utf8').replace(/\r\n/g, '\n') === 'c\n', 'merge limpo mantém a edição e traz o original');
    same(summary(r), '', 'merge limpo não gera resumo de conflito');
  }

  // 3. Conflict in a file both changed, plus a file the original deleted and the fork changed.
  {
    const { up, fork } = pair('conflito');
    write(fork, 'a.txt', 'um\nDOIS DA EDIÇÃO\ntres\n');
    write(fork, 'b.txt', 'b da edição\n');
    commit(fork, 'edição');
    const antes = git(fork, 'rev-parse', 'HEAD');
    write(up, 'a.txt', 'um\nDOIS DO ORIGINAL\ntres\n');
    git(up, 'rm', '-q', 'b.txt');
    commit(up, 'original muda e apaga');
    write(up, 'd.txt', 'd\n');
    commit(up, 'original traz d');
    const r = merge({ cwd: fork, url: up });
    same({ state: r.state, behind: r.behind }, { state: 'conflict', behind: 2 }, 'conflito é detectado');
    same(r.files, [{ file: 'a.txt', hunks: 1 }, { file: 'b.txt', hunks: 0 }], 'lista os arquivos em conflito, com os trechos');
    same(git(fork, 'status', '--porcelain'), '', 'o merge é abortado e a árvore fica limpa');
    same(git(fork, 'rev-parse', 'HEAD'), antes, 'o branch de sincronização não leva commit de conflito');
    const texto = summary(r);
    ok(texto.includes('2 commits atrás') && texto.includes('2 arquivos em conflito'), 'resumo diz quantos commits e arquivos');
    ok(texto.includes('`a.txt` (1 conflict hunk)') && texto.includes('`b.txt` (deleted or renamed on one side)'), 'resumo lista cada arquivo');
    ok(texto.includes('Nenhum PR foi aberto'), 'resumo diz que nenhum PR foi aberto');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}
done();
