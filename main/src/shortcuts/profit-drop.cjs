'use strict';
// Profit session: an item the player copies in the game is offered to the main window, which asks before adding it.
// Nothing new is read here: clipboard-watch hands over the copy it already read because of the player's key press.
const { ipcMain } = require('electron');
const shared = require('../app/shared.cjs');
const overlays = require('../windowing/overlays.cjs');

// The same item copied again (Ctrl+C, then the price key) is offered once.
const REPEAT_MS = 5000;

let watching = false;
let lastText = '';
let lastAt = 0;

function profitWatching() {
  return watching;
}

function offerDrop(text) {
  if (!watching || !text) return;
  const now = Date.now();
  if (text === lastText && now - lastAt < REPEAT_MS) return;
  lastText = text;
  lastAt = now;
  overlays.send(shared.mainWin, 'profit:drop', text);
}

// onChange restarts the clipboard watch when only the profit session needs it.
function registerProfitIpc(onChange) {
  ipcMain.on('profit:watch', (_e, on) => {
    const next = on === true;
    if (next === watching) return;
    watching = next;
    lastText = '';
    onChange?.();
  });
}

Object.assign(exports, { offerDrop, profitWatching, registerProfitIpc });
