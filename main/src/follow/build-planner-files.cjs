'use strict';
// Writes the planner files in the game's BuildPlanner folder. Only files with the app's author mark are ever replaced or removed:
// a planner build the player got elsewhere (Mobalytics, the game itself) is never touched.
const fs = require('node:fs');
const path = require('node:path');
const { isAppFile, altName, plannerFileName } = require('./build-planner.cjs');

const FOLDER = 'BuildPlanner';
const MAX_READ_BYTES = 2 * 1024 * 1024;

const plannerDir = (gameDir) => path.join(gameDir, FOLDER);

// 'none' = no file, 'app' = written by the app, 'other' = anybody else's (or unreadable: treated as not ours).
function ownerOf(file) {
  let st;
  try {
    st = fs.statSync(file);
  } catch (err) {
    return err?.code === 'ENOENT' ? 'none' : 'other';
  }
  if (!st.isFile() || st.size > MAX_READ_BYTES) return 'other';
  try {
    return isAppFile(fs.readFileSync(file, 'utf8')) ? 'app' : 'other';
  } catch {
    return 'other';
  }
}

function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

/**
 * entries: from buildToPlanner. previous: file names the app wrote for this build last time (removed when no longer made).
 * Returns the file names written and the ones left alone because another file had the name.
 */
function writePlannerFiles(dir, entries, previous = []) {
  fs.mkdirSync(dir, { recursive: true });
  const written = [];
  const conflicts = [];
  for (const e of entries) {
    let name = e.name;
    let file = e.file;
    if (ownerOf(path.join(dir, file)) === 'other') {
      name = altName(e.name);
      file = plannerFileName(name);
      if (ownerOf(path.join(dir, file)) === 'other' || written.includes(file)) {
        conflicts.push(e.file);
        continue;
      }
    }
    writeAtomic(path.join(dir, file), JSON.stringify({ ...e.json, name }));
    written.push(file);
  }
  const removed = [];
  for (const old of previous) {
    if (typeof old !== 'string' || old !== path.basename(old) || !old.endsWith('.build') || written.includes(old)) continue;
    const file = path.join(dir, old);
    if (ownerOf(file) !== 'app') continue;
    try {
      fs.rmSync(file, { force: true });
      removed.push(old);
    } catch {
      /* in use right now: stays until the next export */
    }
  }
  return { written, conflicts, removed };
}

Object.assign(exports, { FOLDER, plannerDir, writePlannerFiles });
