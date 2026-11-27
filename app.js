/* ==========================================================================
   Cricket Moments Studio — Application Engine, Scorer, Studio & PWA Logic
   ========================================================================== */
(function () {
  'use strict';

  // ------------------------------------------------------------------------
  // 1. Storage Layer (IndexedDB + safe localStorage)
  // ------------------------------------------------------------------------
  const DB_NAME = 'CricketMomentsStudioDB';
  const DB_VERSION = 1;
  const memoryFallback = { matches: new Map(), posters: new Map() };
  let dbInstance = null;

  function safeLSGet(key, fallback = null) {
    try {
      const val = window.localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeLSSet(key, value) {
    try {
      window.localStorage.setItem(key, String(value));
    } catch (_) {}
  }

  function openDatabase() {
    if (dbInstance) return Promise.resolve(dbInstance);
    if (!('indexedDB' in window)) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('matches')) {
            db.createObjectStore('matches', { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains('posters')) {
            db.createObjectStore('posters', { keyPath: 'id' });
          }
        };
        req.onsuccess = (e) => {
          dbInstance = e.target.result;
          resolve(dbInstance);
        };
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function dbPut(storeName, record) {
    const db = await openDatabase();
    if (!db) {
      memoryFallback[storeName].set(record.id, structuredClone(record));
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function dbGetAll(storeName) {
    const db = await openDatabase();
    if (!db) {
      return Array.from(memoryFallback[storeName].values());
    }
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });
  }

  async function dbGet(storeName, id) {
    const db = await openDatabase();
    if (!db) return memoryFallback[storeName].get(id) || null;
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  async function dbDelete(storeName, id) {
    const db = await openDatabase();
    if (!db) {
      memoryFallback[storeName].delete(id);
      return;
    }
    return new Promise((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(id);
      tx.oncomplete = () => resolve();
      reqErrorFallback(tx, resolve);
    });
  }

  function reqErrorFallback(tx, resolve) {
    tx.onerror = () => resolve();
  }

  // ------------------------------------------------------------------------
  // 2. App State & Constants
  // ------------------------------------------------------------------------
  const DEFAULT_XI_A = [
    'Rohit Sharma (c)', 'Shubman Gill', 'Virat Kohli', 'Suryakumar Yadav',
    'KL Rahul (wk)', 'Hardik Pandya', 'Ravindra Jadeja', 'Axar Patel',
    'Kuldeep Yadav', 'Jasprit Bumrah', 'Mohammed Siraj'
  ];
  const DEFAULT_XI_B = [
    'Travis Head', 'Mitchell Marsh (c)', 'Steve Smith', 'Glenn Maxwell',
    'Josh Inglis (wk)', 'Marcus Stoinis', 'Tim David', 'Pat Cummins',
    'Mitchell Starc', 'Adam Zampa', 'Josh Hazlewood'
  ];

  const ASPECT_DIMENSIONS = {
    '1:1': { w: 1080, h: 1080 },
    '4:5': { w: 1080, h: 1350 },
    '9:16': { w: 1080, h: 1920 },
    '16:9': { w: 1920, h: 1080 }
  };

  const TEMPLATE_PRESETS = {
    'SIX': { badge: 'MAXIMUM SIX!', primary: '#10b981', accent: '#f59e0b', bgTop: '#062619', bgBot: '#030c08' },
    'FOUR': { badge: 'CRACKING FOUR!', primary: '#0ea5e9', accent: '#38bdf8', bgTop: '#082038', bgBot: '#030b14' },
    'WICKET': { badge: 'BIG WICKET!', primary: '#ef4444', accent: '#fbbf24', bgTop: '#330a0a', bgBot: '#0e0404' },
    'PLAYER OF THE MATCH': { badge: 'PLAYER OF THE MATCH', primary: '#f59e0b', accent: '#fde68a', bgTop: '#241a04', bgBot: '#080602' },
    'MATCH WINNER': { badge: 'CHAMPIONS • MATCH WINNER', primary: '#10b981', accent: '#fbbf24', bgTop: '#0a2e1f', bgBot: '#040f0a' },
    'CENTURY': { badge: '100* CENTURY MILESTONE', primary: '#fbbf24', accent: '#ffffff', bgTop: '#2b1e05', bgBot: '#0b0802' },
    'HALF CENTURY': { badge: '50* HALF CENTURY', primary: '#34d399', accent: '#fbbf24', bgTop: '#07281c', bgBot: '#030d09' },
    'TEAM CELEBRATION': { badge: 'TEAM CELEBRATION', primary: '#10b981', accent: '#38bdf8', bgTop: '#08261f', bgBot: '#040d0a' },
    'CUSTOM POSTER': { badge: 'CRICKET MOMENTS', primary: '#10b981', accent: '#f59e0b', bgTop: '#0b1914', bgBot: '#050a08' }
  };

  let activeMatch = null;
  let scorecardInningsIndex = 0;
  let pendingExtraType = null;
  let setupLogoA = '';
  let setupLogoB = '';
  let deferredInstallPrompt = null;
  let cameraStream = null;
  let cameraFacingMode = 'environment';

  // Studio State
  let studioState = {
    id: 'poster_' + Date.now(),
    template: 'SIX',
    ratio: '1:1',
    playerName: 'ROHIT SHARMA',
    teamName: 'EMERALD STRIKERS',
    scoreText: '84* (42)',
    resultText: 'WON BY 6 WICKETS',
    customSubtitle: 'UNSTOPPABLE MOMENT AT THE CREASE',
    photoDataUrl: '',
    photoZoom: 100,
    photoOffsetX: 0,
    photoOffsetY: 0,
    logoDataUrl: '',
    overlayOpacity: 65,
    accentColor: '#f59e0b',
    textShadow: 'on',
    decoration: 'stumps_ball',
    layers: [
      { id: 'layer_1', text: 'LIVE BROADCAST EDITION', color: '#fde68a', size: 32, align: 'center', x: 50, y: 10 }
    ],
    selectedLayerId: 'layer_1'
  };

  let loadedPhotoImg = null;
  let loadedLogoImg = null;
  let dragTarget = null;
  let dragStart = { x: 0, y: 0, initOffsetX: 0, initOffsetY: 0 };

  // ------------------------------------------------------------------------
  // 3. DOM Helpers & Toasts
  // ------------------------------------------------------------------------
  const $ = (id) => document.getElementById(id);

  function showToast(message, type = 'info') {
    const container = $('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3400);
  }

  function openModal(id) {
    const el = $(id);
    if (el) el.hidden = false;
  }

  function closeModal(id) {
    const el = $(id);
    if (el) el.hidden = true;
  }

  function openDialog({ title, message, showInput = false, defaultValue = '', confirmText = 'Confirm' }) {
    return new Promise((resolve) => {
      $('dialogModalTitle').textContent = title;
      $('dialogModalMessage').textContent = message;
      const input = $('dialogModalInput');
      input.hidden = !showInput;
      input.value = defaultValue;
      const confirmBtn = $('dialogModalConfirmBtn');
      confirmBtn.textContent = confirmText;

      const cleanup = () => {
        confirmBtn.removeEventListener('click', onConfirm);
        closeModal('dialogModal');
      };
      const onConfirm = () => {
        const val = showInput ? input.value.trim() : true;
        cleanup();
        resolve(val);
      };
      confirmBtn.addEventListener('click', onConfirm);
      openModal('dialogModal');
      if (showInput) input.focus();
    });
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    document.querySelectorAll('.nav-item, .bottom-nav-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabName);
    });
    const target = $('tab-' + tabName);
    if (target) target.classList.add('active');

    if (tabName === 'scorecard') renderScorecard();
    if (tabName === 'history') renderHistoryLists();
    if (tabName === 'studio') renderPosterCanvas();
  }

  // ------------------------------------------------------------------------
  // 4. Cricket Format & Scoring Engine
  // ------------------------------------------------------------------------
  function formatOvers(legalBalls) {
    const overs = Math.floor(legalBalls / 6);
    const balls = legalBalls % 6;
    return `${overs}.${balls}`;
  }

  function calcRunRate(runs, legalBalls) {
    if (!legalBalls) return '0.00';
    return ((runs * 6) / legalBalls).toFixed(2);
  }

  function createInningsObject(battingTeamKey, bowlingTeamKey, teamAPlayers, teamBPlayers) {
    const batList = battingTeamKey === 'A' ? teamAPlayers : teamBPlayers;
    const bowlList = bowlingTeamKey === 'A' ? teamAPlayers : teamBPlayers;

    const batters = batList.map((name, idx) => ({
      id: `${battingTeamKey}_bat_${idx}`,
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      status: 'yet_to_bat', // yet_to_bat | batting | out | retired_hurt
      dismissalText: ''
    }));

    const bowlers = bowlList.map((name, idx) => ({
      id: `${bowlingTeamKey}_bowl_${idx}`,
      name,
      balls: 0,
      maidens: 0,
      runs: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0
    }));

    return {
      battingTeamKey,
      bowlingTeamKey,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
      batters,
      bowlers,
      strikerIndex: 0,
      nonStrikerIndex: 1,
      currentBowlerIndex: 0,
      lastBowlerIndex: -1,
      currentOverBalls: [],
      currentOverBowlerRuns: 0,
      fow: [],
      partnerships: [],
      currentPartnership: { runs: 0, balls: 0, batter1: batList[0] || 'Batter 1', batter2: batList[1] || 'Batter 2' },
      commentary: [],
      completed: false
    };
  }

  function createMatchObject(config) {
    const {
      title, venue, format, overs,
      teamAName, teamBName, teamALogo, teamBLogo,
      teamAPlayers, teamBPlayers,
      tossWinner, tossDecision,
      strikerIdx, nonStrikerIdx, openingBowlerIdx
    } = config;

    const firstBatKey = (tossWinner === 'A' && tossDecision === 'bat') || (tossWinner === 'B' && tossDecision === 'bowl') ? 'A' : 'B';
    const firstBowlKey = firstBatKey === 'A' ? 'B' : 'A';

    const inn1 = createInningsObject(firstBatKey, firstBowlKey, teamAPlayers, teamBPlayers);
    inn1.strikerIndex = strikerIdx;
    inn1.nonStrikerIndex = nonStrikerIdx;
    inn1.currentBowlerIndex = openingBowlerIdx;
    inn1.batters[strikerIdx].status = 'batting';
    inn1.batters[nonStrikerIdx].status = 'batting';
    inn1.currentPartnership = {
      runs: 0,
      balls: 0,
      batter1: inn1.batters[strikerIdx].name,
      batter2: inn1.batters[nonStrikerIdx].name
    };

    const inn2 = createInningsObject(firstBowlKey, firstBatKey, teamAPlayers, teamBPlayers);

    return {
      id: 'match_' + Date.now(),
      title,
      venue,
      format,
      overs: Number(overs),
      teams: {
        A: { name: teamAName, logo: teamALogo || '', players: teamAPlayers },
        B: { name: teamBName, logo: teamBLogo || '', players: teamBPlayers }
      },
      tossWinner,
      tossDecision,
      currentInnings: 0,
      innings: [inn1, inn2],
      status: 'live', // live | paused | completed
      resultText: '',
      historyStack: [],
      updatedAt: Date.now()
    };
  }

  function pushUndoSnapshot() {
    if (!activeMatch) return;
    const copy = structuredClone(activeMatch);
    copy.historyStack = [];
    activeMatch.historyStack.push(copy);
    if (activeMatch.historyStack.length > 60) {
      activeMatch.historyStack.shift();
    }
  }

  function getActiveInnings() {
    if (!activeMatch) return null;
    return activeMatch.innings[activeMatch.currentInnings];
  }

  function addCommentary(inn, overLabel, badge, text, kind = 'normal') {
    inn.commentary.unshift({
      over: overLabel,
      badge,
      text,
      kind
    });
  }

  function checkAndAdvanceInningsOrMatch(inn) {
    const maxWickets = Math.max(1, inn.batters.length - 1);
    const maxBalls = activeMatch.format === 'Test' ? Infinity : activeMatch.overs * 6;
    const isSecond = activeMatch.currentInnings === 1;
    const target = isSecond ? activeMatch.innings[0].runs + 1 : null;

    if (isSecond && inn.runs >= target) {
      inn.completed = true;
      activeMatch.status = 'completed';
      const batTeamName = activeMatch.teams[inn.battingTeamKey].name;
      const wicketsRemaining = maxWickets - inn.wickets;
      activeMatch.resultText = `${batTeamName} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
      showToast(activeMatch.resultText, 'success');
      return { inningsEnded: true, matchEnded: true };
    }

    if (inn.wickets >= maxWickets || inn.legalBalls >= maxBalls) {
      inn.completed = true;
      if (!isSecond) {
        startSecondInnings();
        return { inningsEnded: true, matchEnded: false };
      } else {
        activeMatch.status = 'completed';
        const firstRuns = activeMatch.innings[0].runs;
        const secondRuns = inn.runs;
        const firstTeam = activeMatch.teams[activeMatch.innings[0].battingTeamKey].name;
        if (secondRuns === firstRuns) {
          activeMatch.resultText = 'Match Tied';
        } else {
          const margin = firstRuns - secondRuns;
          activeMatch.resultText = `${firstTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
        }
        showToast(activeMatch.resultText, 'success');
        return { inningsEnded: true, matchEnded: true };
      }
    }
    return { inningsEnded: false, matchEnded: false };
  }

  function startSecondInnings() {
    activeMatch.currentInnings = 1;
    const inn2 = activeMatch.innings[1];
    inn2.strikerIndex = 0;
    inn2.nonStrikerIndex = Math.min(1, inn2.batters.length - 1);
    inn2.currentBowlerIndex = 0;
    inn2.batters[inn2.strikerIndex].status = 'batting';
    if (inn2.nonStrikerIndex !== inn2.strikerIndex) {
      inn2.batters[inn2.nonStrikerIndex].status = 'batting';
    }
    inn2.currentPartnership = {
      runs: 0,
      balls: 0,
      batter1: inn2.batters[inn2.strikerIndex].name,
      batter2: inn2.batters[inn2.nonStrikerIndex].name
    };
    showToast(`2nd Innings started! Target: ${activeMatch.innings[0].runs + 1}`, 'info');
    openBowlerModal('Select opening bowler for the 2nd innings:');
  }

  function handleOverCompletion(inn) {
    if (inn.legalBalls > 0 && inn.legalBalls % 6 === 0 && !inn.completed) {
      const bowler = inn.bowlers[inn.currentBowlerIndex];
      if (inn.currentOverBowlerRuns === 0) {
        bowler.maidens += 1;
        showToast(`Maiden over by ${bowler.name}!`, 'success');
      }
      inn.lastBowlerIndex = inn.currentBowlerIndex;
      inn.currentOverBalls = [];
      inn.currentOverBowlerRuns = 0;
      const tmp = inn.strikerIndex;
      inn.strikerIndex = inn.nonStrikerIndex;
      inn.nonStrikerIndex = tmp;
      openBowlerModal(`End of Over ${Math.floor(inn.legalBalls / 6)}. Choose next bowler:`);
    }
  }

  async function recordLegalRun(runs) {
    if (!activeMatch || activeMatch.status !== 'live') {
      showToast('Match is paused or completed.', 'error');
      return;
    }
    pushUndoSnapshot();
    const inn = getActiveInnings();
    const striker = inn.batters[inn.strikerIndex];
    const bowler = inn.bowlers[inn.currentBowlerIndex];

    const overBefore = formatOvers(inn.legalBalls);
    inn.runs += runs;
    inn.legalBalls += 1;
    striker.runs += runs;
    striker.balls += 1;
    if (runs === 4) striker.fours += 1;
    if (runs === 6) striker.sixes += 1;

    bowler.balls += 1;
    bowler.runs += runs;
    inn.currentOverBowlerRuns += runs;

    inn.currentPartnership.runs += runs;
    inn.currentPartnership.balls += 1;

    const bubble = { label: String(runs), cls: runs === 4 ? 'is-four' : runs === 6 ? 'is-six' : '' };
    inn.currentOverBalls.push(bubble);

    const desc = runs === 0 ? 'dot ball, solid defense' : runs === 4 ? 'FOUR! Cracked to the boundary' : runs === 6 ? 'SIX! Launched into the stands!' : `${runs} run${runs > 1 ? 's' : ''}`;
    addCommentary(inn, overBefore, String(runs), `${bowler.name} to ${striker.name}, ${desc}.`, runs >= 4 ? 'boundary' : 'normal');

    if (runs % 2 === 1) {
      const tmp = inn.strikerIndex;
      inn.strikerIndex = inn.nonStrikerIndex;
      inn.nonStrikerIndex = tmp;
    }

    const statusCheck = checkAndAdvanceInningsOrMatch(inn);
    if (!statusCheck.inningsEnded) {
      handleOverCompletion(inn);
    }

    await persistActiveMatch();
    renderAllLive();
  }

  async function recordExtraDelivery(type, additionalRuns, runSource = 'bat') {
    if (!activeMatch || activeMatch.status !== 'live') return;
    pushUndoSnapshot();
    const inn = getActiveInnings();
    const striker = inn.batters[inn.strikerIndex];
    const bowler = inn.bowlers[inn.currentBowlerIndex];
    const overLabel = formatOvers(inn.legalBalls);

    if (type === 'WD') {
      const total = 1 + additionalRuns;
      inn.runs += total;
      inn.extras.wides += total;
      bowler.runs += total;
      bowler.wides += 1;
      inn.currentOverBowlerRuns += total;
      inn.currentPartnership.runs += total;
      inn.currentOverBalls.push({ label: additionalRuns ? `WD+${additionalRuns}` : 'WD', cls: 'is-extra' });
      addCommentary(inn, overLabel, `WD+${additionalRuns}`, `${bowler.name} to ${striker.name}, Wide ball (${total} extra${total > 1 ? 's' : ''}).`);
      if (additionalRuns % 2 === 1) {
        [inn.strikerIndex, inn.nonStrikerIndex] = [inn.nonStrikerIndex, inn.strikerIndex];
      }
    } else if (type === 'NB') {
      const total = 1 + additionalRuns;
      inn.runs += total;
      inn.extras.noBalls += 1;
      bowler.runs += total;
      bowler.noBalls += 1;
      inn.currentOverBowlerRuns += total;
      inn.currentPartnership.runs += total;
      striker.balls += 1;
      if (runSource === 'bat') {
        striker.runs += additionalRuns;
        if (additionalRuns === 4) striker.fours += 1;
        if (additionalRuns === 6) striker.sixes += 1;
      } else {
        inn.extras.byes += additionalRuns;
      }
      inn.currentOverBalls.push({ label: additionalRuns ? `NB+${additionalRuns}` : 'NB', cls: 'is-extra' });
      addCommentary(inn, overLabel, `NB+${additionalRuns}`, `${bowler.name} to ${striker.name}, No-Ball! ${total} run${total > 1 ? 's' : ''} added.`, additionalRuns >= 4 ? 'boundary' : 'normal');
      if (additionalRuns % 2 === 1) {
        [inn.strikerIndex, inn.nonStrikerIndex] = [inn.nonStrikerIndex, inn.strikerIndex];
      }
    } else if (type === 'B' || type === 'LB') {
      inn.runs += additionalRuns;
      if (type === 'B') inn.extras.byes += additionalRuns;
      else inn.extras.legByes += additionalRuns;
      inn.legalBalls += 1;
      striker.balls += 1;
      bowler.balls += 1;
      inn.currentPartnership.runs += additionalRuns;
      inn.currentPartnership.balls += 1;
      inn.currentOverBalls.push({ label: `${additionalRuns}${type}`, cls: 'is-extra' });
      addCommentary(inn, overLabel, `${additionalRuns}${type}`, `${bowler.name} to ${striker.name}, ${additionalRuns} ${type === 'B' ? 'Bye' : 'Leg-Bye'}${additionalRuns > 1 ? 's' : ''}.`);
      if (additionalRuns % 2 === 1) {
        [inn.strikerIndex, inn.nonStrikerIndex] = [inn.nonStrikerIndex, inn.strikerIndex];
      }
    }

    const statusCheck = checkAndAdvanceInningsOrMatch(inn);
    if (!statusCheck.inningsEnded && (type === 'B' || type === 'LB')) {
      handleOverCompletion(inn);
    }

    await persistActiveMatch();
    renderAllLive();
  }

  async function recordWicketDelivery({ type, outWhich, fielderName, completedRuns, nextBatterIdx }) {
    if (!activeMatch || activeMatch.status !== 'live') return;
    pushUndoSnapshot();
    const inn = getActiveInnings();
    const bowler = inn.bowlers[inn.currentBowlerIndex];
    const overLabel = formatOvers(inn.legalBalls);

    const isRetiredHurt = type === 'Retired Hurt';
    const isRunOut = type === 'Run Out';
    const outIdx = (isRunOut || isRetiredHurt) && outWhich === 'nonStriker' ? inn.nonStrikerIndex : inn.strikerIndex;
    const outBatter = inn.batters[outIdx];

    // Runs completed on run-out
    const extraRuns = isRunOut ? Number(completedRuns || 0) : 0;
    if (extraRuns > 0) {
      inn.runs += extraRuns;
      inn.batters[inn.strikerIndex].runs += extraRuns;
      bowler.runs += extraRuns;
      inn.currentOverBowlerRuns += extraRuns;
      inn.currentPartnership.runs += extraRuns;
    }

    if (!isRetiredHurt) {
      inn.legalBalls += 1;
      inn.batters[inn.strikerIndex].balls += 1;
      bowler.balls += 1;
      inn.currentPartnership.balls += 1;
      inn.wickets += 1;
      if (!isRunOut) {
        bowler.wickets += 1;
      }
    }

    let dismissalText = '';
    if (type === 'Bowled') dismissalText = `b ${bowler.name}`;
    else if (type === 'Caught') dismissalText = `c ${fielderName || 'Fielder'} b ${bowler.name}`;
    else if (type === 'LBW') dismissalText = `lbw b ${bowler.name}`;
    else if (type === 'Stumped') dismissalText = `st ${fielderName || 'Keeper'} b ${bowler.name}`;
    else if (type === 'Hit Wicket') dismissalText = `hit wicket b ${bowler.name}`;
    else if (type === 'Run Out') dismissalText = `run out (${fielderName || 'Fielder'})`;
    else if (type === 'Retired Hurt') dismissalText = `retired hurt`;

    outBatter.status = isRetiredHurt ? 'retired_hurt' : 'out';
    outBatter.dismissalText = dismissalText;

    if (!isRetiredHurt) {
      inn.fow.push({
        wicketNum: inn.wickets,
        score: `${inn.runs}/${inn.wickets}`,
        overs: formatOvers(inn.legalBalls),
        batterName: outBatter.name,
        dismissalText
      });
    }

    inn.partnerships.push({ ...inn.currentPartnership });

    inn.currentOverBalls.push({ label: isRetiredHurt ? 'RET' : 'W', cls: 'is-wicket' });
    addCommentary(
      inn,
      overLabel,
      isRetiredHurt ? 'RET' : 'W',
      `${isRetiredHurt ? 'RETIRED HURT!' : 'WICKET!'} ${outBatter.name} ${dismissalText} (${outBatter.runs} off ${outBatter.balls}).`,
      'wicket'
    );

    const statusCheck = checkAndAdvanceInningsOrMatch(inn);
    if (!statusCheck.inningsEnded) {
      if (nextBatterIdx !== null && nextBatterIdx !== undefined && inn.batters[nextBatterIdx]) {
        inn.batters[nextBatterIdx].status = 'batting';
        if (outIdx === inn.strikerIndex) {
          inn.strikerIndex = nextBatterIdx;
        } else {
          inn.nonStrikerIndex = nextBatterIdx;
        }
        inn.currentPartnership = {
          runs: 0,
          balls: 0,
          batter1: inn.batters[inn.strikerIndex].name,
          batter2: inn.batters[inn.nonStrikerIndex].name
        };
      }
      if (!isRetiredHurt) {
        handleOverCompletion(inn);
      }
    }

    await persistActiveMatch();
    renderAllLive();
  }

  async function undoLastBall() {
    if (!activeMatch || !activeMatch.historyStack || activeMatch.historyStack.length === 0) {
      showToast('Nothing to undo.', 'info');
      return;
    }
    const previousState = activeMatch.historyStack.pop();
    previousState.historyStack = activeMatch.historyStack;
    activeMatch = previousState;
    await persistActiveMatch();
    renderAllLive();
    showToast('Last ball undone.', 'info');
  }

  async function persistActiveMatch() {
    if (!activeMatch) return;
    activeMatch.updatedAt = Date.now();
    await dbPut('matches', activeMatch);
    safeLSSet('cms_active_match_id', activeMatch.id);
  }

  // ------------------------------------------------------------------------
  // 5. Render Live & Scorecard Views
  // ------------------------------------------------------------------------
  function renderTeamAvatar(el, teamObj, fallbackInitials) {
    el.innerHTML = '';
    if (teamObj.logo) {
      const img = document.createElement('img');
      img.src = teamObj.logo;
      img.alt = teamObj.name;
      el.appendChild(img);
    } else {
      const span = document.createElement('span');
      span.textContent = fallbackInitials;
      el.appendChild(span);
    }
  }

  function renderAllLive() {
    const emptyEl = $('liveEmptyState');
    const workEl = $('liveMatchWorkspace');
    const pill = $('headerStatusPill');
    const pillText = $('headerStatusText');

    if (!activeMatch) {
      emptyEl.hidden = false;
      workEl.hidden = true;
      pill.className = 'status-pill status-idle';
      pillText.textContent = 'Ready';
      $('headerMatchSubtitle').textContent = 'Pro Scorer & Broadcast Poster Studio';
      return;
    }

    emptyEl.hidden = true;
    workEl.hidden = false;
    $('headerMatchSubtitle').textContent = `${activeMatch.title} • ${activeMatch.venue}`;

    if (activeMatch.status === 'live') {
      pill.className = 'status-pill status-live';
      pillText.textContent = 'Live';
      $('pauseResumeBtn').textContent = 'Pause';
    } else if (activeMatch.status === 'paused') {
      pill.className = 'status-pill status-paused';
      pillText.textContent = 'Paused';
      $('pauseResumeBtn').textContent = 'Resume';
    } else {
      pill.className = 'status-pill status-idle';
      pillText.textContent = 'Completed';
    }

    const inn = getActiveInnings();
    const batTeam = activeMatch.teams[inn.battingTeamKey];
    const initials = batTeam.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'TM';

    $('liveFormatBadge').textContent = activeMatch.format;
    $('liveVenueText').textContent = activeMatch.venue;
    $('liveBattingTeamName').textContent = batTeam.name;
    $('liveInningsLabel').textContent = activeMatch.currentInnings === 0 ? '1st Innings' : '2nd Innings';
    renderTeamAvatar($('liveBattingLogoWrap'), batTeam, initials);

    $('liveScoreBig').textContent = `${inn.runs}/${inn.wickets}`;
    const maxOversTxt = activeMatch.format === 'Test' ? 'Test' : `${activeMatch.overs} ov`;
    $('liveOversBig').textContent = `${formatOvers(inn.legalBalls)} / ${maxOversTxt}`;
    $('liveCrr').textContent = calcRunRate(inn.runs, inn.legalBalls);
    $('livePartnership').textContent = `${inn.currentPartnership.runs} (${inn.currentPartnership.balls})`;
    const extrasSum = inn.extras.wides + inn.extras.noBalls + inn.extras.byes + inn.extras.legByes;
    $('liveExtrasTotal').textContent = String(extrasSum);

    const isSecond = activeMatch.currentInnings === 1;
    $('liveTargetChip').hidden = !isSecond;
    $('liveRrrChip').hidden = !isSecond;
    $('liveChaseBanner').hidden = !isSecond || activeMatch.status === 'completed';

    if (isSecond) {
      const target = activeMatch.innings[0].runs + 1;
      const remRuns = Math.max(0, target - inn.runs);
      const maxBalls = activeMatch.format === 'Test' ? 540 : activeMatch.overs * 6;
      const remBalls = Math.max(0, maxBalls - inn.legalBalls);
      const rrr = remBalls > 0 ? ((remRuns * 6) / remBalls).toFixed(2) : '0.00';
      $('liveTargetVal').textContent = String(target);
      $('liveRrrVal').textContent = rrr;
      $('liveChaseText').textContent = `Need ${remRuns} run${remRuns === 1 ? '' : 's'} from ${remBalls} ball${remBalls === 1 ? '' : 's'} (RRR: ${rrr})`;
    }

    $('liveResultBanner').hidden = activeMatch.status !== 'completed';
    if (activeMatch.status === 'completed') {
      $('liveResultText').textContent = activeMatch.resultText;
    }
    $('declareInningsBtn').hidden = activeMatch.currentInnings !== 0 || activeMatch.status !== 'live';

    // Batters table
    const batBody = $('liveBattersBody');
    batBody.innerHTML = '';
    [inn.strikerIndex, inn.nonStrikerIndex].forEach((idx) => {
      const b = inn.batters[idx];
      if (!b) return;
      const isStriker = idx === inn.strikerIndex;
      const sr = b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0';
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(b.name)}</strong>${isStriker ? '<span class="striker-badge">*</span>' : ''}</td>
        <td>${b.runs}</td>
        <td>${b.balls}</td>
        <td>${b.fours}</td>
        <td>${b.sixes}</td>
        <td>${sr}</td>
      `;
      batBody.appendChild(tr);
    });

    // Bowler table
    const bowlBody = $('liveBowlerBody');
    bowlBody.innerHTML = '';
    const bw = inn.bowlers[inn.currentBowlerIndex];
    if (bw) {
      const econ = bw.balls ? ((bw.runs * 6) / bw.balls).toFixed(2) : '0.00';
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(bw.name)}</strong></td>
        <td>${formatOvers(bw.balls)}</td>
        <td>${bw.maidens}</td>
        <td>${bw.runs}</td>
        <td>${bw.wickets}</td>
        <td>${econ}</td>
      `;
      bowlBody.appendChild(tr);
    }

    // This Over bubbles
    const bubblesWrap = $('thisOverBubbles');
    bubblesWrap.innerHTML = '';
    if (inn.currentOverBalls.length === 0) {
      bubblesWrap.innerHTML = '<span class="muted-text">New over</span>';
    } else {
      inn.currentOverBalls.forEach((b) => {
        const span = document.createElement('span');
        span.className = `ball-chip ${b.cls}`;
        span.textContent = b.label;
        bubblesWrap.appendChild(span);
      });
    }

    // Commentary feed
    const commFeed = $('liveCommentaryFeed');
    commFeed.innerHTML = '';
    if (inn.commentary.length === 0) {
      commFeed.innerHTML = '<p class="muted-text">Deliveries will appear here ball by ball.</p>';
    } else {
      inn.commentary.slice(0, 18).forEach((c) => {
        const div = document.createElement('div');
        div.className = `comm-item ${c.kind === 'wicket' ? 'comm-wicket' : c.kind === 'boundary' ? 'comm-boundary' : ''}`;
        div.innerHTML = `<span class="comm-over">${c.over}</span> ${escapeHtml(c.text)}`;
        commFeed.appendChild(div);
      });
    }

    // FOW chips
    const fowEl = $('liveFowChips');
    fowEl.innerHTML = '';
    if (inn.fow.length === 0) {
      fowEl.innerHTML = '<p class="muted-text">No wickets fallen yet.</p>';
    } else {
      inn.fow.forEach((f) => {
        const chip = document.createElement('span');
        chip.className = 'fow-chip';
        chip.textContent = `${f.score} (${f.batterName}, ${f.overs})`;
        fowEl.appendChild(chip);
      });
    }
  }

  function renderScorecard() {
    if (!activeMatch) {
      $('scorecardEmptyState').hidden = false;
      $('scorecardContent').hidden = true;
      return;
    }
    $('scorecardEmptyState').hidden = true;
    $('scorecardContent').hidden = false;

    document.querySelectorAll('.inn-tab').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.innings) === scorecardInningsIndex);
    });

    const inn = activeMatch.innings[scorecardInningsIndex];
    const batTeam = activeMatch.teams[inn.battingTeamKey];
    const tossTeam = activeMatch.teams[activeMatch.tossWinner].name;

    $('scMatchTitle').textContent = activeMatch.title;
    $('scMatchMeta').textContent = `${activeMatch.venue} • ${activeMatch.format} • Toss: ${tossTeam} elected to ${activeMatch.tossDecision}`;
    $('scResultPill').textContent = activeMatch.status === 'completed' ? activeMatch.resultText : activeMatch.status.toUpperCase();

    $('scInningsTeam').textContent = `${batTeam.name} (${scorecardInningsIndex === 0 ? '1st' : '2nd'} Innings)`;
    $('scInningsTotal').textContent = `${inn.runs}/${inn.wickets} (${formatOvers(inn.legalBalls)} ov, RR: ${calcRunRate(inn.runs, inn.legalBalls)})`;

    // Batting rows
    const batBody = $('scBattingBody');
    batBody.innerHTML = '';
    inn.batters.forEach((b) => {
      if (b.status === 'yet_to_bat' && b.balls === 0 && b.runs === 0) return;
      const sr = b.balls ? ((b.runs * 100) / b.balls).toFixed(1) : '0.0';
      const statusTxt = b.status === 'batting' ? 'not out' : b.dismissalText;
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(b.name)}</strong></td>
        <td class="muted-text">${escapeHtml(statusTxt)}</td>
        <td><strong>${b.runs}</strong></td>
        <td>${b.balls}</td>
        <td>${b.fours}</td>
        <td>${b.sixes}</td>
        <td>${sr}</td>
      `;
      batBody.appendChild(tr);
    });

    const ex = inn.extras;
    const exTotal = ex.wides + ex.noBalls + ex.byes + ex.legByes;
    $('scExtrasRow').innerHTML = `<strong>Extras:</strong> ${exTotal} (b ${ex.byes}, lb ${ex.legByes}, w ${ex.wides}, nb ${ex.noBalls})`;

    // Bowling rows
    const bowlBody = $('scBowlingBody');
    bowlBody.innerHTML = '';
    inn.bowlers.forEach((bw) => {
      if (bw.balls === 0 && bw.wides === 0 && bw.noBalls === 0) return;
      const econ = bw.balls ? ((bw.runs * 6) / bw.balls).toFixed(2) : '0.00';
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(bw.name)}</strong></td>
        <td>${formatOvers(bw.balls)}</td>
        <td>${bw.maidens}</td>
        <td>${bw.runs}</td>
        <td><strong>${bw.wickets}</strong></td>
        <td>${econ}</td>
        <td>${bw.wides}</td>
        <td>${bw.noBalls}</td>
      `;
      bowlBody.appendChild(tr);
    });

    // FOW list
    const fowList = $('scFowList');
    fowList.innerHTML = '';
    if (inn.fow.length === 0) {
      fowList.innerHTML = '<li class="muted-text">No wickets fallen.</li>';
    } else {
      inn.fow.forEach((f) => {
        const li = document.createElement('li');
        li.textContent = `${f.score} — ${f.batterName} (${f.dismissalText}, ${f.overs} ov)`;
        fowList.appendChild(li);
      });
    }

    // Partnerships list
    const partList = $('scPartnershipsList');
    partList.innerHTML = '';
    const allParts = [...inn.partnerships];
    if (inn.currentPartnership.balls > 0 || inn.currentPartnership.runs > 0) {
      allParts.push(inn.currentPartnership);
    }
    if (allParts.length === 0) {
      partList.innerHTML = '<li class="muted-text">No partnerships recorded yet.</li>';
    } else {
      allParts.forEach((p, idx) => {
        const li = document.createElement('li');
        li.textContent = `Wicket ${idx + 1}: ${p.runs} runs (${p.balls} balls) — ${p.batter1} & ${p.batter2}`;
        partList.appendChild(li);
      });
    }

    // Full commentary
    const commList = $('scCommentaryList');
    commList.innerHTML = '';
    if (inn.commentary.length === 0) {
      commList.innerHTML = '<p class="muted-text">No deliveries bowled yet.</p>';
    } else {
      inn.commentary.forEach((c) => {
        const div = document.createElement('div');
        div.className = `comm-item ${c.kind === 'wicket' ? 'comm-wicket' : c.kind === 'boundary' ? 'comm-boundary' : ''}`;
        div.innerHTML = `<span class="comm-over">${c.over}</span> [${escapeHtml(c.badge)}] ${escapeHtml(c.text)}`;
        commList.appendChild(div);
      });
    }
  }

  function buildScorecardPlainText() {
    if (!activeMatch) return '';
    const lines = [
      `${activeMatch.title} — ${activeMatch.venue} (${activeMatch.format})`,
      activeMatch.resultText ? `Result: ${activeMatch.resultText}` : `Status: ${activeMatch.status.toUpperCase()}`,
      ''
    ];
    activeMatch.innings.forEach((inn, idx) => {
      if (inn.legalBalls === 0 && inn.runs === 0 && idx === 1) return;
      const teamName = activeMatch.teams[inn.battingTeamKey].name;
      lines.push(`=== ${teamName} (${idx === 0 ? '1st' : '2nd'} Innings): ${inn.runs}/${inn.wickets} (${formatOvers(inn.legalBalls)} ov, RR ${calcRunRate(inn.runs, inn.legalBalls)}) ===`);
      inn.batters.forEach((b) => {
        if (b.status === 'yet_to_bat' && b.balls === 0) return;
        lines.push(`  ${b.name}: ${b.runs} (${b.balls}b, ${b.fours}x4, ${b.sixes}x6) - ${b.status === 'batting' ? 'not out' : b.dismissalText}`);
      });
      lines.push('');
    });
    return lines.join('\n');
  }

  // ------------------------------------------------------------------------
  // 6. Modals for Bowler, Extras & Wickets
  // ------------------------------------------------------------------------
  function openBowlerModal(hintText) {
    if (!activeMatch) return;
    const inn = getActiveInnings();
    $('bowlerModalHint').textContent = hintText || 'Choose the next bowler:';
    const select = $('nextBowlerSelect');
    select.innerHTML = '';
    inn.bowlers.forEach((bw, idx) => {
      if (inn.bowlers.length > 1 && idx === inn.lastBowlerIndex) return;
      const opt = document.createElement('option');
      opt.value = String(idx);
      opt.textContent = `${bw.name} (${formatOvers(bw.balls)}-${bw.maidens}-${bw.runs}-${bw.wickets})`;
      if (idx === inn.currentBowlerIndex) opt.selected = true;
      select.appendChild(opt);
    });
    openModal('bowlerModal');
  }

  function openExtrasModal(type) {
    if (!activeMatch || activeMatch.status !== 'live') {
      showToast('Match must be live to record extras.', 'error');
      return;
    }
    pendingExtraType = type;
    const titles = { WD: 'Wide Ball (WD)', NB: 'No-Ball (NB)', B: 'Byes (B)', LB: 'Leg-Byes (LB)' };
    $('extrasModalTitle').textContent = titles[type] || 'Extra';
    $('noBallBatOption').hidden = type !== 'NB';
    $('extrasModalDesc').textContent =
      type === 'WD' ? 'Select additional runs scored (Wide adds +1 penalty automatically):' :
      type === 'NB' ? 'Select runs scored off this No-Ball (+1 penalty added automatically):' :
      'Select Bye / Leg-Bye runs scored (counts as a legal ball):';
    openModal('extrasModal');
  }

  function openWicketModal() {
    if (!activeMatch || activeMatch.status !== 'live') {
      showToast('Match must be live to record a wicket.', 'error');
      return;
    }
    const inn = getActiveInnings();
    const outBatterSel = $('wicketOutBatter');
    outBatterSel.innerHTML = `
      <option value="striker">Striker: ${escapeHtml(inn.batters[inn.strikerIndex].name)}</option>
      <option value="nonStriker">Non-Striker: ${escapeHtml(inn.batters[inn.nonStrikerIndex].name)}</option>
    `;

    const fielderSel = $('wicketFielder');
    fielderSel.innerHTML = '';
    inn.bowlers.forEach((bw) => {
      const opt = document.createElement('option');
      opt.value = bw.name;
      opt.textContent = bw.name;
      fielderSel.appendChild(opt);
    });

    const nextSel = $('wicketNextBatter');
    nextSel.innerHTML = '';
    inn.batters.forEach((b, idx) => {
      if (b.status === 'yet_to_bat' || b.status === 'retired_hurt') {
        const opt = document.createElement('option');
        opt.value = String(idx);
        opt.textContent = b.status === 'retired_hurt' ? `${b.name} (Return from Retired Hurt)` : b.name;
        nextSel.appendChild(opt);
      }
    });

    if (nextSel.options.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'All Out (No batters remaining)';
      nextSel.appendChild(opt);
    }

    syncWicketModalFields();
    openModal('wicketModal');
  }

  function syncWicketModalFields() {
    const type = $('wicketType').value;
    $('wicketOutBatterGroup').hidden = !(type === 'Run Out' || type === 'Retired Hurt');
    $('wicketFielderGroup').hidden = !(type === 'Caught' || type === 'Stumped' || type === 'Run Out');
    $('wicketRunsGroup').hidden = type !== 'Run Out';
  }

  // ------------------------------------------------------------------------
  // 7. Match Setup Form & Quick Demo Match
  // ------------------------------------------------------------------------
  function populateSetupDropdowns() {
    const linesA = $('setupTeamAXI').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const linesB = $('setupTeamBXI').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const tossWinner = $('setupTossWinner').value;
    const tossDecision = $('setupTossDecision').value;
    const firstBatKey = (tossWinner === 'A' && tossDecision === 'bat') || (tossWinner === 'B' && tossDecision === 'bowl') ? 'A' : 'B';

    const batPlayers = firstBatKey === 'A' ? linesA : linesB;
    const bowlPlayers = firstBatKey === 'A' ? linesB : linesA;

    const strikerSel = $('setupStriker');
    const nonStrikerSel = $('setupNonStriker');
    const bowlerSel = $('setupOpeningBowler');

    strikerSel.innerHTML = '';
    nonStrikerSel.innerHTML = '';
    bowlerSel.innerHTML = '';

    batPlayers.forEach((p, idx) => {
      strikerSel.add(new Option(p, String(idx)));
      nonStrikerSel.add(new Option(p, String(idx)));
    });
    if (batPlayers.length > 1) nonStrikerSel.selectedIndex = 1;

    bowlPlayers.forEach((p, idx) => {
      bowlerSel.add(new Option(p, String(idx)));
    });
  }

  function fillDefaultSetupXI() {
    $('setupMatchTitle').value = $('setupMatchTitle').value || 'Champions Floodlight T20';
    $('setupVenue').value = $('setupVenue').value || 'Barabati Stadium, Cuttack';
    $('setupTeamAName').value = $('setupTeamAName').value || 'Emerald Strikers';
    $('setupTeamBName').value = $('setupTeamBName').value || 'Gold Royals';
    $('setupTeamAXI').value = DEFAULT_XI_A.join('\n');
    $('setupTeamBXI').value = DEFAULT_XI_B.join('\n');
    populateSetupDropdowns();
  }

  async function loadQuickDemoMatch() {
    const match = createMatchObject({
      title: 'Floodlight T20 Clash',
      venue: 'Barabati Stadium, Cuttack',
      format: 'T20',
      overs: 20,
      teamAName: 'Emerald Strikers',
      teamBName: 'Gold Royals',
      teamALogo: '',
      teamBLogo: '',
      teamAPlayers: DEFAULT_XI_A,
      teamBPlayers: DEFAULT_XI_B,
      tossWinner: 'A',
      tossDecision: 'bat',
      strikerIdx: 0,
      nonStrikerIdx: 1,
      openingBowlerIdx: 8
    });
    activeMatch = match;
    await persistActiveMatch();
    renderAllLive();
    showToast('Demo T20 match ready! Tap runs below to score.', 'success');
  }

  // ------------------------------------------------------------------------
  // 8. Cricket Moments Studio (Canvas Poster Editor & Camera)
  // ------------------------------------------------------------------------
  function renderPosterCanvas() {
    const canvas = $('posterCanvas');
    if (!canvas) return;
    const dims = ASPECT_DIMENSIONS[studioState.ratio] || ASPECT_DIMENSIONS['1:1'];
    canvas.width = dims.w;
    canvas.height = dims.h;

    const ctx = canvas.getContext('2d');
    const W = canvas.width;
    const H = canvas.height;
    const preset = TEMPLATE_PRESETS[studioState.template] || TEMPLATE_PRESETS['CUSTOM POSTER'];
    const accent = studioState.accentColor || preset.accent;

    // 1. Base Stadium Gradient Background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, preset.bgTop);
    bgGrad.addColorStop(1, preset.bgBot);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle radial spotlight
    const spot = ctx.createRadialGradient(W * 0.5, H * 0.3, 40, W * 0.5, H * 0.35, W * 0.7);
    spot.addColorStop(0, hexToRgba(preset.primary, 0.35));
    spot.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, W, H);

    // 2. Uploaded / Captured Photo with Zoom & Pan
    if (loadedPhotoImg) {
      ctx.save();
      const zoom = studioState.photoZoom / 100;
      const imgAspect = loadedPhotoImg.width / loadedPhotoImg.height;
      const canvasAspect = W / H;
      let drawW, drawH;
      if (imgAspect > canvasAspect) {
        drawH = H * zoom;
        drawW = drawH * imgAspect;
      } else {
        drawW = W * zoom;
        drawH = drawW / imgAspect;
      }
      const dx = (W - drawW) / 2 + Number(studioState.photoOffsetX);
      const dy = (H - drawH) / 2 + Number(studioState.photoOffsetY);
      ctx.drawImage(loadedPhotoImg, dx, dy, drawW, drawH);
      ctx.restore();
    }

    // 3. Broadcast Gradient Overlay
    const op = studioState.overlayOpacity / 100;
    const overlayGrad = ctx.createLinearGradient(0, H * 0.15, 0, H);
    overlayGrad.addColorStop(0, `rgba(4, 10, 7, ${op * 0.25})`);
    overlayGrad.addColorStop(0.55, `rgba(4, 10, 7, ${op * 0.55})`);
    overlayGrad.addColorStop(1, `rgba(4, 10, 7, ${Math.min(0.96, op + 0.22)})`);
    ctx.fillStyle = overlayGrad;
    ctx.fillRect(0, 0, W, H);

    // 4. Cricket Decorations
    drawPosterDecorations(ctx, W, H, preset.primary, accent);

    // 5. Outer Broadcast Frame Border
    ctx.strokeStyle = hexToRgba(accent, 0.55);
    ctx.lineWidth = Math.round(W * 0.008);
    ctx.strokeRect(W * 0.025, H * 0.025, W * 0.95, H * 0.95);

    // 6. Top Broadcast Badge Pill
    const badgeY = H * 0.065;
    const badgeW = Math.min(W * 0.72, 620);
    const badgeH = Math.round(H * 0.055);
    ctx.save();
    ctx.fillStyle = accent;
    roundRect(ctx, (W - badgeW) / 2, badgeY, badgeW, badgeH, badgeH / 2);
    ctx.fill();
    ctx.fillStyle = '#07110d';
    ctx.font = `900 ${Math.round(badgeH * 0.46)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(preset.badge, W / 2, badgeY + badgeH / 2 + 1);
    ctx.restore();

    // 7. Team Logo Badge (Top Right)
    if (loadedLogoImg) {
      ctx.save();
      const logoSize = Math.round(Math.min(W, H) * 0.11);
      const lx = W - W * 0.05 - logoSize;
      const ly = H * 0.055;
      ctx.beginPath();
      ctx.arc(lx + logoSize / 2, ly + logoSize / 2, logoSize / 2, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(loadedLogoImg, lx, ly, logoSize, logoSize);
      ctx.restore();
    }

    // 8. Lower-Third Broadcast Graphic Block
    const useShadow = studioState.textShadow === 'on';
    const cardX = W * 0.055;
    const cardW = W * 0.89;
    const cardH = H * 0.27;
    const cardY = H - cardH - H * 0.055;

    ctx.save();
    ctx.fillStyle = 'rgba(7, 17, 13, 0.84)';
    roundRect(ctx, cardX, cardY, cardW, cardH, 24);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(preset.primary, 0.7);
    ctx.lineWidth = 4;
    ctx.stroke();

    // Accent left bar
    ctx.fillStyle = accent;
    roundRect(ctx, cardX, cardY, 16, cardH, 8);
    ctx.fill();

    if (useShadow) {
      ctx.shadowColor = 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;
    }

    // Team Name
    ctx.fillStyle = preset.primary === '#ef4444' ? '#fca5a5' : '#34d399';
    ctx.font = `800 ${Math.round(H * 0.026)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText((studioState.teamName || '').toUpperCase(), cardX + 42, cardY + cardH * 0.22);

    // Player Name
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 ${Math.round(H * 0.052)}px Inter, system-ui, sans-serif`;
    ctx.fillText((studioState.playerName || '').toUpperCase(), cardX + 42, cardY + cardH * 0.48);

    // Score / Stat
    ctx.fillStyle = accent;
    ctx.font = `900 ${Math.round(H * 0.048)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'right';
    ctx.fillText(studioState.scoreText || '', cardX + cardW - 36, cardY + cardH * 0.48);

    // Result & Subtitle
    ctx.textAlign = 'left';
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `700 ${Math.round(H * 0.024)}px Inter, system-ui, sans-serif`;
    ctx.fillText(`${studioState.resultText || ''}  •  ${studioState.customSubtitle || ''}`.trim(), cardX + 42, cardY + cardH * 0.78);
    ctx.restore();

    // 9. Custom Editable Text Layers
    studioState.layers.forEach((layer) => {
      ctx.save();
      if (useShadow) {
        ctx.shadowColor = 'rgba(0,0,0,0.8)';
        ctx.shadowBlur = 12;
        ctx.shadowOffsetY = 3;
      }
      ctx.fillStyle = layer.color || '#ffffff';
      ctx.font = `800 ${layer.size || 48}px Inter, system-ui, sans-serif`;
      ctx.textAlign = layer.align || 'center';
      ctx.textBaseline = 'middle';
      const lx = (W * (layer.x || 50)) / 100;
      const ly = (H * (layer.y || 50)) / 100;
      ctx.fillText(layer.text || '', lx, ly);
      ctx.restore();
    });
  }

  function drawPosterDecorations(ctx, W, H, primary, accent) {
    const deco = studioState.decoration;
    if (deco === 'none') return;
    ctx.save();
    if (deco === 'speed_lines') {
      ctx.strokeStyle = hexToRgba(accent, 0.25);
      ctx.lineWidth = 6;
      for (let i = 0; i < 7; i++) {
        ctx.beginPath();
        ctx.moveTo(-40, H * (0.18 + i * 0.07));
        ctx.lineTo(W * 0.42, H * (0.05 + i * 0.07));
        ctx.stroke();
      }
    } else if (deco === 'stumps_ball') {
      const cx = W * 0.1;
      const cy = H * 0.14;
      ctx.fillStyle = hexToRgba(accent, 0.75);
      for (let i = 0; i < 3; i++) {
        roundRect(ctx, cx + i * 16, cy, 8, 64, 4);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(cx + 56, cy + 50, 16, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else if (deco === 'trophy') {
      ctx.fillStyle = hexToRgba(accent, 0.85);
      ctx.font = `900 ${Math.round(W * 0.06)}px Inter, system-ui, sans-serif`;
      ctx.textAlign = 'left';
      ctx.fillText('★', W * 0.06, H * 0.12);
    }
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const bigint = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function renderTextLayersUI() {
    const list = $('textLayerList');
    list.innerHTML = '';
    studioState.layers.forEach((layer) => {
      const div = document.createElement('div');
      div.className = `layer-item ${layer.id === studioState.selectedLayerId ? 'active' : ''}`;
      div.innerHTML = `<span>${escapeHtml(layer.text || 'Empty Layer')}</span><span class="muted-text">${layer.size}px</span>`;
      div.addEventListener('click', () => {
        studioState.selectedLayerId = layer.id;
        renderTextLayersUI();
      });
      list.appendChild(div);
    });

    const active = studioState.layers.find((l) => l.id === studioState.selectedLayerId);
    const editor = $('activeLayerEditor');
    if (!active) {
      editor.hidden = true;
      return;
    }
    editor.hidden = false;
    $('layerTextInput').value = active.text;
    $('layerColorInput').value = active.color;
    $('layerSizeInput').value = active.size;
    $('layerSizeVal').textContent = active.size;
    $('layerAlignSelect').value = active.align;
    $('layerPosX').value = active.x;
    $('layerPosY').value = active.y;
  }

  function syncActiveMatchToPoster(forcedTemplate = null) {
    if (forcedTemplate) {
      studioState.template = forcedTemplate;
      document.querySelectorAll('.template-card').forEach((c) => {
        c.classList.toggle('active', c.dataset.template === forcedTemplate);
      });
    }
    if (!activeMatch) {
      renderPosterCanvas();
      return;
    }
    const inn = getActiveInnings();
    const batTeam = activeMatch.teams[inn.battingTeamKey];
    const striker = inn.batters[inn.strikerIndex];
    const topBatter = [...inn.batters].sort((a, b) => b.runs - a.runs)[0];

    studioState.teamName = batTeam.name;
    studioState.playerName = (striker && striker.runs > 0 ? striker.name : (topBatter ? topBatter.name : batTeam.name)).toUpperCase();
    studioState.scoreText = `${inn.runs}/${inn.wickets} (${formatOvers(inn.legalBalls)})`;
    studioState.resultText = activeMatch.resultText || activeMatch.title;

    if (batTeam.logo) {
      studioState.logoDataUrl = batTeam.logo;
      const img = new Image();
      img.onload = () => { loadedLogoImg = img; renderPosterCanvas(); };
      img.src = batTeam.logo;
    }

    $('posterPlayerName').value = studioState.playerName;
    $('posterTeamName').value = studioState.teamName;
    $('posterScoreText').value = studioState.scoreText;
    $('posterResultText').value = studioState.resultText;
    renderPosterCanvas();
    showToast('Synced match stats to Studio!', 'success');
  }

  async function downloadPosterPNG() {
    const canvas = $('posterCanvas');
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cricket-moment-${studioState.template.toLowerCase().replace(/\s+/g, '-')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast('Poster downloaded as PNG!', 'success');
    }, 'image/png');
  }

  async function sharePoster() {
    const canvas = $('posterCanvas');
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], 'cricket-moment.png', { type: 'image/png' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: 'Cricket Moments Studio',
            text: `${studioState.playerName} — ${studioState.scoreText} | ${studioState.teamName}`
          });
          showToast('Shared successfully!', 'success');
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
      // Fallback download if image sharing is unsupported
      downloadPosterPNG();
      showToast('Direct image sharing unsupported in this browser — downloaded PNG instead.', 'info');
    }, 'image/png');
  }

  // Camera Handling
  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('Camera API is unavailable on this browser or non-HTTPS origin.', 'error');
      return;
    }
    try {
      stopCameraStream();
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: cameraFacingMode },
        audio: false
      });
      $('cameraVideo').srcObject = cameraStream;
      openModal('cameraModal');
    } catch (err) {
      showToast('Camera permission denied or no camera found.', 'error');
    }
  }

  function stopCameraStream() {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
  }

  function captureCameraFrame() {
    const video = $('cameraVideo');
    if (!video || !video.videoWidth) return;
    const temp = document.createElement('canvas');
    temp.width = video.videoWidth;
    temp.height = video.videoHeight;
    temp.getContext('2d').drawImage(video, 0, 0);
    const dataUrl = temp.toDataURL('image/jpeg', 0.92);
    loadStudioPhotoFromDataUrl(dataUrl);
    stopCameraStream();
    closeModal('cameraModal');
    showToast('Photo captured into Studio!', 'success');
  }

  function loadStudioPhotoFromDataUrl(dataUrl) {
    studioState.photoDataUrl = dataUrl;
    const img = new Image();
    img.onload = () => {
      loadedPhotoImg = img;
      renderPosterCanvas();
    };
    img.src = dataUrl;
  }

  // ------------------------------------------------------------------------
  // 9. History, Backup & Restore
  // ------------------------------------------------------------------------
  async function renderHistoryLists() {
    const matches = (await dbGetAll('matches')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const matchList = $('matchHistoryList');
    matchList.innerHTML = '';

    if (matches.length === 0) {
      matchList.innerHTML = '<p class="muted-text">No saved matches yet. Start a match to auto-save it here.</p>';
    } else {
      matches.forEach((m) => {
        const inn = m.innings[m.currentInnings];
        const card = document.createElement('div');
        card.className = 'history-card';
        card.innerHTML = `
          <div>
            <h4>${escapeHtml(m.title)}</h4>
            <div class="history-meta">
              ${escapeHtml(m.teams.A.name)} vs ${escapeHtml(m.teams.B.name)} • ${m.format} •
              <strong>${m.status.toUpperCase()}</strong> (${inn.runs}/${inn.wickets})
              ${m.resultText ? `• ${escapeHtml(m.resultText)}` : ''}
            </div>
          </div>
          <div class="history-actions">
            <button type="button" class="btn btn-xs btn-primary" data-act="open" data-id="${m.id}">${m.status === 'completed' ? 'View' : 'Resume'}</button>
            <button type="button" class="btn btn-xs btn-secondary" data-act="rename" data-id="${m.id}">Rename</button>
            <button type="button" class="btn btn-xs btn-secondary" data-act="export" data-id="${m.id}">Export</button>
            <button type="button" class="btn btn-xs btn-danger-outline" data-act="delete" data-id="${m.id}">Delete</button>
          </div>
        `;
        matchList.appendChild(card);
      });
    }

    const posters = (await dbGetAll('posters')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const posterList = $('posterHistoryList');
    posterList.innerHTML = '';
    if (posters.length === 0) {
      posterList.innerHTML = '<p class="muted-text">No saved poster projects yet.</p>';
    } else {
      posters.forEach((p) => {
        const card = document.createElement('div');
        card.className = 'poster-proj-card';
        card.innerHTML = `
          <img class="poster-proj-thumb" src="${p.thumbnail || ''}" alt="${escapeHtml(p.playerName)}" />
          <div class="poster-proj-body">
            <strong>${escapeHtml(p.template)}</strong>
            <span class="muted-text">${escapeHtml(p.playerName)}</span>
            <div class="history-actions">
              <button type="button" class="btn btn-xs btn-primary" data-pact="open" data-id="${p.id}">Edit</button>
              <button type="button" class="btn btn-xs btn-danger-outline" data-pact="delete" data-id="${p.id}">Delete</button>
            </div>
          </div>
        `;
        posterList.appendChild(card);
      });
    }
  }

  async function saveCurrentPosterProject() {
    const canvas = $('posterCanvas');
    const thumb = canvas.toDataURL('image/jpeg', 0.65);
    const project = {
      ...structuredClone(studioState),
      thumbnail: thumb,
      updatedAt: Date.now()
    };
    await dbPut('posters', project);
    showToast('Poster project saved locally!', 'success');
  }

  async function exportAllBackup() {
    const matches = await dbGetAll('matches');
    const posters = await dbGetAll('posters');
    const payload = {
      app: 'Cricket Moments Studio',
      exportedAt: new Date().toISOString(),
      matches,
      posters
    };
    downloadTextFile(JSON.stringify(payload, null, 2), `cricket-studio-backup-${Date.now()}.json`, 'application/json');
    showToast('Full JSON backup downloaded!', 'success');
  }

  async function importBackupFile(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      if (Array.isArray(data.matches)) {
        for (const m of data.matches) {
          if (m && m.id) await dbPut('matches', m);
        }
      }
      if (Array.isArray(data.posters)) {
        for (const p of data.posters) {
          if (p && p.id) await dbPut('posters', p);
        }
      }
      await renderHistoryLists();
      showToast('Backup restored successfully!', 'success');
    } catch (_) {
      showToast('Invalid JSON backup file.', 'error');
    }
  }

  function downloadTextFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function readImageAsResizedDataUrl(file, maxDim = 1280) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * scale);
          c.height = Math.round(img.height * scale);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.9));
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ------------------------------------------------------------------------
  // 10. Event Wiring & Initialization
  // ------------------------------------------------------------------------
  function bindEvents() {
    // Navigation
    document.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
    $('quickNewMatchBtn').addEventListener('click', () => switchTab('setup'));
    $('emptyStartMatchBtn').addEventListener('click', () => switchTab('setup'));
    $('emptyLoadDemoBtn').addEventListener('click', loadQuickDemoMatch);
    $('viewFullScorecardBtn').addEventListener('click', () => switchTab('scorecard'));

    // Theme Toggle
    $('themeToggleBtn').addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = current === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      $('themeIconSun').hidden = next === 'dark';
      $('themeIconMoon').hidden = next === 'light';
      safeLSSet('cms_theme', next);
    });

    // Modal close buttons
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });

    // Live scoring buttons
    document.querySelectorAll('#scoringPadCard .score-btn[data-run]').forEach((btn) => {
      btn.addEventListener('click', () => recordLegalRun(Number(btn.dataset.run)));
    });
    document.querySelectorAll('#scoringPadCard .extra-btn[data-extra]').forEach((btn) => {
      btn.addEventListener('click', () => openExtrasModal(btn.dataset.extra));
    });
    $('openWicketModalBtn').addEventListener('click', openWicketModal);
    $('undoBallBtn').addEventListener('click', undoLastBall);
    $('swapStrikeBtn').addEventListener('click', async () => {
      if (!activeMatch) return;
      const inn = getActiveInnings();
      [inn.strikerIndex, inn.nonStrikerIndex] = [inn.nonStrikerIndex, inn.strikerIndex];
      await persistActiveMatch();
      renderAllLive();
    });
    $('changeBowlerBtn').addEventListener('click', () => openBowlerModal('Select bowler:'));
    $('confirmBowlerBtn').addEventListener('click', async () => {
      if (!activeMatch) return;
      const inn = getActiveInnings();
      inn.currentBowlerIndex = Number($('nextBowlerSelect').value);
      closeModal('bowlerModal');
      await persistActiveMatch();
      renderAllLive();
    });

    $('pauseResumeBtn').addEventListener('click', async () => {
      if (!activeMatch || activeMatch.status === 'completed') return;
      activeMatch.status = activeMatch.status === 'live' ? 'paused' : 'live';
      await persistActiveMatch();
      renderAllLive();
    });

    $('finishMatchBtn').addEventListener('click', async () => {
      if (!activeMatch) return;
      const ok = await openDialog({
        title: 'Finish Match',
        message: 'Mark this match as completed and compute final result?',
        confirmText: 'Finish Match'
      });
      if (!ok) return;
      activeMatch.status = 'completed';
      if (!activeMatch.resultText) {
        const i0 = activeMatch.innings[0];
        const i1 = activeMatch.innings[1];
        if (i1.runs > i0.runs) activeMatch.resultText = `${activeMatch.teams[i1.battingTeamKey].name} won`;
        else if (i0.runs > i1.runs && activeMatch.currentInnings === 1) activeMatch.resultText = `${activeMatch.teams[i0.battingTeamKey].name} won by ${i0.runs - i1.runs} runs`;
        else activeMatch.resultText = 'Match Ended';
      }
      await persistActiveMatch();
      renderAllLive();
    });

    $('declareInningsBtn').addEventListener('click', async () => {
      if (!activeMatch || activeMatch.currentInnings !== 0) return;
      activeMatch.innings[0].completed = true;
      startSecondInnings();
      await persistActiveMatch();
      renderAllLive();
    });

    // Extras Modal Buttons
    document.querySelectorAll('#extrasRunsGrid .score-btn[data-extra-run]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const runs = Number(btn.dataset.extraRun);
        const source = $('noBallRunSource').value;
        closeModal('extrasModal');
        recordExtraDelivery(pendingExtraType, runs, source);
      });
    });

    // Wicket Modal
    $('wicketType').addEventListener('change', syncWicketModalFields);
    $('wicketForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const nextVal = $('wicketNextBatter').value;
      closeModal('wicketModal');
      recordWicketDelivery({
        type: $('wicketType').value,
        outWhich: $('wicketOutBatter').value,
        fielderName: $('wicketFielder').value,
        completedRuns: $('wicketCompletedRuns').value,
        nextBatterIdx: nextVal === '' ? null : Number(nextVal)
      });
    });

    // Moment shortcuts
    document.querySelectorAll('.moment-shortcut').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncActiveMatchToPoster(btn.dataset.template);
        switchTab('studio');
      });
    });
    $('createWinnerPosterBtn').addEventListener('click', () => {
      syncActiveMatchToPoster('MATCH WINNER');
      switchTab('studio');
    });

    // Scorecard actions
    document.querySelectorAll('#scorecardInningsTabs .inn-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        scorecardInningsIndex = Number(btn.dataset.innings);
        renderScorecard();
      });
    });
    $('printScorecardBtn').addEventListener('click', () => window.print());
    $('downloadScorecardBtn').addEventListener('click', () => {
      downloadTextFile(buildScorecardPlainText(), `scorecard-${Date.now()}.txt`, 'text/plain');
    });
    $('shareScorecardBtn').addEventListener('click', async () => {
      const txt = buildScorecardPlainText();
      if (navigator.share) {
        try {
          await navigator.share({ title: activeMatch.title, text: txt });
          return;
        } catch (_) {}
      }
      try {
        await navigator.clipboard.writeText(txt);
        showToast('Scorecard summary copied to clipboard!', 'success');
      } catch (_) {
        downloadTextFile(txt, 'scorecard.txt', 'text/plain');
      }
    });

    // Match Setup Form
    $('setupFormat').addEventListener('change', () => {
      const map = { T10: 10, T20: 20, ODI: 50, Test: 90, Custom: 15 };
      $('setupOvers').value = map[$('setupFormat').value] || 20;
    });
    ['setupTeamAXI', 'setupTeamBXI', 'setupTossWinner', 'setupTossDecision'].forEach((id) => {
      $(id).addEventListener('input', populateSetupDropdowns);
      $(id).addEventListener('change', populateSetupDropdowns);
    });
    $('autoFillSetupBtn').addEventListener('click', fillDefaultSetupXI);

    $('setupTeamALogo').addEventListener('change', async (e) => {
      if (e.target.files[0]) {
        setupLogoA = await readImageAsResizedDataUrl(e.target.files[0], 320);
        $('teamALogoPreview').innerHTML = `<img src="${setupLogoA}" alt="Team A" />`;
      }
    });
    $('setupTeamBLogo').addEventListener('change', async (e) => {
      if (e.target.files[0]) {
        setupLogoB = await readImageAsResizedDataUrl(e.target.files[0], 320);
        $('teamBLogoPreview').innerHTML = `<img src="${setupLogoB}" alt="Team B" />`;
      }
    });

    $('matchSetupForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const teamAPlayers = $('setupTeamAXI').value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 11);
      const teamBPlayers = $('setupTeamBXI').value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 11);
      if (teamAPlayers.length < 2 || teamBPlayers.length < 2) {
        showToast('Each team needs at least 2 players.', 'error');
        return;
      }
      const strikerIdx = Number($('setupStriker').value || 0);
      let nonStrikerIdx = Number($('setupNonStriker').value || 1);
      if (strikerIdx === nonStrikerIdx) nonStrikerIdx = strikerIdx === 0 ? 1 : 0;

      activeMatch = createMatchObject({
        title: $('setupMatchTitle').value.trim(),
        venue: $('setupVenue').value.trim(),
        format: $('setupFormat').value,
        overs: Number($('setupOvers').value),
        teamAName: $('setupTeamAName').value.trim(),
        teamBName: $('setupTeamBName').value.trim(),
        teamALogo: setupLogoA,
        teamBLogo: setupLogoB,
        teamAPlayers,
        teamBPlayers,
        tossWinner: $('setupTossWinner').value,
        tossDecision: $('setupTossDecision').value,
        strikerIdx,
        nonStrikerIdx,
        openingBowlerIdx: Number($('setupOpeningBowler').value || 0)
      });
      await persistActiveMatch();
      renderAllLive();
      switchTab('live');
      showToast('Match started!', 'success');
    });

    // Studio Controls
    document.querySelectorAll('.sc-ctrl-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.sc-ctrl-tab').forEach((b) => b.classList.remove('active'));
        document.querySelectorAll('.studio-subpanel').forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        $('studio-panel-' + btn.dataset.panel).classList.add('active');
      });
    });

    document.querySelectorAll('.aspect-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.aspect-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        studioState.ratio = btn.dataset.ratio;
        renderPosterCanvas();
      });
    });

    document.querySelectorAll('.template-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.template-card').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        studioState.template = btn.dataset.template;
        studioState.accentColor = TEMPLATE_PRESETS[studioState.template].accent;
        $('accentColorInput').value = studioState.accentColor;
        renderPosterCanvas();
      });
    });

    [
      ['posterPlayerName', 'playerName'],
      ['posterTeamName', 'teamName'],
      ['posterScoreText', 'scoreText'],
      ['posterResultText', 'resultText'],
      ['posterCustomSubtitle', 'customSubtitle']
    ].forEach(([elId, key]) => {
      $(elId).addEventListener('input', (e) => {
        studioState[key] = e.target.value;
        renderPosterCanvas();
      });
    });

    $('posterPhotoUpload').addEventListener('change', async (e) => {
      if (e.target.files[0]) {
        const dataUrl = await readImageAsResizedDataUrl(e.target.files[0], 1600);
        loadStudioPhotoFromDataUrl(dataUrl);
      }
    });

    $('posterLogoUpload').addEventListener('change', async (e) => {
      if (e.target.files[0]) {
        const dataUrl = await readImageAsResizedDataUrl(e.target.files[0], 400);
        studioState.logoDataUrl = dataUrl;
        const img = new Image();
        img.onload = () => { loadedLogoImg = img; renderPosterCanvas(); };
        img.src = dataUrl;
      }
    });

    $('clearPhotoBtn').addEventListener('click', () => {
      studioState.photoDataUrl = '';
      loadedPhotoImg = null;
      renderPosterCanvas();
    });

    $('photoZoomRange').addEventListener('input', (e) => {
      studioState.photoZoom = Number(e.target.value);
      $('photoZoomVal').textContent = studioState.photoZoom + '%';
      renderPosterCanvas();
    });
    $('photoOffsetX').addEventListener('input', (e) => {
      studioState.photoOffsetX = Number(e.target.value);
      renderPosterCanvas();
    });
    $('photoOffsetY').addEventListener('input', (e) => {
      studioState.photoOffsetY = Number(e.target.value);
      renderPosterCanvas();
    });
    $('resetPhotoTransformBtn').addEventListener('click', () => {
      studioState.photoZoom = 100;
      studioState.photoOffsetX = 0;
      studioState.photoOffsetY = 0;
      $('photoZoomRange').value = 100;
      $('photoZoomVal').textContent = '100%';
      $('photoOffsetX').value = 0;
      $('photoOffsetY').value = 0;
      renderPosterCanvas();
    });

    $('overlayOpacityRange').addEventListener('input', (e) => {
      studioState.overlayOpacity = Number(e.target.value);
      $('overlayOpacityVal').textContent = studioState.overlayOpacity + '%';
      renderPosterCanvas();
    });
    $('accentColorInput').addEventListener('input', (e) => {
      studioState.accentColor = e.target.value;
      renderPosterCanvas();
    });
    $('textShadowToggle').addEventListener('change', (e) => {
      studioState.textShadow = e.target.value;
      renderPosterCanvas();
    });
    $('decorationStyleSelect').addEventListener('change', (e) => {
      studioState.decoration = e.target.value;
      renderPosterCanvas();
    });

    // Text Layers
    $('addTextLayerBtn').addEventListener('click', () => {
      const id = 'layer_' + Date.now();
      studioState.layers.push({ id, text: 'NEW TEXT LAYER', color: '#ffffff', size: 46, align: 'center', x: 50, y: 35 });
      studioState.selectedLayerId = id;
      renderTextLayersUI();
      renderPosterCanvas();
    });

    $('deleteTextLayerBtn').addEventListener('click', () => {
      studioState.layers = studioState.layers.filter((l) => l.id !== studioState.selectedLayerId);
      studioState.selectedLayerId = studioState.layers[0]?.id || null;
      renderTextLayersUI();
      renderPosterCanvas();
    });

    ['layerTextInput', 'layerColorInput', 'layerSizeInput', 'layerAlignSelect', 'layerPosX', 'layerPosY'].forEach((id) => {
      $(id).addEventListener('input', () => {
        const layer = studioState.layers.find((l) => l.id === studioState.selectedLayerId);
        if (!layer) return;
        layer.text = $('layerTextInput').value;
        layer.color = $('layerColorInput').value;
        layer.size = Number($('layerSizeInput').value);
        $('layerSizeVal').textContent = layer.size;
        layer.align = $('layerAlignSelect').value;
        layer.x = Number($('layerPosX').value);
        layer.y = Number($('layerPosY').value);
        renderTextLayersUI();
        renderPosterCanvas();
      });
    });

    // Canvas Drag (Photo Pan)
    const canvas = $('posterCanvas');
    canvas.addEventListener('pointerdown', (e) => {
      dragTarget = 'photo';
      dragStart = {
        x: e.clientX,
        y: e.clientY,
        initOffsetX: studioState.photoOffsetX,
        initOffsetY: studioState.photoOffsetY
      };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragTarget) return;
      const dx = (e.clientX - dragStart.x) * 1.8;
      const dy = (e.clientY - dragStart.y) * 1.8;
      studioState.photoOffsetX = Math.max(-500, Math.min(500, Math.round(dragStart.initOffsetX + dx)));
      studioState.photoOffsetY = Math.max(-500, Math.min(500, Math.round(dragStart.initOffsetY + dy)));
      $('photoOffsetX').value = studioState.photoOffsetX;
      $('photoOffsetY').value = studioState.photoOffsetY;
      renderPosterCanvas();
    });
    canvas.addEventListener('pointerup', () => { dragTarget = null; });

    // Camera & Poster Export
    $('openCameraBtn').addEventListener('click', startCamera);
    $('closeCameraBtn').addEventListener('click', () => { stopCameraStream(); closeModal('cameraModal'); });
    $('switchCameraBtn').addEventListener('click', () => {
      cameraFacingMode = cameraFacingMode === 'environment' ? 'user' : 'environment';
      startCamera();
    });
    $('capturePhotoBtn').addEventListener('click', captureCameraFrame);
    $('downloadPosterBtn').addEventListener('click', downloadPosterPNG);
    $('sharePosterBtn').addEventListener('click', sharePoster);
    $('savePosterProjectBtn').addEventListener('click', saveCurrentPosterProject);
    $('syncMatchToPosterBtn').addEventListener('click', () => syncActiveMatchToPoster());

    // History Actions
    $('matchHistoryList').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const id = btn.dataset.id;
      const act = btn.dataset.act;
      const match = await dbGet('matches', id);
      if (!match) return;

      if (act === 'open') {
        activeMatch = match;
        safeLSSet('cms_active_match_id', match.id);
        renderAllLive();
        switchTab(match.status === 'completed' ? 'scorecard' : 'live');
      } else if (act === 'rename') {
        const newTitle = await openDialog({ title: 'Rename Match', message: 'Enter a new match title:', showInput: true, defaultValue: match.title, confirmText: 'Save' });
        if (newTitle) {
          match.title = newTitle;
          await dbPut('matches', match);
          if (activeMatch && activeMatch.id === match.id) activeMatch.title = newTitle;
          renderHistoryLists();
          renderAllLive();
        }
      } else if (act === 'export') {
        downloadTextFile(JSON.stringify(match, null, 2), `${match.title.replace(/\s+/g, '-').toLowerCase()}.json`, 'application/json');
      } else if (act === 'delete') {
        const ok = await openDialog({ title: 'Delete Match', message: `Delete "${match.title}" permanently?`, confirmText: 'Delete' });
        if (ok) {
          await dbDelete('matches', id);
          if (activeMatch && activeMatch.id === id) {
            activeMatch = null;
            renderAllLive();
          }
          renderHistoryLists();
        }
      }
    });

    $('posterHistoryList').addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-pact]');
      if (!btn) return;
      const id = btn.dataset.id;
      if (btn.dataset.pact === 'delete') {
        await dbDelete('posters', id);
        renderHistoryLists();
      } else if (btn.dataset.pact === 'open') {
        const proj = await dbGet('posters', id);
        if (!proj) return;
        studioState = { ...studioState, ...proj };
        loadedPhotoImg = null;
        loadedLogoImg = null;
        if (studioState.photoDataUrl) loadStudioPhotoFromDataUrl(studioState.photoDataUrl);
        if (studioState.logoDataUrl) {
          const img = new Image();
          img.onload = () => { loadedLogoImg = img; renderPosterCanvas(); };
          img.src = studioState.logoDataUrl;
        }
        renderTextLayersUI();
        switchTab('studio');
      }
    });

    $('exportAllBackupBtn').addEventListener('click', exportAllBackup);
    $('importBackupInput').addEventListener('change', (e) => {
      if (e.target.files[0]) importBackupFile(e.target.files[0]);
    });

    // PWA Install
    $('installPwaBtn').addEventListener('click', () => openModal('installModal'));
    $('triggerNativeInstallBtn').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      $('nativeInstallPromptWrap').hidden = true;
      closeModal('installModal');
    });

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      $('nativeInstallPromptWrap').hidden = false;
    });
  }

  async function initApp() {
    const savedTheme = safeLSGet('cms_theme', 'dark');
    document.documentElement.setAttribute('data-theme', savedTheme);
    $('themeIconSun').hidden = savedTheme === 'dark';
    $('themeIconMoon').hidden = savedTheme === 'light';

    fillDefaultSetupXI();
    bindEvents();
    renderTextLayersUI();
    renderPosterCanvas();

    const lastMatchId = safeLSGet('cms_active_match_id');
    if (lastMatchId) {
      const saved = await dbGet('matches', lastMatchId);
      if (saved) activeMatch = saved;
    }
    renderAllLive();

    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  // Expose pure scoring helpers for automated unit testing if needed
  window.__CricketStudioTestHooks = {
    createMatchObject,
    formatOvers,
    calcRunRate
  };

  document.addEventListener('DOMContentLoaded', initApp);
})();
