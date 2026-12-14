'use strict';
// "Export character data": copies what the app already knows into Documents\Guia do Exilado\exportacao, for other tools to read.
// Only plain facts are written: never config.ui keys, tokens or cookies.
const fs = require('node:fs');
const path = require('node:path');
const { app, shell } = require('electron');
const shared = require('./shared.cjs');
const { tr } = require('./lang.cjs');
const { itemLogFile } = require('./item-log.cjs');
const followStore = require('../follow/follow-store.cjs');

const writeJson = (file, data) => fs.promises.writeFile(file, JSON.stringify(data, null, 2) + '\n', 'utf8');

function buildData() {
  const id = shared.config?.follow?.activeId;
  if (!id) return null;
  const b = followStore.loadBuild(id);
  if (!b) return null;
  // Required here, not at the top: ipc.cjs loads this file early and follow-window may not be built yet.
  const idx = require('../windowing/follow-window.cjs').publishedStage();
  const stage = idx >= 0 ? b.stages?.[idx] : null;
  return {
    id: b.id,
    name: b.name,
    className: b.className,
    ascendancy: b.ascendancy,
    sourceKind: b.source?.kind ?? '',
    url: b.source?.url ?? '',
    stage: stage ? { index: idx + 1, total: b.stages.length, title: stage.title, level: stage.userLevel ?? stage.level } : null,
  };
}

async function exportCharacterData(exportsRoot) {
  const dir = path.join(exportsRoot, 'exportacao');
  await fs.promises.mkdir(dir, { recursive: true });
  const exportedAt = new Date().toISOString();

  const itemLog = itemLogFile();
  if (fs.existsSync(itemLog)) await fs.promises.copyFile(itemLog, path.join(dir, 'itens-copiados.txt'));
  else {
    const msg = tr(
      'Nenhum item foi copiado ainda. Ligue a opção "Debug: salvar itens copiados" nas configurações e use Ctrl+C ou CapsLock sobre itens no jogo.',
      'No item has been copied yet. Turn on the "Debug: save copied items" option in settings and use Ctrl+C or CapsLock on items in the game.',
    );
    await fs.promises.writeFile(path.join(dir, 'itens-copiados.txt'), msg + '\n', 'utf8');
  }

  const c = shared.game?.character;
  await writeJson(path.join(dir, 'personagem.json'), {
    exportedAt,
    appVersion: app.getVersion(),
    name: c?.name || shared.config?.log?.character || '',
    className: c?.className ?? '',
    level: c?.level ?? null,
    league: shared.config?.price?.league ?? '',
    area: shared.game?.area ?? null,
  });

  const build = buildData();
  await writeJson(path.join(dir, 'build.json'), { exportedAt, appVersion: app.getVersion(), build });

  await shell.openPath(dir);
  return dir;
}

Object.assign(exports, { exportCharacterData });
