const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  openDialog: (opts) => ipcRenderer.invoke('dialog:open', opts),
  saveDialog: (opts) => ipcRenderer.invoke('dialog:save', opts),
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  writeFile: (p, data) => ipcRenderer.invoke('file:write', p, data),
  fontFile: (family, bold, italic) => ipcRenderer.invoke('fonts:file', family, bold, italic),
  fileExists: (p) => ipcRenderer.invoke('file:exists', p),
  paste: () => ipcRenderer.invoke('edit:paste'),
  renameFile: (from, to) => ipcRenderer.invoke('file:rename', from, to),
  // A pipeline's teleprompter is open (true) or closed (false): the camera is allowed only in between.
  teleprompterCamera: (on) => ipcRenderer.invoke('media:camera', !!on),
  showInFolder: (p) => ipcRenderer.invoke('shell:show-in-folder', p),
  getRecent: () => ipcRenderer.invoke('recent:get'),
  addRecent: (p) => ipcRenderer.invoke('recent:add', p),
  removeRecent: (p) => ipcRenderer.invoke('recent:remove', p),
  clearRecent: () => ipcRenderer.invoke('recent:clear'),
  setZoom: (f) => webFrame.setZoomFactor(f),
  setTitleOverlay: (color, symbolColor) => ipcRenderer.send('app:set-title-overlay', color, symbolColor),
  // Approximate Claude usage on this PC (electron/usageTally.cjs, Kea 0.101).
  usage: {
    summary: (days) => ipcRenderer.invoke('usage:summary', days),
    add: (a) => ipcRenderer.invoke('usage:add', a),
    forget: () => ipcRenderer.invoke('usage:forget')
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
    onChange: (cb) => {
      const fn = (_e, all) => cb(all);
      ipcRenderer.on('settings:changed', fn);
      return () => ipcRenderer.removeListener('settings:changed', fn);
    }
  },
  history: {
    list: (p) => ipcRenderer.invoke('history:list', p),
    read: (p, id) => ipcRenderer.invoke('history:read', p, id),
    snapshot: (p, label) => ipcRenderer.invoke('history:snapshot', p, label),
    label: (p, id, label) => ipcRenderer.invoke('history:label', p, id, label),
    remove: (p, id) => ipcRenderer.invoke('history:delete', p, id),
    usage: () => ipcRenderer.invoke('history:usage'),
    clear: () => ipcRenderer.invoke('history:clear'),
    openFolder: () => ipcRenderer.invoke('history:open-folder')
  },
  present: {
    screens: () => ipcRenderer.invoke('present:screens'),
    open: (html, start) => ipcRenderer.invoke('present:open', html, start),
    goto: (i, type, dur, dir) => ipcRenderer.invoke('present:goto', i, type, dur, dir),
    close: () => ipcRenderer.invoke('present:close'),
    onClosed: (cb) => {
      const fn = () => cb();
      ipcRenderer.on('present:closed', fn);
      return () => ipcRenderer.removeListener('present:closed', fn);
    }
  },
  account: {
    get: () => ipcRenderer.invoke('account:get'),
    avatar: (clear) => ipcRenderer.invoke('account:avatar', !!clear),
    crop: (c) => ipcRenderer.invoke('account:crop', c)
  },
  hub: {
    local: () => ipcRenderer.invoke('hub:local'),
    status: () => ipcRenderer.invoke('hub:status'),
    terms: () => ipcRenderer.invoke('hub:terms'),
    support: () => ipcRenderer.invoke('hub:support'),
    feedback: (a) => ipcRenderer.invoke('hub:feedback', a),
    aiReport: (a) => ipcRenderer.invoke('hub:aiReport', a),
    openSupport: () => ipcRenderer.invoke('hub:openSupport'),
    changes: () => ipcRenderer.invoke('hub:changes'),
    openTerms: (since) => ipcRenderer.invoke('hub:openTerms', { since }),
    openHere: (a) => ipcRenderer.invoke('hub:openHere', a),
    oauthSignIn: (a) => ipcRenderer.invoke('hub:oauthSignIn', a),
    link: (a) => ipcRenderer.invoke('hub:link', a),
    continueSignIn: (a) => ipcRenderer.invoke('hub:continueSignIn', a),
    cancelSignIn: () => ipcRenderer.invoke('hub:cancelSignIn'),
    accept: (a) => ipcRenderer.invoke('hub:accept', a),
    setName: (name) => ipcRenderer.invoke('hub:setName', { name }),
    sessions: () => ipcRenderer.invoke('hub:sessions'),
    signOutOthers: (a) => ipcRenderer.invoke('hub:signOutOthers', a),
    twoStepOff: (a) => ipcRenderer.invoke('hub:twoStepOff', a),
    pairInfo: () => ipcRenderer.invoke('hub:pairInfo'),
    pairCheck: (code) => ipcRenderer.invoke('hub:pairCheck', { code }),
    pairApprove: (code) => ipcRenderer.invoke('hub:pairApprove', { code }),
    pairDeny: (code) => ipcRenderer.invoke('hub:pairDeny', { code }),
    pairOfferInfo: () => ipcRenderer.invoke('hub:pairOfferInfo'),
    pairOffer: () => ipcRenderer.invoke('hub:pairOffer'),
    pairOfferWait: (id, wait) => ipcRenderer.invoke('hub:pairOfferWait', { id, wait }),
    pairOfferDecide: (id, yes) => ipcRenderer.invoke('hub:pairOfferDecide', { id, yes }),
    pairOfferCancel: (id) => ipcRenderer.invoke('hub:pairOfferCancel', { id }),
    signOutDevice: (id) => ipcRenderer.invoke('hub:signOutDevice', { id }),
    pendingPair: () => ipcRenderer.invoke('hub:pendingPair'),
    onPairLink: (cb) => {
      const h = (_e, link) => cb(link);
      ipcRenderer.on('hub:pairLink', h);
      return () => ipcRenderer.removeListener('hub:pairLink', h);
    },
    exportData: () => ipcRenderer.invoke('hub:exportData'),
    deleteAccount: (a) => ipcRenderer.invoke('hub:deleteAccount', a),
    logout: () => ipcRenderer.invoke('hub:logout'),
    syncNow: () => ipcRenderer.invoke('hub:syncNow'),
    requestScan: () => ipcRenderer.invoke('hub:requestScan'),
    questionChapters: () => ipcRenderer.invoke('hub:questionChapters'),
    requestQuestions: (a) => ipcRenderer.invoke('hub:requestQuestions', a),
    sectionRequests: () => ipcRenderer.invoke('hub:sectionRequests'),
    sectionDecide: (a) => ipcRenderer.invoke('hub:sectionDecide', a),
    sectionCode: (a) => ipcRenderer.invoke('hub:sectionCode', a),
    birthYear: (birthYear) => ipcRenderer.invoke('hub:birthYear', { birthYear }),
    consent: () => ipcRenderer.invoke('hub:consent'),
    consentRequest: (parentEmail) => ipcRenderer.invoke('hub:consentRequest', { parentEmail }),
    consentGoogle: () => ipcRenderer.invoke('hub:consentGoogle'),
    scanJobs: () => ipcRenderer.invoke('hub:scanJobs'),
    setUrl: (url, confirm) => ipcRenderer.invoke('hub:setUrl', { url, confirm: confirm === true }),
    movedSeen: () => ipcRenderer.invoke('hub:movedSeen'),
    notifications: () => ipcRenderer.invoke('hub:notifications'),
    notificationsRead: (a) => ipcRenderer.invoke('hub:notificationsRead', a),
    notificationsDelete: (a) => ipcRenderer.invoke('hub:notificationsDelete', a),
    onNotifications: (cb) => {
      const h = (_e, n) => cb(n);
      ipcRenderer.on('hub:notifications', h);
      return () => ipcRenderer.removeListener('hub:notifications', h);
    },
    onChanged: (cb) => {
      const h = () => cb();
      ipcRenderer.on('hub:changed', h);
      return () => ipcRenderer.removeListener('hub:changed', h);
    },
    onOpenAccount: (cb) => {
      const h = () => cb();
      ipcRenderer.on('hub:openAccount', h);
      return () => ipcRenderer.removeListener('hub:openAccount', h);
    },
    // The name, phone and who sees it (saved later when the server can't be reached), and the first-sign-in card done.
    saveProfile: (a) => ipcRenderer.invoke('hub:saveProfile', a),
    profileAsked: () => ipcRenderer.invoke('hub:profileAsked')
  },
  // Kea Hub classes (electron/hubClasses.cjs): each call takes one object and resolves to { ok, value } or { ok: false, error }.
  hubClasses: {
    call: (name, arg) => {
      if (!/^[a-zA-Z]+$/.test(String(name))) throw new Error('bad call');
      return ipcRenderer.invoke(`hubc:${name}`, arg || {});
    },
    onChanged: (cb) => {
      const h = () => cb();
      ipcRenderer.on('hubc:changed', h);
      return () => ipcRenderer.removeListener('hubc:changed', h);
    },
    onOpen: (cb) => {
      const h = (_e, classId) => cb(classId);
      ipcRenderer.on('hubc:open', h);
      return () => ipcRenderer.removeListener('hubc:open', h);
    }
  },
  scholar: {
    status: () => ipcRenderer.invoke('scholar:status'),
    courses: () => ipcRenderer.invoke('scholar:courses'),
    courseImages: () => ipcRenderer.invoke('scholar:courseImages'),
    items: (q) => ipcRenderer.invoke('scholar:items', q),
    course: (id) => ipcRenderer.invoke('scholar:course', id),
    setDone: (id, done) => ipcRenderer.invoke('scholar:setDone', id, done),
    sites: () => ipcRenderer.invoke('scholar:sites'),
    addSite: (name) => ipcRenderer.invoke('scholar:addSite', name),
    renameSite: (id, name) => ipcRenderer.invoke('scholar:renameSite', id, name),
    importExisting: (folder, site) => ipcRenderer.invoke('scholar:importExisting', folder, site),
    // Make your own class (electron/scholar/ownClass.cjs).
    ownClass: {
      ready: () => ipcRenderer.invoke('scholar:ownClassReady'),
      list: () => ipcRenderer.invoke('scholar:ownClassList'),
      start: (req) => ipcRenderer.invoke('scholar:ownClassStart', req),
      continue: (id) => ipcRenderer.invoke('scholar:ownClassContinue', id),
      remove: (id) => ipcRenderer.invoke('scholar:ownClassRemove', id),
      approve: (id) => ipcRenderer.invoke('scholar:ownClassApprove', id),
      redo: (id, note) => ipcRenderer.invoke('scholar:ownClassRedo', id, note)
    },
    // A made class on the same engine as a real class (electron/scholar/madeStudy.cjs, Kea 0.174).
    made: {
      map: (courseId) => ipcRenderer.invoke('scholar:madeMap', courseId),
      learn: (courseId, label, sub) => ipcRenderer.invoke('scholar:madeLearn', courseId, label, sub || null),
      skipAhead: (courseId, sub) => ipcRenderer.invoke('scholar:madeSkipAhead', courseId, sub),
      probe: (id, courseId, label, sub) => ipcRenderer.invoke('scholar:madeProbe', id, courseId, label, sub),
      probeDone: (courseId, label, sub, r) => ipcRenderer.invoke('scholar:madeProbeDone', courseId, label, sub, r),
      lessonDone: (courseId, conceptId) => ipcRenderer.invoke('scholar:madeLessonDone', courseId, conceptId),
      practice: (id, courseId, label, sub) => ipcRenderer.invoke('scholar:madePractice', id, courseId, label, sub),
      explain: (courseId, label, sub, r) => ipcRenderer.invoke('scholar:madeExplain', courseId, label, sub, r),
      test: (id, courseId, label) => ipcRenderer.invoke('scholar:madeTest', id, courseId, label),
      testDone: (courseId, label, r) => ipcRenderer.invoke('scholar:madeTestDone', courseId, label, r),
      onStage: (cb) => {
        const fn = (_e, m) => cb(m);
        ipcRenderer.on('scholar:made-event', fn);
        return () => ipcRenderer.removeListener('scholar:made-event', fn);
      }
    },
    // Studying a made class by mastery (electron/scholar/mastery.cjs).
    mastery: {
      map: (courseId) => ipcRenderer.invoke('scholar:masteryMap', courseId),
      learn: (courseId, label, sub, review) => ipcRenderer.invoke('scholar:masteryLearn', courseId, label, sub || null, !!review),
      more: (courseId, ids) => ipcRenderer.invoke('scholar:masteryMore', courseId, ids),
      answer: (courseId, item, k, outcome) => ipcRenderer.invoke('scholar:masteryAnswer', courseId, item, k, outcome),
      test: (courseId, label) => ipcRenderer.invoke('scholar:masteryTest', courseId, label),
      testDone: (courseId, label, results) => ipcRenderer.invoke('scholar:masteryTestDone', courseId, label, results),
      review: (courseId, id) => ipcRenderer.invoke('scholar:masteryReview', courseId, id),
      reviewDone: (courseId, id, results) => ipcRenderer.invoke('scholar:masteryReviewDone', courseId, id, results),
      write: (courseId) => ipcRenderer.invoke('scholar:masteryWrite', courseId),
      ask: (courseId, labels) => ipcRenderer.invoke('scholar:masteryAsk', courseId, labels)
    },
    school: (site) => ipcRenderer.invoke('scholar:school', site),
    setSchoolHome: (home, platform, site) => ipcRenderer.invoke('scholar:setSchoolHome', home, platform, site),
    signIn: (remember, site) => ipcRenderer.invoke('scholar:signIn', remember, site),
    forgetLogin: (site) => ipcRenderer.invoke('scholar:forgetLogin', site),
    forgetAddresses: () => ipcRenderer.invoke('scholar:forgetAddresses'),
    siteStatus: (site) => ipcRenderer.invoke('scholar:siteStatus', site),
    check: (site) => ipcRenderer.invoke('scholar:check', site),
    installUv: () => ipcRenderer.invoke('scholar:installUv'),
    installClaude: () => ipcRenderer.invoke('scholar:installClaude'),
    signInClaude: () => ipcRenderer.invoke('scholar:signInClaude'),
    setupEngine: (site) => ipcRenderer.invoke('scholar:setupEngine', site),
    run: (task, arg, site) => ipcRenderer.invoke('scholar:run', task, arg, site),
    devices: () => ipcRenderer.invoke('scholar:devices'),
    devicesFind: () => ipcRenderer.invoke('scholar:devicesFind'),
    devicesJoin: (choice) => ipcRenderer.invoke('scholar:devicesJoin', choice),
    withdrawn: () => ipcRenderer.invoke('scholar:withdrawn'),
    setWithdrawn: (courseId, on, code) => ipcRenderer.invoke('scholar:setWithdrawn', courseId, on, code),
    deleteClass: (courseId) => ipcRenderer.invoke('scholar:deleteClass', courseId),
    setArchived: (courseId, on) => ipcRenderer.invoke('scholar:setArchived', courseId, on),
    withdrawDismiss: (courseId) => ipcRenderer.invoke('scholar:withdrawDismiss', courseId),
    makePrimary: (id) => ipcRenderer.invoke('scholar:makePrimary', id),
    setDrive: (choice) => ipcRenderer.invoke('scholar:setDrive', choice),
    stop: () => ipcRenderer.invoke('scholar:stop'),
    runStatus: () => ipcRenderer.invoke('scholar:runStatus'),
    activity: () => ipcRenderer.invoke('scholar:activity'),
    news: () => ipcRenderer.invoke('scholar:news'),
    pending: () => ipcRenderer.invoke('scholar:pending'),
    inbox: () => ipcRenderer.invoke('scholar:inbox'),
    markInboxRead: (ids) => ipcRenderer.invoke('scholar:markInboxRead', ids),
    deleteInbox: (ids) => ipcRenderer.invoke('scholar:deleteInbox', ids),
    checkInbox: () => ipcRenderer.invoke('scholar:checkInbox'),
    grades: (courseId, code) => ipcRenderer.invoke('scholar:grades', courseId, code),
    handInTargets: (opts) => ipcRenderer.invoke('scholar:handInTargets', opts),
    syncNow: () => ipcRenderer.invoke('scholar:syncNow'),
    handIn: (ou, folderId, file) => ipcRenderer.invoke('scholar:handIn', ou, folderId, file),
    openLink: (url) => ipcRenderer.invoke('scholar:openLink', url),
    itemHistory: (id) => ipcRenderer.invoke('scholar:itemHistory', id),
    curriculum: (code, fresh) => ipcRenderer.invoke('scholar:curriculum', code, !!fresh),
    changes: (opts) => ipcRenderer.invoke('scholar:changes', opts),
    mailList: () => ipcRenderer.invoke('scholar:mailList'),
    mailSync: () => ipcRenderer.invoke('scholar:mailSync'),
    onOpenMail: (cb) => {
      const h = (_e, id, reply) => cb(id, !!reply);
      ipcRenderer.on('scholar:openMail', h);
      return () => ipcRenderer.removeListener('scholar:openMail', h);
    },
    mailRead: (id, refresh) => ipcRenderer.invoke('scholar:mailRead', id, !!refresh),
    mailDraft: (key, draft) => ipcRenderer.invoke('scholar:mailDraft', key, draft),
    mailSend: (msg) => ipcRenderer.invoke('scholar:mailSend', msg),
    resume: (task) => ipcRenderer.invoke('scholar:resume', task),
    studyList: () => ipcRenderer.invoke('scholar:studyList'),
    studyGet: (id) => ipcRenderer.invoke('scholar:studyGet', id),
    studyMake: (req) => ipcRenderer.invoke('scholar:studyMake', req),
    studySaved: (req) => ipcRenderer.invoke('scholar:studySaved', req),
    studyPool: (req) => ipcRenderer.invoke('scholar:studyPool', req),
    testPool: (req) => ipcRenderer.invoke('scholar:testPool', req),
    studyImage: (rel) => ipcRenderer.invoke('scholar:studyImage', rel),
    studyStepsFor: (k) => ipcRenderer.invoke('scholar:studyStepsFor', k),
    teach: (id, req) => ipcRenderer.invoke('scholar:teach', id, req),
    teachStop: (id) => ipcRenderer.invoke('scholar:teachStop', id),
    markShort: (id, req) => ipcRenderer.invoke('scholar:markShort', id, req),
    teachRoute: () => ipcRenderer.invoke('scholar:teachRoute'),
    conceptMap: (code, chapter, build) => ipcRenderer.invoke('scholar:conceptMap', code, chapter, !!build),
    conceptMaps: (code) => ipcRenderer.invoke('scholar:conceptMaps', code),
    lessonOpen: (id, target) => ipcRenderer.invoke('scholar:lessonOpen', id, target),
    noteGet: (target) => ipcRenderer.invoke('scholar:noteGet', target),
    noteSave: (target, note) => ipcRenderer.invoke('scholar:noteSave', target, note),
    noteReviewList: (code, chapters) => ipcRenderer.invoke('scholar:noteReviewList', code, chapters),
    noteReview: (target, r) => ipcRenderer.invoke('scholar:noteReview', target, r),
    lessonSaved: (code, chapter) => ipcRenderer.invoke('scholar:lessonSaved', code, chapter),
    chunkAt: (id, target, n) => ipcRenderer.invoke('scholar:chunkAt', id, target, n),
    chunkAsk: (id, target, n, question, current) => ipcRenderer.invoke('scholar:chunkAsk', id, target, n, question, current),
    chunkPlace: (target, n, st) => ipcRenderer.invoke('scholar:chunkPlace', target, n, st),
    chunkStartOver: (target) => ipcRenderer.invoke('scholar:chunkStartOver', target),
    onLesson: (cb) => {
      const h = (_e, m) => cb(m);
      ipcRenderer.on('scholar:lesson-event', h);
      return () => ipcRenderer.removeListener('scholar:lesson-event', h);
    },
    questionsMode: (courseId) => ipcRenderer.invoke('scholar:questionsMode', courseId),
    questionsOpen: (id, req) => ipcRenderer.invoke('scholar:questionsOpen', id, req),
    questionsNext: (req) => ipcRenderer.invoke('scholar:questionsNext', req),
    questionSpare: (req) => ipcRenderer.invoke('scholar:questionSpare', req),
    questionCountRight: (req) => ipcRenderer.invoke('scholar:questionCountRight', req),
    conceptStates: (req) => ipcRenderer.invoke('scholar:conceptStates', req),
    onQuestions: (cb) => {
      const h = (_e, m) => cb(m);
      ipcRenderer.on('scholar:questions-event', h);
      return () => ipcRenderer.removeListener('scholar:questions-event', h);
    },
    makeRoute: () => ipcRenderer.invoke('scholar:makeRoute'),
    lessons: (k) => ipcRenderer.invoke('scholar:lessons', k),
    lessonTry: (k, id, t) => ipcRenderer.invoke('scholar:lessonTry', k, id, t),
    guides: () => ipcRenderer.invoke('scholar:guides'),
    assignments: () => ipcRenderer.invoke('scholar:assignments'),
    classSearch: (q, course) => ipcRenderer.invoke('scholar:classSearch', q, course),
    classRead: (ref) => ipcRenderer.invoke('scholar:classRead', ref),
    lookup: (req) => ipcRenderer.invoke('scholar:lookup', req),
    lookupWait: (id, ms) => ipcRenderer.invoke('scholar:lookupWait', id, ms),
    assignmentBrief: (id) => ipcRenderer.invoke('scholar:assignmentBrief', id),
    guideRescan: (id, code) => ipcRenderer.invoke('scholar:guideRescan', id, code),
    onTeach: (cb) => {
      const h = (_e, m) => cb(m);
      ipcRenderer.on('scholar:teach-event', h);
      return () => ipcRenderer.removeListener('scholar:teach-event', h);
    },
    studyBanks: () => ipcRenderer.invoke('scholar:studyBanks'),
    studyDelete: (id) => ipcRenderer.invoke('scholar:studyDelete', id),
    notebookList: () => ipcRenderer.invoke('scholar:notebookList'),
    notebookRead: (name) => ipcRenderer.invoke('scholar:notebookRead', name),
    notebookWrite: (name, text, base) => ipcRenderer.invoke('scholar:notebookWrite', name, text, base),
    notebookCreate: (name) => ipcRenderer.invoke('scholar:notebookCreate', name),
    notebookRename: (from, to) => ipcRenderer.invoke('scholar:notebookRename', from, to),
    studyAttempt: (id, a) => ipcRenderer.invoke('scholar:studyAttempt', id, a),
    studyKnown: (id, known) => ipcRenderer.invoke('scholar:studyKnown', id, known),
    studySaveMine: (set) => ipcRenderer.invoke('scholar:studySaveMine', set),
    studyStar: (k, on) => ipcRenderer.invoke('scholar:studyStar', k, on),
    studyLearn: (id, levels) => ipcRenderer.invoke('scholar:studyLearn', id, levels),
    studyMatch: (id, ms) => ipcRenderer.invoke('scholar:studyMatch', id, ms),
    studyReview: (opts) => ipcRenderer.invoke('scholar:studyReview', opts),
    studyReviewMark: (k, grade, ctx) => ipcRenderer.invoke('scholar:studyReviewMark', k, grade, ctx),
    onResume: (cb) => {
      const h = (_e, p) => cb(p);
      ipcRenderer.on('scholar:resume', h);
      return () => ipcRenderer.removeListener('scholar:resume', h);
    },
    onRun: (cb) => {
      const h = (_e, r) => cb(r);
      ipcRenderer.on('scholar:run', h);
      return () => ipcRenderer.removeListener('scholar:run', h);
    },
    onNews: (cb) => {
      const h = (_e, n) => cb(n);
      ipcRenderer.on('scholar:news', h);
      return () => ipcRenderer.removeListener('scholar:news', h);
    },
    onSetupLine: (cb) => {
      const h = (_e, l) => cb(l);
      ipcRenderer.on('scholar:setupLine', h);
      return () => ipcRenderer.removeListener('scholar:setupLine', h);
    },
    onChanged: (cb) => {
      const h = () => cb();
      ipcRenderer.on('scholar:changed', h);
      return () => ipcRenderer.removeListener('scholar:changed', h);
    }
  },
  lookup: {
    search: (query, lang) => ipcRenderer.invoke('lookup:search', query, lang),
    find: (query, lang, limit) => ipcRenderer.invoke('lookup:find', query, lang, limit),
    article: (title, lang) => ipcRenderer.invoke('lookup:article', title, lang),
    titles: (list, lang) => ipcRenderer.invoke('lookup:titles', list, lang),
    complete: (prefix, lang) => ipcRenderer.invoke('lookup:complete', prefix, lang),
    about: (list, lang) => ipcRenderer.invoke('lookup:about', list, lang),
    meanings: (title, lang) => ipcRenderer.invoke('lookup:meanings', title, lang),
    define: (word, maxSenses) => ipcRenderer.invoke('lookup:define', word, maxSenses),
    wiktionary: (word) => ipcRenderer.invoke('lookup:wiktionary', word)
  },
  speech: {
    state: () => ipcRenderer.invoke('speech:state'),
    download: (id) => ipcRenderer.invoke('speech:download', id),
    pause: (id) => ipcRenderer.invoke('speech:pause', id),
    remove: (id) => ipcRenderer.invoke('speech:delete', id),
    onDownload: (cb) => {
      const fn = (_e, m) => cb(m);
      ipcRenderer.on('speech:download', fn);
      return () => ipcRenderer.removeListener('speech:download', fn);
    }
  },
  tts: {
    voices: () => ipcRenderer.invoke('tts:voices'),
    speak: (text, voice, rate) => ipcRenderer.invoke('tts:speak', text, voice, rate),
    stop: () => ipcRenderer.invoke('tts:stop')
  },
  searchContent: (q, roots) => ipcRenderer.invoke('search:content', q, roots),
  citeLookup: (q) => ipcRenderer.invoke('cite:lookup', q),
  windowAgent: {
    read: () => ipcRenderer.invoke('window:read'),
    click: (text) => ipcRenderer.invoke('window:click', text),
    type: (label, value) => ipcRenderer.invoke('window:type', label, value)
  },
  figures: { find: (search) => ipcRenderer.invoke('figures:find', search) },
  library: {
    open: () => ipcRenderer.invoke('library:open'),
    has: () => ipcRenderer.invoke('library:has')
  },
  sources: {
    search: (q) => ipcRenderer.invoke('sources:search', q),
    verify: (q) => ipcRenderer.invoke('sources:verify', q)
  },
  // The video editor: stream big media files from disk, and write exports as they're rendered (electron/media.cjs).
  video: {
    mediaUrl: (p) => ipcRenderer.sendSync('video:media-url', p),
    openWrite: (p) => ipcRenderer.invoke('video:open-write', p),
    writeAt: (id, position, data) => ipcRenderer.invoke('video:write-at', id, position, data),
    closeWrite: (id, abort) => ipcRenderer.invoke('video:close-write', id, abort),
    indexGet: (key) => ipcRenderer.invoke('video:index-get', key),
    indexSet: (key, json) => ipcRenderer.invoke('video:index-set', key, json)
  },
  // On-device AI models (segmentation, …): download/cache/run locally (electron/models.cjs).
  models: {
    state: (type) => ipcRenderer.invoke('models:state', type),
    download: (type, id) => ipcRenderer.invoke('models:download', type, id),
    pause: (type, id) => ipcRenderer.invoke('models:pause', type, id),
    remove: (type, id) => ipcRenderer.invoke('models:delete', type, id),
    onDownload: (cb) => {
      const h = (_e, m) => cb(m);
      ipcRenderer.on('models:download', h);
      return () => ipcRenderer.removeListener('models:download', h);
    }
  },
  // The Kea engine (electron/engine.cjs): native GPU/CPU compute in a utility process.
  engine: {
    status: () => ipcRenderer.invoke('engine:status'),
    resetGpu: () => ipcRenderer.invoke('engine:resetGpu'),
    segment: (type, id, rgba, width, height, accel) => ipcRenderer.invoke('engine:segment', type, id, rgba, width, height, accel),
    faces: (id, rgba, width, height, accel) => ipcRenderer.invoke('engine:faces', id, rgba, width, height, accel),
    transcribe: (repo, audio, englishOnly, timestamps) => ipcRenderer.invoke('engine:transcribe', repo, audio, englishOnly, timestamps)
  },
  // The MCP control server (electron/mcp): the main process asks the renderer to run an editor tool or read editor
  // state for a connected outside app, and the renderer answers on the same call id. Plus the Settings "Connect an
  // app" surface (turn the server on, mint/revoke per-app tokens) and an activity feed for the "controlling Kea" chip.
  control: {
    onRequest: (cb) => {
      const h = (_e, req) => cb(req);
      ipcRenderer.on('kea-control:req', h);
      return () => ipcRenderer.removeListener('kea-control:req', h);
    },
    respond: (callId, result) => ipcRenderer.send('kea-control:res', { callId, ...result }),
    status: () => ipcRenderer.invoke('control:status'),
    setEnabled: (on) => ipcRenderer.invoke('control:set-enabled', on),
    addClient: (name) => ipcRenderer.invoke('control:add-client', name),
    revokeClient: (id) => ipcRenderer.invoke('control:revoke-client', id),
    onActivity: (cb) => {
      const h = (_e, ev) => cb(ev);
      ipcRenderer.on('control:activity', h);
      return () => ipcRenderer.removeListener('control:activity', h);
    }
  },
  assistant: {
    status: () => ipcRenderer.invoke('assistant:status'),
    setKey: (key) => ipcRenderer.invoke('assistant:set-key', key),
    send: (id, req) => ipcRenderer.invoke('assistant:send', id, req),
    rate: (r) => ipcRenderer.invoke('ai:rate', r),
    stop: (id) => ipcRenderer.invoke('assistant:stop', id),
    capture: (rect) => ipcRenderer.invoke('assistant:capture', rect),
    onEvent: (cb) => {
      const h = (_e, ev) => cb(ev);
      ipcRenderer.on('assistant:event', h);
      return () => ipcRenderer.removeListener('assistant:event', h);
    },
    // On the student's Claude plan (Claude Code) instead of an API key.
    planStatus: () => ipcRenderer.invoke('assistant:plan-status'),
    planSignIn: () => ipcRenderer.invoke('assistant:plan-signin'),
    planSend: (id, req) => ipcRenderer.invoke('assistant:plan-send', id, req),
    planStop: (id) => ipcRenderer.invoke('assistant:plan-stop', id),
    planUsage: () => ipcRenderer.invoke('assistant:plan-usage-get'),
    planUsageRefresh: () => ipcRenderer.invoke('assistant:plan-usage-refresh'),
    connectors: () => ipcRenderer.invoke('assistant:connectors'),
    onPlanEvent: (cb) => {
      const h = (_e, ev) => cb(ev);
      ipcRenderer.on('assistant:plan-event', h);
      return () => ipcRenderer.removeListener('assistant:plan-event', h);
    },
    onPlanUsage: (cb) => {
      const h = (_e, u) => cb(u);
      ipcRenderer.on('assistant:plan-usage', h);
      return () => ipcRenderer.removeListener('assistant:plan-usage', h);
    }
  },
  google: {
    status: () => ipcRenderer.invoke('google:status'),
    signIn: () => ipcRenderer.invoke('google:sign-in'),
    connectAll: () => ipcRenderer.invoke('google:connect-all'),
    signOut: () => ipcRenderer.invoke('google:sign-out'),
    open: (p) => ipcRenderer.invoke('google:open', p),
    openById: (id) => ipcRenderer.invoke('google:openById', id),
    create: (a) => ipcRenderer.invoke('google:create', a),
    linkInfo: (link) => ipcRenderer.invoke('google:linkInfo', link),
    exportText: (id) => ipcRenderer.invoke('google:exportText', id),
    save: (id, ext, data, base) => ipcRenderer.invoke('google:save', id, ext, data, base),
    list: (opts) => ipcRenderer.invoke('google:list', opts),
    copyInto: (a) => ipcRenderer.invoke('google:copyInto', a),
    pickForFolder: (a) => ipcRenderer.invoke('google:pickForFolder', a)
  },
  // (Kea 0.160: new and edited files in Microsoft 365 and Dropbox, through the person's own Connections. cloudFiles.cjs.)
  cloud: {
    status: () => ipcRenderer.invoke('cloud:status'),
    create: (a) => ipcRenderer.invoke('cloud:create', a),
    open: (a) => ipcRenderer.invoke('cloud:open', a),
    save: (a) => ipcRenderer.invoke('cloud:save', a),
    folders: (a) => ipcRenderer.invoke('cloud:folders', a)
  },
  recovery: {
    put: (meta, data) => ipcRenderer.invoke('recovery:put', meta, data),
    drop: (tabId) => ipcRenderer.invoke('recovery:drop', tabId),
    list: () => ipcRenderer.invoke('recovery:list'),
    read: (tabId) => ipcRenderer.invoke('recovery:read', tabId)
  },
  listDir: (dir, opts) => ipcRenderer.invoke('fs:list', dir, opts),
  searchDir: (dir, q, opts) => ipcRenderer.invoke('fs:search', dir, q, opts),
  statMany: (paths) => ipcRenderer.invoke('fs:stat-many', paths),
  knownFolders: () => ipcRenderer.invoke('fs:known-folders'),
  testRunFolder: () => ipcRenderer.invoke('fs:test-run-folder'),
  openFolderDialog: () => ipcRenderer.invoke('dialog:open-folder'),
  // Context folders (Kea 0.101.2): add and remove their files in Kea.
  context: {
    pickFiles: (opts) => ipcRenderer.invoke('context:pick-files', opts),
    copyIn: (dir, paths) => ipcRenderer.invoke('context:copy-in', dir, paths),
    trash: (p) => ipcRenderer.invoke('context:trash', p)
  },
  // Sharing context folders with other Kea accounts (electron/contextShares.cjs, Kea 0.102).
  contextShare: {
    available: () => ipcRenderer.invoke('contextShare:available'),
    preview: (dir) => ipcRenderer.invoke('contextShare:preview', { dir }),
    status: (dir) => ipcRenderer.invoke('contextShare:status', { dir }),
    share: (a) => ipcRenderer.invoke('contextShare:share', a),
    unshare: (a) => ipcRenderer.invoke('contextShare:unshare', a),
    withMe: () => ipcRenderer.invoke('contextShare:withMe'),
    add: (a) => ipcRenderer.invoke('contextShare:add', a),
    leave: (a) => ipcRenderer.invoke('contextShare:leave', a),
    removeFile: (file) => ipcRenderer.invoke('contextShare:removeFile', { file }),
    onProgress: (fn) => {
      const h = (_e, p) => fn(p);
      ipcRenderer.on('contextShare:progress', h);
      return () => ipcRenderer.removeListener('contextShare:progress', h);
    }
  },
  openPath: (p) => ipcRenderer.invoke('shell:open-path', p),
  clearPreviews: () => ipcRenderer.invoke('preview:clear'),
  clearMeta: () => ipcRenderer.invoke('meta:clear'),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  sysinfo: () => ipcRenderer.invoke('app:sysinfo'),
  getPreview: (p) => ipcRenderer.invoke('preview:get', p),
  setPreview: (p, preview) => ipcRenderer.invoke('preview:set', p, preview),
  getMeta: () => ipcRenderer.invoke('meta:all'),
  setMeta: (p, patch) => ipcRenderer.invoke('meta:set', p, patch),
  homeSettings: () => ipcRenderer.invoke('home:settings'),
  setHomeSettings: (patch) => ipcRenderer.invoke('home:set-settings', patch),
  detectDrives: () => ipcRenderer.invoke('drives:detect'),
  connectDrive: (id) => ipcRenderer.invoke('drives:connect', id),
  onDriveProgress: (cb) => {
    const fn = (_e, m) => cb(m);
    ipcRenderer.on('drives:progress', fn);
    return () => ipcRenderer.removeListener('drives:progress', fn);
  },
  printHtml: (html, opts) => ipcRenderer.invoke('print:html', html, opts),
  personal: {
    list: () => ipcRenderer.invoke('personal:list'),
    save: (e) => ipcRenderer.invoke('personal:save', e),
    remove: (id) => ipcRenderer.invoke('personal:delete', id)
  },
  // Shared work folders (teamFolders.cjs): answers come as { ok, value } and are unwrapped here.
  teamFolders: (() => {
    const call = (ch, arg) => ipcRenderer.invoke(ch, arg).then((r) => (r && r.ok ? r.value : Promise.reject(new Error((r && r.error) || 'Shared folders didn’t answer.'))));
    return {
      list: () => call('teamFolders:list'),
      here: () => call('teamFolders:here'),
      create: (orgId, name) => call('teamFolders:create', { orgId, name }),
      open: (orgId, folderId) => call('teamFolders:open', { orgId, folderId }),
      forget: (orgId, folderId) => call('teamFolders:forget', { orgId, folderId }),
      update: (orgId, folderId, patch) => call('teamFolders:rename', { orgId, folderId, ...patch }),
      remove: (orgId, folderId) => call('teamFolders:remove', { orgId, folderId }),
      access: (orgId, folderId, grants) => call('teamFolders:access', { orgId, folderId, grants }),
      people: (orgId) => call('teamFolders:people', { orgId }),
      fileClaude: (file, claude) => call('teamFolders:fileClaude', { file, claude }),
      whereIs: (file) => call('teamFolders:whereIs', { file }),
      upload: (file) => call('teamFolders:upload', { file }),
      syncNow: () => call('teamFolders:syncNow'),
      onNote: (cb) => {
        const h = (_e, m) => cb(m);
        ipcRenderer.on('teamFolders:note', h);
        return () => ipcRenderer.removeListener('teamFolders:note', h);
      }
    };
  })(),
  contacts: {
    status: () => ipcRenderer.invoke('contacts:status'),
    connect: () => ipcRenderer.invoke('contacts:connect'),
    disconnect: () => ipcRenderer.invoke('contacts:disconnect'),
    search: (q) => ipcRenderer.invoke('contacts:search', q)
  },
  // Messages Claude drafted, sent after the person approves (electron/mail.cjs).
  mail: {
    status: () => ipcRenderer.invoke('mail:status'),
    connect: () => ipcRenderer.invoke('mail:connect'),
    disconnect: () => ipcRenderer.invoke('mail:disconnect'),
    send: (a) => ipcRenderer.invoke('mail:send', a),
    compose: (a) => ipcRenderer.invoke('mail:compose', a)
  },
  // Pipelines: triggers on this PC (electron/pipelineTriggers.cjs) and Connections (electron/credentials.cjs; the
  // page can add, list names and remove, never read a secret back).
  pipelineTriggers: {
    setActive: (p, on) => ipcRenderer.invoke('pipelines:triggers:setActive', p, on),
    status: (p) => ipcRenderer.invoke('pipelines:triggers:status', p),
    list: () => ipcRenderer.invoke('pipelines:triggers:list'),
    log: (n) => ipcRenderer.invoke('pipelines:triggers:log', n),
    forget: (p) => ipcRenderer.invoke('pipelines:triggers:forget', p),
    sample: (p, node) => ipcRenderer.invoke('pipelines:triggers:sample', p, node),
    pickGoogle: (kind) => ipcRenderer.invoke('pipelines:triggers:pickGoogle', kind),
    mailAccess: (modify) => ipcRenderer.invoke('pipelines:triggers:mailAccess', modify),
    hello: () => ipcRenderer.invoke('pipelines:triggers:hello'),
    took: (id) => ipcRenderer.invoke('pipelines:triggers:took', id),
    needs: (id, message, name) => ipcRenderer.invoke('pipelines:triggers:needs', id, message, name),
    finished: (id, r) => ipcRenderer.invoke('pipelines:triggers:finished', id, r),
    notify: (a) => ipcRenderer.invoke('pipelines:triggers:notify', a),
    failed: (info) => ipcRenderer.invoke('pipelines:triggers:failed', info),
    onFire: (cb) => {
      const fn = (_e, ev) => cb(ev);
      ipcRenderer.on('pipelines:fire', fn);
      return () => ipcRenderer.removeListener('pipelines:fire', fn);
    },
    onChanged: (cb) => {
      const fn = () => cb();
      ipcRenderer.on('pipelines:triggers-changed', fn);
      return () => ipcRenderer.removeListener('pipelines:triggers-changed', fn);
    },
    onFocus: (cb) => {
      const fn = (_e, p) => cb(p);
      ipcRenderer.on('pipelines:focus', fn);
      return () => ipcRenderer.removeListener('pipelines:focus', fn);
    },
    onStop: (cb) => {
      const fn = (_e, id) => cb(id);
      ipcRenderer.on('pipelines:stop', fn);
      return () => ipcRenderer.removeListener('pipelines:stop', fn);
    }
  },
  // Webhook and Kea form triggers, and the PCs that run pipelines while this one is off (electron/pipelineRemote.cjs).
  pipelineRemote: {
    availability: () => ipcRenderer.invoke('pipelines:remote:availability'),
    create: (a) => ipcRenderer.invoke('pipelines:remote:create', a),
    info: (id) => ipcRenderer.invoke('pipelines:remote:info', id),
    rotate: (id) => ipcRenderer.invoke('pipelines:remote:rotate', id),
    setSigned: (id, on) => ipcRenderer.invoke('pipelines:remote:setSigned', id, on),
    remove: (id) => ipcRenderer.invoke('pipelines:remote:remove', id),
    test: (id) => ipcRenderer.invoke('pipelines:remote:test', id),
    runners: () => ipcRenderer.invoke('pipelines:remote:runners'),
    setRunner: (on, name) => ipcRenderer.invoke('pipelines:remote:setRunner', on, name),
    removeRunner: (id) => ipcRenderer.invoke('pipelines:remote:removeRunner', id),
    runs: (n) => ipcRenderer.invoke('pipelines:remote:runs', n),
    sendRun: (a) => ipcRenderer.invoke('pipelines:remote:sendRun', a),
    jobs: (n) => ipcRenderer.invoke('pipelines:remote:jobs', n),
    cancelJob: (id) => ipcRenderer.invoke('pipelines:remote:cancelJob', id),
    setTakeRuns: (on) => ipcRenderer.invoke('pipelines:remote:setTakeRuns', on)
  },
  // Organization pipelines: this PC as an organization's main or backup runner, approving changes (electron/orgPipelines.cjs).
  orgPipelines: {
    overview: () => ipcRenderer.invoke('orgPipelines:overview'),
    setRole: (orgId, role) => ipcRenderer.invoke('orgPipelines:setRole', orgId, role),
    setBackupAfter: (orgId, minutes) => ipcRenderer.invoke('orgPipelines:setBackupAfter', orgId, minutes),
    approve: (orgId, pipelineId, sha) => ipcRenderer.invoke('orgPipelines:approve', orgId, pipelineId, sha),
    status: () => ipcRenderer.invoke('orgPipelines:status')
  },
  // Approvals on the phone (electron/approvals/index.cjs): a decision is taken only from a real click here, or the
  // phone app's signed answer.
  approvals: {
    open: (input) => ipcRenderer.invoke('approvals:open', input),
    decide: (id, d) => ipcRenderer.invoke('approvals:decide', id, d),
    cancel: (id) => ipcRenderer.invoke('approvals:cancel', id),
    get: (id) => ipcRenderer.invoke('approvals:get', id),
    list: () => ipcRenderer.invoke('approvals:list'),
    phones: () => ipcRenderer.invoke('approvals:phones'),
    trustPhone: (code) => ipcRenderer.invoke('approvals:trust-phone', code),
    forgetPhone: (code) => ipcRenderer.invoke('approvals:forget-phone', code),
    onDecided: (fn) => {
      const h = (_e, r) => fn(r);
      ipcRenderer.on('approvals:decided', h);
      return () => ipcRenderer.removeListener('approvals:decided', h);
    },
    onChanged: (fn) => {
      const h = () => fn();
      ipcRenderer.on('approvals:changed', h);
      return () => ipcRenderer.removeListener('approvals:changed', h);
    }
  },
  // The post queue (electron/social/index.cjs): posting only after a real Approve.
  social: {
    platforms: () => ipcRenderer.invoke('social:platforms'),
    folders: () => ipcRenderer.invoke('social:folders'),
    list: (folder) => ipcRenderer.invoke('social:list', folder),
    add: (folder, item) => ipcRenderer.invoke('social:add', folder, item),
    approve: (folder, id) => ipcRenderer.invoke('social:approve', folder, id),
    approveDay: (folder, day) => ipcRenderer.invoke('social:approve-day', folder, day),
    reject: (folder, id) => ipcRenderer.invoke('social:reject', folder, id),
    editCaption: (folder, id, caption) => ipcRenderer.invoke('social:edit-caption', folder, id, caption),
    reschedule: (folder, id, at) => ipcRenderer.invoke('social:reschedule', folder, id, at),
    retry: (folder, id) => ipcRenderer.invoke('social:retry', folder, id),
    allowAuto: (folder, id, perDay) => ipcRenderer.invoke('social:allow-auto', folder, id, perDay),
    stopAuto: (id) => ipcRenderer.invoke('social:stop-auto', id),
    autoList: () => ipcRenderer.invoke('social:auto-list'),
    stats: (folder) => ipcRenderer.invoke('social:stats', folder),
    pollNow: (folder) => ipcRenderer.invoke('social:poll-now', folder),
    onChanged: (fn) => {
      const h = (_e, p) => fn(p);
      ipcRenderer.on('social:changed', h);
      return () => ipcRenderer.removeListener('social:changed', h);
    }
  },
  credentials: {
    list: () => ipcRenderer.invoke('credentials:list'),
    set: (input) => ipcRenderer.invoke('credentials:set', input),
    remove: (name) => ipcRenderer.invoke('credentials:remove', name),
    // (Sign in with a service: the browser opens, and the tokens stay in the main process.)
    oauthPresets: () => ipcRenderer.invoke('credentials:oauth-presets'),
    oauthConnect: (input) => ipcRenderer.invoke('credentials:oauth-connect', input),
    // (Kea 0.143: paste any key, and connect an MCP server by its address, signing in when it asks.)
    services: () => ipcRenderer.invoke('credentials:services'),
    recognize: (text) => ipcRenderer.invoke('credentials:recognize', text),
    quickAdd: (input) => ipcRenderer.invoke('credentials:quick-add', input),
    mcpConnect: (input) => ipcRenderer.invoke('credentials:mcp-connect', input),
    mcpKnown: () => ipcRenderer.invoke('credentials:mcp-known'),
    // (Kea 0.150: a key for one site, MCP servers and saved APIs kept in the profile, and the connection doctor.)
    addForSite: (input) => ipcRenderer.invoke('credentials:add-for-site', input),
    storeGet: (kind) => ipcRenderer.invoke('credentials:store-get', kind),
    storePut: (kind, list) => ipcRenderer.invoke('credentials:store-put', kind, list),
    doctor: (only) => ipcRenderer.invoke('credentials:doctor', only)
  },
  gcal: {
    status: () => ipcRenderer.invoke('gcal:status'),
    connect: () => ipcRenderer.invoke('gcal:connect'),
    disconnect: () => ipcRenderer.invoke('gcal:disconnect'),
    sync: () => ipcRenderer.invoke('gcal:sync')
  },
  calendarShare: {
    status: () => ipcRenderer.invoke('calendarShare:status'),
    on: () => ipcRenderer.invoke('calendarShare:on'),
    off: () => ipcRenderer.invoke('calendarShare:off'),
    now: () => ipcRenderer.invoke('calendarShare:now')
  },
  pdfFromHtml: (html, opts) => ipcRenderer.invoke('export:pdf-from-html', html, opts),
  getPendingOpen: () => ipcRenderer.invoke('app:get-pending-open'),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
  onOpenPaths: (cb) => {
    const fn = (_e, paths) => cb(paths);
    ipcRenderer.on('app:open-paths', fn);
    return () => ipcRenderer.removeListener('app:open-paths', fn);
  },
  onBeforeClose: (cb) => {
    const fn = () => cb();
    ipcRenderer.on('app:before-close', fn);
    return () => ipcRenderer.removeListener('app:before-close', fn);
  },
  confirmClose: () => ipcRenderer.send('app:confirm-close'),
  getVersion: () => ipcRenderer.invoke('app:version'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  updateHealth: () => ipcRenderer.invoke('update:health'),
  onUpdateHealth: (cb) => {
    const fn = (_e, h) => cb(h);
    ipcRenderer.on('update:health', fn);
    return () => ipcRenderer.removeListener('update:health', fn);
  },
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.send('update:install'),
  ai: {
    state: () => ipcRenderer.invoke('ai:state'),
    setSettings: (patch) => ipcRenderer.invoke('ai:set-settings', patch),
    resetSettings: () => ipcRenderer.invoke('ai:reset-settings'),
    download: (tier) => ipcRenderer.invoke('ai:download', tier),
    pauseDownload: (tier) => ipcRenderer.invoke('ai:pause-download', tier),
    deleteModel: (tier) => ipcRenderer.invoke('ai:delete-model', tier),
    generate: (req) => ipcRenderer.invoke('ai:generate', req),
    stop: (id) => ipcRenderer.invoke('ai:stop', id),
    count: (text) => ipcRenderer.invoke('ai:count', text),
    benchmark: () => ipcRenderer.invoke('ai:benchmark'),
    onEvent: (cb) => {
      const fn = (_e, m) => cb(m);
      ipcRenderer.on('ai:event', fn);
      return () => ipcRenderer.removeListener('ai:event', fn);
    },
    onDownload: (cb) => {
      const fn = (_e, m) => cb(m);
      ipcRenderer.on('ai:download', fn);
      return () => ipcRenderer.removeListener('ai:download', fn);
    }
  },
  onUpdateState: (cb) => {
    const fn = (_e, state) => cb(state);
    ipcRenderer.on('update:state', fn);
    return () => ipcRenderer.removeListener('update:state', fn);
  },
  // Kea cloud: documents in the person's Kea storage (electron/keaCloud.cjs).
  keaCloud: {
    status: () => ipcRenderer.invoke('keaCloud:status'),
    states: (paths) => ipcRenderer.invoke('keaCloud:states', { paths }),
    newPath: (name) => ipcRenderer.invoke('keaCloud:newPath', { name }),
    rename: (path, name) => ipcRenderer.invoke('keaCloud:rename', { path, name }),
    remove: (path) => ipcRenderer.invoke('keaCloud:remove', { path }),
    syncNow: () => ipcRenderer.invoke('keaCloud:syncNow'),
    open: () => ipcRenderer.invoke('keaCloud:open'),
    keepCopy: (path) => ipcRenderer.invoke('keaCloud:keepCopy', { path }),
    log: () => ipcRenderer.invoke('keaCloud:log'),
    projects: () => ipcRenderer.invoke('keaCloud:projects'),
    /** Files another device changed came down (Kea 0.116): { files: [full paths] }. Returns an unsubscribe. */
    onChanged: (fn) => {
      const h = (_e, payload) => fn(payload);
      ipcRenderer.on('kea-cloud:changed', h);
      return () => ipcRenderer.removeListener('kea-cloud:changed', h);
    }
  },
  // Work mode: organizations on the Kea Hub (electron/hubOrg.cjs).
  hubOrg: {
    call: (method, path, body) => ipcRenderer.invoke('hubOrg:call', { method, path, body }),
    saveCsv: (orgId, formId, format) => ipcRenderer.invoke('hubOrg:saveCsv', { orgId, formId, format }),
    events: (from, to) => ipcRenderer.invoke('hubOrg:events', { from, to }),
    saveIcs: (from, to) => ipcRenderer.invoke('hubOrg:saveIcs', { from, to })
  },
  // KeaS servers joined with a server pass (electron/servers.cjs), and where things sync (electron/syncChoice.cjs).
  servers: {
    list: () => ipcRenderer.invoke('servers:list'),
    join: (a) => ipcRenderer.invoke('servers:join', a),
    again: (serverId) => ipcRenderer.invoke('servers:again', { serverId }),
    remove: (serverId) => ipcRenderer.invoke('servers:remove', { serverId }),
    parse: (text) => ipcRenderer.invoke('servers:parse', { text }),
    onChanged: (cb) => {
      const h = () => cb();
      ipcRenderer.on('servers:changed', h);
      return () => ipcRenderer.removeListener('servers:changed', h);
    }
  },
  audit: {
    state: () => ipcRenderer.invoke('audit:state'),
    buildSpec: () => ipcRenderer.invoke('audit:buildSpec'),
    research: (ids) => ipcRenderer.invoke('audit:research', ids),
    plan: (id) => ipcRenderer.invoke('audit:plan', id),
    stop: () => ipcRenderer.invoke('audit:stop'),
    setStatus: (id, status) => ipcRenderer.invoke('audit:setStatus', id, status),
    setNote: (id, note) => ipcRenderer.invoke('audit:setNote', id, note),
    setConfig: (patch) => ipcRenderer.invoke('audit:setConfig', patch),
    thread: (op, args) => ipcRenderer.invoke('audit:thread', op, args),
    threadAsk: (id) => ipcRenderer.invoke('audit:threadAsk', id),
    openFolder: () => ipcRenderer.invoke('audit:openFolder'),
    openUrl: (url) => ipcRenderer.invoke('audit:openUrl', url),
    onChanged: (cb) => {
      const h = () => cb();
      ipcRenderer.on('audit:changed', h);
      return () => ipcRenderer.removeListener('audit:changed', h);
    }
  },
  openLinks: {
    pending: () => ipcRenderer.invoke('scholar:pendingOpenLink'),
    onLink: (cb) => {
      const h = (_e, link) => cb(link);
      ipcRenderer.on('scholar:openLink', h);
      return () => ipcRenderer.removeListener('scholar:openLink', h);
    }
  },
  work: {
    pendingJoin: () => ipcRenderer.invoke('work:pendingJoin'),
    onJoinLink: (cb) => {
      const h = (_e, link) => cb(link);
      ipcRenderer.on('work:joinLink', h);
      return () => ipcRenderer.removeListener('work:joinLink', h);
    }
  },
  sync: {
    status: () => ipcRenderer.invoke('sync:status'),
    preview: (choice) => ipcRenderer.invoke('sync:preview', { choice }),
    choose: (choice, folder) => ipcRenderer.invoke('sync:choose', { choice, folder }),
    pickFolder: () => ipcRenderer.invoke('sync:pickFolder')
  },
  // Pipelines' web steps (electron/pipelines/web.cjs): HTTP, Fetch page, the Web agent's browser. Sign-in values stay
  // in the main process.
  pipelinesWeb: (op, args) => ipcRenderer.invoke('pipelines:web', op, args),
  // Pipelines' sending steps (electron/pipelines/outbound.cjs): Gmail and secret web addresses, read only in main.
  pipelinesOutbound: (op, args) => ipcRenderer.invoke('pipelines:outbound', op, args),
  // Pipelines' Generate steps (electron/pipelines/generate/): provider jobs; keys stay in the main process.
  pipelinesGen: (op, args) => ipcRenderer.invoke('pipelines:gen', op, args),
  // Business steps (electron/pipelines/biz.cjs): Google Sheets rows, Drive upload, calendar items, named folders.
  pipelinesBiz: (op, args) => ipcRenderer.invoke('pipelines:biz', op, args),
  // Spaces (electron/spaces.cjs, Kea 0.184): Media, YMCA…, one folder each; which one is picked; moving things in.
  spaces: (op, args) => ipcRenderer.invoke('spaces:op', op, args),
  // The Kea browser (electron/keaBrowser.cjs, Kea 0.185): open, read, click, type, sign in, show; saved sign-ins (never read back).
  keaBrowser: (op, args) => ipcRenderer.invoke('keaBrowser:op', op, args),
  // Kea's own web search for an AI that can't search (electron/freeSearch.cjs, Kea 0.186).
  freeSearch: (query, o) => ipcRenderer.invoke('freeSearch:search', query, o),
  // Pipelines' "On this PC" models (electron/pipelines/local.cjs): the one list, downloads, Kokoro voice, text models.
  pipelinesLocal: (op, args) => ipcRenderer.invoke('pipelines:local', op, args),
  // Kea Plus (electron/plus.cjs): this account's Plus; paying and managing it open Stripe's pages in the browser.
  plus: {
    status: (a) => ipcRenderer.invoke('plus:status', a || {}),
    checkout: () => ipcRenderer.invoke('plus:checkout'),
    portal: () => ipcRenderer.invoke('plus:portal'),
    cancelWait: () => ipcRenderer.invoke('plus:cancelWait'),
    // Payments setup (the owner's account only): the Stripe key goes to main and on to the Kea account server; nothing is kept.
    owner: () => ipcRenderer.invoke('plus:owner'),
    ownerKey: (a) => ipcRenderer.invoke('plus:ownerKey', a),
    ownerSettings: (a) => ipcRenderer.invoke('plus:ownerSettings', a),
    ownerWebhook: (a) => ipcRenderer.invoke('plus:ownerWebhook', a),
    ownerForget: (a) => ipcRenderer.invoke('plus:ownerForget', a),
    ownerReauth: () => ipcRenderer.invoke('plus:ownerReauth'),
    onChanged: (cb) => {
      const h = (_e, s) => cb(s);
      ipcRenderer.on('plus:changed', h);
      return () => ipcRenderer.removeListener('plus:changed', h);
    }
  },
  // Your own AI (electron/ownAi.cjs): connections to the person's own AI providers and servers; keys stay in main.
  ownAi: (op, args) => ipcRenderer.invoke('ownai', op, args),
  onPipelinesLocalState: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('pipelines:local-state', h);
    return () => ipcRenderer.removeListener('pipelines:local-state', h);
  },
  // Each document's sidebar conversation, kept on this PC (electron/docChats.cjs).
  docChats: (op, args) => ipcRenderer.invoke('docchats', op, args),
  // Claude Code and Codex sessions (electron/sessions/index.cjs; opt-in, refused while off).
  sessions: (op, args) => ipcRenderer.invoke('sessions', op, args),
  onSessions: (cb) => {
    const chans = ['sessions:run', 'sessions:removed', 'sessions:prompt', 'sessions:open'];
    const hs = chans.map((c) => {
      const h = (_e, p) => cb(c.slice(9), p);
      ipcRenderer.on(c, h);
      return [c, h];
    });
    return () => hs.forEach(([c, h]) => ipcRenderer.removeListener(c, h));
  },
  // Context cards for Kea's AI (electron/contextCards.cjs).
  contextCards: {
    list: (scope) => ipcRenderer.invoke('cards:list', scope),
    save: (scope, card) => ipcRenderer.invoke('cards:save', scope, card),
    remove: (scope, card) => ipcRenderer.invoke('cards:remove', scope, card),
    loadMap: (scope) => ipcRenderer.invoke('cards:loadMap', scope),
    saveMap: (scope, data) => ipcRenderer.invoke('cards:saveMap', scope, data)
  }
});
