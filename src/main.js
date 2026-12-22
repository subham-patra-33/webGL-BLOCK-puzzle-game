import './style.css';
import { BOARD_SIZE, BLOCK_PALETTE, SHAPES, STORAGE_KEYS } from './constants.js';
import { SoundEngine } from './audio.js';
import { SceneManager } from './webgl/SceneManager.js';

// DOM Elements
const loadingScreenEl = document.querySelector('#loadingScreen');
const loadingFillEl = document.querySelector('#loadingFill');
const loadingStatusEl = document.querySelector('#loadingStatus');
const boardStageEl = document.querySelector('#boardStage');
const boardFallbackEl = document.querySelector('#boardFallback');
const toastLayerEl = document.querySelector('#toastLayer');
const trayEl = document.querySelector('#tray');
const trayHintEl = document.querySelector('#trayHint');
const scoreEl = document.querySelector('#score');
const bestEl = document.querySelector('#best');
const linesEl = document.querySelector('#lines');
const comboEl = document.querySelector('#combo');
const linesMobileEl = document.querySelector('#linesMobile');
const comboMobileEl = document.querySelector('#comboMobile');
const rendererBadgeEl = document.querySelector('#rendererBadge');
const gameOverEl = document.querySelector('#gameOver');
const newBestBadgeEl = document.querySelector('#newBestBadge');
const finalScoreEl = document.querySelector('#finalScore');
const finalBestEl = document.querySelector('#finalBest');
const finalLinesEl = document.querySelector('#finalLines');
const finalComboEl = document.querySelector('#finalCombo');
const contextBannerEl = document.querySelector('#contextBanner');
const soundBtn = document.querySelector('#soundBtn');
const soundIconOn = document.querySelector('#soundIconOn');
const soundIconOff = document.querySelector('#soundIconOff');
const helpDialog = document.querySelector('#helpDialog');

// Persistence helpers
function readStorage(key, fallback) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val;
  } catch {
    return fallback;
  }
}

function writeStorage(key, val) {
  try {
    localStorage.setItem(key, String(val));
  } catch {
    // Ignore storage errors in private browsing
  }
}

// Game State
let grid = [];
let colorGrid = [];
let score = 0;
let displayedScore = 0;
let scoreAnimRaf = 0;
let lines = 0;
let best = Number(readStorage(STORAGE_KEYS.BEST, 0)) || 0;
let runStartBest = best;
let bestCombo = 0;
let pieces = [];
let selected = null;
let gameEnded = false;

// Drag State
let activeDrag = null;
let suppressClickUntil = 0;
let dragGhostEl = null;

// Subsystems
const sound = new SoundEngine(readStorage(STORAGE_KEYS.SOUND, '1') !== '0');
let usingWebGL = false;

const sceneManager = new SceneManager({
  stageEl: boardStageEl,
  onContextLost: () => {
    usingWebGL = false;
    updateRendererMode();
    contextBannerEl.classList.remove('hidden');
    syncFallbackBoard();
  },
  onContextRestored: () => {
    usingWebGL = true;
    updateRendererMode();
    contextBannerEl.classList.add('hidden');
    sceneManager.syncBoard(grid, colorGrid);
  },
});

// Initialize Sound UI
function updateSoundUI() {
  soundIconOn.classList.toggle('hidden', !sound.enabled);
  soundIconOff.classList.toggle('hidden', sound.enabled);
  soundBtn.setAttribute('aria-pressed', String(sound.enabled));
  soundBtn.setAttribute('aria-label', sound.enabled ? 'Mute sound' : 'Enable sound');
}

function updateRendererMode() {
  boardFallbackEl.classList.toggle('hidden', usingWebGL);
  rendererBadgeEl.textContent = usingWebGL ? '3D' : '2D';
}

// 2D Fallback Board
function buildFallbackBoard() {
  boardFallbackEl.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'cell';
      cell.dataset.x = String(x);
      cell.dataset.y = String(y);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('aria-label', `Row ${y + 1}, column ${x + 1}`);
      frag.appendChild(cell);
    }
  }
  boardFallbackEl.appendChild(frag);
}

function syncFallbackBoard(previewPositions = null, valid = true, wouldClearSet = null) {
  if (usingWebGL) return;
  const cells = boardFallbackEl.children;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    const x = Number(cell.dataset.x);
    const y = Number(cell.dataset.y);
    const occupied = grid[y][x];
    cell.className = 'cell';
    if (occupied) {
      cell.classList.add('filled');
      cell.style.setProperty('--cell-color', BLOCK_PALETTE[colorGrid[y][x]].hex);
    } else {
      cell.style.removeProperty('--cell-color');
    }
    if (wouldClearSet && wouldClearSet.has(`${y},${x}`)) {
      cell.classList.add('would-clear');
    }
    if (previewPositions && previewPositions.some(([px, py]) => px === x && py === y)) {
      cell.classList.add(valid ? 'preview' : 'invalid');
    }
  }
}

// Piece generation
function getRandomPiece() {
  const shape = SHAPES[Math.floor(Math.random() * SHAPES.length)];
  const colorIndex = Math.floor(Math.random() * BLOCK_PALETTE.length);
  return { shape, colorIndex, used: false };
}

function getShapeBounds(shape) {
  let maxX = 0;
  let maxY = 0;
  for (const [dx, dy] of shape) {
    if (dx > maxX) maxX = dx;
    if (dy > maxY) maxY = dy;
  }
  return { width: maxX + 1, height: maxY + 1 };
}

function canPlace(shape, x, y) {
  return shape.every(([dx, dy]) => {
    const nx = x + dx;
    const ny = y + dy;
    return nx >= 0 && nx < BOARD_SIZE && ny >= 0 && ny < BOARD_SIZE && !grid[ny][nx];
  });
}

function canPlaceAnywhere(shape) {
  for (let y = 0; y < BOARD_SIZE; y++) {
    for (let x = 0; x < BOARD_SIZE; x++) {
      if (canPlace(shape, x, y)) return true;
    }
  }
  return false;
}

function getWouldClearSet(shape, anchorX, anchorY) {
  if (!canPlace(shape, anchorX, anchorY)) return null;
  const placed = new Set(shape.map(([dx, dy]) => `${anchorY + dy},${anchorX + dx}`));
  const clearSet = new Set();

  for (let r = 0; r < BOARD_SIZE; r++) {
    let full = true;
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (!grid[r][c] && !placed.has(`${r},${c}`)) {
        full = false;
        break;
      }
    }
    if (full) {
      for (let c = 0; c < BOARD_SIZE; c++) clearSet.add(`${r},${c}`);
    }
  }

  for (let c = 0; c < BOARD_SIZE; c++) {
    let full = true;
    for (let r = 0; r < BOARD_SIZE; r++) {
      if (!grid[r][c] && !placed.has(`${r},${c}`)) {
        full = false;
        break;
      }
    }
    if (full) {
      for (let r = 0; r < BOARD_SIZE; r++) clearSet.add(`${r},${c}`);
    }
  }

  return clearSet.size > 0 ? clearSet : null;
}

function dealNewPieces() {
  pieces = [getRandomPiece(), getRandomPiece(), getRandomPiece()];
  selected = null;
  renderTray();
}

function createPieceGridEl(piece) {
  const { width, height } = getShapeBounds(piece.shape);
  const palette = BLOCK_PALETTE[piece.colorIndex];
  const gridBox = document.createElement('span');
  gridBox.className = 'piece-grid';
  gridBox.style.gridTemplateColumns = `repeat(${width}, auto)`;
  gridBox.style.setProperty('--piece-color', palette.hex);
  gridBox.style.setProperty('--piece-side', palette.side);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = document.createElement('i');
      cell.className = 'mini-cell';
      if (!piece.shape.some(([px, py]) => px === x && py === y)) {
        cell.style.visibility = 'hidden';
      }
      gridBox.appendChild(cell);
    }
  }
  return gridBox;
}

function createPieceVisualEl(piece) {
  if (usingWebGL) {
    const thumbUrl = sceneManager.renderPieceThumbnail(piece.shape, piece.colorIndex);
    if (thumbUrl) {
      const img = document.createElement('img');
      img.className = 'piece-thumb';
      img.src = thumbUrl;
      img.alt = '';
      img.draggable = false;
      return img;
    }
  }
  return createPieceGridEl(piece);
}

function renderTray() {
  trayEl.innerHTML = '';
  const frag = document.createDocumentFragment();

  pieces.forEach((piece, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'piece';
    btn.dataset.index = String(i);
    if (piece.used) {
      btn.classList.add('used');
      btn.disabled = true;
    } else if (!canPlaceAnywhere(piece.shape)) {
      btn.classList.add('unplayable');
    }
    if (selected === i) {
      btn.classList.add('selected');
    }
    if (activeDrag && activeDrag.index === i) {
      btn.classList.add('dragging');
    }

    btn.setAttribute('aria-label', `Piece ${i + 1}${piece.used ? ' (used)' : ''}`);
    btn.appendChild(createPieceVisualEl(piece));

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (piece.used || gameEnded || activeDrag) return;
      e.preventDefault();

      const rect = btn.getBoundingClientRect();
      activeDrag = {
        index: i,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        btnEl: btn,
        originRect: rect,
      };
    });

    frag.appendChild(btn);
  });

  trayEl.appendChild(frag);
  updateTrayHint();
}

function updateTrayHint() {
  if (gameEnded) {
    trayHintEl.textContent = 'Run complete';
  } else if (activeDrag && activeDrag.moved) {
    trayHintEl.textContent = 'Release to place on board';
  } else if (selected !== null) {
    trayHintEl.textContent = 'Tap an empty cell to place (Esc to cancel)';
  } else {
    trayHintEl.textContent = 'Drag or tap a piece to place';
  }
}

// Coordinate conversion: center the piece on the pointer
function getAnchorFromPoint(piece, clientX, clientY, pointerType) {
  // Lift slightly on touch so the user's finger doesn't occlude the piece
  const offsetY = pointerType === 'touch' ? -58 : 0;
  const targetX = clientX;
  const targetY = clientY + offsetY;

  let raw = null;
  if (usingWebGL) {
    raw = sceneManager.screenToGrid(targetX, targetY);
  } else {
    const rect = boardFallbackEl.getBoundingClientRect();
    if (
      targetX >= rect.left - 36 &&
      targetX <= rect.right + 36 &&
      targetY >= rect.top - 36 &&
      targetY <= rect.bottom + 36
    ) {
      const cellW = rect.width / BOARD_SIZE;
      const cellH = rect.height / BOARD_SIZE;
      raw = {
        x: Math.floor((targetX - rect.left) / cellW),
        y: Math.floor((targetY - rect.top) / cellH),
      };
    }
  }

  if (!raw) return null;

  const { width, height } = getShapeBounds(piece.shape);
  const anchorX = raw.x - Math.floor(width / 2);
  const anchorY = raw.y - Math.floor(height / 2);
  return { x: anchorX, y: anchorY };
}

function clearPreview() {
  if (usingWebGL) {
    sceneManager.setPreview(null, true, null);
  } else {
    syncFallbackBoard(null, true, null);
  }
}

function showPreviewForPiece(piece, anchor) {
  if (!anchor) {
    clearPreview();
    return;
  }
  const positions = piece.shape.map(([dx, dy]) => [anchor.x + dx, anchor.y + dy]);
  const valid = canPlace(piece.shape, anchor.x, anchor.y);
  const wouldClear = valid ? getWouldClearSet(piece.shape, anchor.x, anchor.y) : null;

  if (usingWebGL) {
    sceneManager.setPreview(positions, valid, wouldClear);
  } else {
    syncFallbackBoard(positions, valid, wouldClear);
  }
}

function createDragGhost(piece, x, y) {
  removeDragGhost();
  const el = document.createElement('div');
  el.className = 'drag-ghost';
  el.appendChild(createPieceGridEl(piece));
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  document.body.appendChild(el);
  dragGhostEl = el;
}

function removeDragGhost() {
  if (dragGhostEl) {
    dragGhostEl.remove();
    dragGhostEl = null;
  }
}

// Toast notifications
function spawnToast(mainText, subText = '', variant = '') {
  const el = document.createElement('div');
  el.className = `toast ${variant}`.trim();
  el.innerHTML = `<span class="toast-main">${mainText}</span>${subText ? `<span class="toast-sub">${subText}</span>` : ''}`;
  toastLayerEl.appendChild(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
}

// Score animation
function animateScoreTo(target) {
  if (scoreAnimRaf) cancelAnimationFrame(scoreAnimRaf);
  const start = displayedScore;
  const diff = target - start;
  if (diff <= 0) {
    displayedScore = target;
    scoreEl.textContent = String(target);
    return;
  }

  scoreEl.classList.add('bump');
  setTimeout(() => scoreEl.classList.remove('bump'), 180);

  const duration = Math.min(360, 140 + diff * 3);
  const startTime = performance.now();

  const step = (now) => {
    const t = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    displayedScore = Math.round(start + diff * eased);
    scoreEl.textContent = String(displayedScore);
    if (t < 1) {
      scoreAnimRaf = requestAnimationFrame(step);
    } else {
      scoreAnimRaf = 0;
    }
  };
  scoreAnimRaf = requestAnimationFrame(step);
}

function updateStats(animateScore = false) {
  if (animateScore) {
    animateScoreTo(score);
  } else {
    displayedScore = score;
    scoreEl.textContent = String(score);
  }

  if (score > best) {
    best = score;
    writeStorage(STORAGE_KEYS.BEST, best);
  }
  bestEl.textContent = String(best);
  linesEl.textContent = String(lines);
  comboEl.textContent = `${bestCombo}×`;
  linesMobileEl.textContent = String(lines);
  comboMobileEl.textContent = `${bestCombo}×`;
}

// Placement & Clearing Logic
function placePiece(index, anchorX, anchorY) {
  const piece = pieces[index];
  if (!piece || piece.used || gameEnded) return false;

  if (!canPlace(piece.shape, anchorX, anchorY)) {
    sound.playInvalid();
    return false;
  }

  const placedCells = piece.shape.map(([dx, dy]) => [anchorX + dx, anchorY + dy]);
  for (const [cx, cy] of placedCells) {
    grid[cy][cx] = 1;
    colorGrid[cy][cx] = piece.colorIndex;
  }

  piece.used = true;
  let gained = placedCells.length;
  score += gained;

  if (usingWebGL) {
    sceneManager.placeBlocks(placedCells, piece.colorIndex);
  }

  // Detect full rows and columns
  const fullRows = [];
  const fullCols = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    if (grid[r].every(Boolean)) fullRows.push(r);
  }
  for (let c = 0; c < BOARD_SIZE; c++) {
    if (grid.every((row) => row[c])) fullCols.push(c);
  }

  const cleared = new Set();
  fullRows.forEach((r) => {
    for (let c = 0; c < BOARD_SIZE; c++) cleared.add(`${r},${c}`);
  });
  fullCols.forEach((c) => {
    for (let r = 0; r < BOARD_SIZE; r++) cleared.add(`${r},${c}`);
  });

  if (cleared.size > 0) {
    const combo = fullRows.length + fullCols.length;
    const bonus = cleared.size * 2 + combo * 10;
    score += bonus;
    gained += bonus;
    lines += combo;
    bestCombo = Math.max(bestCombo, combo);

    const clearedKeys = Array.from(cleared);
    if (usingWebGL) {
      sceneManager.clearLines(clearedKeys, combo);
    }

    for (const key of clearedKeys) {
      const [r, c] = key.split(',').map(Number);
      grid[r][c] = 0;
    }

    sound.playClear(combo);

    if (combo >= 3) {
      spawnToast(`${combo}× COMBO!`, `+${gained} PTS`, 'mega');
    } else if (combo === 2) {
      spawnToast('DOUBLE CLEAR!', `+${gained} PTS`, 'combo');
    } else {
      spawnToast('LINE CLEAR', `+${gained} PTS`, 'combo');
    }
  } else {
    sound.playPlace(placedCells.length);
  }

  clearPreview();
  if (!usingWebGL) syncFallbackBoard();
  updateStats(true);

  if (pieces.every((p) => p.used)) {
    dealNewPieces();
  } else {
    selected = null;
    renderTray();
  }

  if (!hasAnyValidMove()) {
    triggerGameOver();
  }

  return true;
}

function hasAnyValidMove() {
  return pieces.some((p) => !p.used && canPlaceAnywhere(p.shape));
}

function triggerGameOver() {
  gameEnded = true;
  clearPreview();
  sound.playGameOver();

  const isNewBest = score > runStartBest && score > 0;
  newBestBadgeEl.classList.toggle('hidden', !isNewBest);
  finalScoreEl.textContent = String(score);
  finalBestEl.textContent = String(best);
  finalLinesEl.textContent = String(lines);
  finalComboEl.textContent = `${bestCombo}×`;
  gameOverEl.classList.remove('hidden');
  updateTrayHint();
}

function restartGame() {
  activeDrag = null;
  removeDragGhost();
  if (usingWebGL) {
    sceneManager.clearFloatingPiece();
    sceneManager.setPreview(null, true, null);
  }

  grid = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
  colorGrid = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
  score = 0;
  lines = 0;
  bestCombo = 0;
  selected = null;
  gameEnded = false;
  best = Number(readStorage(STORAGE_KEYS.BEST, 0)) || 0;
  runStartBest = best;

  gameOverEl.classList.add('hidden');
  updateStats(false);
  dealNewPieces();
  if (usingWebGL) {
    sceneManager.syncBoard(grid, colorGrid);
  } else {
    syncFallbackBoard();
  }
}

// Global Pointer Events for Smooth Drag-and-Drop & Parallax
document.addEventListener('pointermove', (e) => {
  if (usingWebGL && e.pointerType === 'mouse') {
    sceneManager.setPointerParallax(e.clientX, e.clientY);
  }

  if (activeDrag && e.pointerId === activeDrag.pointerId) {
    const dx = e.clientX - activeDrag.startX;
    const dy = e.clientY - activeDrag.startY;
    if (!activeDrag.moved && Math.hypot(dx, dy) > 8) {
      activeDrag.moved = true;
      selected = activeDrag.index;
      activeDrag.btnEl.classList.add('dragging');
      sound.playPickup();
      updateTrayHint();

      const piece = pieces[activeDrag.index];
      const offsetY = activeDrag.pointerType === 'touch' ? -58 : 0;
      if (usingWebGL) {
        sceneManager.startFloatingPiece(piece.shape, piece.colorIndex, e.clientX, e.clientY + offsetY);
      } else {
        createDragGhost(piece, e.clientX, e.clientY + offsetY);
      }
    }

    if (activeDrag.moved) {
      e.preventDefault();
      const piece = pieces[activeDrag.index];
      const offsetY = activeDrag.pointerType === 'touch' ? -58 : 0;
      if (usingWebGL) {
        sceneManager.updateFloatingPiece(e.clientX, e.clientY + offsetY);
      } else if (dragGhostEl) {
        dragGhostEl.style.left = `${e.clientX}px`;
        dragGhostEl.style.top = `${e.clientY + offsetY}px`;
      }
      const anchor = getAnchorFromPoint(piece, e.clientX, e.clientY, activeDrag.pointerType);
      showPreviewForPiece(piece, anchor);
    }
    return;
  }

  // Hover preview when a piece is selected via tap
  if (selected !== null && !gameEnded && e.pointerType === 'mouse') {
    const piece = pieces[selected];
    if (piece && !piece.used) {
      const anchor = getAnchorFromPoint(piece, e.clientX, e.clientY, 'mouse');
      showPreviewForPiece(piece, anchor);
    }
  }
}, { passive: false });

document.addEventListener('pointerup', (e) => {
  if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;

  const drag = activeDrag;
  activeDrag = null;
  removeDragGhost();

  if (usingWebGL) {
    sceneManager.clearFloatingPiece();
  }

  if (drag.moved) {
    suppressClickUntil = performance.now() + 260;
    const piece = pieces[drag.index];
    const anchor = getAnchorFromPoint(piece, e.clientX, e.clientY, drag.pointerType);
    clearPreview();
    if (anchor && canPlace(piece.shape, anchor.x, anchor.y)) {
      placePiece(drag.index, anchor.x, anchor.y);
    } else {
      selected = null;
      renderTray();
    }
  } else {
    // Treat as a tap/click to toggle piece selection
    sound.playClick();
    selected = selected === drag.index ? null : drag.index;
    clearPreview();
    renderTray();
  }
});

document.addEventListener('pointercancel', (e) => {
  if (!activeDrag || e.pointerId !== activeDrag.pointerId) return;
  activeDrag = null;
  removeDragGhost();
  if (usingWebGL) sceneManager.clearFloatingPiece();
  clearPreview();
  renderTray();
});

// Tap-to-place on the board stage
boardStageEl.addEventListener('click', (e) => {
  if (performance.now() < suppressClickUntil) return;
  if (selected === null || gameEnded) return;
  const piece = pieces[selected];
  if (!piece || piece.used) return;

  const anchor = getAnchorFromPoint(piece, e.clientX, e.clientY, 'mouse');
  if (anchor) {
    placePiece(selected, anchor.x, anchor.y);
  }
});

// Controls
document.querySelector('#restartBtn').addEventListener('click', () => {
  sound.playClick();
  restartGame();
});

document.querySelector('#playAgainBtn').addEventListener('click', () => {
  sound.playClick();
  restartGame();
});

soundBtn.addEventListener('click', () => {
  sound.setEnabled(!sound.enabled);
  writeStorage(STORAGE_KEYS.SOUND, sound.enabled ? '1' : '0');
  updateSoundUI();
  if (sound.enabled) sound.playClick();
});

document.querySelector('#helpBtn').addEventListener('click', () => {
  sound.playClick();
  if (typeof helpDialog.showModal === 'function') {
    helpDialog.showModal();
  }
});

document.querySelector('#closeHelp').addEventListener('click', () => {
  sound.playClick();
  helpDialog.close();
});

document.querySelector('#gotItBtn').addEventListener('click', () => {
  sound.playClick();
  helpDialog.close();
});

// Close dialog on backdrop click
helpDialog.addEventListener('click', (e) => {
  if (e.target === helpDialog) helpDialog.close();
});

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  const key = e.key.toLowerCase();
  if (key === 'r' && !e.metaKey && !e.ctrlKey) {
    sound.playClick();
    restartGame();
  } else if (key === 'm' && !e.metaKey && !e.ctrlKey) {
    sound.setEnabled(!sound.enabled);
    writeStorage(STORAGE_KEYS.SOUND, sound.enabled ? '1' : '0');
    updateSoundUI();
  } else if (key === 'escape' && selected !== null) {
    selected = null;
    clearPreview();
    renderTray();
  }
});

let resizeRaf = 0;
function scheduleResize() {
  if (!usingWebGL || resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    sceneManager.resize();
  });
}

window.addEventListener('resize', scheduleResize, { passive: true });
window.addEventListener('orientationchange', () => {
  setTimeout(scheduleResize, 120);
}, { passive: true });

let stageObserver = null;
if (typeof ResizeObserver !== 'undefined') {
  stageObserver = new ResizeObserver(scheduleResize);
  stageObserver.observe(boardStageEl);
}

window.addEventListener('pagehide', () => {
  if (stageObserver) {
    stageObserver.disconnect();
    stageObserver = null;
  }
  if (resizeRaf) {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = 0;
  }
  if (scoreAnimRaf) {
    cancelAnimationFrame(scoreAnimRaf);
    scoreAnimRaf = 0;
  }
  sceneManager.dispose();
  sound.dispose();
});

function setLoadingProgress(percent, status) {
  if (loadingFillEl) loadingFillEl.style.width = `${Math.min(100, Math.max(0, percent))}%`;
  if (loadingStatusEl && status) loadingStatusEl.textContent = status;
}

// Boot sequence with real milestone progress (no fake timers)
setLoadingProgress(5, 'PREPARING BOARD');
buildFallbackBoard();
updateSoundUI();
usingWebGL = sceneManager.init(setLoadingProgress);
updateRendererMode();

if (!usingWebGL) {
  contextBannerEl.textContent = 'WebGL is unavailable on this browser/device — playing in 2D fallback mode.';
  contextBannerEl.classList.remove('hidden');
}

setLoadingProgress(96, 'LOADING INITIAL PIECES');
restartGame();
setLoadingProgress(100, 'READY');

requestAnimationFrame(() => {
  if (usingWebGL) sceneManager.resize();
  if (loadingScreenEl) {
    loadingScreenEl.setAttribute('aria-busy', 'false');
    loadingScreenEl.classList.add('is-done');
    loadingScreenEl.addEventListener('transitionend', () => loadingScreenEl.remove(), { once: true });
    // Safety cleanup in case reduced motion skips transitionend
    setTimeout(() => {
      if (loadingScreenEl.parentNode) loadingScreenEl.remove();
    }, 520);
  }
});
