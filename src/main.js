import './style.css';
import { BOARD_SIZE, BLOCK_PALETTE, SHAPES, STORAGE_KEYS } from './constants.js';
import { SoundEngine } from './audio.js';
import { BoardRenderer2D } from './canvas/BoardRenderer2D.js';
import { initAnalytics, trackEvent } from './services/analytics.js';
import { LeaderboardClient, getPlayerId, getPlayerName, setPlayerName } from './services/leaderboard.js';
import { AD_CONFIG } from './config/adConfig.js';
import {
  AD_SLOTS,
  initializeAds,
  isAdAvailable,
  mountAdSlot,
  recordCompletedSession,
  registerAudioHooks,
  showInterstitialAd,
  showRewardedAd,
} from './services/ads.js';

// DOM Elements
const loadingScreenEl = document.querySelector('#loadingScreen');
const loadingFillEl = document.querySelector('#loadingFill');
const loadingPercentEl = document.querySelector('#loadingPercent');
const loadingStatusEl = document.querySelector('#loadingStatus');
const loadingErrorEl = document.querySelector('#loadingError');
const loadingRetryBtn = document.querySelector('#loadingRetryBtn');
const gameWindowEl = document.querySelector('#gameWindow');
const maximizeBtn = document.querySelector('#maximizeBtn');
const iconMaximize = document.querySelector('#iconMaximize');
const iconRestore = document.querySelector('#iconRestore');
const boardStageEl = document.querySelector('#boardStage');
const toastLayerEl = document.querySelector('#toastLayer');
const trayEl = document.querySelector('#tray');
const trayHintEl = document.querySelector('#trayHint');
const scoreEl = document.querySelector('#score');
const bestEl = document.querySelector('#best');
const linesEl = document.querySelector('#lines');
const comboEl = document.querySelector('#combo');
const linesMobileEl = document.querySelector('#linesMobile');
const comboMobileEl = document.querySelector('#comboMobile');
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
const leaderboardDialog = document.querySelector('#leaderboardDialog');
const leaderboardBtn = document.querySelector('#leaderboardBtn');
const gameOverLeaderboardBtn = document.querySelector('#gameOverLeaderboardBtn');
const closeLeaderboardBtn = document.querySelector('#closeLeaderboard');
const lbTabs = Array.from(document.querySelectorAll('.lb-tab'));
const lbMyRankEl = document.querySelector('#lbMyRank');
const lbMyGlobalBestEl = document.querySelector('#lbMyGlobalBest');
const lbMyLocalBestEl = document.querySelector('#lbMyLocalBest');
const lbProfileForm = document.querySelector('#lbProfileForm');
const lbProfileInput = document.querySelector('#lbProfileInput');
const lbStatusEl = document.querySelector('#lbStatus');
const lbListEl = document.querySelector('#lbList');
const gameOverNameForm = document.querySelector('#gameOverNameForm');
const gameOverNameInput = document.querySelector('#gameOverNameInput');
const gameOverSubmitStatus = document.querySelector('#gameOverSubmitStatus');
const adGameOverSlot = document.querySelector('#adGameOverSlot');
const adBannerSlot = document.querySelector('#adBannerSlot');
const rewardPanelEl = document.querySelector('#rewardPanel');
const watchAdContinueBtn = document.querySelector('#watchAdContinueBtn');
const rewardStatusEl = document.querySelector('#rewardStatus');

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

// Window State
let windowState = 'normal';
let windowResizeTrackId = 0;

// Subsystems
initAnalytics();
initializeAds();
const sound = new SoundEngine(readStorage(STORAGE_KEYS.SOUND, '1') !== '0');
let soundEnabledBeforeAd = null;
registerAudioHooks({
  onBeforeAd: () => {
    soundEnabledBeforeAd = sound.enabled;
    sound.setEnabled(false);
  },
  onAfterAd: () => {
    if (soundEnabledBeforeAd !== null) {
      sound.setEnabled(soundEnabledBeforeAd);
      soundEnabledBeforeAd = null;
    }
  },
});
const renderer = new BoardRenderer2D({ stageEl: boardStageEl });
const leaderboard = new LeaderboardClient('block-puzzle');

// Leaderboard, Ad & Telemetry State
let placementsCount = 0;
let leaderboardPeriod = 'all';
let pendingSubmission = null;
let lbRefreshTimer = null;
let hasStartedRun = false;
let continueUsedThisRun = false;
let sessionCountedForRun = false;
let adInProgress = false;

// Sound UI
function updateSoundUI() {
  soundIconOn.classList.toggle('hidden', !sound.enabled);
  soundIconOff.classList.toggle('hidden', sound.enabled);
  soundBtn.setAttribute('aria-pressed', String(sound.enabled));
  soundBtn.setAttribute('aria-label', sound.enabled ? 'Mute sound' : 'Enable sound');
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
  const gridBox = document.createElement('span');
  gridBox.className = 'piece-grid';
  gridBox.style.gridTemplateColumns = `repeat(${width}, auto)`;
  gridBox.style.setProperty('--piece-color', BLOCK_PALETTE[piece.colorIndex].hex);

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
    btn.appendChild(createPieceGridEl(piece));

    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (piece.used || gameEnded || activeDrag) return;
      e.preventDefault();

      activeDrag = {
        index: i,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        btnEl: btn,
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
    trayHintEl.textContent = 'Release to place on grid';
  } else if (selected !== null) {
    trayHintEl.textContent = 'Tap an empty cell to place (Esc to cancel)';
  } else {
    trayHintEl.textContent = 'Drag or tap a piece to place';
  }
}

function getAnchorFromPoint(piece, clientX, clientY, pointerType) {
  const offsetY = pointerType === 'touch' ? -56 : 0;
  const raw = renderer.screenToGrid(clientX, clientY + offsetY);
  if (!raw) return null;

  const { width, height } = getShapeBounds(piece.shape);
  return {
    x: raw.x - Math.floor(width / 2),
    y: raw.y - Math.floor(height / 2),
  };
}

function clearPreview() {
  renderer.setPreview(null, true, null);
}

function showPreviewForPiece(piece, anchor) {
  if (!anchor) {
    clearPreview();
    return;
  }
  const positions = piece.shape.map(([dx, dy]) => [anchor.x + dx, anchor.y + dy]);
  const valid = canPlace(piece.shape, anchor.x, anchor.y);
  const wouldClear = valid ? getWouldClearSet(piece.shape, anchor.x, anchor.y) : null;
  renderer.setPreview(positions, valid, wouldClear);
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

function spawnToast(mainText, subText = '', variant = '') {
  const el = document.createElement('div');
  el.className = `toast ${variant}`.trim();
  el.innerHTML = `<span class="toast-main">${mainText}</span>${subText ? `<span class="toast-sub">${subText}</span>` : ''}`;
  toastLayerEl.appendChild(el);
  el.addEventListener('animationend', () => el.remove(), { once: true });
}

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

  const duration = Math.min(340, 130 + diff * 3);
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
  placementsCount += 1;
  let gained = placedCells.length;
  score += gained;
  renderer.placeBlocks(placedCells);

  trackEvent('block_placed', {
    cells_placed: placedCells.length,
    placements_count: placementsCount,
    score,
  });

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
    renderer.clearLines(clearedKeys, combo);

    for (const key of clearedKeys) {
      const [r, c] = key.split(',').map(Number);
      grid[r][c] = 0;
    }

    sound.playClear(combo);

    trackEvent('line_cleared', {
      lines_this_clear: combo,
      total_lines: lines,
      cells_cleared: cleared.size,
      points_earned: bonus,
    });

    if (combo >= 2) {
      trackEvent('combo_achieved', {
        combo_count: combo,
        best_combo: bestCombo,
        points_earned: gained,
      });
    }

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
  updateStats(true);

  trackEvent('score_updated', {
    score,
    best_score: best,
    points_earned: gained,
  });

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
  if (!sessionCountedForRun) {
    sessionCountedForRun = true;
    recordCompletedSession();
  }

  // Rewarded Continue availability (once per run, never forced)
  const canOfferContinue = !continueUsedThisRun;
  rewardPanelEl.classList.toggle('hidden', !canOfferContinue);
  if (canOfferContinue) {
    rewardStatusEl.classList.add('hidden');
    watchAdContinueBtn.disabled = false;
    watchAdContinueBtn.textContent = '▶ Watch Ad to Continue';
    if (!isAdAvailable('reward')) {
      rewardStatusEl.textContent = 'Rewarded ads become active once AdSense H5 is configured.';
      rewardStatusEl.classList.remove('hidden');
    }
  }

  trackEvent('game_over', {
    final_score: score,
    best_score: best,
    lines_cleared: lines,
    max_combo: bestCombo,
    placements_count: placementsCount,
    is_new_record: isNewBest,
  });

  mountAdSlot(adGameOverSlot, AD_SLOTS.gameOver);

  const metadata = {
    placementsCount,
    linesCleared: lines,
    maxCombo: bestCombo,
  };
  pendingSubmission = { score, metadata };
  const existingName = getPlayerName();
  gameOverSubmitStatus.classList.add('hidden');

  if (score > 0) {
    if (existingName) {
      gameOverNameForm.classList.add('hidden');
      submitScoreFlow(score, metadata, existingName);
    } else {
      gameOverNameForm.classList.remove('hidden');
    }
  } else {
    gameOverNameForm.classList.add('hidden');
  }
}

async function submitScoreFlow(submitScore, metadata, displayName) {
  gameOverSubmitStatus.textContent = 'Submitting score to Global Leaderboard…';
  gameOverSubmitStatus.classList.remove('hidden');

  const res = await leaderboard.submitScore({ score: submitScore, metadata, displayName });
  trackEvent('leaderboard_score_submit', {
    score: submitScore,
    status: res.ok ? 'success' : (res.reason || 'error'),
  });

  if (res.ok) {
    gameOverSubmitStatus.textContent = `✓ Submitted as ${res.displayName}`;
  } else if (res.reason === 'unconfigured') {
    gameOverSubmitStatus.classList.add('hidden');
  } else {
    gameOverSubmitStatus.textContent = 'Saved locally (global leaderboard offline)';
  }
}

function startLeaderboardAutoRefresh() {
  stopLeaderboardAutoRefresh();
  lbRefreshTimer = window.setInterval(() => {
    if (leaderboardDialog.open && !document.hidden) {
      loadLeaderboard({ silent: true });
    }
  }, 20000);
}

function stopLeaderboardAutoRefresh() {
  if (lbRefreshTimer) {
    clearInterval(lbRefreshTimer);
    lbRefreshTimer = null;
  }
}

function openLeaderboard() {
  lbProfileInput.value = getPlayerName();
  lbMyLocalBestEl.textContent = String(best);
  if (!leaderboardDialog.open && typeof leaderboardDialog.showModal === 'function') {
    leaderboardDialog.showModal();
  }
  trackEvent('leaderboard_view', { period: leaderboardPeriod });
  loadLeaderboard();
  startLeaderboardAutoRefresh();
}

function closeLeaderboard() {
  stopLeaderboardAutoRefresh();
  if (leaderboardDialog.open) {
    leaderboardDialog.close();
  }
}

async function loadLeaderboard({ silent = false } = {}) {
  if (!silent) {
    lbStatusEl.textContent = 'Loading rankings…';
    lbStatusEl.classList.remove('hidden');
    lbListEl.innerHTML = '';
    lbMyRankEl.textContent = '—';
    lbMyGlobalBestEl.textContent = '0';
  }

  const data = await leaderboard.fetchRankings(leaderboardPeriod, 10);

  if (!data.configured) {
    lbStatusEl.textContent = 'Global leaderboard activates once Supabase env vars are configured.';
    return;
  }
  if (data.offline) {
    lbStatusEl.textContent = 'Leaderboard temporarily unavailable. Local Best is still saved.';
    return;
  }

  if (data.playerBest) {
    lbMyRankEl.textContent = `#${data.playerBest.rank}`;
    lbMyGlobalBestEl.textContent = Number(data.playerBest.score).toLocaleString();
  }

  if (data.top.length === 0) {
    lbStatusEl.textContent = 'No scores yet for this period — be the first!';
    return;
  }

  lbStatusEl.classList.add('hidden');
  const myId = getPlayerId();
  const medals = ['🥇', '🥈', '🥉'];

  lbListEl.innerHTML = data.top
    .map((entry) => {
      const isMe = entry.playerId === myId;
      const rankLabel = entry.rank <= 3 ? medals[entry.rank - 1] : `#${entry.rank}`;
      const topClass = entry.rank <= 3 ? `is-top-${entry.rank}` : '';
      const safeName = String(entry.displayName || 'Player').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
      return `
        <li class="lb-row ${topClass} ${isMe ? 'is-me' : ''}">
          <span class="lb-rank">${rankLabel}</span>
          <span class="lb-player">${safeName}${isMe ? ' <em>(You)</em>' : ''}</span>
          <strong class="lb-score">${Number(entry.score).toLocaleString()}</strong>
        </li>
      `;
    })
    .join('');
}

function restartGame({ isUserRestart = false } = {}) {
  const previousScore = score;
  activeDrag = null;
  removeDragGhost();

  grid = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
  colorGrid = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(0));
  score = 0;
  lines = 0;
  bestCombo = 0;
  placementsCount = 0;
  continueUsedThisRun = false;
  sessionCountedForRun = false;
  selected = null;
  gameEnded = false;
  pendingSubmission = null;
  best = Number(readStorage(STORAGE_KEYS.BEST, 0)) || 0;
  runStartBest = best;

  gameOverEl.classList.add('hidden');
  gameOverNameForm.classList.add('hidden');
  gameOverSubmitStatus.classList.add('hidden');
  updateStats(false);
  dealNewPieces();
  renderer.setPreview(null, true, null);
  renderer.syncBoard(grid, colorGrid);

  if (isUserRestart && hasStartedRun) {
    trackEvent('game_restart', {
      previous_score: previousScore,
      best_score: best,
    });
  } else if (!hasStartedRun) {
    hasStartedRun = true;
    trackEvent('game_start', { best_score: best });
  }

  leaderboard.startSession();
}

// Drag-and-Drop Pointer Handlers (Mouse & Touch)
document.addEventListener('pointermove', (e) => {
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
      const offsetY = activeDrag.pointerType === 'touch' ? -56 : 0;
      createDragGhost(piece, e.clientX, e.clientY + offsetY);
    }

    if (activeDrag.moved) {
      e.preventDefault();
      const piece = pieces[activeDrag.index];
      const offsetY = activeDrag.pointerType === 'touch' ? -56 : 0;
      if (dragGhostEl) {
        dragGhostEl.style.left = `${e.clientX}px`;
        dragGhostEl.style.top = `${e.clientY + offsetY}px`;
      }
      const anchor = getAnchorFromPoint(piece, e.clientX, e.clientY, activeDrag.pointerType);
      showPreviewForPiece(piece, anchor);
    }
    return;
  }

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
  clearPreview();
  renderTray();
});

// Tap-to-place on board stage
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

function grantContinueReward() {
  if (continueUsedThisRun || !gameEnded) return;
  continueUsedThisRun = true;

  // Clear center 4x4 region to guarantee breathing room while preserving score/lines/combo
  const clearSize = AD_CONFIG.rewardClearSize;
  const start = Math.floor((BOARD_SIZE - clearSize) / 2);
  for (let r = start; r < start + clearSize; r++) {
    for (let c = start; c < start + clearSize; c++) {
      grid[r][c] = 0;
    }
  }

  gameEnded = false;
  gameOverEl.classList.add('hidden');
  dealNewPieces();
  renderer.setPreview(null, true, null);
  renderer.syncBoard(grid, colorGrid);
  updateTrayHint();
  spawnToast('SECOND CHANCE!', 'Center cleared — keep going', 'combo');
}

// Controls
watchAdContinueBtn.addEventListener('click', () => {
  if (adInProgress || continueUsedThisRun || !gameEnded) return;
  sound.playClick();
  adInProgress = true;
  watchAdContinueBtn.disabled = true;
  watchAdContinueBtn.textContent = 'Loading Ad…';
  rewardStatusEl.textContent = 'Preparing rewarded ad…';
  rewardStatusEl.classList.remove('hidden');

  showRewardedAd({
    onRewarded: () => {
      rewardStatusEl.textContent = 'Reward claimed! Continuing game…';
      grantContinueReward();
    },
    onUnavailable: (reason) => {
      rewardStatusEl.textContent =
        reason === 'unconfigured'
          ? 'Ads are not configured yet. Please tap Play Again.'
          : 'Ad unavailable right now. Please try again or tap Play Again.';
      watchAdContinueBtn.disabled = false;
      watchAdContinueBtn.textContent = '▶ Watch Ad to Continue';
    },
    onClosed: (rewarded) => {
      adInProgress = false;
      if (!rewarded && !continueUsedThisRun) {
        watchAdContinueBtn.disabled = false;
        watchAdContinueBtn.textContent = '▶ Watch Ad to Continue';
      }
    },
  });
});

document.querySelector('#restartBtn').addEventListener('click', () => {
  sound.playClick();
  restartGame({ isUserRestart: true });
});

document.querySelector('#playAgainBtn').addEventListener('click', () => {
  if (adInProgress) return;
  sound.playClick();
  adInProgress = true;
  showInterstitialAd({
    onClosed: () => {
      adInProgress = false;
      restartGame({ isUserRestart: true });
    },
  });
});

leaderboardBtn.addEventListener('click', () => {
  sound.playClick();
  openLeaderboard();
});

gameOverLeaderboardBtn.addEventListener('click', () => {
  sound.playClick();
  openLeaderboard();
});

closeLeaderboardBtn.addEventListener('click', () => {
  sound.playClick();
  closeLeaderboard();
});

leaderboardDialog.addEventListener('close', () => {
  stopLeaderboardAutoRefresh();
});

leaderboardDialog.addEventListener('click', (e) => {
  if (e.target === leaderboardDialog) closeLeaderboard();
});

lbTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    leaderboardPeriod = tab.dataset.period || 'all';
    lbTabs.forEach((t) => {
      const active = t === tab;
      t.classList.toggle('is-active', active);
      t.setAttribute('aria-selected', String(active));
    });
    trackEvent('leaderboard_view', { period: leaderboardPeriod });
    loadLeaderboard();
  });
});

lbProfileForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const saved = setPlayerName(lbProfileInput.value);
  if (saved) {
    lbProfileInput.value = saved;
    lbStatusEl.textContent = `Saved player name: ${saved}`;
    lbStatusEl.classList.remove('hidden');
  }
});

gameOverNameForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const saved = setPlayerName(gameOverNameInput.value);
  if (saved && pendingSubmission) {
    gameOverNameForm.classList.add('hidden');
    submitScoreFlow(pendingSubmission.score, pendingSubmission.metadata, saved);
  }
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

helpDialog.addEventListener('click', (e) => {
  if (e.target === helpDialog) helpDialog.close();
});

document.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  const key = e.key.toLowerCase();
  if (key === 'r' && !e.metaKey && !e.ctrlKey) {
    sound.playClick();
    restartGame({ isUserRestart: true });
  } else if (key === 'l' && !e.metaKey && !e.ctrlKey) {
    sound.playClick();
    openLeaderboard();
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

// Window Management: Normal / Maximized
let resizeRaf = 0;
function scheduleResize() {
  if (resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    renderer.resize();
  });
}

function trackWindowResizeTransition(durationMs = 320) {
  if (windowResizeTrackId) cancelAnimationFrame(windowResizeTrackId);
  const start = performance.now();
  const step = (now) => {
    renderer.resize();
    if (now - start < durationMs) {
      windowResizeTrackId = requestAnimationFrame(step);
    } else {
      windowResizeTrackId = 0;
      renderer.resize();
    }
  };
  windowResizeTrackId = requestAnimationFrame(step);
}

function applyWindowState(nextState) {
  if (nextState === windowState) return;

  windowState = nextState;
  gameWindowEl.dataset.windowState = nextState;
  document.body.classList.toggle('window-maximized', nextState === 'maximized');

  const isMax = nextState === 'maximized';
  iconMaximize.classList.toggle('hidden', isMax);
  iconRestore.classList.toggle('hidden', !isMax);
  maximizeBtn.setAttribute('aria-label', isMax ? 'Restore game size' : 'Maximize game');
  maximizeBtn.setAttribute('title', isMax ? 'Restore' : 'Maximize');

  trackWindowResizeTransition();
}

maximizeBtn.addEventListener('click', () => {
  sound.playClick();
  applyWindowState(windowState === 'maximized' ? 'normal' : 'maximized');
});

window.addEventListener('resize', scheduleResize, { passive: true });
window.addEventListener('orientationchange', () => {
  setTimeout(scheduleResize, 120);
}, { passive: true });

let stageObserver = null;
if (typeof ResizeObserver !== 'undefined') {
  stageObserver = new ResizeObserver(scheduleResize);
  stageObserver.observe(boardStageEl);
  stageObserver.observe(gameWindowEl);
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
  if (windowResizeTrackId) {
    cancelAnimationFrame(windowResizeTrackId);
    windowResizeTrackId = 0;
  }
  if (scoreAnimRaf) {
    cancelAnimationFrame(scoreAnimRaf);
    scoreAnimRaf = 0;
  }
  renderer.dispose();
  sound.dispose();
});

function setLoadingProgress(percent, status) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  if (loadingFillEl) loadingFillEl.style.width = `${clamped}%`;
  if (loadingPercentEl) loadingPercentEl.textContent = `${clamped}%`;
  if (loadingStatusEl && status) loadingStatusEl.textContent = status;
}

function showLoadingFailure() {
  if (loadingStatusEl) loadingStatusEl.textContent = 'INITIALIZATION FAILED';
  if (loadingErrorEl) loadingErrorEl.classList.remove('hidden');
  if (loadingScreenEl) loadingScreenEl.setAttribute('aria-busy', 'false');
  if (loadingRetryBtn) {
    loadingRetryBtn.onclick = () => window.location.reload();
  }
}

// Boot sequence with real progress tracking
const loadStartMs = performance.now();
const loadTimeout = setTimeout(() => {
  if (loadingScreenEl && !loadingScreenEl.classList.contains('is-done')) {
    showLoadingFailure();
  }
}, 10000);

trackEvent('loading_started');

try {
  setLoadingProgress(20, 'INITIALIZING 2D CANVAS');
  updateSoundUI();
  const ready = renderer.init();
  if (!ready) {
    contextBannerEl.classList.remove('hidden');
  }

  setLoadingProgress(60, 'BUILDING BOARD & PIECES');
  restartGame();

  setLoadingProgress(85, 'PREPARING SERVICES');
  mountAdSlot(adBannerSlot, AD_SLOTS.banner);

  setLoadingProgress(100, 'READY');
  clearTimeout(loadTimeout);

  trackEvent('loading_completed', {
    load_duration_ms: Math.round(performance.now() - loadStartMs),
  });

  requestAnimationFrame(() => {
    renderer.resize();
    if (loadingScreenEl) {
      loadingScreenEl.setAttribute('aria-busy', 'false');
      loadingScreenEl.classList.add('is-done');
      loadingScreenEl.addEventListener('transitionend', () => loadingScreenEl.remove(), { once: true });
      setTimeout(() => {
        if (loadingScreenEl.parentNode) loadingScreenEl.remove();
      }, 480);
    }
  });
} catch (err) {
  clearTimeout(loadTimeout);
  console.error('Block Puzzle initialization error:', err);
  showLoadingFailure();
}
