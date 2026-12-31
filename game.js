(function () {
  'use strict';

  var ROWS = 6;
  var COLS = 5;
  var PREFIX = 'fam-name-puzzle-7k2q:';
  var GAME_KEY = PREFIX + 'game';
  var PREFS_KEY = PREFIX + 'prefs';

  // Stored encoded so they are not readable at a glance in the source.
  function decode(text) {
    var raw = atob(text);
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  var TARGET = decode('aWRyaXM=');
  var EXTRA = decode('SGUgaXMgYSBwcm9waGV0IG5hbWVkIGluIHRoZSBRdXJhbg==');

  var WORDS = null;
  if (typeof window.GAME_WORDS === 'string' && window.GAME_WORDS.trim()) {
    WORDS = new Set(window.GAME_WORDS.trim().toLowerCase().split(/\s+/));
  }

  var root = document.documentElement;
  var $ = function (id) { return document.getElementById(id); };
  var gameEl = $('game');
  var revealEl = $('reveal');
  var boardEl = $('board');
  var wrapEl = $('board-wrap');
  var keyboardEl = $('keyboard');
  var panelEl = $('panel');
  var panelText = $('panel-text');
  var panelButton = $('panel-button');
  var hintEl = $('hint');
  var toastEl = $('toast');
  var announcer = $('announcer');
  var helpDialog = $('help');
  var settingsDialog = $('settings');
  var confirmDialog = $('confirm');
  var titleEl = gameEl.querySelector('h1');
  var panelStartOver = $('panel-start-over');

  var motionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  // ---------- Storage (never required) ----------

  function load(key) {
    try {
      var value = JSON.parse(window.localStorage.getItem(key));
      return value && typeof value === 'object' ? value : null;
    } catch (e) {
      return null;
    }
  }

  function store(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* play on without saving */ }
  }

  function loadGame() {
    var fresh = { v: 1, round: 1, guesses: [] };
    var s = load(GAME_KEY);
    if (!s || s.v !== 1 || !Number.isInteger(s.round) || s.round < 1 || s.round > 100000) return fresh;
    if (!Array.isArray(s.guesses) || s.guesses.length > ROWS) return fresh;
    for (var i = 0; i < s.guesses.length; i++) {
      var g = s.guesses[i];
      if (typeof g !== 'string' || !/^[a-z]{5}$/.test(g)) return fresh;
      if (g === TARGET && i !== s.guesses.length - 1) return fresh;
    }
    return { v: 1, round: s.round, guesses: s.guesses.slice() };
  }

  var saved = load(PREFS_KEY) || {};
  var prefs = {
    theme: saved.theme === 'dark' || saved.theme === 'light' ? saved.theme : null,
    contrast: saved.contrast === true,
    hard: saved.hard === true,
    seenHelp: saved.seenHelp === true
  };
  var state = loadGame();
  var current = '';
  var busy = false;
  var gameId = 0; // changes on starting over, so a turn still animating stops
  var winTimer = 0;
  var revealWaiting = false; // the win is held back while the question is open

  function saveGame() { store(GAME_KEY, state); }
  function savePrefs() { store(PREFS_KEY, prefs); }

  function isWon() { return state.guesses.length > 0 && state.guesses[state.guesses.length - 1] === TARGET; }
  function isLost() { return !isWon() && state.guesses.length >= ROWS; }
  function isOver() { return isWon() || isLost(); }

  // ---------- Scoring ----------

  function score(guess, target) {
    var result = [];
    var spare = {};
    var i;
    for (i = 0; i < COLS; i++) {
      if (guess[i] === target[i]) {
        result[i] = 'correct';
      } else {
        result[i] = 'absent';
        spare[target[i]] = (spare[target[i]] || 0) + 1;
      }
    }
    for (i = 0; i < COLS; i++) {
      if (result[i] !== 'correct' && spare[guess[i]] > 0) {
        result[i] = 'present';
        spare[guess[i]]--;
      }
    }
    return result;
  }

  var ORDINALS = ['1st', '2nd', '3rd', '4th', '5th'];

  function hardModeProblem(guess) {
    for (var n = 0; n < state.guesses.length; n++) {
      var prev = state.guesses[n];
      var marks = score(prev, TARGET);
      var needed = {};
      var i;
      for (i = 0; i < COLS; i++) {
        if (marks[i] === 'correct' && guess[i] !== prev[i]) {
          return ORDINALS[i] + ' letter must be ' + prev[i].toUpperCase();
        }
        if (marks[i] !== 'absent') needed[prev[i]] = (needed[prev[i]] || 0) + 1;
      }
      for (var letter in needed) {
        var have = guess.split(letter).length - 1;
        if (have < needed[letter]) {
          return 'Guess must contain ' + (needed[letter] > 1 ? needed[letter] + ' of ' : '') + letter.toUpperCase();
        }
      }
    }
    return null;
  }

  // ---------- Messages ----------

  var toastTimer = 0;

  function toast(message, duration) {
    clearTimeout(toastTimer);
    var bubble = document.createElement('span');
    bubble.textContent = message;
    toastEl.textContent = '';
    toastEl.appendChild(bubble);
    toastTimer = setTimeout(function () { toastEl.textContent = ''; }, duration || 1600);
  }

  function announce(message) { announcer.textContent = message; }

  var SPOKEN = { correct: 'correct spot', present: 'in the name, wrong spot', absent: 'not in the name' };

  // ---------- Board and keyboard ----------

  var rows = [];
  var keys = {};

  function buildBoard() {
    for (var r = 0; r < ROWS; r++) {
      var row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', 'Guess ' + (r + 1));
      var tiles = [];
      for (var c = 0; c < COLS; c++) {
        var tile = document.createElement('div');
        tile.className = 'tile';
        tile.setAttribute('role', 'img');
        row.appendChild(tile);
        tiles.push(tile);
      }
      boardEl.appendChild(row);
      rows.push({ el: row, tiles: tiles });
    }
  }

  function setTile(tile, letter, mark) {
    tile.textContent = letter;
    var tileState = mark || (letter ? 'filled' : 'empty');
    tile.setAttribute('data-state', tileState);
    var label = letter ? letter.toUpperCase() : 'Empty';
    if (mark) label += ', ' + SPOKEN[mark];
    tile.setAttribute('aria-label', label);
  }

  function makeKey(value) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'key';
    button.setAttribute('data-key', value);
    if (value === 'enter') {
      button.classList.add('wide');
      button.textContent = 'Enter';
    } else if (value === 'back') {
      button.classList.add('wide');
      button.setAttribute('aria-label', 'Backspace');
      var ns = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      var path = document.createElementNS(ns, 'path');
      path.setAttribute('d', 'M8 5h13v14H8l-6-7zM11 9l6 6M17 9l-6 6');
      svg.appendChild(path);
      button.appendChild(svg);
    } else {
      button.textContent = value;
      keys[value] = button;
    }
    // A mouse or finger press should not leave focus on the key, so that
    // the physical Enter key keeps meaning "submit".
    button.addEventListener('mousedown', function (e) { e.preventDefault(); });
    button.addEventListener('click', function () { press(value); });
    return button;
  }

  function buildKeyboard() {
    ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].forEach(function (letters, index) {
      var row = document.createElement('div');
      row.className = 'key-row';
      var gap = function () {
        var spacer = document.createElement('div');
        spacer.className = 'key-gap';
        return spacer;
      };
      if (index === 1) row.appendChild(gap());
      if (index === 2) row.appendChild(makeKey('enter'));
      letters.split('').forEach(function (letter) { row.appendChild(makeKey(letter)); });
      if (index === 1) row.appendChild(gap());
      if (index === 2) row.appendChild(makeKey('back'));
      keyboardEl.appendChild(row);
    });
  }

  var RANK = { absent: 1, present: 2, correct: 3 };

  function paintKeyboard() {
    var best = {};
    state.guesses.forEach(function (guess) {
      score(guess, TARGET).forEach(function (mark, i) {
        var letter = guess[i];
        if (!best[letter] || RANK[mark] > RANK[best[letter]]) best[letter] = mark;
      });
    });
    Object.keys(keys).forEach(function (letter) {
      var key = keys[letter];
      if (best[letter]) {
        key.setAttribute('data-state', best[letter]);
        key.setAttribute('aria-label', letter.toUpperCase() + ', ' + SPOKEN[best[letter]]);
      } else {
        key.removeAttribute('data-state');
        key.setAttribute('aria-label', letter.toUpperCase());
      }
    });
  }

  function paintBoard() {
    rows.forEach(function (row, r) {
      var guess = state.guesses[r];
      var marks = guess ? score(guess, TARGET) : null;
      row.el.classList.remove('shake');
      row.tiles.forEach(function (tile, c) {
        tile.classList.remove('pop', 'flip-in', 'flip-out', 'bounce');
        tile.style.animationDelay = '';
        setTile(tile, guess ? guess[c] : '', marks ? marks[c] : null);
      });
    });
    paintKeyboard();
  }

  // Shows the keyboard or the end-of-round panel, plus the extra clue.
  function paintStatus() {
    var over = isOver();
    keyboardEl.classList.toggle('off', over);
    panelEl.classList.toggle('off', !over);
    panelStartOver.hidden = !isWon();
    if (isWon()) {
      panelText.textContent = 'You got it!';
      panelButton.textContent = 'See the announcement';
    } else if (isLost()) {
      panelText.textContent = 'So close! Don\u2019t give up. Here\u2019s an extra hint at the top, and six fresh guesses.';
      panelButton.textContent = 'Try again';
    }
    var showExtra = state.round > 1 || isLost();
    hintEl.textContent = showExtra ? 'Hint: ' + EXTRA : '';
    hintEl.hidden = !showExtra;
    fitBoard();
  }

  function fitBoard() {
    var width = wrapEl.clientWidth;
    var height = wrapEl.clientHeight;
    if (!width || !height) return;
    var tile = Math.floor(Math.min((width - 24) / COLS, (height - 12 - 25) / ROWS, 62));
    boardEl.style.setProperty('--tile', Math.max(tile, 24) + 'px');
  }

  // ---------- Playing ----------

  function reducedMotion() { return !!(motionQuery && motionQuery.matches); }

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, reducedMotion() ? 0 : ms); });
  }

  function restart(element, className) {
    element.classList.remove(className);
    void element.offsetWidth;
    element.classList.add(className);
  }

  function reject(message) {
    var row = rows[state.guesses.length];
    restart(row.el, 'shake');
    // Clear first so a repeated message is read out again.
    toastEl.textContent = '';
    toast(message);
  }

  function press(value) {
    if (busy || isOver()) return;
    var row = rows[state.guesses.length];
    if (value === 'enter') {
      submit();
    } else if (value === 'back') {
      if (!current.length) return;
      current = current.slice(0, -1);
      row.tiles[current.length].classList.remove('pop');
      setTile(row.tiles[current.length], '', null);
    } else if (current.length < COLS) {
      var tile = row.tiles[current.length];
      current += value;
      setTile(tile, value, null);
      restart(tile, 'pop');
    }
  }

  function submit() {
    if (current.length < COLS) return reject('Not enough letters');
    if (WORDS && current !== TARGET && !WORDS.has(current)) return reject('Not in word list');
    if (prefs.hard) {
      var problem = hardModeProblem(current);
      if (problem) return reject(problem);
    }
    var guess = current;
    var r = state.guesses.length;
    current = '';
    state.guesses.push(guess);
    saveGame(); // saved before animating, so a refresh never loses a turn
    busy = true;
    toastEl.textContent = '';
    finishTurn(guess, r);
  }

  async function finishTurn(guess, r) {
    var id = gameId;
    var marks = score(guess, TARGET);
    var tiles = rows[r].tiles;

    if (!reducedMotion()) {
      await Promise.all(tiles.map(async function (tile, c) {
        await wait(c * 300);
        if (id !== gameId) return;
        tile.classList.remove('pop');
        tile.classList.add('flip-in');
        await wait(250);
        if (id !== gameId) return;
        setTile(tile, guess[c], marks[c]);
        tile.classList.remove('flip-in');
        tile.classList.add('flip-out');
        await wait(250);
        if (id !== gameId) return;
        tile.classList.remove('flip-out');
      }));
      if (id !== gameId) return;
    } else {
      tiles.forEach(function (tile, c) { setTile(tile, guess[c], marks[c]); });
    }

    paintKeyboard();
    var spoken = 'Guess ' + (r + 1) + ': ' + marks.map(function (mark, c) {
      return guess[c].toUpperCase() + ' ' + SPOKEN[mark];
    }).join(', ') + '.';

    if (isWon()) {
      var praise = ['Amazing!', 'Magnificent!', 'Impressive!', 'Splendid!', 'Great!', 'Phew!'][r];
      announce(spoken + ' You got it!');
      toast(praise, 3000); // long enough to fade away with the board
      if (!reducedMotion()) {
        tiles.forEach(function (tile, c) {
          tile.style.animationDelay = (c * 100) + 'ms';
          tile.classList.add('bounce');
        });
        await wait(1500);
        if (id !== gameId) return;
      }
      busy = false;
      // A short pause so the win registers. With motion off there is no bounce,
      // so it is a little longer. The keyboard stays until the board leaves.
      winTimer = setTimeout(function () {
        if (confirmDialog.open) revealWaiting = true;
        else openReveal('full');
      }, reducedMotion() ? 900 : 400);
      return;
    }

    paintStatus();
    busy = false;
    if (isLost()) {
      announce(spoken + ' ' + panelText.textContent + ' ' + hintEl.textContent);
    } else {
      announce(spoken);
    }
  }

  function tryAgain() {
    state.round += 1;
    state.guesses = [];
    current = '';
    saveGame();
    paintBoard();
    paintStatus();
    announce('New board. ' + hintEl.textContent);
  }

  // Asks first. Only one dialog is ever open.
  function askStartOver() {
    var opener = document.activeElement;
    if (settingsDialog.open) {
      opener = openers.get(settingsDialog);
      closeDialog(settingsDialog);
    }
    openDialog(confirmDialog);
    openers.set(confirmDialog, opener);
  }

  // Back to a first visit, keeping the preferences.
  function startOver() {
    gameId += 1;
    clearTimeout(winTimer);
    clearTimeout(toastTimer);
    revealWaiting = false;
    settle();
    state = { v: 1, round: 1, guesses: [] };
    current = '';
    busy = false;
    saveGame();
    toastEl.textContent = '';
    paintBoard();
    if (!revealEl.hidden) switchViews(revealEl, gameEl, null, titleEl);
    paintStatus();
    window.scrollTo(0, 0);
    openers.set(confirmDialog, titleEl);
    closeDialog(confirmDialog);
    announce('New board.');
  }

  // ---------- Reveal page ----------

  var revealBuilt = false;

  function readReveal() {
    try {
      var data = JSON.parse(decode(window.GAME_REVEAL));
      return data && typeof data === 'object' ? data : {};
    } catch (e) {
      return {};
    }
  }

  function add(parent, tag, text, className) {
    var element = document.createElement(tag);
    if (text != null) element.textContent = String(text);
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function list(value) { return Array.isArray(value) ? value.filter(Boolean) : []; }

  function buildReveal() {
    if (revealBuilt) return;
    revealBuilt = true;
    var data = readReveal();
    var name = data.name ? String(data.name) : TARGET.charAt(0).toUpperCase() + TARGET.slice(1);

    var heading = $('reveal-name');
    heading.textContent = '';
    add(heading, 'span', name, 'sr-only');
    var tiles = add(heading, 'span', null, 'name-tiles');
    tiles.setAttribute('aria-hidden', 'true');
    Array.from(name).forEach(function (letter) {
      add(tiles, 'span', letter).setAttribute('data-state', 'correct');
    });

    [['reveal-script', data.arabic], ['reveal-say', data.pronunciation], ['reveal-meaning', data.meaning]].forEach(function (pair) {
      $(pair[0]).textContent = pair[1] ? String(pair[1]) : '';
      $(pair[0]).hidden = !pair[1];
    });

    function section(key, items, render) {
      $('sec-' + key).hidden = !items.length;
      var target = $('list-' + key);
      target.textContent = '';
      items.forEach(function (item) { render(target, item); });
    }

    section('verses', list(data.verses), function (target, verse) {
      var card = add(target, 'figure', null, 'verse');
      if (verse.arabic) {
        var original = add(card, 'p', verse.arabic, 'rtl-script');
        original.lang = 'ar';
        original.dir = 'rtl';
      }
      if (verse.translation) add(card, 'p', verse.translation);
      var credit = [verse.ref, verse.translator].filter(Boolean).join(' \u00b7 ');
      if (credit) add(card, 'figcaption', credit, 'credit');
    });

    section('story', list(data.story), function (target, paragraph) {
      add(target, 'p', paragraph);
    });

    section('qualities', list(data.qualities), function (target, quality) {
      add(target, 'dt', quality.title);
      add(target, 'dd', quality.text);
    });

    section('facts', list(data.facts), function (target, fact) {
      var item = add(target, 'li');
      add(item, 'div', fact.text);
      if (fact.basis) add(item, 'span', fact.basis, 'basis');
    });

    section('sources', list(data.sources), function (target, source) {
      var item = add(target, 'li');
      var url = String(source.url || '');
      if (/^https?:\/\//i.test(url)) {
        var link = add(item, 'a', source.label || url);
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      } else {
        item.textContent = [source.label, url].filter(Boolean).join(' ');
      }
    });
  }

  // ---------- Changing views ----------

  // Set while one view is fading into the other; calling it jumps to the end.
  var finishSwitch = null;

  function settle() { if (finishSwitch) finishSwitch(); }

  // Every animation only starts from a different look and ends on the page's own
  // styles, so cancelling it (or never running it) leaves everything visible.
  function play(animations, element, frames, duration, delay, easing, fill) {
    animations.push(element.animate(frames, {
      duration: duration,
      delay: delay || 0,
      easing: easing || 'ease',
      fill: fill || 'backwards'
    }));
  }

  // The five green tiles glide from the winning row into the reveal heading,
  // then the rest of the page rises in, one piece after another.
  function arrive(animations, sources) {
    var targets = revealEl.querySelectorAll('.name-tiles > span');
    if (targets.length === sources.length) {
      Array.from(targets).forEach(function (target, i) {
        var from = sources[i];
        var to = target.getBoundingClientRect();
        var x = from.left + from.width / 2 - to.left - to.width / 2;
        var y = from.top + from.height / 2 - to.top - to.height / 2;
        play(animations, target, [
          { transform: 'translate(' + x + 'px, ' + y + 'px) scale(' + from.width / to.width + ')' },
          { transform: 'none' }
        ], 800, 80 + i * 40, 'cubic-bezier(0.6, 0, 0.2, 1)');
      });
    }

    function rise(element, delay) {
      if (!element || element.hidden) return;
      play(animations, element, [
        { opacity: 0, transform: 'translateY(14px)' },
        { opacity: 1, transform: 'none' }
      ], 500, delay, 'cubic-bezier(0.2, 0.6, 0.3, 1)');
    }
    var buttons = revealEl.querySelectorAll('.back-button');
    rise(revealEl.querySelector('.reveal-actions'), 550);
    rise(revealEl.querySelector('.kicker'), 550);
    rise($('reveal-script'), 650);
    rise($('reveal-say'), 750);
    rise($('reveal-meaning'), 850);
    Array.from(revealEl.querySelectorAll('section:not([hidden])')).forEach(function (section, i) {
      rise(section, 1000 + Math.min(i, 3) * 100);
    });
    rise(buttons[1], 1300);
  }

  // kind: 'full' right after a win, 'quick' for going back and forth, or nothing
  // for an instant switch.
  function switchViews(from, to, kind, focusTarget) {
    var animate = !!kind && !reducedMotion() && !document.hidden && !!from.animate;
    var full = animate && kind === 'full';
    var scrolled = window.pageYOffset;
    var width = window.innerWidth;
    var winRow = full ? rows[state.guesses.length - 1] : null;
    var sources = winRow ? winRow.tiles.map(function (tile) { return tile.getBoundingClientRect(); }) : null;
    var animations = [];
    var timer = 0;

    function onResize() { if (window.innerWidth !== width) done(); }
    function onHide() { if (document.hidden) done(); }

    function done() {
      finishSwitch = null;
      clearTimeout(timer);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onHide);
      from.hidden = true;
      animations.forEach(function (animation) { animation.cancel(); });
      from.classList.remove('leaving');
      from.removeAttribute('aria-hidden');
      from.inert = false;
      from.style.top = from.style.minHeight = '';
      to.classList.remove('entering', 'gliding');
      if (winRow) winRow.el.style.visibility = '';
      if (from === gameEl) {
        // Finished CSS animations would replay when the board is shown again.
        rows.forEach(function (row) {
          row.el.classList.remove('shake');
          row.tiles.forEach(function (tile) {
            tile.classList.remove('pop', 'bounce');
            tile.style.animationDelay = '';
          });
        });
        toastEl.textContent = '';
        paintStatus();
      }
    }

    if (animate) {
      // Lift the old view out of the page flow, exactly where it is, so the new
      // one can take its place underneath.
      var height = Math.max(from.offsetHeight, window.innerHeight + scrolled);
      from.classList.add('leaving');
      from.style.top = -scrolled + 'px';
      from.style.minHeight = height + 'px';
      to.classList.add('entering');
      if (full) to.classList.add('gliding');
    } else {
      from.hidden = true;
    }
    to.hidden = false;
    window.scrollTo(0, 0);
    if (to === gameEl) fitBoard();
    focusTarget.focus({ preventScroll: true });
    if (!animate) return done();

    from.setAttribute('aria-hidden', 'true');
    from.inert = true;
    finishSwitch = done;
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onHide);
    // The timer, not an animation event, ends the switch.
    timer = setTimeout(done, full ? 2000 : 240);

    try {
      play(animations, from, [{ opacity: 1 }, { opacity: 0 }], full ? 550 : 220, 0, 'ease', 'forwards');
      if (full) {
        winRow.el.style.visibility = 'hidden';
        play(animations, boardEl, [{ transform: 'none' }, { transform: 'scale(0.94)' }], 550, 0, 'ease-in', 'forwards');
        play(animations, from.querySelector('.dock'), [{ transform: 'none' }, { transform: 'translateY(32px)' }], 550, 0, 'ease-in', 'forwards');
        arrive(animations, sources);
      }
    } catch (e) {
      done();
    }
  }

  function openReveal(kind) {
    settle();
    if (!isWon() || !revealEl.hidden) return;
    buildReveal();
    closeDialog(helpDialog);
    closeDialog(settingsDialog);
    switchViews(gameEl, revealEl, kind, $('reveal-name'));
  }

  function closeReveal() {
    settle();
    if (revealEl.hidden) return;
    switchViews(revealEl, gameEl, 'quick', panelButton);
  }

  // ---------- Dialogs and settings ----------

  var openers = new Map();

  function openDialog(dialog) {
    if (dialog.open) return;
    openers.set(dialog, document.activeElement);
    $('settings-note').textContent = '';
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.scrollTop = 0;
    dialog.querySelector('h2').focus({ preventScroll: true });
  }

  function closeDialog(dialog) {
    if (!dialog.open) return;
    if (dialog.close) dialog.close();
    else {
      dialog.removeAttribute('open');
      afterClose(dialog);
    }
  }

  function afterClose(dialog) {
    if (dialog === helpDialog && !prefs.seenHelp) {
      prefs.seenHelp = true;
      savePrefs();
    }
    var opener = openers.get(dialog);
    openers.delete(dialog);
    // The question has taken over from this dialog, focus included.
    if (dialog !== confirmDialog && confirmDialog.open) return;
    // The reveal has already taken the focus.
    if (dialog !== confirmDialog && !revealEl.hidden) return;
    if (opener && opener !== document.body && opener.focus) opener.focus({ preventScroll: true });
    else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (dialog === confirmDialog && revealWaiting) {
      revealWaiting = false;
      openReveal('full');
    }
  }

  function setupDialog(dialog) {
    dialog.addEventListener('close', function () { afterClose(dialog); });
    var closeButton = dialog.querySelector('.close, #confirm-no');
    closeButton.addEventListener('click', function () { closeDialog(dialog); });
    // A click on the dimmed backdrop closes the dialog.
    dialog.addEventListener('click', function (e) {
      if (e.target !== dialog) return;
      var box = dialog.getBoundingClientRect(); // ignore clicks on its own scrollbar
      if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) closeDialog(dialog);
    });
  }

  function isDark() {
    if (prefs.theme) return prefs.theme === 'dark';
    return !!(darkQuery && darkQuery.matches);
  }

  function applyPrefs() {
    var dark = isDark();
    root.setAttribute('data-theme', dark ? 'dark' : 'light');
    if (prefs.contrast) root.setAttribute('data-contrast', 'high');
    else root.removeAttribute('data-contrast');
    document.querySelector('meta[name="theme-color"]').setAttribute('content', dark ? '#121213' : '#ffffff');
    $('opt-hard').setAttribute('aria-checked', String(prefs.hard));
    $('opt-dark').setAttribute('aria-checked', String(dark));
    $('opt-contrast').setAttribute('aria-checked', String(prefs.contrast));
  }

  function setupSettings() {
    $('opt-hard').addEventListener('click', function () {
      var note = $('settings-note');
      note.textContent = '';
      if (!prefs.hard && state.guesses.length > 0) {
        note.textContent = 'Hard mode can only be turned on before the first guess of a round.';
        return;
      }
      prefs.hard = !prefs.hard;
      savePrefs();
      applyPrefs();
    });
    $('opt-dark').addEventListener('click', function () {
      prefs.theme = isDark() ? 'light' : 'dark';
      savePrefs();
      applyPrefs();
    });
    $('opt-contrast').addEventListener('click', function () {
      prefs.contrast = !prefs.contrast;
      savePrefs();
      applyPrefs();
    });
    if (darkQuery && darkQuery.addEventListener) darkQuery.addEventListener('change', applyPrefs);
  }

  // ---------- Physical keyboard ----------

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (helpDialog.open || settingsDialog.open || confirmDialog.open) {
      // Native modal dialogs handle Escape themselves; this covers the fallback.
      if (e.key === 'Escape' && !helpDialog.showModal) {
        closeDialog(helpDialog);
        closeDialog(settingsDialog);
        closeDialog(confirmDialog);
      }
      return;
    }
    if (!revealEl.hidden) return;

    var focused = document.activeElement;
    var onControl = focused && (focused.tagName === 'BUTTON' || focused.tagName === 'A');

    if (e.key === 'Enter') {
      if (onControl) return; // let the focused button do its own job
      e.preventDefault();
      if (!e.repeat) press('enter');
    } else if (e.key === 'Backspace') {
      e.preventDefault();
      press('back');
    } else if (/^[a-z]$/i.test(e.key)) {
      // Typing moves attention back to the board.
      if (onControl && !keyboardEl.contains(focused)) focused.blur();
      press(e.key.toLowerCase());
    }
  }

  // ---------- Start ----------

  // A refresh on the reveal page should open at the top.
  if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
  buildBoard();
  buildKeyboard();
  setupDialog(helpDialog);
  setupDialog(settingsDialog);
  setupDialog(confirmDialog);
  setupSettings();
  applyPrefs();
  paintBoard();
  paintStatus();

  // As with the on-screen keys, a click or tap on a header icon must not leave
  // focus on it, or Enter would reopen the dialog instead of submitting.
  ['help-open', 'settings-open'].forEach(function (id) {
    $(id).addEventListener('mousedown', function (e) { e.preventDefault(); });
  });
  $('help-open').addEventListener('click', function () { openDialog(helpDialog); });
  $('settings-open').addEventListener('click', function () { openDialog(settingsDialog); });
  panelButton.addEventListener('click', function () {
    if (busy) return;
    if (isWon()) openReveal('quick');
    else if (isLost()) tryAgain();
  });
  Array.from(document.querySelectorAll('.back-button')).forEach(function (button) {
    button.addEventListener('click', closeReveal);
  });
  Array.from(document.querySelectorAll('.start-over')).forEach(function (button) {
    button.addEventListener('click', askStartOver);
  });
  $('confirm-yes').addEventListener('click', startOver);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', fitBoard);
  if (window.ResizeObserver) new ResizeObserver(fitBoard).observe(wrapEl);

  if (isWon()) openReveal();
  else if (!prefs.seenHelp && !state.guesses.length && state.round === 1) openDialog(helpDialog);
})();
