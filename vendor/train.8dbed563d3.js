let currentTrainBand = "ALL";
let currentTrainMode = "puzzle"; // "puzzle" | "repertoire"
let activePuzzleId = null;
let PUZZLE_STATE = null;
let REPTRAIN_STATE = null;

function collectPuzzleItems() {
  // title: nome completo (pode citar o key_move, ex. "...(3.Cxe5!)") — só
  // aparece depois de acertar/revelar. puzzleTitle: versão sem o lance,
  // mostrada enquanto o puzzle está em aberto (fallback no próprio title
  // quando o item não precisa de um puzzle_title separado, isto é, quando o
  // título já não cita o lance). Ver gate: puzzle_title não pode conter o
  // key_move (regra 17 em chess_qa.py).
  const items = [];
  for (const [key, d] of Object.entries(DATA.diagrams || {})) {
    if (d.key_move) {
      items.push({ id: "diagram:" + key, band: d.band, title: d.title, puzzleTitle: d.puzzle_title || d.title, caption: d.caption, episodeLabel: d.episode_label, ownUrl: d.url, data: d });
    }
  }
  (DATA.triggers || []).forEach(t => {
    if (t.board && t.board.key_move) {
      // id usa t.slug (derivado do título, estável mesmo se a ordem dos
      // gatilhos mudar), nunca t.idx (posição no array).
      items.push({ id: "trigger:" + t.slug, band: t.band, title: t.title, puzzleTitle: t.board.puzzle_title || t.title, caption: t.board.caption, episodeLabel: t.episode_label, ownUrl: t.url, data: t.board });
    }
  });
  for (const [key, pb] of Object.entries(DATA.pillarBoards || {})) {
    if (pb.key_move) {
      // id usa o slug do título do pilar, não a chave "<faixa>:<índice>" do
      // dict (que muda se um pilar for inserido/removido/reordenado).
      items.push({ id: "pillar:" + slugify(pb.title), band: key.split(":")[0], title: pb.title, puzzleTitle: pb.puzzle_title || pb.title, caption: pb.caption, data: pb });
    }
  }
  return items;
}
const PUZZLE_ITEMS = collectPuzzleItems();

function renderInteractiveBoardSvg(chessInstance, flipped, selectedSq, legalTargets, feedbackSquares, size = 400, clickFn = "onPuzzleSquareClick") {
  const sq = 40, pad = 16, total = 352;
  let s = `<svg viewBox="0 0 352 352" width="${size}" height="${size}" class="chess-svg interactive-board" role="group" aria-label="Tabuleiro interativo, clique numa peça e depois no destino">`;
  s += `<rect x="0" y="0" width="352" height="352" rx="10" fill="#0F172A" stroke="#2D3E5E" stroke-width="2"/>`;
  s += `<g transform="translate(16,16)">`;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const fill = (r + c) % 2 === 0 ? "#D6DEC3" : "#4E7D55";
      s += `<rect x="${c * sq}" y="${r * sq}" width="${sq}" height="${sq}" fill="${fill}"/>`;
    }
  }
  if (selectedSq) {
    const [sx, sy] = sqToXY(selectedSq, sq, flipped);
    s += `<rect x="${sx}" y="${sy}" width="${sq}" height="${sq}" fill="rgba(245,158,11,0.45)"/>`;
  }
  (legalTargets || []).forEach(tsq => {
    const [tx, ty] = sqToXY(tsq, sq, flipped);
    const occupied = chessInstance.get(tsq);
    if (occupied) {
      s += `<rect x="${(tx + 3).toFixed(1)}" y="${(ty + 3).toFixed(1)}" width="${sq - 6}" height="${sq - 6}" fill="none" stroke="rgba(56,189,248,0.85)" stroke-width="4"/>`;
    } else {
      s += `<circle cx="${tx + 20}" cy="${ty + 20}" r="7" fill="rgba(56,189,248,0.75)"/>`;
    }
  });
  (feedbackSquares || []).forEach(([fsq, kind]) => {
    const [fx, fy] = sqToXY(fsq, sq, flipped);
    s += `<rect x="${fx}" y="${fy}" width="${sq}" height="${sq}" fill="${kind === "correct" ? "rgba(34,197,94,0.5)" : "rgba(239,68,68,0.5)"}"/>`;
  });
  for (let f = 0; f < 8; f++) {
    for (let rk = 1; rk <= 8; rk++) {
      const sqName = String.fromCharCode(97 + f) + rk;
      const piece = chessInstance.get(sqName);
      if (!piece) continue;
      const [px, py] = sqToXY(sqName, sq, flipped);
      s += `<use href="#p-${piece.color}${piece.type.toUpperCase()}" x="${px + 2}" y="${py + 2}" width="36" height="36"/>`;
    }
  }
  for (let f = 0; f < 8; f++) {
    for (let rk = 1; rk <= 8; rk++) {
      const sqName = String.fromCharCode(97 + f) + rk;
      const [x, y] = sqToXY(sqName, sq, flipped);
      s += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" fill="transparent" class="board-sq-hit" tabindex="0" role="button" `
        + `aria-label="Casa ${sqName}" data-sq="${sqName}" onclick="${clickFn}('${sqName}')" `
        + `onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();${clickFn}('${sqName}')}"/>`;
    }
  }
  s += `</g>`;
  const files = flipped ? "hgfedcba" : "abcdefgh";
  const ranks = flipped ? "12345678" : "87654321";
  for (let i = 0; i < 8; i++) {
    s += `<text x="${pad + i * sq + 20}" y="${total - 4}" text-anchor="middle" fill="#94A3B8" font-size="11" font-weight="600">${files[i]}</text>`;
    s += `<text x="8" y="${pad + i * sq + 24}" text-anchor="middle" fill="#94A3B8" font-size="11" font-weight="600">${ranks[i]}</text>`;
  }
  s += `</svg>`;
  return s;
}

function keyMoveSquares(item) {
  try {
    const tmp = new ChessJS.Chess(normalizeFen(item.data.fen));
    const mv = tmp.move(item.data.key_move);
    return mv ? { from: mv.from, to: mv.to } : null;
  } catch {
    return null;
  }
}

function openPuzzle(itemId) {
  const item = PUZZLE_ITEMS.find(p => p.id === itemId);
  if (!item) return;
  let chess;
  try {
    chess = new ChessJS.Chess(normalizeFen(item.data.fen));
  } catch (e) {
    console.error("openPuzzle: FEN inválido", e);
    return;
  }
  activePuzzleId = itemId;
  PUZZLE_STATE = {
    itemId, chess, selected: null, legalTargets: [],
    attempts: 0, maxAttempts: 3, solved: false, revealed: false,
    hint: 0, pendingPromotion: null, feedback: null,
    flipped: item.data.to_move === "b",
  };
  renderTrainPuzzlePanel();
}

function closePuzzle() {
  activePuzzleId = null;
  PUZZLE_STATE = null;
  renderTrainPuzzlePanel();
}

function onPuzzleSquareClick(sqName) {
  const st = PUZZLE_STATE;
  if (!st || st.solved || st.revealed || st.pendingPromotion) return;
  if (st.selected === sqName) {
    st.selected = null;
    st.legalTargets = [];
    renderTrainPuzzlePanel();
    return;
  }
  if (st.selected && st.legalTargets.includes(sqName)) {
    attemptPuzzleMove(st.selected, sqName);
    return;
  }
  const piece = st.chess.get(sqName);
  if (piece && piece.color === st.chess.turn()) {
    st.selected = sqName;
    st.legalTargets = st.chess.moves({ square: sqName, verbose: true }).map(m => m.to);
  } else {
    st.selected = null;
    st.legalTargets = [];
  }
  renderTrainPuzzlePanel();
}

function attemptPuzzleMove(from, to) {
  const st = PUZZLE_STATE;
  const candidates = st.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!candidates.length) return;
  if (candidates.length > 1) {
    st.pendingPromotion = { from, to };
    renderTrainPuzzlePanel();
    return;
  }
  finishPuzzleMove(from, to, candidates[0].promotion);
}

function choosePromotion(piece) {
  const st = PUZZLE_STATE;
  if (!st || !st.pendingPromotion) return;
  const { from, to } = st.pendingPromotion;
  st.pendingPromotion = null;
  finishPuzzleMove(from, to, piece);
}

function finishPuzzleMove(from, to, promotion) {
  const st = PUZZLE_STATE;
  const item = PUZZLE_ITEMS.find(p => p.id === st.itemId);
  let mv = null;
  try {
    mv = st.chess.move({ from, to, promotion });
  } catch {
    mv = null;
  }
  st.selected = null;
  st.legalTargets = [];
  if (!mv) {
    renderTrainPuzzlePanel();
    return;
  }
  const accepted = [item.data.key_move, ...(item.data.accepted_moves || [])];
  const engineOk = (item.data.stockfish_alts || []).find(a => a.san === mv.san && a.within_tolerance);
  // Quando o objetivo do puzzle é dar mate (key_move termina em "#"), qualquer
  // lance que também dê mate resolve — o aluno não precisa acertar a mesma
  // casa de mate do Krikor/livro, só precisar entender a ideia e finalizar.
  const isMateGoal = typeof item.data.key_move === "string" && item.data.key_move.endsWith("#");
  const deliversMate = mv.san.endsWith("#");
  if (accepted.includes(mv.san)) {
    st.solved = true;
    st.feedback = "correct";
    srsRecordResult("puzzle:" + item.id, true);
  } else if ((engineOk && mv.san !== item.data.key_move) || (isMateGoal && deliversMate)) {
    // Não é o lance do Krikor/livro, mas a engine também aprova (ou é outro
    // mate igualmente válido) — feedback positivo que ainda aponta o lance
    // de referência.
    st.solved = true;
    st.feedback = "correct-alt";
    srsRecordResult("puzzle:" + item.id, true);
  } else {
    st.chess.undo();
    st.attempts++;
    st.feedback = "wrong";
    if (st.attempts >= st.maxAttempts) {
      st.revealed = true;
      srsRecordResult("puzzle:" + item.id, false);
    }
  }
  renderTrainPuzzlePanel();
}

function revealPuzzle() {
  if (!PUZZLE_STATE) return;
  if (!PUZZLE_STATE.solved && !PUZZLE_STATE.revealed) {
    const item = PUZZLE_ITEMS.find(p => p.id === PUZZLE_STATE.itemId);
    if (item) srsRecordResult("puzzle:" + item.id, false);
  }
  PUZZLE_STATE.revealed = true;
  renderTrainPuzzlePanel();
}

function usePuzzleHint() {
  const st = PUZZLE_STATE;
  if (!st || st.solved || st.revealed) return;
  st.hint = Math.min(2, st.hint + 1);
  renderTrainPuzzlePanel();
}

function renderTrainPuzzlePanel() {
  const host = document.getElementById("trainPuzzlePanel");
  if (!host) return;
  host.innerHTML = (activePuzzleId && PUZZLE_STATE) ? renderPuzzlePlayer() : renderPuzzleList();
}

function renderPuzzleList() {
  const qEl = document.getElementById("trainSearch");
  const q = normSearch(qEl ? qEl.value : "");
  const items = PUZZLE_ITEMS
    .filter(it => currentTrainBand === "ALL" || it.band === currentTrainBand)
    .filter(it => !q || normSearch(it.title).includes(q) || normSearch(it.puzzleTitle).includes(q));
  if (!items.length) return `<div class="card">Nenhuma posição encontrada para treinar.</div>`;
  return `<div class="grid-2" style="align-items:start">` + items.map(it => `
    <div class="card puzzle-card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
        <h4 style="margin:0">${esc(it.puzzleTitle)}</h4>
        <span class="band-chip">${esc(it.band || "")}</span>
      </div>
      ${renderOriginBadge(it.data.move_source, it.episodeLabel, it.data.source_ep, it.data.match_url, it.ownUrl)}
      <button class="btn btn-primary" style="margin-top:8px;display:block" onclick="openPuzzle('${it.id}')">🧩 Jogar</button>
    </div>
  `).join("") + `</div>`;
}

// Frase de atribuição do lance de referência, de acordo com move_source —
// "O Krikor jogou X" só vale quando o lance é mesmo dele, confirmado.
function moveSourceAttributionText(moveSource, move) {
  const m = `<strong>${esc(toPtSan(move))}</strong>`;
  if (moveSource === "theory") return `A teoria recomenda ${m}`;
  if (moveSource === "illustrative") return `A lição deste exemplo é ${m}`;
  if (moveSource === "krikor_idea") return `A ideia do Krikor aqui é ${m}`;
  return `O Krikor jogou ${m}`;
}

function renderPuzzlePlayer() {
  const st = PUZZLE_STATE;
  const item = PUZZLE_ITEMS.find(p => p.id === st.itemId);
  const done = st.solved || st.revealed;
  const sideLabel = done ? "Resolvido" : (st.chess.turn() === "w" ? "Vez das brancas — encontre o lance" : "Vez das pretas — encontre o lance");
  const boardHtml = renderInteractiveBoardSvg(st.chess, st.flipped, st.selected, st.legalTargets, null, 400, "onPuzzleSquareClick");
  let hintHtml = "";
  if (!st.solved && !st.revealed && st.hint > 0) {
    const sqs = keyMoveSquares(item);
    if (sqs) {
      hintHtml = `<div class="puzzle-hint-note">💡 Dica: a peça certa está em <strong>${esc(sqs.from)}</strong>`
        + (st.hint >= 2 ? ` e o destino é <strong>${esc(sqs.to)}</strong>.` : ".") + `</div>`;
    }
  }
  let feedbackHtml = "";
  if (st.feedback === "correct-alt") {
    feedbackHtml = `<div class="puzzle-feedback correct" aria-live="polite">✅ Boa! A engine também aprova esse lance. ${moveSourceAttributionText(item.data.move_source, item.data.key_move)} — ${esc(item.caption || "")}</div>`;
  } else if (st.solved) {
    feedbackHtml = `<div class="puzzle-feedback correct" aria-live="polite">✅ Isso! <strong>${esc(toPtSan(item.data.key_move))}</strong> é o lance. ${esc(item.caption || "")}</div>`;
  } else if (st.revealed) {
    feedbackHtml = `<div class="puzzle-feedback reveal" aria-live="polite">📖 ${moveSourceAttributionText(item.data.move_source, item.data.key_move)}. ${esc(item.caption || "")}</div>`;
  } else if (st.feedback === "wrong") {
    feedbackHtml = `<div class="puzzle-feedback wrong" aria-live="polite">❌ Não é esse. Tentativas restantes: ${st.maxAttempts - st.attempts}.</div>`;
  }
  let promoHtml = "";
  if (st.pendingPromotion) {
    promoHtml = `<div class="promo-picker" role="group" aria-label="Escolha a peça de promoção">
      ${["q", "r", "b", "n"].map(p => `<button class="btn btn-ghost" onclick="choosePromotion('${p}')">${{ q: "Dama", r: "Torre", b: "Bispo", n: "Cavalo" }[p]}</button>`).join("")}
    </div>`;
  }
  const canRetry = !st.solved && !st.revealed;
  return `
    <div class="card puzzle-player">
      <button class="btn btn-ghost" onclick="closePuzzle()">← Voltar à lista</button>
      <h3 style="margin:10px 0 4px">${esc(done ? item.title : item.puzzleTitle)}</h3>
      ${renderOriginBadge(item.data.move_source, item.episodeLabel, item.data.source_ep, item.data.match_url, item.ownUrl)}
      <p style="margin:0 0 10px;color:#94A3B8;font-weight:700">${sideLabel}</p>
      <div class="puzzle-board-wrap">${boardHtml}</div>
      ${hintHtml}
      ${promoHtml}
      ${feedbackHtml}
      <div class="action-row" style="margin-top:10px">
        ${canRetry ? `<button class="mini-action-btn" onclick="usePuzzleHint()" ${st.hint >= 2 ? "disabled" : ""}>💡 Dica</button>` : ""}
        ${canRetry ? `<button class="mini-action-btn" onclick="revealPuzzle()">👁️ Revelar</button>` : ""}
        ${(st.solved || st.revealed) ? `<button class="mini-action-btn" onclick="openPuzzle('${st.itemId}')">🔁 Tentar de novo</button>` : ""}
      </div>
    </div>
  `;
}

/* ----- Partidas do Krikor (puzzles minerados das partidas reais da SleepReRun) ----- */

let KRIKOR_PUZZLES_CACHE = {}; // faixa -> array de puzzles já buscados
let currentKrikorTheme = "ALL";
let currentKrikorSeason = "ALL";
let activeKrikorId = null;
let KRIKOR_STATE = null;

const KRIKOR_BAND_FILES = {
  "400-800": "400-800.json",
  "800-1200": "800-1200.json",
  "1200-1600": "1200-1600.json",
  "1600-2000+": "1600-2000.json",
};

const KRIKOR_THEME_LABELS = {
  mate_em_1: "Mate em 1", mate_em_2: "Mate em 2", mate_em_3: "Mate em 3",
  promocao: "Promoção", garfo: "Garfo", cravada: "Cravada", espeto: "Espeto",
  ataque_descoberto: "Ataque descoberto", mate_do_corredor: "Mate do corredor",
  peca_pendurada: "Peça pendurada", tatica: "Tática",
};

function fetchKrikorBand(band) {
  if (KRIKOR_PUZZLES_CACHE[band]) return Promise.resolve(KRIKOR_PUZZLES_CACHE[band]);
  const file = KRIKOR_BAND_FILES[band];
  if (!file) return Promise.resolve([]);
  return fetch("./data/puzzles/" + file)
    .then(r => r.json())
    .then(arr => { KRIKOR_PUZZLES_CACHE[band] = arr; return arr; });
}

function krikorBandsToFetch() {
  return currentTrainBand === "ALL" ? Object.keys(KRIKOR_BAND_FILES) : [currentTrainBand];
}

function ensureKrikorLoaded() {
  return Promise.all(krikorBandsToFetch().map(fetchKrikorBand));
}

function findKrikorPuzzleById(id) {
  for (const arr of Object.values(KRIKOR_PUZZLES_CACHE)) {
    const hit = (arr || []).find(p => p.id === id);
    if (hit) return hit;
  }
  return null;
}

function setKrikorTheme(t) { currentKrikorTheme = t; renderTrainKrikorPanel(); }
function setKrikorSeason(s) { currentKrikorSeason = s; renderTrainKrikorPanel(); }

function renderTrainKrikorPanel() {
  const host = document.getElementById("trainKrikorPanel");
  if (!host) return;
  if (activeKrikorId !== null && KRIKOR_STATE) {
    host.innerHTML = renderKrikorPlayer();
    return;
  }
  host.innerHTML = `<div class="card">Carregando partidas do Krikor...</div>`;
  ensureKrikorLoaded().then(() => renderKrikorList(host)).catch(err => {
    host.innerHTML = `<div class="card">Não foi possível carregar as partidas do Krikor (${esc(err.message)}). Verifique sua conexão e tente de novo.</div>`;
  });
}

function renderKrikorPuzzleEpisodeLink(episode) {
  if (!episode) return "";
  if (episode.num == null) return `<div class="origin-badge" style="margin-top:4px">📺 Também no episódio ${esc(episode.label)}</div>`;
  const hash = `#tab=episodes&season=${esc(episode.season)}&ep=${episode.num}`;
  return `<div class="origin-badge" style="margin-top:4px">📺 Também no <a href="${hash}" onclick="window.location.hash='${hash}'; return false;">episódio ${esc(episode.label)}</a></div>`;
}

function renderKrikorList(host) {
  const bands = krikorBandsToFetch();
  let items = [];
  bands.forEach(b => { items = items.concat(KRIKOR_PUZZLES_CACHE[b] || []); });
  const allSeasons = Array.from(new Set(items.map(it => it.season))).sort();
  const allThemes = Array.from(new Set(items.flatMap(it => it.themes || [])));
  if (currentKrikorTheme !== "ALL") items = items.filter(it => (it.themes || []).includes(currentKrikorTheme));
  if (currentKrikorSeason !== "ALL") items = items.filter(it => it.season === currentKrikorSeason);
  const qEl = document.getElementById("trainSearch");
  const q = normSearch(qEl ? qEl.value : "");
  if (q) items = items.filter(it => normSearch(it.puzzle_title).includes(q));

  const themeOrder = Object.keys(KRIKOR_THEME_LABELS).filter(t => allThemes.includes(t));
  const themePills = `<button class="filter-pill ${currentKrikorTheme === "ALL" ? "active" : ""}" onclick="setKrikorTheme('ALL')">Todos os temas</button>`
    + themeOrder.map(t => `<button class="filter-pill ${currentKrikorTheme === t ? "active" : ""}" onclick="setKrikorTheme('${t}')">${esc(KRIKOR_THEME_LABELS[t] || t)}</button>`).join("");
  const seasonPills = `<button class="filter-pill ${currentKrikorSeason === "ALL" ? "active" : ""}" onclick="setKrikorSeason('ALL')">Todas as temporadas</button>`
    + allSeasons.map(s => `<button class="filter-pill ${currentKrikorSeason === s ? "active" : ""}" onclick="setKrikorSeason('${s}')">${esc(s.toUpperCase())}</button>`).join("");

  if (!items.length) {
    host.innerHTML = `<div class="controls">${themePills}</div><div class="controls">${seasonPills}</div><div class="card">Nenhum puzzle encontrado com esses filtros.</div>`;
    return;
  }
  host.innerHTML = `
    <div class="controls">${themePills}</div>
    <div class="controls">${seasonPills}</div>
    <div class="grid-2" style="align-items:start">` + items.map(it => `
      <div class="card puzzle-card">
        <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
          <h4 style="margin:0">${esc(it.puzzle_title)}</h4>
          <span class="band-chip">${esc(it.band || "")}</span>
        </div>
        ${renderOriginBadge(undefined, null, null, it.match_url, null, it.season.toUpperCase())}
        ${renderKrikorPuzzleEpisodeLink(it.episode)}
        <button class="btn btn-primary" style="margin-top:8px;display:block" onclick="openKrikorPuzzle('${it.id}')">🧩 Jogar</button>
      </div>
    `).join("") + `</div>`;
}

function openKrikorPuzzle(id) {
  const item = findKrikorPuzzleById(id);
  if (!item) return;
  let chess;
  try {
    chess = new ChessJS.Chess(normalizeFen(item.fen));
  } catch (e) {
    console.error("openKrikorPuzzle: FEN inválido", e);
    return;
  }
  activeKrikorId = id;
  KRIKOR_STATE = {
    item, chess, selected: null, legalTargets: [],
    solIdx: 0, // índice em item.solution; posições pares = vez do Krikor
    attempts: 0, maxAttempts: 3, solved: false, revealed: false,
    hint: 0, pendingPromotion: null, feedback: null,
    flipped: item.match_krikor_color === "b",
  };
  renderTrainKrikorPanel();
}

function closeKrikorPuzzle() {
  activeKrikorId = null;
  KRIKOR_STATE = null;
  renderTrainKrikorPanel();
}

function onKrikorSquareClick(sqName) {
  const st = KRIKOR_STATE;
  if (!st || st.solved || st.revealed || st.pendingPromotion) return;
  if (st.selected === sqName) {
    st.selected = null;
    st.legalTargets = [];
    renderTrainKrikorPanel();
    return;
  }
  if (st.selected && st.legalTargets.includes(sqName)) {
    attemptKrikorMove(st.selected, sqName);
    return;
  }
  const piece = st.chess.get(sqName);
  if (piece && piece.color === st.chess.turn()) {
    st.selected = sqName;
    st.legalTargets = st.chess.moves({ square: sqName, verbose: true }).map(m => m.to);
  } else {
    st.selected = null;
    st.legalTargets = [];
  }
  renderTrainKrikorPanel();
}

function attemptKrikorMove(from, to) {
  const st = KRIKOR_STATE;
  const candidates = st.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!candidates.length) return;
  if (candidates.length > 1) {
    st.pendingPromotion = { from, to };
    renderTrainKrikorPanel();
    return;
  }
  finishKrikorMove(from, to, candidates[0].promotion);
}

function chooseKrikorPromotion(piece) {
  const st = KRIKOR_STATE;
  if (!st || !st.pendingPromotion) return;
  const { from, to } = st.pendingPromotion;
  st.pendingPromotion = null;
  finishKrikorMove(from, to, piece);
}

function finishKrikorMove(from, to, promotion) {
  const st = KRIKOR_STATE;
  const expectedSan = st.item.solution[st.solIdx];
  let mv = null;
  try {
    mv = st.chess.move({ from, to, promotion });
  } catch {
    mv = null;
  }
  st.selected = null;
  st.legalTargets = [];
  if (!mv) {
    renderTrainKrikorPanel();
    return;
  }
  const isLastKrikorMove = st.solIdx === st.item.solution.length - 1;
  const deliversMate = mv.san.endsWith("#");
  const isMateGoal = typeof expectedSan === "string" && expectedSan.endsWith("#");
  if (mv.san === expectedSan || (isLastKrikorMove && isMateGoal && deliversMate)) {
    st.solIdx++;
    st.attempts = 0;
    st.feedback = "correct-step";
    if (st.solIdx >= st.item.solution.length) {
      st.solved = true;
      srsRecordResult("puzzle:" + st.item.id, true);
    } else {
      // Próximo lance da lista é o do adversário — joga automático e segue.
      const oppSan = st.item.solution[st.solIdx];
      try {
        st.chess.move(oppSan);
        st.solIdx++;
      } catch (e) {
        console.error("Krikor puzzle: lance do adversário inválido", e);
      }
    }
  } else {
    st.chess.undo();
    st.attempts++;
    st.feedback = "wrong";
    if (st.attempts >= st.maxAttempts) {
      st.revealed = true;
      srsRecordResult("puzzle:" + st.item.id, false);
    }
  }
  renderTrainKrikorPanel();
}

function revealKrikorPuzzle() {
  if (!KRIKOR_STATE) return;
  if (!KRIKOR_STATE.solved && !KRIKOR_STATE.revealed) {
    srsRecordResult("puzzle:" + KRIKOR_STATE.item.id, false);
  }
  KRIKOR_STATE.revealed = true;
  renderTrainKrikorPanel();
}

function useKrikorHint() {
  const st = KRIKOR_STATE;
  if (!st || st.solved || st.revealed) return;
  st.hint = Math.min(2, st.hint + 1);
  renderTrainKrikorPanel();
}

function krikorHintSquares(st) {
  try {
    const tmp = new ChessJS.Chess(st.chess.fen());
    const mv = tmp.move(st.item.solution[st.solIdx]);
    return mv ? { from: mv.from, to: mv.to } : null;
  } catch {
    return null;
  }
}

function renderKrikorPlayer() {
  const st = KRIKOR_STATE;
  const done = st.solved || st.revealed;
  const sideLabel = done ? "Resolvido" : (st.chess.turn() === "w" ? "Vez das brancas — encontre o lance" : "Vez das pretas — encontre o lance");
  const boardHtml = renderInteractiveBoardSvg(st.chess, st.flipped, st.selected, st.legalTargets, null, 400, "onKrikorSquareClick");
  let hintHtml = "";
  if (!st.solved && !st.revealed && st.hint > 0) {
    const sqs = krikorHintSquares(st);
    if (sqs) {
      hintHtml = `<div class="puzzle-hint-note">💡 Dica: a peça certa está em <strong>${esc(sqs.from)}</strong>`
        + (st.hint >= 2 ? ` e o destino é <strong>${esc(sqs.to)}</strong>.` : ".") + `</div>`;
    }
  }
  let feedbackHtml = "";
  if (st.solved) {
    feedbackHtml = `<div class="puzzle-feedback correct" aria-live="polite">✅ Era isso que o Krikor jogou!</div>`;
  } else if (st.revealed) {
    const solPt = st.item.solution.map(s => toPtSan(s)).join(" ");
    feedbackHtml = `<div class="puzzle-feedback reveal" aria-live="polite">📖 Era isso que o Krikor jogou: <strong>${esc(solPt)}</strong>.</div>`;
  } else if (st.feedback === "correct-step") {
    feedbackHtml = `<div class="puzzle-feedback correct" aria-live="polite">✅ Isso! Continue — o próximo lance também é único.</div>`;
  } else if (st.feedback === "wrong") {
    feedbackHtml = `<div class="puzzle-feedback wrong" aria-live="polite">❌ Não é esse. Tentativas restantes: ${st.maxAttempts - st.attempts}.</div>`;
  }
  let promoHtml = "";
  if (st.pendingPromotion) {
    promoHtml = `<div class="promo-picker" role="group" aria-label="Escolha a peça de promoção">
      ${["q", "r", "b", "n"].map(p => `<button class="btn btn-ghost" onclick="chooseKrikorPromotion('${p}')">${{ q: "Dama", r: "Torre", b: "Bispo", n: "Cavalo" }[p]}</button>`).join("")}
    </div>`;
  }
  const canRetry = !st.solved && !st.revealed;
  return `
    <div class="card puzzle-player">
      <button class="btn btn-ghost" onclick="closeKrikorPuzzle()">← Voltar à lista</button>
      <h3 style="margin:10px 0 4px">${esc(st.item.puzzle_title)}</h3>
      ${renderOriginBadge(undefined, null, null, st.item.match_url, null, st.item.season.toUpperCase())}
      ${renderKrikorPuzzleEpisodeLink(st.item.episode)}
      <p style="margin:0 0 10px;color:#94A3B8;font-weight:700">${sideLabel}</p>
      <div class="puzzle-board-wrap">${boardHtml}</div>
      ${hintHtml}
      ${promoHtml}
      ${feedbackHtml}
      <div class="action-row" style="margin-top:10px">
        ${canRetry ? `<button class="mini-action-btn" onclick="useKrikorHint()" ${st.hint >= 2 ? "disabled" : ""}>💡 Dica</button>` : ""}
        ${canRetry ? `<button class="mini-action-btn" onclick="revealKrikorPuzzle()">👁️ Revelar</button>` : ""}
        ${(st.solved || st.revealed) ? `<button class="mini-action-btn" onclick="openKrikorPuzzle('${st.item.id}')">🔁 Tentar de novo</button>` : ""}
      </div>
    </div>
  `;
}

// Busca eager (não bloqueia a renderização) das 4 faixas assim que o módulo
// train.js carrega, para que a fila de revisão espaçada (que é montada de
// forma síncrona em srsAllItemKeys) já encontre os puzzles do Krikor
// disponíveis, mesmo antes do aluno abrir a subaba "Partidas do Krikor".
Object.keys(KRIKOR_BAND_FILES).forEach(b => { fetchKrikorBand(b).catch(() => {}); });

/* ----- Treinar repertório ----- */

function openRepertoireTrainer(repIdx) {
  const rep = currentRepertoire.find(r => r.idx === repIdx);
  if (!rep) return;
  const board = boardOf(rep);
  const userIsWhite = rep.side === "Brancas";
  const chess = new ChessJS.Chess();
  REPTRAIN_STATE = {
    repIdx, chess, ply: 0, userIsWhite, flipped: !userIsWhite,
    selected: null, legalTargets: [], mistakes: 0, done: false,
    feedback: null, pendingPromotion: null, steps: board.steps,
  };
  renderTrainRepertoirePanel();
  maybeAutoPlayOpponent();
}

function closeRepertoireTrainer() {
  REPTRAIN_STATE = null;
  renderTrainRepertoirePanel();
}

function restartRepertoireTrainer() {
  if (!REPTRAIN_STATE) return;
  openRepertoireTrainer(REPTRAIN_STATE.repIdx);
}

function srsKeyForRep(repIdx) {
  const rep = currentRepertoire.find(r => r.idx === repIdx);
  return rep ? "rep:" + rep.side + "|" + rep.vs : null;
}

function maybeAutoPlayOpponent() {
  const st = REPTRAIN_STATE;
  if (!st || st.done) return;
  const nextPly = st.ply + 1;
  if (nextPly >= st.steps.length) {
    st.done = true;
    const key = srsKeyForRep(st.repIdx);
    if (key) srsRecordResult(key, st.mistakes === 0);
    renderTrainRepertoirePanel();
    return;
  }
  const isWhiteToMove = st.chess.turn() === "w";
  const opponentToMove = isWhiteToMove !== st.userIsWhite;
  if (!opponentToMove) return;
  const step = st.steps[nextPly];
  let mv = null;
  try {
    mv = st.chess.move({ from: step.from_sq, to: step.to_sq, promotion: "q" });
  } catch {
    mv = null;
  }
  if (mv) {
    st.ply = nextPly;
    if (st.ply === st.steps.length - 1) {
      st.done = true;
      const key = srsKeyForRep(st.repIdx);
      if (key) srsRecordResult(key, st.mistakes === 0);
    }
  }
  renderTrainRepertoirePanel();
}

function onRepSquareClick(sqName) {
  const st = REPTRAIN_STATE;
  if (!st || st.done || st.pendingPromotion) return;
  const isWhiteToMove = st.chess.turn() === "w";
  if (isWhiteToMove !== st.userIsWhite) return;
  if (st.selected === sqName) {
    st.selected = null;
    st.legalTargets = [];
    renderTrainRepertoirePanel();
    return;
  }
  if (st.selected && st.legalTargets.includes(sqName)) {
    attemptRepMove(st.selected, sqName);
    return;
  }
  const piece = st.chess.get(sqName);
  if (piece && piece.color === st.chess.turn()) {
    st.selected = sqName;
    st.legalTargets = st.chess.moves({ square: sqName, verbose: true }).map(m => m.to);
  } else {
    st.selected = null;
    st.legalTargets = [];
  }
  renderTrainRepertoirePanel();
}

function attemptRepMove(from, to) {
  const st = REPTRAIN_STATE;
  const candidates = st.chess.moves({ square: from, verbose: true }).filter(m => m.to === to);
  if (!candidates.length) return;
  if (candidates.length > 1) {
    st.pendingPromotion = { from, to };
    renderTrainRepertoirePanel();
    return;
  }
  finishRepMove(from, to, candidates[0].promotion);
}

function chooseRepPromotion(piece) {
  const st = REPTRAIN_STATE;
  if (!st || !st.pendingPromotion) return;
  const { from, to } = st.pendingPromotion;
  st.pendingPromotion = null;
  finishRepMove(from, to, piece);
}

function finishRepMove(from, to, promotion) {
  const st = REPTRAIN_STATE;
  const nextStep = st.steps[st.ply + 1];
  const isCorrect = Boolean(nextStep) && nextStep.from_sq === from && nextStep.to_sq === to;
  st.selected = null;
  st.legalTargets = [];
  if (isCorrect) {
    let mv = null;
    try {
      mv = st.chess.move({ from, to, promotion });
    } catch {
      mv = null;
    }
    if (mv) {
      st.ply++;
      st.feedback = null;
      if (st.ply === st.steps.length - 1) {
        st.done = true;
        const key = srsKeyForRep(st.repIdx);
        if (key) srsRecordResult(key, st.mistakes === 0);
        renderTrainRepertoirePanel();
        return;
      }
      renderTrainRepertoirePanel();
      maybeAutoPlayOpponent();
      return;
    }
  }
  st.mistakes++;
  st.feedback = { wrong: true, correctLabel: nextStep ? nextStep.label : "" };
  renderTrainRepertoirePanel();
}

function renderTrainRepertoirePanel() {
  const host = document.getElementById("trainRepertoirePanel");
  if (!host) return;
  host.innerHTML = REPTRAIN_STATE ? renderRepertoireTrainerPlayer() : renderRepertoireTrainerList();
}

function renderRepertoireTrainerList() {
  const qEl = document.getElementById("trainSearch");
  const q = normSearch(qEl ? qEl.value : "");
  const list = currentRepertoire.filter(r => !q || (r._searchNorm || "").includes(q));
  if (!list.length) return `<div class="card">Nenhuma linha de repertório encontrada.</div>`;
  return `<div class="grid-2" style="align-items:start">` + list.map(r => `
    <div class="card">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
        <h4 style="margin:0">${esc(r.side)} vs ${esc(r.vs)}</h4>
      </div>
      <p style="margin:6px 0;color:#94A3B8;font-size:13px">${esc(r.plan || "")}</p>
      <button class="btn btn-primary" onclick="openRepertoireTrainer(${r.idx})">♟️ Treinar esta linha</button>
    </div>
  `).join("") + `</div>`;
}

function renderRepertoireTrainerPlayer() {
  const st = REPTRAIN_STATE;
  const rep = currentRepertoire.find(r => r.idx === st.repIdx);
  const boardHtml = renderInteractiveBoardSvg(st.chess, st.flipped, st.selected, st.legalTargets, null, 400, "onRepSquareClick");
  let feedbackHtml = "";
  if (st.feedback && st.feedback.wrong) {
    feedbackHtml = `<div class="puzzle-feedback wrong" aria-live="polite">❌ Não é esse lance. O certo era <strong>${esc(st.feedback.correctLabel)}</strong>. Reinicie a linha para tentar de novo.</div>`;
  } else if (st.done) {
    feedbackHtml = `<div class="puzzle-feedback correct" aria-live="polite">✅ Linha concluída! ${st.mistakes === 0 ? "Sem erros — mandou bem!" : `${st.mistakes} erro(s) no caminho.`}</div>`;
  }
  let promoHtml = "";
  if (st.pendingPromotion) {
    promoHtml = `<div class="promo-picker" role="group" aria-label="Escolha a peça de promoção">
      ${["q", "r", "b", "n"].map(p => `<button class="btn btn-ghost" onclick="chooseRepPromotion('${p}')">${{ q: "Dama", r: "Torre", b: "Bispo", n: "Cavalo" }[p]}</button>`).join("")}
    </div>`;
  }
  return `
    <div class="card puzzle-player">
      <button class="btn btn-ghost" onclick="closeRepertoireTrainer()">← Voltar à lista</button>
      <h3 style="margin:10px 0 4px">${esc(rep.side)} vs ${esc(rep.vs)}</h3>
      <p style="margin:0 0 10px;color:#94A3B8;font-weight:700">Lance ${st.ply}/${st.steps.length - 1}${st.mistakes ? ` — ${st.mistakes} erro(s)` : ""}</p>
      <div class="puzzle-board-wrap">${boardHtml}</div>
      ${promoHtml}
      ${feedbackHtml}
      <div class="action-row" style="margin-top:10px">
        <button class="mini-action-btn" onclick="restartRepertoireTrainer()">🔁 Reiniciar linha</button>
      </div>
    </div>
  `;
}

const onTrainSearch = debounce(() => {
  renderTrainPuzzlePanel();
  renderTrainRepertoirePanel();
  renderTrainKrikorPanel();
}, 150);
const trainSearchEl = document.getElementById("trainSearch");
if (trainSearchEl) trainSearchEl.addEventListener("input", onTrainSearch);

document.querySelectorAll("[data-trainband]").forEach(btn => {
  btn.addEventListener("click", () => {
    currentTrainBand = btn.dataset.trainband;
    document.querySelectorAll("[data-trainband]").forEach(b => b.classList.toggle("active", b === btn));
    renderTrainPuzzlePanel();
    renderTrainKrikorPanel();
  });
});

document.querySelectorAll("[data-trainmode]").forEach(btn => {
  btn.addEventListener("click", () => {
    currentTrainMode = btn.dataset.trainmode;
    document.querySelectorAll("[data-trainmode]").forEach(b => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", b === btn ? "true" : "false");
    });
    const puzzlePanel = document.getElementById("trainPuzzlePanel");
    const repPanel = document.getElementById("trainRepertoirePanel");
    const krikorPanel = document.getElementById("trainKrikorPanel");
    const reviewPanel = document.getElementById("trainReviewPanel");
    const analyzePanel = document.getElementById("trainAnalyzePanel");
    if (puzzlePanel) puzzlePanel.style.display = currentTrainMode === "puzzle" ? "" : "none";
    if (repPanel) repPanel.style.display = currentTrainMode === "repertoire" ? "" : "none";
    if (krikorPanel) {
      krikorPanel.style.display = currentTrainMode === "krikor" ? "" : "none";
      if (currentTrainMode === "krikor") renderTrainKrikorPanel();
    }
    if (reviewPanel) {
      reviewPanel.style.display = currentTrainMode === "review" ? "" : "none";
      if (currentTrainMode === "review") renderTrainReviewPanel();
    }
    if (analyzePanel) {
      analyzePanel.style.display = currentTrainMode === "analyze" ? "" : "none";
      if (currentTrainMode === "analyze") renderTrainAnalyzePanel();
    }
  });
});

/* ===================== FASE 4: REPETIÇÃO ESPAÇADA (Leitner, 5 caixas) ===================== */

const SRS_BOX_INTERVAL_DAYS = [1, 2, 4, 8, 16];
const SRS_STORAGE_KEY = "krikor_srs_v1";
const SRS_SCHEMA_VERSION = 1;
const SRS_DEFAULT_DAILY_LIMIT = 20;
const SRS_DEFAULT_NEW_LIMIT = 5;
const DAY_MS = 24 * 60 * 60 * 1000;

// Lógica pura (sem DOM/localStorage/Date.now direto) — testável isoladamente
// com uma data simulada: scripts/test_srs_scheduler.py chama estas funções.
function srsNextState(prevBox, correct, now) {
  const box = correct ? Math.min(5, (prevBox || 0) + 1) : 1;
  const days = SRS_BOX_INTERVAL_DAYS[box - 1];
  return { box, dueAt: now + days * DAY_MS };
}

function srsIsDue(entry, now) {
  return !entry || typeof entry.dueAt !== "number" || entry.dueAt <= now;
}

// "Revisões": só itens com entrada no SRS (já estudados antes) e vencidos.
// Itens nunca estudados NÃO entram aqui — ver srsSelectNewQueue.
function srsSelectDueQueue(allKeys, items, now, limit) {
  return allKeys
    .filter(k => items[k])
    .map(k => ({ key: k, entry: items[k] }))
    .filter(x => srsIsDue(x.entry, now))
    .sort((a, b) => a.entry.dueAt - b.entry.dueAt)
    .slice(0, limit)
    .map(x => x.key);
}

// "Novos": itens sem nenhuma entrada no SRS ainda, com limite diário próprio
// (separado do limite de revisões) para não afogar o usuário no 1º dia.
function srsSelectNewQueue(allKeys, items, limit) {
  return allKeys.filter(k => !items[k]).slice(0, limit);
}

// Data (AAAA-MM-DD, UTC -- determinístico para testes com data simulada)
// usada para saber se o contador de "novos" introduzidos hoje já zerou.
function srsTodayDateStr(now) {
  return new Date(now).toISOString().slice(0, 10);
}

// Quanto do limite diário de "novos" ainda resta hoje, dado o que já foi
// introduzido. Zera sozinho quando o dia (UTC) muda.
function srsRemainingNewBudget(state, now, limit) {
  const today = srsTodayDateStr(now);
  const introducedToday = state.newIntroducedOn === today ? (state.newIntroducedCount || 0) : 0;
  return Math.max(0, limit - introducedToday);
}

// Registra que `count` itens novos foram introduzidos agora -- soma ao
// contador de hoje, ou reinicia se o dia (UTC) mudou desde o último registro.
function srsRecordNewIntroduced(state, now, count) {
  const today = srsTodayDateStr(now);
  const introducedToday = state.newIntroducedOn === today ? (state.newIntroducedCount || 0) : 0;
  state.newIntroducedOn = today;
  state.newIntroducedCount = introducedToday + count;
}

// Converte chaves antigas (instáveis: índice no array) para as novas (id
// estável, derivado do slug do título) — roda uma vez por load, usando o
// DATA.triggers/DATA.pillarBoards atuais para resolver a posição antiga.
// Só funciona corretamente se a conversão rodar antes de qualquer reordenação
// posterior dos dados; depois disso as chaves já são estáveis por construção.
const LEGACY_TRIGGER_KEY_RE = /^puzzle:trigger:(\d+)$/;
const LEGACY_PILLAR_KEY_RE = /^puzzle:pillar:((?:400-800|800-1200|1200-1600|1600-2000\+):\d+)$/;

function srsMigrateLegacyKeys(items) {
  let changed = false;
  const out = {};
  for (const [key, entry] of Object.entries(items)) {
    let newKey = key;
    const tm = key.match(LEGACY_TRIGGER_KEY_RE);
    if (tm) {
      const t = (DATA.triggers || [])[Number(tm[1])];
      if (t && t.slug) newKey = "puzzle:trigger:" + t.slug;
    }
    const pm = key.match(LEGACY_PILLAR_KEY_RE);
    if (pm) {
      const pb = (DATA.pillarBoards || {})[pm[1]];
      if (pb && pb.title) newKey = "puzzle:pillar:" + slugify(pb.title);
    }
    if (newKey !== key) changed = true;
    // Em caso de colisão rara pós-migração, mantém a entrada mais avançada.
    if (!out[newKey] || (entry.box || 0) > (out[newKey].box || 0)) {
      out[newKey] = entry;
    }
  }
  return { items: out, changed };
}

// Number(v) sem cair no bug clássico de "0 || fallback" == fallback: só usa
// o fallback quando v não é mesmo um número finito (null/undefined/NaN).
function numOr(v, fallback) {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function loadSrsState() {
  try {
    const raw = JSON.parse(localStorage.getItem(SRS_STORAGE_KEY) || "null");
    if (raw && raw.version === SRS_SCHEMA_VERSION && raw.items && typeof raw.items === "object") {
      const { items, changed } = srsMigrateLegacyKeys(raw.items);
      const state = {
        version: SRS_SCHEMA_VERSION, items,
        dailyLimit: numOr(raw.dailyLimit, SRS_DEFAULT_DAILY_LIMIT),
        newDailyLimit: numOr(raw.newDailyLimit, SRS_DEFAULT_NEW_LIMIT),
        newIntroducedOn: raw.newIntroducedOn || null,
        newIntroducedCount: numOr(raw.newIntroducedCount, 0),
      };
      if (changed) saveSrsState(state);
      return state;
    }
  } catch {
    // ignora estado corrompido, começa do zero
  }
  return {
    version: SRS_SCHEMA_VERSION, items: {}, dailyLimit: SRS_DEFAULT_DAILY_LIMIT,
    newDailyLimit: SRS_DEFAULT_NEW_LIMIT, newIntroducedOn: null, newIntroducedCount: 0,
  };
}

function saveSrsState(state) {
  try {
    localStorage.setItem(SRS_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // localStorage indisponível (modo privado, quota) — progresso não persiste, sem travar a UI
  }
}

function srsRecordResult(key, correct, now = Date.now()) {
  const state = loadSrsState();
  const prevBox = (state.items[key] && state.items[key].box) || 0;
  state.items[key] = srsNextState(prevBox, correct, now);
  saveSrsState(state);
}

function srsGetDailyLimit() {
  return loadSrsState().dailyLimit || SRS_DEFAULT_DAILY_LIMIT;
}

function srsSetDailyLimit(n) {
  const state = loadSrsState();
  state.dailyLimit = Math.max(1, Math.min(200, Number(n) || SRS_DEFAULT_DAILY_LIMIT));
  saveSrsState(state);
}

function srsGetNewDailyLimit() {
  return numOr(loadSrsState().newDailyLimit, SRS_DEFAULT_NEW_LIMIT);
}

function srsSetNewDailyLimit(n) {
  const state = loadSrsState();
  // Number(n) || fallback trataria 0 (um limite diário válido: "sem novos
  // hoje") como "não informado" e voltaria para o padrão -- por isso a
  // checagem explícita de número finito em vez de truthiness.
  state.newDailyLimit = Math.max(0, Math.min(200, numOr(Number(n), SRS_DEFAULT_NEW_LIMIT)));
  saveSrsState(state);
}

function srsExport() {
  return JSON.stringify(loadSrsState(), null, 2);
}

function srsImport(jsonText) {
  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object" || typeof parsed.items !== "object") {
      throw new Error("formato inválido");
    }
    saveSrsState({
      version: SRS_SCHEMA_VERSION, items: parsed.items,
      dailyLimit: numOr(parsed.dailyLimit, SRS_DEFAULT_DAILY_LIMIT),
      newDailyLimit: numOr(parsed.newDailyLimit, SRS_DEFAULT_NEW_LIMIT),
      newIntroducedOn: parsed.newIntroducedOn || null,
      newIntroducedCount: numOr(parsed.newIntroducedCount, 0),
    });
    return true;
  } catch {
    return false;
  }
}

function srsReset() {
  try {
    localStorage.removeItem(SRS_STORAGE_KEY);
  } catch {
    // nada a fazer se localStorage estiver indisponível
  }
}

// Entram na revisão: itens de "Encontre o lance", linhas de repertório e os
// gatilhos de texto (flashcards da aba "Gatilhos do Krikor").
function srsAllItemKeys() {
  const keys = [];
  PUZZLE_ITEMS.forEach(it => keys.push("puzzle:" + it.id));
  Object.values(KRIKOR_PUZZLES_CACHE).forEach(arr => (arr || []).forEach(it => keys.push("puzzle:" + it.id)));
  (currentRepertoire || []).forEach(r => keys.push("rep:" + r.side + "|" + r.vs));
  (DATA.triggers || []).forEach(t => keys.push("trigger:" + t.slug));
  return keys;
}

let REVIEW_QUEUE = [];
let REVIEW_POS = 0;

function srsTitleForKey(key) {
  if (key.startsWith("puzzle:")) {
    const id = key.slice("puzzle:".length);
    const it = PUZZLE_ITEMS.find(p => p.id === id);
    if (it) return `🧩 ${it.puzzleTitle}`;
    const kp = findKrikorPuzzleById(id);
    return kp ? `🧩 ${kp.puzzle_title}` : key;
  }
  if (key.startsWith("rep:")) {
    const [side, vs] = key.slice("rep:".length).split("|");
    return `♟️ ${side} vs ${vs}`;
  }
  if (key.startsWith("trigger:")) {
    const slug = key.slice("trigger:".length);
    const t = (DATA.triggers || []).find(x => x.slug === slug);
    return t ? `💬 "${t.title}"` : key;
  }
  return key;
}

function renderTrainReviewPanel() {
  const host = document.getElementById("trainReviewPanel");
  if (!host) return;
  if (REVIEW_QUEUE.length && REVIEW_POS < REVIEW_QUEUE.length) {
    host.innerHTML = renderReviewPlayer();
    return;
  }
  const state = loadSrsState();
  const now = Date.now();
  const allKeys = srsAllItemKeys();
  const reviewTotal = allKeys.filter(k => state.items[k] && srsIsDue(state.items[k], now)).length;
  const newTotal = allKeys.filter(k => !state.items[k]).length;
  const limit = srsGetDailyLimit();
  const newLimit = srsGetNewDailyLimit();
  const newBudget = srsRemainingNewBudget(state, now, newLimit);
  const reviewToday = Math.min(reviewTotal, limit);
  const newToday = Math.min(newTotal, newBudget);
  const finishedMsg = REVIEW_QUEUE.length ? `<p class="puzzle-feedback correct" aria-live="polite">✅ Revisão de hoje concluída!</p>` : "";
  host.innerHTML = `
    <div class="card">
      ${finishedMsg}
      <p style="margin:0 0 10px;color:#CBD5E1">📅 <strong>${reviewToday}</strong> revisões + <strong>${newToday}</strong> novos hoje (de ${reviewTotal} revisões e ${newTotal} novos no total).</p>
      <div class="action-row" style="margin-bottom:12px;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:6px;color:#94A3B8;font-size:13px">
          Limite de revisões/dia:
          <input id="srsLimitInput" type="number" min="1" max="200" value="${limit}" style="width:64px" onchange="srsSetDailyLimit(this.value); renderTrainReviewPanel()"/>
        </label>
        <label style="display:flex;align-items:center;gap:6px;color:#94A3B8;font-size:13px">
          Novos itens/dia:
          <input id="srsNewLimitInput" type="number" min="0" max="200" value="${newLimit}" style="width:64px" onchange="srsSetNewDailyLimit(this.value); renderTrainReviewPanel()"/>
        </label>
      </div>
      <button class="btn btn-primary" ${(reviewToday + newToday) ? "" : "disabled"} onclick="startSrsReview()">▶ Começar revisão (${reviewToday + newToday})</button>
      <div class="action-row" style="margin-top:14px">
        <button class="mini-action-btn" onclick="downloadSrsExport()">⬇️ Exportar progresso</button>
        <label class="mini-action-btn" style="cursor:pointer">⬆️ Importar progresso<input id="srsImportInput" type="file" accept="application/json" style="display:none" onchange="handleSrsImport(this.files[0])"/></label>
        <button class="mini-action-btn" onclick="confirmSrsReset()">🗑️ Zerar progresso</button>
      </div>
    </div>
  `;
}

function startSrsReview() {
  const state = loadSrsState();
  const now = Date.now();
  const allKeys = srsAllItemKeys();
  const reviewKeys = srsSelectDueQueue(allKeys, state.items, now, srsGetDailyLimit());
  const newBudget = srsRemainingNewBudget(state, now, srsGetNewDailyLimit());
  const newKeys = srsSelectNewQueue(allKeys, state.items, newBudget);
  if (newKeys.length) {
    srsRecordNewIntroduced(state, now, newKeys.length);
    saveSrsState(state);
  }
  REVIEW_QUEUE = reviewKeys.concat(newKeys);
  REVIEW_POS = 0;
  // Começa cada item de uma sessão de revisão do zero, mesmo que o usuário já
  // estivesse com esse mesmo puzzle/linha aberto fora do fluxo de revisão.
  PUZZLE_STATE = null;
  activePuzzleId = null;
  REPTRAIN_STATE = null;
  KRIKOR_STATE = null;
  activeKrikorId = null;
  REVIEW_TRIGGER_REVEALED = false;
  renderTrainReviewPanel();
}

function srsReviewAdvance() {
  REVIEW_POS++;
  PUZZLE_STATE = null;
  activePuzzleId = null;
  REPTRAIN_STATE = null;
  KRIKOR_STATE = null;
  activeKrikorId = null;
  renderTrainReviewPanel();
}

function renderReviewPlayer() {
  const key = REVIEW_QUEUE[REVIEW_POS];
  const remaining = REVIEW_QUEUE.length - REVIEW_POS;
  const header = `<p style="margin:0 0 10px;color:#94A3B8;font-size:13px">📅 Revisão de hoje — ${remaining} restante(s)</p>`;
  if (key.startsWith("puzzle:")) {
    const id = key.slice("puzzle:".length);
    if (!PUZZLE_ITEMS.find(p => p.id === id) && findKrikorPuzzleById(id)) {
      if (activeKrikorId !== id) openKrikorPuzzle(id);
      const kst = KRIKOR_STATE;
      const kbody = renderKrikorPlayer();
      const kNextBtn = (kst && (kst.solved || kst.revealed))
        ? `<button class="btn btn-primary" style="margin-top:10px" onclick="srsReviewAdvance()">➡️ Próximo</button>` : "";
      return header + kbody + kNextBtn;
    }
    if (activePuzzleId !== id) {
      openPuzzle(id);
    }
    const st = PUZZLE_STATE;
    const body = renderPuzzlePlayer();
    const nextBtn = (st && (st.solved || st.revealed))
      ? `<button class="btn btn-primary" style="margin-top:10px" onclick="srsReviewAdvance()">➡️ Próximo</button>` : "";
    return header + body + nextBtn;
  }
  if (key.startsWith("rep:")) {
    const [side, vs] = key.slice("rep:".length).split("|");
    const rep = currentRepertoire.find(r => r.side === side && r.vs === vs);
    if (!rep) return header + `<div class="card">Linha de repertório não encontrada nesta temporada. <button class="btn btn-ghost" onclick="srsReviewAdvance()">➡️ Pular</button></div>`;
    if (!REPTRAIN_STATE || REPTRAIN_STATE.repIdx !== rep.idx) {
      openRepertoireTrainer(rep.idx);
    }
    const st = REPTRAIN_STATE;
    const body = renderRepertoireTrainerPlayer();
    const nextBtn = (st && st.done)
      ? `<button class="btn btn-primary" style="margin-top:10px" onclick="srsReviewAdvance()">➡️ Próximo</button>` : "";
    return header + body + nextBtn;
  }
  if (key.startsWith("trigger:")) {
    return header + renderTriggerReviewCard(key.slice("trigger:".length));
  }
  return header + `<div class="card">Item desconhecido. <button class="btn btn-ghost" onclick="srsReviewAdvance()">➡️ Pular</button></div>`;
}

let REVIEW_TRIGGER_REVEALED = false;

function renderTriggerReviewCard(slug) {
  const t = (DATA.triggers || []).find(x => x.slug === slug);
  if (!t) return `<div class="card">Gatilho não encontrado. <button class="btn btn-ghost" onclick="srsReviewAdvance()">➡️ Pular</button></div>`;
  const revealHtml = REVIEW_TRIGGER_REVEALED
    ? `<div class="flash-desc" style="display:block;margin-top:10px">${esc(t.desc)}</div>
       <div class="action-row" style="margin-top:12px">
         <button class="btn btn-primary" onclick="answerTriggerReview(true)">✅ Lembrei</button>
         <button class="btn btn-ghost" onclick="answerTriggerReview(false)">❌ Esqueci</button>
       </div>`
    : `<button class="btn btn-ghost" style="margin-top:10px" onclick="REVIEW_TRIGGER_REVEALED = true; renderTrainReviewPanel()">👆 Revelar</button>`;
  return `
    <div class="card">
      <div class="flash-title">"${esc(t.title)}"</div>
      ${revealHtml}
    </div>
  `;
}

function answerTriggerReview(remembered) {
  const key = REVIEW_QUEUE[REVIEW_POS];
  const slug = key.slice("trigger:".length);
  srsRecordResult("trigger:" + slug, remembered);
  REVIEW_TRIGGER_REVEALED = false;
  srsReviewAdvance();
}

function downloadSrsExport() {
  const blob = new Blob([srsExport()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "krikor_progresso_revisao.json";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("Progresso exportado.");
}

function handleSrsImport(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const ok = srsImport(String(reader.result || ""));
    showToast(ok ? "Progresso importado." : "Arquivo inválido — nada foi alterado.");
    renderTrainReviewPanel();
  };
  reader.readAsText(file);
}

function confirmSrsReset() {
  if (!confirm("Zerar todo o progresso de revisão salvo neste dispositivo? Essa ação não pode ser desfeita.")) return;
  srsReset();
  REVIEW_QUEUE = [];
  REVIEW_POS = 0;
  renderTrainReviewPanel();
  showToast("Progresso de revisão zerado.");
}

/* ===================== ETAPA 6: ANALISE SUA PARTIDA ===================== */

let ANALYZE_STATE = {
  pgnText: "",
  userSide: "w",
  result: null,
  step: 0,
  flipped: false,
  error: "",
};

const ANALYZE_EXAMPLES = [
  {
    label: "Exemplo 1 (Brancas • Escocesa)",
    side: "w",
    pgn: "1.e4 e5 2.Cf3 Cc6 3.d4 exd4 4.Cxd4 Bc5 5.Be3 Df6 6.c3 Cge7 7.Bc4 d6 8.O-O",
  },
  {
    label: "Exemplo 2 (Pretas • Russa)",
    side: "b",
    pgn: "1.e4 e5 2.Cf3 Cf6 3.Cxe5 d6 4.Cf3 Cxe4 5.De2 De7 6.d3 Cf6 7.Bg5 Dxe2+ 8.Bxe2 Be7",
  },
];

function ptSanToEn(tok) {
  let s = tok.trim();
  if (!s || s === "O-O" || s === "O-O-O" || s === "0-0" || s === "0-0-0") {
    return s.replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");
  }
  const map = { D: "Q", C: "N", T: "R", R: "K", B: "B" };
  if (map[s[0]]) s = map[s[0]] + s.slice(1);
  s = s.replace(/=([DCTR])/g, (_, p) => "=" + map[p]);
  return s;
}

function parseUserGameInput(raw) {
  const cleaned = String(raw || "")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/;[^\n]*/g, " ")
    .replace(/\d+\.{1,3}/g, " ")
    .replace(/\b(1-0|0-1|1\/2-1\/2|\*)\b/g, " ")
    .trim();
  if (!cleaned) return { ok: false, error: "Cole um PGN ou uma sequência de lances para analisar." };

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  const hasExplicitPt = tokens.some(t => /^[CDT]/.test(t) || /=[CDT]/.test(t));
  const hasExplicitEn = tokens.some(t => /^[NQK]/.test(t) || /=[NQK]/.test(t));

  const chess = new ChessJS.Chess();
  const moves = [];
  const fens = [chess.fen()];

  for (let i = 0; i < tokens.length; i++) {
    const rawTok = tokens[i].replace(/[!?]+$/g, "");
    if (!rawTok) continue;
    let mv = null;
    const enCand = ptSanToEn(rawTok);
    if (hasExplicitPt && !hasExplicitEn) {
      try { mv = chess.move(enCand); } catch {}
    } else if (hasExplicitEn && !hasExplicitPt) {
      try { mv = chess.move(rawTok); } catch {}
    } else {
      try { mv = chess.move(enCand); } catch {}
      if (!mv) {
        try { mv = chess.move(rawTok); } catch {}
      }
    }
    if (!mv) {
      return {
        ok: false,
        error: `Lance inválido ou não reconhecido na posição ${i + 1}: "${rawTok}". Use notação algébrica em PT (ex.: 1.e4 e5 2.Cf3 Cc6) ou PGN padrão.`,
      };
    }
    moves.push({
      ply: i + 1,
      color: mv.color,
      sanEn: mv.san,
      sanPt: toPtSan(mv.san),
      from: mv.from,
      to: mv.to,
      piece: mv.piece,
      fenBefore: fens[fens.length - 1],
      fenAfter: chess.fen(),
    });
    fens.push(chess.fen());
  }
  if (!moves.length) return { ok: false, error: "Nenhum lance válido encontrado." };
  return { ok: true, moves, fens };
}

// FEN sem os contadores de lance (campos 5/6 -- halfmove clock e fullmove
// number): identifica a POSIÇÃO (tabuleiro + quem joga + roque + en passant),
// não o texto do lance. Comparar por isso, em vez de texto de lance, é o que
// permite pegar transposições (ex.: 1.Cf3 d5 2.d4 chega na mesma posição que
// 1.d4 d5 2.Cf3, embora os lances sejam escritos diferente).
function normPosition(fullFen) {
  return String(fullFen || "").split(" ").slice(0, 4).join(" ");
}

function findBestKrikorRepertoireMatch(moves, userSide) {
  const repMap = DATA.repertoireBySeason || {};
  const boards = DATA.openingBoards || [];
  let best = null;

  // Posição do usuário após cada lance (índice 0 = após o 1º lance, igual à
  // indexação de "moves").
  const userPositions = moves.map(m => normPosition(m.fenAfter));

  for (const [seasonId, list] of Object.entries(repMap)) {
    const targetSideLabel = userSide === "w" ? "Brancas" : "Pretas";
    for (const r of list || []) {
      if (r.side !== targetSideLabel) continue;
      const ob = boards[r.board_idx];
      if (!ob || !Array.isArray(ob.steps) || ob.steps.length < 2) continue;
      // ob.steps[0] é a posição inicial ("Início"); os lances de verdade da
      // linha começam em steps[1].
      const lineSteps = ob.steps.slice(1);
      const linePositions = lineSteps.map(s => normPosition(s.full_fen));

      // Compara TODAS as posições da partida do usuário contra TODAS as
      // posições da linha (não alinhadas pelo mesmo índice de lance) --
      // fica com a posição da LINHA mais profunda que aparece em algum
      // lance do usuário, não importa em qual lance. É isso que pega
      // transposições: "1.Cf3 Cc6 2.e4 e5 3.d4 exd4 4.Cxd4" chega na
      // posição do 4º meio-lance da Escocesa mesmo sem ter jogado
      // 1.e4/2.Cf3/3.d4 na mesma ordem da linha catalogada.
      let lineIdx = -1;
      let userIdx = -1;
      for (let li = 0; li < linePositions.length; li++) {
        const ui = userPositions.indexOf(linePositions[li]);
        if (ui !== -1 && li > lineIdx) {
          lineIdx = li;
          userIdx = ui;
        }
      }
      if (lineIdx < 1) continue; // exige ao menos 2 meio-lances em comum

      const common = lineIdx + 1;
      if (!best || common > best.common) {
        const nextLineLabel = lineSteps[lineIdx + 1] ? lineSteps[lineIdx + 1].label : null;
        const playedMove = moves[userIdx + 1] ? moves[userIdx + 1].sanPt : null;
        best = {
          seasonId,
          vs: r.vs,
          plan: r.plan,
          trap: r.trap,
          movesPt: toPtSan(r.moves || ""),
          common,
          lineLen: linePositions.length,
          nextLineMove: nextLineLabel,
          playedMove,
          // Último lance do USUÁRIO (não da linha) em que a posição em
          // comum mais profunda foi alcançada -- usado para posicionar o
          // tabuleiro e para decidir quais lances do usuário "fazem parte"
          // da linha do repertório (ver detectKrikorTriggersAndTactics).
          matchedUserPly: userIdx + 1,
        };
      }
    }
  }
  return best;
}

// Checagem tática: só o que dá para VERIFICAR de fato com chess.js (mate em
// 1 disponível/permitido, de verdade -- não um heurístico de "peça
// pendurada" por valor de peça, que gera falsos positivos (ex.: recomendar
// um lance que é PIOR pela avaliação do motor só porque "ganha a torre",
// ignorando a resposta do adversário) e falsos positivos em trocas normais
// (ex.: capturas simétricas, roque, lances de teoria do próprio repertório
// do Krikor). Para tática lance a lance de verdade, a UI manda abrir a
// partida no Chess.com -- ver renderTrainAnalyzePanel().
function detectKrikorTriggersAndTactics(moves, userSide, repMatch) {
  const krikorNotes = [];
  const tacticalAlerts = [];

  function movePrefix(m) {
    return `Lance ${Math.ceil(m.ply / 2)}${m.color === "w" ? "." : "..."}`;
  }

  // Um lance "fora da linha casada" ainda pode ser o próprio plano do
  // Krikor descrito em PROSA no plan/trap (não materializado como passo do
  // diagrama) -- ex.: "Contra 3.Cxe5: sempre 3...d6! (e 5...De7 contra
  // 5.De2)" na Defesa Russa. Nesse caso o SAN do lance aparece literalmente
  // no texto do plano/armadilha da linha casada, e o gatilho não deve
  // disparar.
  function movePartOfPlan(sanPt, rm) {
    if (!rm) return false;
    const txt = `${rm.plan || ""} ${rm.trap || ""}`;
    const escaped = sanPt.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp("(^|[^A-Za-zÀ-ÿ0-9])" + escaped + "([^A-Za-zÀ-ÿ0-9]|$)");
    return re.test(txt);
  }

  // Mate em 1 disponível para quem tem a vez na posição `fen` (null se não
  // houver nenhum). Usado tanto para "o usuário deixou passar um mate em 1"
  // (fenBefore do lance do usuário) quanto para "o lance do usuário permitiu
  // mate em 1 do adversário" (fenAfter do lance do usuário). Resultado
  // sempre verificado jogando o lance e checando isCheckmate() de verdade.
  function findMateIn1(fen) {
    const board = new ChessJS.Chess(fen);
    for (const cand of board.moves({ verbose: true })) {
      const t = new ChessJS.Chess(fen);
      t.move(cand);
      const isMate = typeof t.isCheckmate === "function" ? t.isCheckmate() : t.in_checkmate();
      if (isMate) return cand;
    }
    return null;
  }

  // Lance do usuário é considerado "dentro da linha do repertório" quando
  // seu ply está no trecho que levou à posição em comum mais profunda
  // encontrada por findBestKrikorRepertoireMatch -- gatilhos estruturais
  // (dama cedo, peão de f antes do roque) só disparam FORA desse trecho,
  // para não marcar como erro um lance que é o próprio plano do Krikor
  // (ex.: 8.f3 no Ataque Inglês da Siciliana).
  const matchedUserPly = repMatch ? repMatch.matchedUserPly : 0;

  let castledPly = null;
  let castledType = null; // "short" | "long"
  let earlyQueenPly = null;
  let fPawnMovedBeforeCastle = null;
  let lastMove = null;

  for (const m of moves) {
    lastMove = m;
    if (m.color !== userSide) continue;
    if (m.sanEn === "O-O" || m.sanEn === "O-O-O") {
      if (castledPly === null) {
        castledPly = m.ply;
        castledType = m.sanEn === "O-O" ? "short" : "long";
      }
    }
    if (m.ply > matchedUserPly && !movePartOfPlan(m.sanPt, repMatch)) {
      if (m.piece === "q" && m.ply <= 10 && earlyQueenPly === null) {
        earlyQueenPly = m.ply;
      }
      if (m.piece === "p" && (m.from === "f2" || m.from === "f7") && castledPly === null && fPawnMovedBeforeCastle === null) {
        fPawnMovedBeforeCastle = m;
      }
    }

    // O usuário deixou passar um mate em 1 disponível (jogou outra coisa)?
    const missedMate = findMateIn1(m.fenBefore);
    if (missedMate && missedMate.san !== m.sanEn) {
      tacticalAlerts.push({
        ply: m.ply,
        kind: "missed-mate",
        text: `${movePrefix(m)} ${m.sanPt}: havia xeque-mate em 1 com ${toPtSan(missedMate.san)}.`,
      });
    }

    // O lance do usuário permitiu mate em 1 do adversário?
    const allowedMate = findMateIn1(m.fenAfter);
    if (allowedMate) {
      tacticalAlerts.push({
        ply: m.ply,
        kind: "mate",
        text: `${movePrefix(m)} ${m.sanPt}: permite xeque-mate em 1 do adversário com ${toPtSan(allowedMate.san)}.`,
      });
    }
  }

  // Fim de jogo, independente do lado escolhido pelo usuário: diz se houve
  // xeque-mate e quem o aplicou (verificado com isCheckmate(), não inferido
  // do "#" do SAN).
  if (lastMove) {
    const endBoard = new ChessJS.Chess(lastMove.fenAfter);
    const isMate = typeof endBoard.isCheckmate === "function" ? endBoard.isCheckmate() : endBoard.in_checkmate();
    if (isMate) {
      const winnerLabel = lastMove.color === "w" ? "Brancas" : "Pretas";
      krikorNotes.unshift(`Fim de jogo: xeque-mate aplicado pelas ${winnerLabel} no ${movePrefix(lastMove).toLowerCase()}${lastMove.sanPt}.`);
    }
  }

  if (moves.length >= 20 && castledPly === null) {
    krikorNotes.push("Atenção: rei sem roque após o lance 10 — o Krikor insiste em colocar o rei em segurança cedo antes de abrir o centro.");
  }
  if (earlyQueenPly !== null) {
    krikorNotes.push(`Atenção: dama movida cedo (${Math.ceil(earlyQueenPly / 2)}º lance), fora da linha do repertório mapeada — cuidado para não perder tempos fugindo de peças menores.`);
  }
  if (fPawnMovedBeforeCastle !== null && castledType !== "long") {
    krikorNotes.push(`Atenção: avanço do peão de f (${fPawnMovedBeforeCastle.sanPt}) antes do roque, fora da linha do repertório mapeada — enfraquece a diagonal do rei.`);
  }
  if (!krikorNotes.length) {
    // "confira o plano acima" só faz sentido quando o bloco de plano/
    // armadilha de fato aparece na tela -- com coincidência curta
    // (common < 4), renderTrainAnalyzePanel() mostra só a frase "você saiu
    // do repertório...", sem plano nenhum, então essa nota não pode citá-lo.
    const hasPlanShown = Boolean(repMatch) && repMatch.common >= 4;
    krikorNotes.push(
      hasPlanShown
        ? "Desenvolvimento disciplinado sem alertas estruturais óbvios — confira o plano da abertura acima e os lances críticos no tabuleiro."
        : "Desenvolvimento disciplinado sem alertas estruturais óbvios — confira os lances críticos no tabuleiro."
    );
  }

  return { krikorNotes, tacticalAlerts: tacticalAlerts.slice(0, 6) };
}

// "1...e5 → Abertura Escocesa" -> "Abertura Escocesa" (nome curto da linha,
// sem o lado do adversário, para a mensagem de coincidência curta).
function krikorLineShortName(vs) {
  const txt = String(vs || "");
  const idx = txt.lastIndexOf("→");
  return idx === -1 ? txt.trim() : txt.slice(idx + 1).trim();
}

// PGN padrão (notação em inglês, a que o Chess.com espera ao colar na
// análise) a partir dos lances já parseados -- usado só para o botão
// "Copiar PGN" do apoio do motor.
function buildPgnMovetext(moves) {
  const parts = [];
  for (const m of moves) {
    if (m.color === "w") parts.push(`${Math.ceil(m.ply / 2)}.${m.sanEn}`);
    else if (parts.length === 0) parts.push(`${Math.ceil(m.ply / 2)}...${m.sanEn}`);
    else parts.push(m.sanEn);
  }
  return parts.join(" ");
}

function runUserGameAnalysis(overridePgn = null) {
  if (overridePgn !== null) {
    ANALYZE_STATE.pgnText = overridePgn;
  } else {
    const ta = document.getElementById("analyzePgnInput");
    if (ta) ANALYZE_STATE.pgnText = ta.value;
  }
  const parsed = parseUserGameInput(ANALYZE_STATE.pgnText);
  if (!parsed.ok) {
    ANALYZE_STATE.error = parsed.error;
    ANALYZE_STATE.result = null;
    renderTrainAnalyzePanel();
    return;
  }
  const repMatch = findBestKrikorRepertoireMatch(parsed.moves, ANALYZE_STATE.userSide);
  const { krikorNotes, tacticalAlerts } = detectKrikorTriggersAndTactics(parsed.moves, ANALYZE_STATE.userSide, repMatch);
  ANALYZE_STATE.error = "";
  ANALYZE_STATE.result = {
    moves: parsed.moves,
    fens: parsed.fens,
    repMatch,
    krikorNotes,
    tacticalAlerts,
  };
  ANALYZE_STATE.step = Math.min(repMatch ? repMatch.matchedUserPly : parsed.moves.length, parsed.moves.length);
  ANALYZE_STATE.flipped = ANALYZE_STATE.userSide === "b";
  renderTrainAnalyzePanel();
}

function loadAnalyzeExample(idx) {
  const ex = ANALYZE_EXAMPLES[idx];
  if (!ex) return;
  ANALYZE_STATE.userSide = ex.side;
  runUserGameAnalysis(ex.pgn);
}

function setAnalyzeUserSide(side) {
  ANALYZE_STATE.userSide = side;
  ANALYZE_STATE.flipped = side === "b";
  if (ANALYZE_STATE.result) {
    runUserGameAnalysis();
  } else {
    renderTrainAnalyzePanel();
  }
}

function stepAnalyzeBoard(delta) {
  if (!ANALYZE_STATE.result) return;
  const maxStep = ANALYZE_STATE.result.moves.length;
  ANALYZE_STATE.step = Math.max(0, Math.min(maxStep, ANALYZE_STATE.step + delta));
  renderTrainAnalyzePanel();
}

function setAnalyzeStep(step) {
  if (!ANALYZE_STATE.result) return;
  const maxStep = ANALYZE_STATE.result.moves.length;
  ANALYZE_STATE.step = Math.max(0, Math.min(maxStep, step));
  renderTrainAnalyzePanel();
}

function toggleAnalyzeFlip() {
  ANALYZE_STATE.flipped = !ANALYZE_STATE.flipped;
  renderTrainAnalyzePanel();
}

function noopAnalyzeSq() {}

function renderTrainAnalyzePanel() {
  const host = document.getElementById("trainAnalyzePanel");
  if (!host) return;
  const st = ANALYZE_STATE;

  const examplesHtml = ANALYZE_EXAMPLES.map((ex, i) =>
    `<button class="mini-action-btn" type="button" onclick="loadAnalyzeExample(${i})">${esc(ex.label)}</button>`
  ).join("");

  let resultHtml = "";
  if (st.error) {
    resultHtml = `<div class="puzzle-feedback wrong" role="alert">⚠️ ${esc(st.error)}</div>`;
  } else if (st.result) {
    const res = st.result;
    const fenNow = res.fens[st.step] || res.fens[0];
    const fenFinal = res.fens[res.fens.length - 1];
    const board = new ChessJS.Chess(fenNow);
    const boardSvg = renderInteractiveBoardSvg(board, st.flipped, null, [], [], 340, "noopAnalyzeSq");
    const chesscomHref = "https://www.chess.com/analysis?fen=" + encodeURIComponent(fenFinal);
    const pgnText = buildPgnMovetext(res.moves);
    const rm = res.repMatch;

    // Coincidência curta (menos de 4 meio-lances em comum): não mostra o
    // plano/armadilha inteiros da linha, só onde a partida saiu do
    // repertório e o que o Krikor jogaria ali -- um plano completo não faz
    // sentido ainda para uma coincidência tão rasa.
    const krikorRepHtml = rm && rm.common < 4 ? `
      <p style="margin:0;font-size:13.5px;color:#E2E8F0">
        ${rm.nextLineMove
          ? `Você saiu do repertório do Krikor no lance <strong>${Math.ceil((rm.common + 1) / 2)}</strong>: ele jogaria <strong>${esc(rm.nextLineMove)}</strong> aqui (${esc(krikorLineShortName(rm.vs))}).`
          : `Sua partida coincide com o início da linha do Krikor (${esc(krikorLineShortName(rm.vs))}), mas ainda é cedo para comparar com o plano completo.`}
      </p>
    ` : rm ? `
      <p style="margin:0 0 6px;font-size:13.5px;color:#E2E8F0">
        <strong>Linha mais próxima do Krikor (${esc(rm.seasonId.toUpperCase())}):</strong> ${esc(rm.vs)}
        <span class="moves-code" style="margin-left:6px">${esc(rm.movesPt)}</span>
      </p>
      <p style="margin:0 0 6px;font-size:13px;color:#CBD5E1">
        ${rm.nextLineMove
          ? (rm.playedMove
            ? `Sua partida passou pela posição do <strong>${rm.common}º</strong> meio-lance da linha do Krikor (seu lance ${Math.ceil(rm.matchedUserPly / 2)}${rm.matchedUserPly % 2 === 1 ? "." : "..."}). Na linha, a continuação seria <strong>${esc(rm.nextLineMove)}</strong>; você jogou <strong>${esc(rm.playedMove)}</strong>.`
            : `Sua partida passou pela posição do <strong>${rm.common}º</strong> meio-lance da linha do Krikor; continuação do guia: <strong>${esc(rm.nextLineMove)}</strong>.`)
          : `Sua partida seguiu integralmente os <strong>${rm.lineLen}</strong> meio-lances desta linha do repertório.`}
      </p>
      <p style="margin:0 0 4px;font-size:13px;color:#CBD5E1"><strong>Plano do Krikor:</strong> ${esc(rm.plan)}</p>
      ${rm.trap ? `<p style="margin:0;font-size:12.5px;color:#FCD34D"><strong>Armadilha / atenção:</strong> ${esc(rm.trap)}</p>` : ""}
    ` : `<p style="margin:0;font-size:13px;color:#CBD5E1">Abertura fora das linhas principais mapeadas no repertório do Krikor para o lado escolhido — aplique os princípios gerais abaixo.</p>`;

    const movesHtml = res.moves.map((m, idx) => {
      const numPrefix = m.color === "w" ? `${Math.ceil(m.ply / 2)}.` : (idx === 0 ? `${Math.ceil(m.ply / 2)}...` : "");
      return `<button type="button" class="analyze-move-btn ${st.step === m.ply ? "active" : ""}" onclick="setAnalyzeStep(${m.ply})">${esc(numPrefix + m.sanPt)}</button>`;
    }).join("");

    const tacticsHtml = res.tacticalAlerts.length
      ? `<ul style="margin:6px 0 8px;padding-left:18px;font-size:13px;color:#CBD5E1">${res.tacticalAlerts.map(a => `<li>${esc(a.text)}</li>`).join("")}</ul>`
      : `<p style="margin:6px 0 8px;font-size:13px;color:#CBD5E1">Nenhum mate em 1 perdido ou permitido detectado.</p>`;

    resultHtml = `
      <div class="rep-body" style="margin-top:14px">
        <div class="rep-board-col">
          ${boardSvg}
          <div class="board-ctrl-bar">
            <button class="bctrl-btn" type="button" onclick="setAnalyzeStep(0)" ${st.step === 0 ? "disabled" : ""} title="Início">⏮</button>
            <button class="bctrl-btn" type="button" onclick="stepAnalyzeBoard(-1)" ${st.step === 0 ? "disabled" : ""} title="Anterior">◀</button>
            <button class="bctrl-btn" type="button" onclick="stepAnalyzeBoard(1)" ${st.step >= res.moves.length ? "disabled" : ""} title="Próximo">▶</button>
            <button class="bctrl-btn" type="button" onclick="setAnalyzeStep(${res.moves.length})" ${st.step >= res.moves.length ? "disabled" : ""} title="Final">⏭</button>
            <button class="bctrl-btn" type="button" onclick="toggleAnalyzeFlip()" title="Inverter tabuleiro">⇄</button>
            <span class="bctrl-step">${st.step}/${res.moves.length}</span>
          </div>
          <div class="analyze-moves-list">${movesHtml}</div>
        </div>
        <div>
          <div class="analyze-krikor-box">
            <h3 style="margin:0 0 8px;font-size:15px;color:#4ADE80">💡 A ideia do Krikor em 1º lugar</h3>
            ${krikorRepHtml}
            <ul style="margin:8px 0 0;padding-left:18px;font-size:13px;color:#E2E8F0">
              ${res.krikorNotes.map(n => `<li>${esc(n)}</li>`).join("")}
            </ul>
          </div>
          <div class="analyze-engine-box">
            <h4 style="margin:0 0 4px;font-size:14px;color:var(--muted)">🤖 Apoio do motor (outras saídas)</h4>
            <p style="margin:0 0 6px;font-size:13px;color:#CBD5E1">Para a análise tática lance a lance, abra a posição final no Chess.com ou copie o PGN para colar na análise do Chess.com.</p>
            ${tacticsHtml}
            <div class="action-row">
              <a class="chesscom-btn" href="${chesscomHref}" target="_blank" rel="noopener">♟️ Abrir posição final no Chess.com</a>
              <button class="mini-action-btn" type="button" onclick="copyText('${esc(pgnText)}', '📋 PGN copiado!')">📋 Copiar PGN</button>
              <button class="mini-action-btn" type="button" onclick="copyFen('${esc(fenNow)}')">📍 Copiar FEN (posição atual)</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  host.innerHTML = `
    <div class="card">
      <h2 style="margin:0 0 6px;font-size:18px">🔍 Analise sua partida</h2>
      <p style="margin:0 0 10px;font-size:13.5px;color:#CBD5E1">
        Cole seu PGN ou sequência de lances (em português como <code>1.e4 e5 2.Cf3 Cc6</code> ou em inglês).
        Mostramos primeiro a ideia e os gatilhos do Krikor, e depois o apoio tático.
      </p>
      <div class="action-row" style="margin-bottom:8px">
        <span style="font-size:12.5px;color:var(--muted);font-weight:700">Você jogou de:</span>
        <button type="button" class="filter-pill ${st.userSide === "w" ? "active" : ""}" onclick="setAnalyzeUserSide('w')">♔ Brancas</button>
        <button type="button" class="filter-pill ${st.userSide === "b" ? "active" : ""}" onclick="setAnalyzeUserSide('b')">♚ Pretas</button>
        ${examplesHtml}
      </div>
      <textarea id="analyzePgnInput" class="analyze-textarea" placeholder="Ex.: 1.e4 e5 2.Cf3 Cc6 3.d4 exd4 4.Cxd4...">${esc(st.pgnText)}</textarea>
      <div class="action-row" style="margin-top:8px">
        <button type="button" class="btn btn-primary" onclick="runUserGameAnalysis()">🔍 Analisar partida</button>
      </div>
      ${resultHtml}
    </div>
  `;
}
