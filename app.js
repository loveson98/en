(() => {
  'use strict';
  const DATA = window.FUJI_DATA;
  if (!DATA) return;
  const $ = (id) => document.getElementById(id);
  const STORAGE_KEY = 'fujiEnglishBeta.v1';
  const categories = ['All categories', ...new Set(DATA.vocabulary.map((v) => v.category))];
  const todayKey = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  };
  const yesterdayKey = () => {
    const d = new Date(); d.setDate(d.getDate()-1);
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  };
  const freshState = () => ({
    statuses: {}, streak: 0, lastActive: '', challengesCompleted: 0,
    theme: 'light', language: 'en', replyMode: 'bilingual'
  });
  let state = freshState();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') state = {...freshState(), ...saved, statuses: saved.statuses || {}};
  } catch (error) { console.warn('Could not read saved progress:', error); }

  let currentView = 'home';
  let flashQueue = [];
  let flashIndex = 0;
  let flashFlipped = false;
  let showMastered = false;
  let challenge = null;
  let selectedImageFile = null;
  let recognition = null;
  let cameraStream = null;
  let cameraCaptured = false;
  let toastTimer = null;

  const save = () => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (error) { toast('Could not save progress. Check your browser storage.'); }
  };
  const escapeHtml = (str='') => String(str).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const shuffle = (arr) => {
    const a = [...arr];
    for (let i=a.length-1;i>0;i--) { const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; }
    return a;
  };
  const toast = (message) => {
    const el = $('toast'); if (!el) return;
    el.textContent = message; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2300);
  };
  const recordActivity = () => {
    const today = todayKey();
    if (state.lastActive !== today) {
      state.streak = state.lastActive === yesterdayKey() ? (Number(state.streak)||0)+1 : 1;
      state.lastActive = today;
    }
    save(); renderStats();
  };
  const getStatus = (id) => state.statuses[id] || 'new';
  const setStatus = (id, status) => { state.statuses[id] = status; save(); renderStats(); };
  const renderStats = () => {
    const learned = DATA.vocabulary.filter(v => getStatus(v.id)==='learned').length;
    const review = DATA.vocabulary.filter(v => getStatus(v.id)==='review' || getStatus(v.id)==='unknown').length;
    const pct = Math.round(learned / DATA.vocabulary.length * 100);
    $('streakCount').textContent = String(state.streak || 0);
    $('statLearned').textContent = learned;
    $('statChallenges').textContent = state.challengesCompleted || 0;
    $('statReview').textContent = review;
    $('progressLabel').textContent = `${pct}% mastered`;
    $('progressCount').textContent = `${learned} / ${DATA.vocabulary.length} words`;
    $('overallProgress').style.width = `${pct}%`;
    $('vocabTotal').textContent = `${DATA.vocabulary.length} words`;
  };

  const viewNames = ['home','challenge','flashcards','vocabulary','dictionary','tutor','voice','shadowing'];
  const showView = (view) => {
    if (!viewNames.includes(view)) return;
    currentView = view;
    viewNames.forEach(name => {
      const section = $(`view-${name}`); if (section) section.classList.toggle('active', name===view);
    });
    document.querySelectorAll('[data-view]').forEach(btn => btn.classList.toggle('active', btn.dataset.view===view));
    window.scrollTo({top:0,behavior:'smooth'});
    if (view==='flashcards' && !flashQueue.length) buildFlashQueue();
    if (view==='challenge') startChallenge();
    if (view==='vocabulary') renderVocabulary();
    if (view==='shadowing') renderShadowing();
    if (view==='home') renderStats();
  };
  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-view]');
    if (trigger) { event.preventDefault(); showView(trigger.dataset.view); }
  });

  const populateCategorySelects = () => {
    const options = categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    $('flashCategory').innerHTML = options;
    $('vocabCategory').innerHTML = options;
  };

  // Daily sentence block builder
  const normalizeSentence = (text) => text.toLowerCase().replace(/[.,!?;:']/g,'').replace(/\s+/g,' ').trim();
  const startChallenge = () => {
    challenge = {questions:shuffle(DATA.challenges).slice(0,10), index:0, score:0, selected:[], blocks:[], checked:false, answered:0};
    $('challengeArea').classList.remove('hidden'); $('challengeResult').classList.add('hidden');
    renderChallengeQuestion();
    recordActivity();
  };
  const renderChallengeQuestion = () => {
    if (!challenge) return;
    const q = challenge.questions[challenge.index];
    challenge.selected=[]; challenge.checked=false;
    const answerWords = q.answer.match(/[^\s]+/g) || [];
    const extras = q.distractors.map((word,i)=>({id:`x${i}`,text:word,used:false}));
    challenge.blocks = shuffle([...answerWords.map((word,i)=>({id:`w${i}`,text:word,used:false})), ...extras]);
    $('challengeCounter').textContent = `Question ${challenge.index+1} of 10`;
    $('challengeBar').style.width = `${(challenge.index+1)*10}%`;
    $('challengeScore').textContent = `${challenge.score} correct`;
    $('jpPrompt').textContent = q.ja;
    $('answerZone').innerHTML=''; $('answerZone').classList.add('empty');
    $('wordBank').innerHTML='';
    $('challengeFeedback').innerHTML='';
    $('challengeHint').textContent = 'Tip: ' + q.hint;
    $('checkAnswer').disabled=false; $('checkAnswer').textContent='Check answer';
    $('wordBank').innerHTML = challenge.blocks.map(block => `<button class="word-chip" type="button" data-block="${block.id}">${escapeHtml(block.text)}</button>`).join('');
  };
  const renderAnswerZone = () => {
    const zone=$('answerZone');
    zone.classList.toggle('empty', challenge.selected.length===0);
    zone.innerHTML=challenge.selected.map(block=>`<button class="word-chip selected" type="button" data-remove-block="${block.id}">${escapeHtml(block.text)} ×</button>`).join('');
  };
  $('wordBank').addEventListener('click',(event)=>{
    const btn=event.target.closest('[data-block]'); if(!btn||!challenge||challenge.checked)return;
    const block=challenge.blocks.find(b=>b.id===btn.dataset.block); if(!block||block.used)return;
    block.used=true; challenge.selected.push(block); btn.disabled=true; renderAnswerZone();
  });
  $('answerZone').addEventListener('click',(event)=>{
    const btn=event.target.closest('[data-remove-block]'); if(!btn||!challenge||challenge.checked)return;
    const index=challenge.selected.findIndex(b=>b.id===btn.dataset.removeBlock); if(index<0)return;
    const [block]=challenge.selected.splice(index,1); block.used=false;
    const bankBtn=$('wordBank').querySelector(`[data-block="${CSS.escape(block.id)}"]`); if(bankBtn)bankBtn.disabled=false;
    renderAnswerZone();
  });
  $('clearAnswer').addEventListener('click',()=>{
    if(!challenge||challenge.checked)return;
    challenge.selected.forEach(b=>b.used=false); challenge.selected=[];
    $('wordBank').querySelectorAll('[data-block]').forEach(b=>b.disabled=false); renderAnswerZone();
  });
  const playTone=(good)=>{
    try{const ctx=new (window.AudioContext||window.webkitAudioContext)();const osc=ctx.createOscillator();const gain=ctx.createGain();osc.connect(gain);gain.connect(ctx.destination);osc.frequency.value=good?660:190;osc.type='sine';gain.gain.setValueAtTime(.045,ctx.currentTime);gain.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.18);osc.start();osc.stop(ctx.currentTime+.18);osc.onended=()=>ctx.close();}catch(_e){}
  };
  $('checkAnswer').addEventListener('click',()=>{
    if(!challenge)return;
    if(challenge.checked){
      if(challenge.index<9){challenge.index++;renderChallengeQuestion();}
      else finishChallenge();
      return;
    }
    const q=challenge.questions[challenge.index];
    const answer=challenge.selected.map(b=>b.text).join(' ');
    const correct=normalizeSentence(answer)===normalizeSentence(q.answer);
    challenge.checked=true;challenge.answered++;
    if(correct)challenge.score++;
    playTone(correct);
    const feedback=$('challengeFeedback');
    feedback.innerHTML=correct
      ? `<div class="feedback good"><strong>✓ That's natural!</strong><br>Good work. You got this sentence right.</div>`
      : `<div class="feedback bad"><strong>Not quite — here's a natural version:</strong><br><strong>${escapeHtml(q.answer)}</strong><br><span class="tiny">${escapeHtml(q.hint)}</span></div>`;
    $('challengeScore').textContent=`${challenge.score} correct`;
    $('challengeHint').textContent=correct?'Nice work. Keep going.':'Read the natural version once, then continue.';
    $('checkAnswer').textContent=challenge.index===9?'See results':'Next sentence →';
  });
  const finishChallenge=()=>{
    if(!challenge)return;
    state.challengesCompleted=(state.challengesCompleted||0)+1;save();recordActivity();
    $('challengeArea').classList.add('hidden');
    const result=$('challengeResult');result.classList.remove('hidden');
    const percent=Math.round(challenge.score/10*100);
    const message=percent>=80?'Excellent rhythm. Your sentence building is getting stronger.':percent>=60?'Good progress. Review the natural versions and try another round.':'Keep practicing. Notice the phrases and word order in each answer.';
    result.innerHTML=`<div class="eyebrow">SESSION COMPLETE</div><h2 style="font-size:31px;margin:8px 0">${challenge.score} / 10</h2><p class="muted">${message}</p><div class="progress-track" style="margin:18px 0"><div class="progress-fill" style="width:${percent}%"></div></div><div style="display:flex;gap:9px;flex-wrap:wrap"><button class="btn btn-primary" id="challengeAgain">Try another round</button><button class="btn btn-outline" id="challengeHome">Back to dashboard</button></div>`;
    $('challengeAgain').addEventListener('click',startChallenge);$('challengeHome').addEventListener('click',()=>showView('home'));
  };
  $('exitChallenge').addEventListener('click',()=>{if(confirm('Leave this challenge? Your current round score will not be saved.'))showView('home');});

  // Flashcards and vocabulary status use the same vocabulary data.
  const buildFlashQueue=()=>{
    const cat=$('flashCategory').value||'All categories';
    const deck=DATA.vocabulary.filter(v=>(cat==='All categories'||v.category===cat)&&(showMastered?getStatus(v.id)==='learned':getStatus(v.id)!=='learned'));
    flashQueue=shuffle(deck.map(v=>v.id));flashIndex=0;flashFlipped=false;renderFlashcard();
  };
  const currentFlash=()=>DATA.vocabulary.find(v=>v.id===flashQueue[flashIndex]);
  const renderFlashcard=()=>{
    const v=currentFlash();
    if(!v){$('flashWord').textContent=showMastered?'No mastered words yet':'This deck is clear!';$('flashPhonetic').textContent='';$('flashCategoryTag').textContent='';$('flashBack').classList.add('hidden');$('flashPosition').textContent='0 / 0';$('flashStatusText').textContent='Choose another category or switch to mastered words.';return;}
    $('flashPosition').textContent=`${flashIndex+1} / ${flashQueue.length}`;
    $('flashWord').textContent=v.word;$('flashPhonetic').textContent=v.phonetic;$('flashCategoryTag').textContent=v.category;
    $('flashMeaning').textContent=v.ja;$('flashDefinition').textContent=v.definition;$('flashExample').textContent=v.example;$('flashExampleJa').textContent=v.exampleJa;
    $('flashSideLabel').textContent=flashFlipped?'MEANING':'ENGLISH WORD';$('flashBack').classList.toggle('hidden',!flashFlipped);$('flipHint').textContent=flashFlipped?'Tap card to return to the word ↻':'Tap card to reveal meaning ↻';
    $('flashStatusText').textContent=`Status: ${getStatus(v.id)} · This progress is shared with the Vocabulary Bank.`;
  };
  const flipFlash=()=>{if(!currentFlash())return;flashFlipped=!flashFlipped;renderFlashcard();};
  $('flashCard').addEventListener('click',(e)=>{if(e.target.closest('button'))return;flipFlash();});
  $('flashCard').addEventListener('keydown',(e)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();flipFlash();}});
  const speak=(text,rate=1)=>{
    if(!('speechSynthesis'in window)){toast('Speech playback is not supported in this browser.');return;}
    window.speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(text);utterance.lang='en-US';utterance.rate=rate;window.speechSynthesis.speak(utterance);
  };
  $('flashAudio').addEventListener('click',(e)=>{e.stopPropagation();const v=currentFlash();if(v)speak(v.word);});
  $('flashCategory').addEventListener('change',buildFlashQueue);
  $('masteredToggle').addEventListener('click',()=>{showMastered=!showMastered;$('masteredToggle').textContent=showMastered?'Show active words':'Show mastered';buildFlashQueue();});
  const moveFlash=(status)=>{
    const v=currentFlash();if(!v)return;
    setStatus(v.id,status);recordActivity();
    if(status==='learned'){
      flashQueue.splice(flashIndex,1);if(flashIndex>=flashQueue.length)flashIndex=Math.max(0,flashQueue.length-1);
    } else {
      flashQueue.splice(flashIndex,1);flashQueue.push(v.id);if(flashIndex>=flashQueue.length)flashIndex=0;
    }
    flashFlipped=false;renderFlashcard();renderVocabulary();
  };
  $('markLearned').addEventListener('click',()=>moveFlash('learned'));
  $('markUnknown').addEventListener('click',()=>moveFlash('unknown'));
  $('markReview').addEventListener('click',()=>moveFlash('review'));
  $('resetFlash').addEventListener('click',()=>{
    const cat=$('flashCategory').value||'All categories';
    if(cat==='All categories'){
      if(!confirm('Reset progress for the entire vocabulary deck? This cannot be undone.'))return;
      state.statuses={};
    } else {
      const onlyCurrent=confirm(`Reset progress for ${cat} only?\n\nChoose OK for this category, or Cancel to reset the entire deck.`);
      if(onlyCurrent)DATA.vocabulary.filter(v=>v.category===cat).forEach(v=>delete state.statuses[v.id]);
      else if(confirm('Reset progress for ALL vocabulary words? This cannot be undone.'))state.statuses={};
      else return;
    }
    save();buildFlashQueue();renderVocabulary();renderStats();toast('Flashcard progress reset.');
  });

  const renderVocabulary=()=>{
    const q=($('vocabSearch').value||'').trim().toLowerCase();
    const cat=$('vocabCategory').value||'All categories';const status=$('vocabStatus').value||'all';
    const rows=DATA.vocabulary.filter(v=>(cat==='All categories'||v.category===cat)&&(status==='all'||getStatus(v.id)===status)&&(v.word.toLowerCase().includes(q)||v.ja.toLowerCase().includes(q)||v.definition.toLowerCase().includes(q)));
    $('vocabList').innerHTML=rows.length?rows.map(v=>`<div class="card word-row"><div class="word-row-main"><strong>${escapeHtml(v.word)} <span class="muted" style="font-weight:400">${escapeHtml(v.phonetic)}</span></strong><small>${escapeHtml(v.ja)} · ${escapeHtml(v.category)}</small></div><span class="tag">${escapeHtml(getStatus(v.id))}</span><div class="word-row-actions"><button class="round-btn" data-speak-word="${escapeHtml(v.id)}" aria-label="Listen to ${escapeHtml(v.word)}">🔊</button><button class="round-btn" data-status-word="${escapeHtml(v.id)}" aria-label="Cycle status for ${escapeHtml(v.word)}">✓</button></div></div>`).join(''):`<div class="card empty-state">No words match those filters.</div>`;
  };
  ['vocabSearch','vocabCategory','vocabStatus'].forEach(id=>$(id).addEventListener(id==='vocabSearch'?'input':'change',renderVocabulary));
  $('vocabList').addEventListener('click',(e)=>{
    const audio=e.target.closest('[data-speak-word]');if(audio){const v=DATA.vocabulary.find(x=>x.id===audio.dataset.speakWord);if(v)speak(v.word);return;}
    const status=e.target.closest('[data-status-word]');if(status){const id=status.dataset.statusWord;const cycle=['new','learned','review','unknown'];const next=cycle[(cycle.indexOf(getStatus(id))+1)%cycle.length];setStatus(id,next);recordActivity();renderVocabulary();}
  });

  // Local dictionary first, then Free Dictionary API for English lookups.
  const showDictionaryLocal=(v)=>{
    $('dictResults').innerHTML=`<div class="card dictionary-result"><span class="tag">YOUR OFFLINE LIBRARY · ${escapeHtml(v.category)}</span><h3 style="margin-top:10px">${escapeHtml(v.word)}</h3><div class="phonetic">${escapeHtml(v.phonetic)}</div><div class="definition"><strong>${escapeHtml(v.ja)}</strong><p>${escapeHtml(v.definition)}</p></div><div class="definition"><strong>Example</strong><p>${escapeHtml(v.example)}</p><p>${escapeHtml(v.exampleJa)}</p></div><button class="btn btn-soft btn-small" data-dict-speak="${escapeHtml(v.word)}">🔊 Listen</button></div>`;
  };
  const doDictionarySearch=async()=>{
    const term=$('dictSearch').value.trim();if(!term){toast('Type a word to search.');return;}
    const local=DATA.vocabulary.find(v=>v.word.toLowerCase()===term.toLowerCase()||v.ja===term)||DATA.vocabulary.find(v=>v.word.toLowerCase().includes(term.toLowerCase())||v.ja.includes(term));
    if(local){showDictionaryLocal(local);return;}
    if(/[\u3040-\u30ff\u3400-\u9fff]/.test(term)){$('dictResults').innerHTML='<div class="card empty-state">No match in the offline Japanese–English starter library. Try an English word or connect to a larger Japanese dictionary in a future version.</div>';return;}
    $('dictResults').innerHTML='<div class="card empty-state">Searching the public dictionary…</div>';
    try{
      const response=await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(term)}`);
      if(!response.ok)throw new Error('No online definition found.');
      const payload=await response.json();const entry=payload[0];
      const phonetics=(entry.phonetics||[]).find(p=>p.text)?.text||'';
      const meanings=(entry.meanings||[]).slice(0,4).map(m=>`<div class="definition"><strong>${escapeHtml(m.partOfSpeech||'Meaning')}</strong>${(m.definitions||[]).slice(0,2).map(d=>`<p>${escapeHtml(d.definition||'')}</p>${d.example?`<p><em>“${escapeHtml(d.example)}”</em></p>`:''}`).join('')}</div>`).join('');
      $('dictResults').innerHTML=`<div class="card dictionary-result"><span class="tag">ONLINE LOOKUP</span><h3 style="margin-top:10px">${escapeHtml(entry.word||term)}</h3><div class="phonetic">${escapeHtml(phonetics)}</div>${meanings}</div>`;
    }catch(error){$('dictResults').innerHTML=`<div class="card empty-state">${navigator.onLine?'No online definition was found for that word.':'You are offline. This word is not in the local starter library.'}</div>`;}
  };
  $('dictSearchBtn').addEventListener('click',doDictionarySearch);$('dictSearch').addEventListener('keydown',e=>{if(e.key==='Enter')doDictionarySearch();});
  $('dictResults').addEventListener('click',e=>{const b=e.target.closest('[data-dict-speak]');if(b)speak(b.dataset.dictSpeak);});

  // Scripted tutor beta. No API request is made and images are not interpreted.
  const tutorReply=(input,mode,imageAttached=false)=>{
    const s=input.toLowerCase();let en='',ja='';
    if(imageAttached){en='I can see that you attached an image, but image understanding is not connected in this beta. Try describing what you see in one English sentence, and I can give you a practice tip.';ja='画像を添付したことは分かりますが、このベータ版では画像の内容を読み取れません。写真に写っているものを英語で一文にしてみてください。表現の練習を手伝います。';}
    else if((s.includes('say')&&s.includes('tell'))||s.includes('difference')){en='“Say” focuses on the words someone speaks: “She said hello.” “Tell” usually needs a person as its object: “She told me the news.” Think: say something, tell someone something.';ja='“say” は話した言葉に注目します（She said hello.）。“tell” は多くの場合、人を目的語にします（She told me the news.）。「say something」「tell someone something」と覚えると便利です。';}
    else if(s.includes('make')&&s.includes('do')){en='Use “do” for tasks and activities: do homework, do the dishes. Use “make” when you create or produce something: make a plan, make dinner, make a mistake.';ja='“do” は作業や活動に使います（do homework）。“make” は何かを作ったり生み出したりするときに使います（make a plan）。よく使う組み合わせで覚えましょう。';}
    else if(s.includes('present perfect')||s.includes('have been')||s.includes('have you ever')){en='The present perfect connects the past to now. Form: have/has + past participle. “I have finished” tells us the result matters now. For a finished time such as yesterday, use the past simple: “I finished yesterday.”';ja='現在完了形は過去と今をつなぎます。形は have/has + 過去分詞です。“I have finished.” は、今その結果が大切だと伝えます。“yesterday” のように終わった時を言う場合は過去形を使います。';}
    else if(s.includes('a/an')||s.includes('article')||s.includes('the')){en='Use “a” before a consonant sound and “an” before a vowel sound when mentioning one non-specific countable thing: “a university,” “an apple.” Use “the” when the listener knows which one you mean.';ja='初めて話す、特定されていない単数の数えられる名詞には a/an を使います。次の音が子音なら a、母音なら an です（a university / an apple）。どれか相手が分かる場合は the を使います。';}
    else if(s.includes('gonna')||s.includes('wanna')||s.includes('should of')){en='These are casual spoken reductions. “Gonna” = going to, “wanna” = want to, and “should’ve” = should have. They are useful to understand in conversation, but use the full forms in formal writing.';ja='会話で使う短縮表現です。“gonna” は going to、“wanna” は want to、“should’ve” は should have です。聞き取れるように練習しましょう。フォーマルな文章では元の形を使います。';}
    else if(s.includes('reliable')||s.includes('figure out')||s.includes('meaning')){const v=DATA.vocabulary.find(x=>s.includes(x.word.toLowerCase()));if(v){en=`“${v.word}” means: ${v.definition} Example: ${v.example}`;ja=`「${v.word}」の意味は「${v.ja}」です。例文：${v.exampleJa}`;}else{en='Tell me the exact word or phrase and I can explain its meaning, usage and a natural example.';ja='知りたい単語や表現をそのまま送ってください。意味、使い方、自然な例文を説明します。';}}
    else if(s.includes('correct')||s.includes('natural')||s.includes('check')){en='A useful way to improve a sentence is to check three things: the verb tense, the subject–verb connection, and the word combinations. Send me one complete sentence and I can demonstrate a correction pattern.';ja='英文を確認するときは、①時制、②主語と動詞の関係、③単語の自然な組み合わせ、の3つを見るとよいです。英文を一つ送ってくれれば、直し方の例を示します。';}
    else if(s.includes('translate')||s.includes('訳')){en='I can help with a short phrase in this demo. Please include the exact English sentence and tell me whether you want a natural translation or a grammar explanation.';ja='このデモでは短い表現の練習ができます。英語の文をそのまま送って、「自然な日本語訳」か「文法の説明」かを教えてください。';}
    else{en='Good question. This beta tutor has a small set of scripted teaching patterns, so it may not understand every topic yet. Try asking about “say vs tell,” “make vs do,” the present perfect, articles (a/an/the), or casual reductions like “gonna.”';ja='いい質問ですね。このベータ版には限られた説明パターンが入っています。まだ全ての質問には答えられません。「say と tell」「make と do」「現在完了形」「冠詞 a/an/the」「gonna などの短縮表現」を試してみてください。';}
    if(mode==='english')return en;if(mode==='japanese')return ja;return `${en}\n\n日本語：${ja}`;
  };
  const addBubble=(text,who)=>{const node=document.createElement('div');node.className=`bubble ${who}`;node.textContent=text;$('chatMessages').appendChild(node);$('chatMessages').scrollTop=$('chatMessages').scrollHeight;};
  const sendChat=()=>{
    const input=$('chatInput').value.trim();if(!input&&!selectedImageFile)return;
    if(input)addBubble(input,'user');else addBubble('Please explain this image.','user');
    const reply=tutorReply(input,state.replyMode,!!selectedImageFile);addBubble(reply,'bot');
    $('chatInput').value='';removeSelectedImage();recordActivity();
  };
  $('sendChat').addEventListener('click',sendChat);$('chatInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendChat();}});
  $('replyModes').addEventListener('click',e=>{const b=e.target.closest('[data-mode]');if(!b)return;state.replyMode=b.dataset.mode;save();document.querySelectorAll('.mode-btn').forEach(x=>x.classList.toggle('active',x===b));});
  const removeSelectedImage=()=>{selectedImageFile=null;$('chatImageInput').value='';$('chatImagePreview').style.display='none';$('chatImageThumb').removeAttribute('src');};
  $('chatImageInput').addEventListener('change',()=>{const file=$('chatImageInput').files[0];if(!file)return;selectedImageFile=file;const reader=new FileReader();reader.onload=()=>{$('chatImageThumb').src=reader.result;$('chatImageName').textContent=`${file.name} · preview only`;};reader.readAsDataURL(file);$('chatImagePreview').style.display='flex';});
  $('removeChatImage').addEventListener('click',removeSelectedImage);

  // Voice recognition and camera capture are browser-native demonstrations.
  const setVoiceState=(title,sub,orbClass='')=>{$('voiceState').textContent=title;$('voiceSubstate').textContent=sub;$('voiceOrb').className=`voice-orb ${orbClass}`;};
  const correctSpokenPhrase=(text)=>{
    const s=text.trim();if(!s)return 'I did not catch a complete sentence. Try speaking once more.';
    const patterns=[[/\bi am agree\b/i,'I agree.'],[/\bi have (\d+) years old\b/i,'I am $1 years old.'],[/\bdiscuss about\b/i,'discuss'],[/\bmore better\b/i,'better'],[/\bI very like\b/i,'I really like']];
    for(const [pattern,replacement] of patterns){if(pattern.test(s)){const fixed=s.replace(pattern,replacement);return `A more natural version: “${fixed}”\n\nPractice note: ${pattern.source.includes('discuss')?'“Discuss” already includes the idea of “about.”':'This is a common phrasing pattern to remember.'}`;}}
    return `That sentence is understandable. Try saying it once more with clear word stress.\n\nYour sentence: “${s}”`;
  };
  const handleVoiceText=(text)=>{
    $('voiceTranscript').textContent=text;const feedback=correctSpokenPhrase(text);$('voiceReply').textContent=feedback;setVoiceState('Nice practice','This feedback uses a few local example patterns.');speak(feedback.split('\n')[0]);recordActivity();
  };
  $('voiceStart').addEventListener('click',()=>{
    const SpeechRecognition=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!SpeechRecognition){setVoiceState('Speech input unavailable','This browser does not expose SpeechRecognition. Try typing in AI Tutor or use a supported browser.');toast('Speech recognition is not supported here.');return;}
    try{
      if(recognition)recognition.abort();recognition=new SpeechRecognition();recognition.lang='en-US';recognition.interimResults=true;recognition.continuous=false;
      $('voiceStart').disabled=true;$('voiceStop').disabled=false;setVoiceState('Listening…','Speak naturally. The browser will show your words.','listening');
      let finalText='';recognition.onresult=(event)=>{let interim='';for(let i=event.resultIndex;i<event.results.length;i++){const part=event.results[i][0].transcript;if(event.results[i].isFinal)finalText+=part;else interim+=part;}$('voiceTranscript').textContent=finalText||interim;};
      recognition.onerror=(event)=>{setVoiceState('Could not hear that',`Speech input error: ${event.error}. Check microphone permission and try again.`);};
      recognition.onend=()=>{$('voiceStart').disabled=false;$('voiceStop').disabled=true;if(finalText.trim())handleVoiceText(finalText.trim());else if($('voiceState').textContent==='Listening…')setVoiceState('Ready when you are','No clear speech was detected. Try again.');};
      recognition.start();
    }catch(error){$('voiceStart').disabled=false;$('voiceStop').disabled=true;setVoiceState('Could not start','Check your browser microphone permissions.');}
  });
  $('voiceStop').addEventListener('click',()=>{if(recognition)recognition.stop();});
  const stopCamera=()=>{if(cameraStream){cameraStream.getTracks().forEach(t=>t.stop());cameraStream=null;}$('cameraVideo').srcObject=null;$('cameraBox').style.display='none';$('voiceCamera').textContent='◎ Camera practice';};
  $('voiceCamera').addEventListener('click',async()=>{
    if(cameraStream){stopCamera();return;}
    if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){toast('Camera access is not available in this browser.');return;}
    try{cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});$('cameraVideo').srcObject=cameraStream;$('cameraBox').style.display='block';$('voiceCamera').textContent='Close camera';$('cameraStatus').textContent='Camera is local to this device. Capture does not upload the frame.';}
    catch(error){toast('Camera permission was denied or the camera is unavailable.');}
  });
  $('closeCamera').addEventListener('click',stopCamera);
  $('captureFrame').addEventListener('click',()=>{
    const video=$('cameraVideo');if(!video.videoWidth){toast('Camera is not ready yet.');return;}
    const canvas=$('cameraCanvas');canvas.width=video.videoWidth;canvas.height=video.videoHeight;canvas.getContext('2d').drawImage(video,0,0);
    cameraCaptured=true;$('cameraStatus').textContent='Frame captured on this device. Beta vision is not connected yet; describe what you see in English.';
    $('voiceTranscript').textContent='[A camera frame was captured locally.]';$('voiceReply').textContent='Try describing the object: “It looks like a…”, “It is used for…”, or “I think this is…”.';toast('Frame captured locally — not uploaded.');
  });

  const renderShadowing=()=>{
    $('shadowList').innerHTML=DATA.shadowing.map(item=>`<article class="card shadow-item"><div class="feature-icon">♫</div><div class="shadow-phrase"><strong>${escapeHtml(item.title)}</strong><p><strong>Careful:</strong> ${escapeHtml(item.formal)}</p><p><strong>Casual:</strong> ${escapeHtml(item.casual)}</p><p>${escapeHtml(item.ja)}</p><p class="tiny muted">${escapeHtml(item.tip)}</p></div><div class="shadow-play"><button class="round-btn" data-shadow="${escapeHtml(item.id)}" data-rate="0.75" aria-label="Play slowly">🐢</button><button class="round-btn" data-shadow="${escapeHtml(item.id)}" data-rate="1" aria-label="Play normally">▶</button></div></article>`).join('');
  };
  $('shadowList').addEventListener('click',e=>{const b=e.target.closest('[data-shadow]');if(!b)return;const item=DATA.shadowing.find(x=>x.id===b.dataset.shadow);if(item)speak(item.casual,Number(b.dataset.rate));recordActivity();});

  // Settings, appearance, language and local data backup.
  const applyTheme=()=>{document.documentElement.dataset.theme=state.theme==='dark'?'dark':'light';$('themeBtn').textContent=state.theme==='dark'?'☀':'☾';$('themeToggle').classList.toggle('on',state.theme==='dark');const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content=state.theme==='dark'?'#171d1a':'#f6f5f0';};
  const applyLanguage=()=>{
    document.documentElement.lang=state.language==='ja'?'ja':'en';
    const labels={en:{home:'Home',challenge:'Daily challenge',flashcards:'Flashcards',vocabulary:'Vocabulary bank',dictionary:'Dictionary',tutor:'AI tutor',voice:'Voice & camera',shadowing:'Shadowing'},ja:{home:'ホーム',challenge:'毎日のチャレンジ',flashcards:'単語カード',vocabulary:'単語帳',dictionary:'辞書',tutor:'AIチューター',voice:'音声・カメラ',shadowing:'シャドーイング'}};
    document.querySelectorAll('.nav-btn[data-view]').forEach(btn=>{const node=Array.from(btn.childNodes).find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());if(node)node.textContent=labels[state.language][btn.dataset.view]||node.textContent;});
    const mobileLabels={en:{home:'Home',flashcards:'Cards',vocabulary:'Words',tutor:'Tutor',voice:'Speak'},ja:{home:'ホーム',flashcards:'カード',vocabulary:'単語',tutor:'先生',voice:'会話'}};
    document.querySelectorAll('.mobile-nav button[data-view]').forEach(btn=>{const node=Array.from(btn.childNodes).find(n=>n.nodeType===Node.TEXT_NODE&&n.textContent.trim());if(node)node.textContent=mobileLabels[state.language][btn.dataset.view]||node.textContent;});
    $('languageSelect').value=state.language;
  };
  const openSettings=()=>{$('settingsModal').classList.add('open');};const closeSettings=()=>{$('settingsModal').classList.remove('open');};
  $('settingsBtn').addEventListener('click',openSettings);$('closeSettings').addEventListener('click',closeSettings);$('settingsModal').addEventListener('click',e=>{if(e.target===$('settingsModal'))closeSettings();});
  $('themeBtn').addEventListener('click',()=>{state.theme=state.theme==='dark'?'light':'dark';save();applyTheme();});
  $('themeToggle').addEventListener('click',()=>{state.theme=state.theme==='dark'?'light':'dark';save();applyTheme();});
  $('languageSelect').addEventListener('change',e=>{state.language=e.target.value;save();applyLanguage();toast(state.language==='ja'?'表示言語を日本語に変更しました':'Interface language changed to English');});
  $('exportData').addEventListener('click',()=>{
    const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),progress:state},null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='fuji-english-progress.json';a.click();URL.revokeObjectURL(url);toast('Learning data exported.');
  });
  $('resetAllData').addEventListener('click',()=>{if(!confirm('Reset all learning progress, streaks and settings on this device?'))return;state=freshState();save();applyTheme();applyLanguage();buildFlashQueue();renderVocabulary();renderStats();closeSettings();toast('All learning progress has been reset.');});

  // Initial UI and service worker registration.
  populateCategorySelects();applyTheme();applyLanguage();renderStats();renderVocabulary();renderShadowing();buildFlashQueue();
  const d=new Date();$('todayLabel').textContent=d.toLocaleDateString(state.language==='ja'?'ja-JP':'en-US',{weekday:'long',month:'long',day:'numeric'}).toUpperCase();
  if('serviceWorker'in navigator && location.protocol!=='file:'){
    window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(err=>console.warn('Service worker registration failed:',err)));
  }
})();
