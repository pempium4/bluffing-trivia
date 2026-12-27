import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js';
import {
  getFirestore,
  doc,
  onSnapshot,
  collection,
  getDocs,
} from 'https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: "AIzaSyCYp0Rtyu20272JG6pF6EB92cTGL13jpNc",
  authDomain: "bluffing-trivia.firebaseapp.com",
  projectId: "bluffing-trivia",
  storageBucket: "bluffing-trivia.firebasestorage.app",
  messagingSenderId: "642089303002",
  appId: "1:642089303002:web:457b53be09f2437527dee3"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

let timerInterval = null;
let isFirstRender = true;
let currentGameState = null;
let sessionInfo = null;

let qrCodeInstance = null;
let renderedQrRoomCode = '';

function getBasePath() {
  return window.location.pathname.includes('/bluffing-trivia/') ? '/bluffing-trivia' : '';
}

function getRoomJoinUrl(roomCode) {
  const basePath = getBasePath();
  const cleanCode = encodeURIComponent(String(roomCode || '').trim().toUpperCase());
  return `${window.location.origin}${basePath}/player/?room=${cleanCode}`;
}

function applyBoardBackground() {
  const basePath = getBasePath();
  const bgUrl = `${window.location.origin}${basePath}/neon-bg.jpg`;
  document.documentElement.style.setProperty('--board-bg-url', `url("${bgUrl}")`);
}

function renderRoomQrCode(roomCode) {
  const container = document.getElementById('qrCodeContainer');
  if (!container || !roomCode) return;

  if (typeof window.QRCodeStyling !== 'function') {
    setTimeout(() => renderRoomQrCode(roomCode), 100);
    return;
  }

  const joinUrl = getRoomJoinUrl(roomCode);
  const emojiIconUrl =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<text x="50" y="54" text-anchor="middle" dominant-baseline="central" font-size="72">😈</text>' +
    '</svg>'
  );

  const options = {
    width: 600,
    height: 600,
    type: 'svg',
    data: joinUrl,
    image: emojiIconUrl,
    backgroundOptions: { color: 'transparent' },
    dotsOptions: { color: '#ffffff', type: 'rounded' },
    cornersSquareOptions: { color: '#bb86fc', type: 'extra-rounded' },
    cornersDotOptions: { color: '#ffffff', type: 'dot' },
    imageOptions: { crossOrigin: 'anonymous', margin: 10, imageSize: 0.34 },
  };

  if (!qrCodeInstance) {
    qrCodeInstance = new window.QRCodeStyling(options);
    container.innerHTML = '';
    qrCodeInstance.append(container);
    renderedQrRoomCode = roomCode;
  } else if (renderedQrRoomCode !== roomCode || !container.querySelector('svg')) {
    qrCodeInstance.update({ data: joinUrl, image: emojiIconUrl });
    if (!container.querySelector('svg')) {
      container.innerHTML = '';
      qrCodeInstance.append(container);
    }
    renderedQrRoomCode = roomCode;
  }

  const svgEl = container.querySelector('svg');
  if (svgEl) {
    const w = svgEl.getAttribute('width') || 600;
    const h = svgEl.getAttribute('height') || 600;
    svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svgEl.removeAttribute('width');
    svgEl.removeAttribute('height');
  }
}

// Отримуємо roomCode напряму як ID документа в колекції sessions
async function getSessionRef() {
  const urlParams = new URLSearchParams(window.location.search);
  const roomCode = (urlParams.get('room') || localStorage.getItem('currentSessionCode') || '').toUpperCase().trim();
  if (!roomCode) return { docRef: null, roomCode: '' };
  
  const docRef = doc(db, 'sessions', roomCode);
  return { docRef, roomCode };
}

async function initBoard() {
  applyBoardBackground();

  sessionInfo = await getSessionRef();
  if (!sessionInfo || !sessionInfo.docRef || !sessionInfo.roomCode) {
    const loadingEl = document.getElementById('loading');
    if (loadingEl) loadingEl.innerText = 'Помилка: кімнату не знайдено!';
    return;
  }

  const roomCodeEl = document.getElementById('roomCodeDisplay');
  if (roomCodeEl) {
    roomCodeEl.innerText = `Код кімнати: ${sessionInfo.roomCode}`;
  }

  // Запускаємо слухача підключених гравців із підколекції кімнати
  subscribeToConnectedPlayers(sessionInfo.roomCode);

  // Слухаємо стан гри саме з документа сесії в sessions/{roomCode}
  onSnapshot(sessionInfo.docRef, async (docSnap) => {
    if (!docSnap.exists()) return;
    currentGameState = docSnap.data();

    if (isFirstRender) {
      isFirstRender = false;
      const loadingEl = document.getElementById('loading');
      const containerEl = document.getElementById('boardContainer');
      if (loadingEl) loadingEl.style.display = 'none';
      if (containerEl) containerEl.style.display = 'block';
    }
    renderBoard(currentGameState, sessionInfo.roomCode);
  });

  // Слухаємо зміни у підколекціях votes та answers поточної кімнати
  onSnapshot(collection(db, `sessions/${sessionInfo.roomCode}/votes`), () => {
    if (currentGameState && sessionInfo) renderBoard(currentGameState, sessionInfo.roomCode);
  });
  onSnapshot(collection(db, `sessions/${sessionInfo.roomCode}/answers`), () => {
    if (currentGameState && sessionInfo) renderBoard(currentGameState, sessionInfo.roomCode);
  });

  // Запускаємо слухача підключених гравців із підколекції кімнати
  subscribeToConnectedPlayers(sessionInfo.roomCode);
  subscribeToSubmittedPlayers(sessionInfo.roomCode);
  subscribeToVotedPlayers(sessionInfo.roomCode);
  bindManualRevealClick();
}

let previousGameView = 'BOARD';
let previousRoundNum = 1;

async function renderBoard(state, roomCode) {
  const gSet = state.gameSettings || {};
  const gameView = gSet.gameView || 'BOARD';
  const currentRoundNum = Number(state.currentRound) || 1;

  const viewQr = document.getElementById('viewQrMode');
  const viewBoard = document.getElementById('viewBoardMode');
  const viewLb = document.getElementById('viewLbMode');

  // 🛡️ ХОВАЄМО і ЧИСТИМО варіанти ТІЛЬКИ якщо щойно перейшли з рейтингу на дошку або змінився раунд
  if ((previousGameView === 'LEADERBOARD' && gameView === 'BOARD') || (previousRoundNum !== currentRoundNum)) {
    const answersWrapper = document.getElementById('answersWrapper');
    const answersContainer = document.getElementById('answersList');
    if (answersWrapper) answersWrapper.style.display = 'none';
    if (answersContainer) answersContainer.innerHTML = '';
  }

  // Зберігаємо поточний стан для наступної перевірки
  previousGameView = gameView;
  previousRoundNum = currentRoundNum;

  if (viewBoard) viewBoard.style.display = 'none';
  if (viewLb) viewLb.style.display = 'none';
  if (viewQr) viewQr.style.display = 'none';

  if (gameView !== 'LEADERBOARD' || !gSet.showStats) {
    lastShowStatsState = false;
    statsRevealStep = 0;
    statsRevealCompleted = false;
    renderedStatsTitles.clear();
    clearStatsReveal(document.getElementById('modalCardContainer'));
  }

  if (gameView === 'LEADERBOARD') {
    if (viewLb) viewLb.style.display = 'block';
    loadLeaderboardData(roomCode);
    return;
  } else if (gameView === 'QR') {
    if (viewQr) {
      viewQr.style.display = 'block';
      renderRoomQrCode(roomCode);
    }
    return;
  } else {
    if (viewBoard) viewBoard.style.display = 'block';
  }

  const roundBlock = document.getElementById('boardRound');
  if (roundBlock) {
    roundBlock.innerText = `Запитання № ${currentRoundNum}`;
  }

  await loadQuestionText(currentRoundNum, roomCode);
  handleTimer(gSet);
  loadAnswersAndVotes(state, currentRoundNum, roomCode);
  
  updateSubmittedPlayersUI(currentRoundNum);
  updateVotedPlayersUI(currentRoundNum);
}

async function loadQuestionText(currentRoundNum, roomCode) {
  const qSnap = await getDocs(collection(db, `sessions/${roomCode}/questions`));
  let foundText = 'Запитання відсутнє';
  let foundImage = '';

  qSnap.forEach((docSnap) => {
    const q = docSnap.data();
    if (Number(q.roundNum) === Number(currentRoundNum)) {
      foundText = q.text || q.question || foundText;
      foundImage = q.imageUrl || '';
    }
  });

  const questionCard = document.getElementById('boardQuestionCard');
  if (questionCard) {
    let questionImgEl = document.getElementById('boardQuestionImage');
    if (!questionImgEl) {
      questionImgEl = document.createElement('img');
      questionImgEl.id = 'boardQuestionImage';
      questionImgEl.style.cssText = 'display: none; width: auto; border-radius: 8px; margin-left: auto; margin-right: auto; margin-bottom: 16px; object-fit: contain; margin-left: auto; margin-right: auto;';
      questionCard.prepend(questionImgEl);
    }

    if (foundImage && foundImage.trim() !== '') {
      questionImgEl.style.display = 'inline';
      if (questionImgEl.src !== foundImage) {
        questionImgEl.src = foundImage;
        questionImgEl.classList.remove('question-animate');
        void questionImgEl.offsetWidth;
        questionImgEl.classList.add('question-animate');
      }
    } else {
      questionImgEl.style.display = 'none';
      questionImgEl.src = '';
    }
  }

  const questionTextEl = document.getElementById('boardQuestionText');
  if (questionTextEl) {
    if (questionTextEl.innerText !== foundText) {
      questionTextEl.classList.remove('question-animate');
      questionTextEl.innerText = foundText;
      void questionTextEl.offsetWidth;
      questionTextEl.classList.add('question-animate');
    }
  }
}

let globalTickCtx = null;
let continuousOscillator = null;
let continuousGainNode = null;

function handleTimer(gSet) {
  const timerFill = document.getElementById('timerBarFill');
  if (!timerFill) return;

  const soundEnabled = gSet?.timerSoundEnabled !== false;

  if (gSet.timerState === 'running' && gSet.timerStartTime) {
    if (timerInterval) clearInterval(timerInterval);
    stopContinuousSound();

    const totalSecs = Number(gSet.timerSeconds) || 30;
    const startTime = Number(gSet.timerStartTime);

    if (soundEnabled) {
      try {
        if (!globalTickCtx || globalTickCtx.state === 'closed') {
          globalTickCtx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (globalTickCtx.state === 'suspended') {
          globalTickCtx.resume();
        }
        continuousOscillator = globalTickCtx.createOscillator();
        continuousGainNode = globalTickCtx.createGain();
        continuousOscillator.type = 'sine';
        continuousOscillator.frequency.setValueAtTime(500, globalTickCtx.currentTime);
        continuousGainNode.gain.setValueAtTime(0.001, globalTickCtx.currentTime);
        continuousOscillator.connect(continuousGainNode);
        continuousGainNode.connect(globalTickCtx.destination);
        continuousOscillator.start();
      } catch (e) {
        console.log('Помилка ініціалізації аудіо:', e);
      }
    }

    let lastPlayedSecond = -1;
    timerInterval = setInterval(() => {
      const now = Date.now();
      const elapsedSec = (now - startTime) / 1000;
      const left = totalSecs - elapsedSec;

      if (left <= 0) {
        timerFill.style.transform = 'scaleX(0)';
        timerFill.style.backgroundColor = '#c62828';
        clearInterval(timerInterval);
        stopContinuousSound();
      } else {
        const scaleVal = Math.max(0, left / totalSecs);
        timerFill.style.transform = `scaleX(${scaleVal})`;

        const currentSecInt = Math.floor(left);
        if (currentSecInt !== lastPlayedSecond) {
          lastPlayedSecond = currentSecInt;
          if (soundEnabled && continuousGainNode && continuousOscillator && globalTickCtx) {
            let freq = 500;
            if (currentSecInt <= 5) {
              freq = 650 + (5 - currentSecInt) * 60;
            }
            continuousOscillator.frequency.setValueAtTime(freq, globalTickCtx.currentTime);
            continuousGainNode.gain.setValueAtTime(0.12, globalTickCtx.currentTime);
            continuousGainNode.gain.exponentialRampToValueAtTime(0.001, globalTickCtx.currentTime + 0.08);
          }
        }

        timerFill.style.backgroundColor = left <= 5 ? '#c62828' : '';
      }
    }, 50);
  } else {
    if (timerInterval) clearInterval(timerInterval);
    stopContinuousSound();
    if (gSet.timerState === 'expired') {
      timerFill.style.transform = 'scaleX(0)';
      timerFill.style.backgroundColor = '#c62828';
    } else {
      timerFill.style.transform = 'scaleX(1)';
      timerFill.style.backgroundColor = '';
    }
  }
}

function stopContinuousSound() {
  if (continuousOscillator) {
    try {
      continuousOscillator.stop();
      continuousOscillator.disconnect();
    } catch (e) {}
    continuousOscillator = null;
  }
  if (continuousGainNode) {
    try {
      continuousGainNode.disconnect();
    } catch (e) {}
    continuousGainNode = null;
  }
}

let revealStepIndex = 0;
let revealTimeout = null;
let lastShowQuestionState = false;
let lastShowVotersState = false;
let manualRevealActive = false;
let manualRevealItems = [];
let manualRevealContext = null;
let boardClickRevealBound = false;
let lastShowStatsState = false;
let statsRevealStep = 0;
let statsRevealTimeout = null;
let statsRevealCards = [];
let statsManualActive = false;
let statsRevealContext = null;
let statsRevealCompleted = false;
let renderedStatsTitles = new Set();

async function loadAnswersAndVotes(state, currentRoundNum, roomCode) {
  const gSet = state.gameSettings || {};
  const autoReveal = !!gSet.autoRevealVotes;
  const [votesSnap, answersSnap, qSnapshot, playersSnap] = await Promise.all([
    getDocs(collection(db, `sessions/${roomCode}/votes`)),
    getDocs(collection(db, `sessions/${roomCode}/answers`)),
    getDocs(collection(db, `sessions/${roomCode}/questions`)),
    getDocs(collection(db, `sessions/${roomCode}/players`))
  ]);

  const playersMap = {};
  playersSnap.forEach((docSnap) => {
    const p = docSnap.data();
    playersMap[docSnap.id] = p.userName || '👤 Гравець';
  });

  let currentQDoc = null;
  qSnapshot.forEach((docSnap) => {
    const q = docSnap.data();
    if (Number(q.roundNum) === Number(currentRoundNum)) {
      currentQDoc = q;
    }
  });

  let roundAnswers = (currentQDoc && currentQDoc.shuffledAnswers) ? currentQDoc.shuffledAnswers : [];
  if (roundAnswers.length === 0) {
    let currentQ = { correctAnswer: '', wrongAnswer: '' };
    qSnapshot.forEach((docSnap) => {
      const q = docSnap.data();
      if (Number(q.roundNum) === Number(currentRoundNum)) currentQ = q;
    });
    answersSnap.forEach((docSnap) => {
      const ans = docSnap.data();
      if (Number(ans.roundNum) === Number(currentRoundNum)) {
        roundAnswers.push({
          id: docSnap.id,
          answer: ans.answer,
          userId: ans.userId,
          userName: playersMap[ans.userId] || '👤 Гравець',
        });
      }
    });
    if (currentQ.correctAnswer) {
      roundAnswers.push({
        id: 'correct' + currentRoundNum,
        answer: currentQ.correctAnswer,
        userName: '✅ Правильна відповідь',
        isSpecial: true,
      });
    }
    if (currentQ.wrongAnswer) {
      roundAnswers.push({
        id: 'wrong' + currentRoundNum,
        answer: currentQ.wrongAnswer,
        userName: '😡 Відповідь-пастка',
        isSpecial: true,
      });
    }
  }

  let activeCardItems = [];
  let correctCardItem = null;
  roundAnswers.forEach((item) => {
    let hasVotes = false;
    votesSnap.forEach((vDoc) => {
      const v = vDoc.data();
      if (Number(v.roundNum) === Number(currentRoundNum) && v.votedAnswerId === item.id) {
        hasVotes = true;
      }
    });
    const isCorrect = item.id && item.id.startsWith('correct');
    if (isCorrect) {
      correctCardItem = item;
    } else if (hasVotes) {
      activeCardItems.push(item);
    }
  });
  if (correctCardItem) {
    activeCardItems.push(correctCardItem);
  }

  const isNewlyShown = gSet.showQuestion && !lastShowQuestionState;
  lastShowQuestionState = !!gSet.showQuestion;
  const answersWrapper = document.getElementById('answersWrapper');
  const answersContainer = document.getElementById('answersList');
  let modalContainer = document.getElementById('modalCardContainer');
  if (!modalContainer) {
    modalContainer = document.createElement('div');
    modalContainer.id = 'modalCardContainer';
    document.body.appendChild(modalContainer);
  }
  if (!answersWrapper || !answersContainer) return;

  // Зберігаємо актуальний контекст для ручного показу по кліку
  manualRevealItems = activeCardItems;
  manualRevealContext = {
    votesSnap,
    playersMap,
    currentRoundNum,
    renderListOnly,
    modalContainer,
  };

  // Перевіряємо параметри із gSet
  if (!gSet.showQuestion) {
    answersWrapper.style.display = 'none';
    answersContainer.innerHTML = '';
    modalContainer.innerHTML = '';
    if (revealTimeout) { clearTimeout(revealTimeout); revealTimeout = null; }
    lastShowQuestionState = false;
    lastShowVotersState = false;
    manualRevealActive = false;
    manualRevealItems = [];
    manualRevealContext = null;
    return;
  }
  answersWrapper.style.display = 'block';

  const isVotePhase = gSet.phase === 'VOTE';
  const shouldShowModal = gSet.showVoters && isVotePhase;
  const justTurnedOnVoters = shouldShowModal && !lastShowVotersState;

  if (justTurnedOnVoters) {
    revealStepIndex = 0;
    if (revealTimeout) { clearTimeout(revealTimeout); revealTimeout = null; }
    if (autoReveal) {
      manualRevealActive = false;
      startRevealSequence();
    } else {
      manualRevealActive = true;
      modalContainer.innerHTML = '';
      renderListOnly();
    }
  } else if (!shouldShowModal) {
    revealStepIndex = activeCardItems.length;
    if (revealTimeout) { clearTimeout(revealTimeout); revealTimeout = null; }
    manualRevealActive = false;
    modalContainer.innerHTML = '';
  } else if (!autoReveal && revealTimeout) {
    // Перемкнули на ручний режим уже під час активного автопоказу
    clearTimeout(revealTimeout);
    revealTimeout = null;
    manualRevealActive = true;
    modalContainer.innerHTML = '';
  } else if (autoReveal) {
    manualRevealActive = false;
  }
  lastShowVotersState = shouldShowModal;

  function startRevealSequence() {
    if (!gSet.showVoters || revealStepIndex >= activeCardItems.length) {
      if (modalContainer) modalContainer.innerHTML = '';
      renderListOnly();
      return;
    }
    renderBoardContent(true);
    revealTimeout = setTimeout(() => {
      if (!gSet.showVoters) return;
      const modalInner = modalContainer.querySelector('.question-animate');
      const modalBackdrop = modalContainer.querySelector('div');
      if (modalInner) modalInner.classList.add('question-animate-out');
      if (modalBackdrop) modalBackdrop.classList.add('question-animate-out');
      revealStepIndex++;
      renderListOnly();
      setTimeout(() => {
        if (!gSet.showVoters) return;
        if (modalContainer) modalContainer.innerHTML = '';
        revealTimeout = setTimeout(() => {
          if (!gSet.showVoters) return;
          startRevealSequence();
        }, 3500);
      }, 500);
    }, 4500);
  }

  function extractAvatar(label, fallback = '👤') {
  const str = String(label || '').trim();
  const match = str.match(/^([\p{Extended_Pictographic}\u1F300-\u1F9FF])/u);
  if (match) return match[1];
  return fallback;
}

  function renderListOnly() {
    const isSingleColumnReveal = gSet.phase === 'VOTE' && Boolean(gSet.showVoters);
    answersContainer.style.display = 'grid';
    answersContainer.style.gridTemplateColumns = isSingleColumnReveal
      ? 'minmax(0, 1fr)'
      : 'repeat(2, minmax(0, 1fr))';
    answersContainer.style.gap = '14px';
    answersContainer.style.alignItems = 'stretch';
    answersContainer.style.gridAutoRows = isSingleColumnReveal ? 'auto' : '1fr';

    let listHtml = '';
    if (roundAnswers.length === 0) {
      listHtml = `<div class="answer-item" style="grid-column: 1 / -1; border-left-color: #ffb74d; color: #aaa;">Очікуємо на варіанти від гравців...</div>`;
    } else {
      roundAnswers.forEach((item, index) => {
        const voters = [];
        const isCorrect = item.id === 'correct' + currentRoundNum || (item.id && item.id.startsWith('correct'));
        const isWrong = item.id === 'wrong' + currentRoundNum || (item.id && item.id.startsWith('wrong'));

        votesSnap.forEach((vDoc) => {
          const v = vDoc.data();
          if (Number(v.roundNum) === Number(currentRoundNum) && v.votedAnswerId === item.id) {
            voters.push(playersMap[v.userId] || '👤 Гравець');
          }
        });

        const cardIndex = activeCardItems.findIndex((ci) => ci.id === item.id);
        const showThisLabel = gSet.showVoters && cardIndex !== -1 && cardIndex < revealStepIndex;
        const animClass = isNewlyShown ? 'answer-item-animate' : '';
        const delay = index * 0.15;

        const styleAttr = [
          'display: flex',
          'flex-direction: column',
          'justify-content: space-between',
          'gap: 10px',
          'height: 100%',
          'margin: 0',
          'box-sizing: border-box',
          isNewlyShown ? `animation-delay: ${delay}s` : '',
        ]
          .filter(Boolean)
          .join('; ');

        const itemAuthorName = item.userName || playersMap[item.userId] || '👤 Гравець';
        const titleFontSize = '20px';

        let footerHtml = '';
        if (showThisLabel) {
          let leftHtml = '';
          if (isCorrect) {
            leftHtml = `<span class="correct-tag" style="margin: 0;">✅ Правильна відповідь</span>`;
          } else if (isWrong) {
            leftHtml = `<span style="display: inline-block; background: #c62828; color: #fff; padding: 3px 10px; border-radius: 6px; font-size: 13px; font-weight: 500; margin: 0;">😡 Відповідь-пастка</span>`;
          } else {
            const authorIcon = extractAvatar(itemAuthorName, '👤');
            const cleanAuthorName = itemAuthorName
              .replace(/^([\p{Extended_Pictographic}\u1F300-\u1F9FF])\s*/u, '')
              .trim() || 'Гравець';
            const authorPoints = voters.length;

            leftHtml = `
              <span class="author-tag" style="margin: 0;">${authorIcon} ${cleanAuthorName}</span>
              ${
                authorPoints > 0
                  ? `<b style="color: #03dac6; font-size: 14px; white-space: nowrap;">+${authorPoints} ${authorPoints === 1 ? 'бал' : authorPoints < 5 ? 'бали' : 'балів'}</b>`
                  : ''
              }
            `;
          }

          let rightHtml = '';
          if (voters.length > 0) {
            rightHtml = `<div style="display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; align-items: center; margin-left: auto;">`;
            voters.forEach((v) => {
              const voterAvatar = extractAvatar(v, '👤');
              let pointsText = '';
              if (isCorrect) {
                pointsText = ' <b style="color: #2e7d32;">+2</b>';
              } else if (isWrong) {
                pointsText = ' <b style="color: #ff5252;">-1</b>';
              }
              rightHtml += `<span style="background: #ffffff; color: #3700b3; padding: 4px 10px; border-radius: 6px; font-size: 16px; line-height: 1; white-space: nowrap; margin: 0; font-weight: 600;">${voterAvatar}${pointsText}</span>`;
            });
            rightHtml += `</div>`;
          }

          footerHtml = `
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-top: auto;">
              <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">${leftHtml}</div>
              ${rightHtml}
            </div>
          `;
        }

        listHtml += `
          <div class="answer-item ${animClass}" style="${styleAttr}">
            <div style="font-size: ${titleFontSize}; font-weight: bold; line-height: 1.3; word-break: break-word;">${item.answer}</div>
            ${footerHtml}
          </div>
        `;
      });
    }

    answersContainer.innerHTML = listHtml;
  }

  function renderBoardContent(showModal = false) {
    renderListOnly();
    const isVotePhase = gSet.phase === 'VOTE';
    if (showModal && gSet.showVoters && isVotePhase && revealStepIndex < activeCardItems.length) {
      const currentCardItem = activeCardItems[revealStepIndex];
      let cardVoters = [];
      const isCorrect = currentCardItem.id === 'correct' + currentRoundNum || (currentCardItem.id && currentCardItem.id.startsWith('correct'));
      const isWrong = currentCardItem.id === 'wrong' + currentRoundNum || (currentCardItem.id && currentCardItem.id.startsWith('wrong'));
      
      votesSnap.forEach((vDoc) => {
        const v = vDoc.data();
        if (Number(v.roundNum) === Number(currentRoundNum) && v.votedAnswerId === currentCardItem.id) {
          cardVoters.push(playersMap[v.userId] || '👤 Гравець');
        }
      });

      const currentAuthorName = currentCardItem.userName || playersMap[currentCardItem.userId] || '👤 Гравець';

      let leftBadgeHtml = '';
      if (isCorrect) {
        leftBadgeHtml = `<span class="correct-tag" style="font-size: 16px; padding: 6px 14px; margin: 0;">✅ Правильна відповідь</span>`;
      } else if (isWrong) {
        leftBadgeHtml = `<span style="display: inline-block; background: #c62828; color: #fff; padding: 6px 14px; border-radius: 6px; font-size: 16px; font-weight: 500; margin: 0;">😡 Відповідь-пастка</span>`;
      } else {
        const authorPoints = cardVoters.length;
        let authorIcon = '👤';
        let cleanAuthorName = currentAuthorName;
        const match = currentAuthorName.match(/^([\p{Extended_Pictographic}\u1F300-\u1F9FF])\s*(.*)$/u);
        if (match) {
          authorIcon = match[1];
          cleanAuthorName = match[2] || currentAuthorName;
        }
        leftBadgeHtml = `
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <span class="author-tag" style="font-size: 16px; padding: 6px 14px; margin: 0;">${authorIcon} ${cleanAuthorName}</span>
            ${authorPoints > 0 ? `<b style="color: #03dac6; font-size: 16px;">+${authorPoints} ${authorPoints === 1 ? 'бал' : authorPoints < 5 ? 'бали' : 'балів'}</b>` : ''}
          </div>
        `;
      }

      let rightVotersHtml = '';
      if (cardVoters.length > 0) {
        rightVotersHtml = `<div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end;">`;
        cardVoters.forEach((v) => {
          let pts = isCorrect ? ' <b style="color: #2e7d32;">+2</b>' : (isWrong ? ' <b style="color: #ff5252;">-1</b>' : '');
          const hasEmoji = /^[\p{Extended_Pictographic}\u1F300-\u1F9FF]/u.test(v);
          const displayName = hasEmoji ? v : `👤 ${v}`;
          rightVotersHtml += `<span style="background: #ffffff; color: #3700b3; padding: 8px 14px; border-radius: 8px; font-size: 16px; font-weight: bold; white-space: nowrap; margin: 0;">${displayName}${pts}</span>`;
        });
        rightVotersHtml += `</div>`;
      }

      modalContainer.innerHTML = `
        <div style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0, 0, 0, 0.75); display: flex; align-items: center; justify-content: center; z-index: 9999;">
          <div class="question-animate" style="background: #1e1e1e; border: 3px solid #03dac6; padding: 40px; border-radius: 16px; text-align: center; box-shadow: 0 10px 30px rgba(0,0,0,0.8); max-width: 800px; width: 90%;">
            <div style="font-size: 32px; font-weight: bold; margin-bottom: 25px; color: #fff;">"${currentCardItem.answer}"</div>
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; text-align: left;">
              <div style="flex: 0 0 auto;">${leftBadgeHtml}</div>
              <div style="flex: 1 1 auto; display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap;">${rightVotersHtml}</div>
            </div>
          </div>
        </div>
      `;
    }
  }

  if (!justTurnedOnVoters) {
    renderListOnly();
  }
}

function renderLeaderboardFromSnapshot(snapshot) {
  const lbTable = document.getElementById('leaderboardTable');
  if (!lbTable || !snapshot) return;

  const scoreList = [];
  snapshot.forEach((docSnap) => {
    const p = docSnap.data();
    scoreList.push({
      name: p.userName || '👤 Гравець',
      score: Number(p.score) || 0,
    });
  });

  scoreList.sort((a, b) => b.score - a.score);

  let lbHtml = '<tr><th>Гравець</th><th style="text-align: right;">Бали</th></tr>';
  if (scoreList.length > 0) {
    scoreList.forEach((item, index) => {
      const medal = index === 0 ? '🥇 ' : index === 1 ? '🥈 ' : index === 2 ? '🥉 ' : '';
      lbHtml += `<tr><td style="padding: 8px;">${medal}${item.name}</td><td style="padding: 8px; text-align: right; font-weight: bold; color: #bb86fc;">${item.score}</td></tr>`;
    });
  } else {
    lbHtml += '<tr><td colspan="2" style="color: #888; text-align: center;">Ще немає нарахованих балів...</td></tr>';
  }

  lbTable.innerHTML = lbHtml;
}

async function loadLeaderboardData(roomCode) {
  const gSet = currentGameState?.gameSettings || {};
  const showStats = Boolean(gSet.showStats);

  if (lastPlayersSnapshot) {
    renderLeaderboardFromSnapshot(lastPlayersSnapshot);
    await renderGameStats(roomCode, lastPlayersSnapshot, showStats);
    return;
  }

  const playersSnap = await getDocs(collection(db, `sessions/${roomCode}/players`));
  lastPlayersSnapshot = playersSnap;
  renderLeaderboardFromSnapshot(playersSnap);
  await renderGameStats(roomCode, playersSnap, showStats);
}

async function renderGameStats(roomCode, playersSnap, showStats) {
  const section = document.getElementById('statsSection');
  const grid = document.getElementById('statsGrid');
  if (!section || !grid) return;

  if (!showStats) {
    section.style.display = 'none';
    grid.innerHTML = '';
    renderedStatsTitles.clear();
    statsRevealCompleted = false;
    return;
  }

  const playersMap = {};
  playersSnap.forEach((docSnap) => {
    const p = docSnap.data();
    playersMap[docSnap.id] = p.userName || '👤 Гравець';
  });

  const [votesSnap, answersSnap, questionsSnap] = await Promise.all([
    getDocs(collection(db, `sessions/${roomCode}/votes`)),
    getDocs(collection(db, `sessions/${roomCode}/answers`)),
    getDocs(collection(db, `sessions/${roomCode}/questions`)),
  ]);

  const answerAuthorById = {};
  const specialTypeById = {};

  questionsSnap.forEach((qDoc) => {
    const q = qDoc.data();
    const shuffled = Array.isArray(q.shuffledAnswers) ? q.shuffledAnswers : [];
    shuffled.forEach((item) => {
      if (!item || !item.id) return;
      if (item.userId) answerAuthorById[item.id] = item.userId;
      if (String(item.id).startsWith('correct')) specialTypeById[item.id] = 'correct';
      if (String(item.id).startsWith('wrong')) specialTypeById[item.id] = 'wrong';
    });
  });

  answersSnap.forEach((aDoc) => {
    const a = aDoc.data();
    if (a.userId && !answerAuthorById[aDoc.id]) {
      answerAuthorById[aDoc.id] = a.userId;
    }
  });

  const bluffPoints = {};
  const trapPicks = {};
  const sniperPicks = {};

  votesSnap.forEach((vDoc) => {
    const v = vDoc.data();
    const voterId = v.userId;
    const votedId = String(v.votedAnswerId || '');
    if (!voterId || !votedId) return;

    const isCorrect = votedId.startsWith('correct') || specialTypeById[votedId] === 'correct';
    const isWrong = votedId.startsWith('wrong') || specialTypeById[votedId] === 'wrong';

    if (isCorrect) {
      sniperPicks[voterId] = (sniperPicks[voterId] || 0) + 1;
    } else if (isWrong) {
      trapPicks[voterId] = (trapPicks[voterId] || 0) + 1;
    } else {
      const authorId = answerAuthorById[votedId];
      if (authorId && authorId !== voterId) {
        bluffPoints[authorId] = (bluffPoints[authorId] || 0) + 1;
      }
    }
  });

  const getLeaders = (countsMap, suffix) => {
    const entries = Object.entries(countsMap);
    if (!entries.length) return { names: 'Ніхто', value: '' };
    const maxVal = Math.max(...entries.map(([, c]) => c));
    const names = entries
      .filter(([, c]) => c === maxVal)
      .map(([id]) => playersMap[id] || '👤 Гравець')
      .join(', ');
    return { names, value: `${maxVal} ${suffix}` };
  };

  const pokerist = getLeaders(bluffPoints, 'голос(ів)');
  const trapHunter = getLeaders(trapPicks, 'раз(и)');
  const sniper = getLeaders(sniperPicks, 'раз(и)');

  const cards = [
    {
      title: 'Професійний покерист',
      desc: 'Найбільше балів за брехню від інших гравців',
      ...pokerist,
      accent: '#bb86fc',
    },
    {
      title: 'Шукач пасток',
      desc: 'Найчастіше потрапляв на пастку ведучого',
      ...trapHunter,
      accent: '#ff5252',
    },
    {
      title: 'Влучний снайпер',
      desc: 'Найчастіше обирав правильну відповідь',
      ...sniper,
      accent: '#03dac6',
    },
  ];

  const gSet = currentGameState?.gameSettings || currentGameState?.gamesettings || {};
  const autoReveal = gSet.autoRevealVotes !== false;
  const modalContainer = document.getElementById('modalCardContainer');
  const justTurnedOnStats = showStats && !lastShowStatsState;
  lastShowStatsState = showStats;

  statsRevealCards = cards;
  statsRevealContext = { grid, modalContainer };
  section.style.display = 'block';

  if (!justTurnedOnStats) {
    if (statsRevealCompleted) {
      renderStatsGridCards(grid, cards, cards.length, false);
      return;
    }
    const countToShow = statsRevealTimeout || statsManualActive ? statsRevealStep : cards.length;
    renderStatsGridCards(grid, cards, countToShow, false);
    return;
  }

  clearStatsReveal(modalContainer);
  statsRevealStep = 0;
  statsRevealCompleted = false;
  renderedStatsTitles.clear();
  grid.innerHTML = '';

  if (!autoReveal) {
    statsManualActive = true;
    return;
  }

  const showNextStatPopup = () => {
    if (!showStats || statsRevealStep >= cards.length) {
      statsRevealCompleted = true;
      clearStatsReveal(modalContainer);
      renderStatsGridCards(grid, cards, cards.length, false);
      return;
    }

    if (modalContainer) {
      renderStatModalCard(cards[statsRevealStep], modalContainer);
    }

    statsRevealTimeout = setTimeout(() => {
      if (!showStats) return;
      const modalInner = modalContainer?.querySelector('.question-animate');
      const modalBackdrop = modalContainer?.querySelector('div');
      if (modalInner) modalInner.classList.add('question-animate-out');
      if (modalBackdrop) modalBackdrop.classList.add('question-animate-out');

      statsRevealStep += 1;
      renderStatsGridCards(grid, cards, statsRevealStep, true);

      statsRevealTimeout = setTimeout(() => {
        if (!showStats) return;
        if (modalContainer) modalContainer.innerHTML = '';
        statsRevealTimeout = setTimeout(showNextStatPopup, 3500);
      }, 500);
    }, 4500);
  };

  showNextStatPopup();
}

function renderStatModalCard(card, modalContainer) {
  modalContainer.innerHTML = `
    <div style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0, 0, 0, 0.78); display: flex; align-items: center; justify-content: center; z-index: 9999; cursor: pointer;">
      <div class="question-animate" style="background: #1b1b1f; border: 3px solid ${card.accent}; padding: 44px 48px; border-radius: 18px; text-align: center; box-shadow: 0 12px 36px rgba(0,0,0,0.85); max-width: 780px; width: 90%;">
        <div style="font-size: 30px; line-height: 1.25; font-weight: 700; color: ${card.accent}; margin-bottom: 10px;">${card.title}</div>
        <div style="font-size: 15px; color: #bbb; margin-bottom: 26px;">${card.desc}</div>
        <div style="font-size: 44px; line-height: 1.15; font-weight: 800; color: #fff; word-break: break-word;">${card.names}</div>
        ${card.value ? `<div style="font-size: 18px; color: #ddd; margin-top: 14px;">${card.value}</div>` : ''}
      </div>
    </div>
  `;
}

function renderStatsGridCards(grid, cards, visibleCount, animateNewOnly = true) {
  const visibleCards = cards.slice(0, visibleCount);
  grid.innerHTML = visibleCards
    .map((c) => {
      const isNew = animateNewOnly && !renderedStatsTitles.has(c.title);
      const animClass = isNew ? 'question-animate' : '';
      return `
        <div class="${animClass} stat-card" style="border: 1px solid ${c.accent}; border-radius: 12px; padding: 16px; text-align: center;">
          <div style="font-size: 16px; line-height: 1.25; font-weight: 700; color: ${c.accent}; margin-bottom: 10px;">${c.title}</div>
          <div style="font-size: 18px; line-height: 1.2; font-weight: 700; color: #fff; word-break: break-word;">${c.names}</div>
          ${c.value ? `<div style="font-size: 13px; color: #ccc; margin-top: 6px;">${c.value}</div>` : ''}
        </div>
      `;
    })
    .join('');

  visibleCards.forEach((c) => renderedStatsTitles.add(c.title));
}

function clearStatsReveal(modalContainer) {
  if (statsRevealTimeout) {
    clearTimeout(statsRevealTimeout);
    statsRevealTimeout = null;
  }
  statsManualActive = false;
  if (modalContainer) modalContainer.innerHTML = '';
}

let lastPlayersSnapshot = null;
let lastRenderedSignature = '';

function subscribeToConnectedPlayers(roomCode) {
  const gSet = currentGameState?.gameSettings || {};
    if (gSet.gameView === 'LEADERBOARD') {
      renderLeaderboardFromSnapshot(snapshot);
      renderGameStats(roomCode, snapshot, Boolean(gSet.showStats));
    }
  const q = collection(db, `sessions/${roomCode}/players`);
  onSnapshot(q, (snapshot) => {
    lastPlayersSnapshot = snapshot;
    renderConnectedPlayers();
    if (currentGameState?.gameSettings?.gameView === 'LEADERBOARD') {
      renderLeaderboardFromSnapshot(snapshot);
    }
  });
  setInterval(() => {
    if (lastPlayersSnapshot) {
      renderConnectedPlayers();
    }
  }, 3000);
}

function renderConnectedPlayers() {
  const container = document.getElementById('connectedPlayersContainer');
  if (!container || !lastPlayersSnapshot) return;

  const now = Date.now();
  const activePlayers = [];
  lastPlayersSnapshot.forEach((docSnap) => {
    const data = docSnap.data();
    const lastSeen = data.lastSeen || 0;
    if ((now - lastSeen) < 8000) {
      activePlayers.push({
        id: docSnap.id,
        userName: data.userName
      });
    }
  });

  activePlayers.sort((a, b) => a.id.localeCompare(b.id));
  const currentSignature = activePlayers.map(p => p.id).join(',');
  if (currentSignature === lastRenderedSignature) {
    return;
  }
  lastRenderedSignature = currentSignature;
  container.innerHTML = '';

  if (activePlayers.length === 0) {
    container.innerHTML = '<span style="color: #888; font-size: 14px;">Очікуємо підключення гравців...</span>';
    return;
  }

  activePlayers.forEach((player) => {
    const chip = document.createElement('div');
    chip.className = 'player-chip';
    chip.innerText = player.userName;
    container.appendChild(chip);
  });
}

let lastAnswersSnapshot = null;

function subscribeToSubmittedPlayers(roomCode) {
  const q = collection(db, `sessions/${roomCode}/answers`);
  onSnapshot(q, (snapshot) => {
    lastAnswersSnapshot = snapshot;
    // Беремо актуальний номер раунду з поточного стану гри або за замовчуванням 1
    const currentRoundNum = Number(currentGameState?.currentRound) || 1;
    updateSubmittedPlayersUI(currentRoundNum);
  });
}

async function updateSubmittedPlayersUI(currentRoundNum) {
  const container = document.getElementById('submittedPlayersContainer');
  if (!container || !lastAnswersSnapshot) return;

  const gSet = currentGameState?.gameSettings || {};
  
  // 🛡️ Якщо глобальний світчер міток вимкнено або активний показ питань — ховаємо мітки миттєво
  if (gSet.showPlayerChips === false || gSet.showQuestion || gSet.gameView === 'LEADERBOARD') {
    container.style.opacity = '1';
    container.innerHTML = '';
    return;
  }

  // Отримуємо список гравців
  const playersSnap = await getDocs(collection(db, `sessions/${sessionInfo.roomCode}/players`));
  const playersMap = {};
  playersSnap.forEach(docSnap => {
    const p = docSnap.data();
    playersMap[docSnap.id] = p.userName || '👤 Гравець';
  });

  const submittedNames = [];
  lastAnswersSnapshot.forEach(docSnap => {
    const ans = docSnap.data();
    if (Number(ans.roundNum) === Number(currentRoundNum)) {
      const name = playersMap[ans.userId] || '👤 Гравець';
      submittedNames.push(name);
    }
  });

  container.style.opacity = '1';
  container.innerHTML = '';

  if (submittedNames.length === 0) return;

  submittedNames.forEach(name => {
    const chip = document.createElement('div');
    chip.className = 'player-submitted-chip';
    const hasEmoji = /^[\p{Extended_Pictographic}\u1F300-\u1F9FF]/u.test(name);
    chip.innerHTML = hasEmoji ? `<span>${name}</span>` : `<span>👤 ${name}</span>`;
    container.appendChild(chip);
  });
}

let lastVotesSnapshot = null;

function subscribeToVotedPlayers(roomCode) {
  const q = collection(db, `sessions/${roomCode}/votes`);
  onSnapshot(q, (snapshot) => {
    lastVotesSnapshot = snapshot;
    const currentRoundNum = Number(currentGameState?.currentRound) || 1;
    updateVotedPlayersUI(currentRoundNum);
  });
}

async function updateVotedPlayersUI(currentRoundNum) {
  const container = document.getElementById('votedPlayersContainer');
  if (!container || !lastVotesSnapshot) return;

  const gSet = currentGameState?.gameSettings || {};
  
  const showOptionsActive = gSet.showQuestion === true;
  const showVotersActive = gSet.showVoters === true;

  // 🛡️ Якщо глобальний світчер міток вимкнено, варіанти не показані або вже увімкнено авторів — ховаємо
  if (gSet.showPlayerChips === false || !showOptionsActive || showVotersActive || gSet.gameView === 'LEADERBOARD') {
    container.style.opacity = '1';
    container.innerHTML = '';
    return;
  }

  // Отримуємо список гравців
  const playersSnap = await getDocs(collection(db, `sessions/${sessionInfo.roomCode}/players`));
  const playersMap = {};
  playersSnap.forEach(docSnap => {
    const p = docSnap.data();
    playersMap[docSnap.id] = p.userName || '👤 Гравець';
  });

  const votedNames = [];
  lastVotesSnapshot.forEach(docSnap => {
    const vote = docSnap.data();
    if (Number(vote.roundNum) === Number(currentRoundNum)) {
      const name = playersMap[vote.userId] || '👤 Гравець';
      votedNames.push(name);
    }
  });

  container.style.opacity = '1';
  container.innerHTML = '';

  if (votedNames.length === 0) return;

  votedNames.forEach(name => {
    const chip = document.createElement('div');
    chip.className = 'player-voted-chip';
    const hasEmoji = /^[\p{Extended_Pictographic}\u1F300-\u1F9FF]/u.test(name);
    chip.innerHTML = hasEmoji ? `<span>${name}</span>` : `<span>👤 ${name}</span>`;
    container.appendChild(chip);
  });
}

function renderRevealModalCard(item, votesSnap, playersMap, currentRoundNum, modalContainer) {
  let cardVoters = [];
  const isCorrect = item.id === 'correct' + currentRoundNum || (item.id && item.id.startsWith('correct'));
  const isWrong = item.id === 'wrong' + currentRoundNum || (item.id && item.id.startsWith('wrong'));

  votesSnap.forEach((vDoc) => {
    const v = vDoc.data();
    if (Number(v.roundNum) === Number(currentRoundNum) && v.votedAnswerId === item.id) {
      cardVoters.push(playersMap[v.userId] || '👤 Гравець');
    }
  });

  const currentAuthorName = item.userName || playersMap[item.userId] || '👤 Гравець';
  let leftBadgeHtml = '';
  if (isCorrect) {
    leftBadgeHtml = `<span class="correct-tag" style="font-size: 16px; padding: 6px 14px; margin: 0;">✅ Правильна відповідь</span>`;
  } else if (isWrong) {
    leftBadgeHtml = `<span style="display: inline-block; background: #c62828; color: #fff; padding: 6px 14px; border-radius: 6px; font-size: 16px; font-weight: 500; margin: 0;">😡 Відповідь-пастка</span>`;
  } else {
    const authorPoints = cardVoters.length;
    let authorIcon = '😎';
    let cleanAuthorName = currentAuthorName;
    const match = currentAuthorName.match(/^([\p{Extended_Pictographic}\u1F300-\u1F9FF])\s*(.*)$/u);
    if (match && match[1] !== '👤') {
      authorIcon = match[1];
      cleanAuthorName = match[2];
    }
    leftBadgeHtml = `
      <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
        <span class="author-tag" style="font-size: 16px; padding: 6px 14px; margin: 0;">${authorIcon} Автор: ${cleanAuthorName}</span>
        ${authorPoints > 0 ? `<b style="color: #03dac6; font-size: 16px;">+${authorPoints} ${authorPoints === 1 ? 'бал' : authorPoints < 5 ? 'бали' : 'балів'}</b>` : ''}
      </div>
    `;
  }

  let rightVotersHtml = '';
  if (cardVoters.length > 0) {
    rightVotersHtml = `<div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end;">`;
    cardVoters.forEach((v) => {
      const pts = isCorrect ? ' <b style="color: #2e7d32;">+2</b>' : (isWrong ? ' <b style="color: #ff5252;">-1</b>' : '');
      const hasEmoji = /^[\p{Extended_Pictographic}\u1F300-\u1F9FF]/u.test(v);
      const displayName = hasEmoji ? v : `👤 ${v}`;
      rightVotersHtml += `<span style="background: #ffffff; color: #3700b3; padding: 8px 14px; border-radius: 8px; font-size: 16px; font-weight: bold; white-space: nowrap; margin: 0;">${displayName}${pts}</span>`;
    });
    rightVotersHtml += `</div>`;
  }

  modalContainer.innerHTML = `
    <div style="position: fixed; top: 0; left: 0; width: 100vw; height: 100vh; background: rgba(0, 0, 0, 0.75); display: flex; align-items: center; justify-content: center; z-index: 9999; cursor: pointer;">
      <div class="question-animate" style="background: #1e1e1e; border: 3px solid #03dac6; padding: 40px; border-radius: 16px; text-align: center; box-shadow: 0 10px 30px rgba(0,0,0,0.8); max-width: 800px; width: 90%;">
        <div style="font-size: 32px; font-weight: bold; margin-bottom: 25px; color: #fff;">"${item.answer}"</div>
        <div style="display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; text-align: left;">
          <div style="flex: 0 0 auto;">${leftBadgeHtml}</div>
          <div style="flex: 1 1 auto; display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap;">${rightVotersHtml}</div>
        </div>
      </div>
    </div>
  `;
}

function bindManualRevealClick() {
  if (boardClickRevealBound) return;
  boardClickRevealBound = true;

  document.addEventListener('click', (e) => {
    const gSet = currentGameState?.gameSettings || currentGameState?.gamesettings || {};
    if (gSet.autoRevealVotes !== false) return;
    if (!gSet.showQuestion || !gSet.showVoters) return;
    if (gSet.phase && gSet.phase !== 'VOTE') return;

    const boardEl = document.getElementById('viewBoardMode');
    const modalEl = document.getElementById('modalCardContainer');
    const clickedBoard = boardEl && boardEl.style.display !== 'none' && boardEl.contains(e.target);
    const clickedModal = modalEl && modalEl.innerHTML.trim() !== '' && modalEl.contains(e.target);
    if (!clickedBoard && !clickedModal) return;

    const ctx = manualRevealContext;
    if (!ctx || !ctx.modalContainer || !Array.isArray(manualRevealItems)) return;

    if (ctx.modalContainer.innerHTML.trim() !== '') {
      ctx.modalContainer.innerHTML = '';
      revealStepIndex = Math.min(revealStepIndex + 1, manualRevealItems.length);
      ctx.renderListOnly();
      return;
    }

    if (revealStepIndex >= manualRevealItems.length) return;

    const currentItem = manualRevealItems[revealStepIndex];
    renderRevealModalCard(
      currentItem,
      ctx.votesSnap,
      ctx.playersMap,
      ctx.currentRoundNum,
      ctx.modalContainer
    );
  });
}

window.onload = function () {
  initBoard();
};