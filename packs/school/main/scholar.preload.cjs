// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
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
    // Make your own class (packs/school/main/ownClass.cjs).
    ownClass: {
      ready: () => ipcRenderer.invoke('scholar:ownClassReady'),
      list: () => ipcRenderer.invoke('scholar:ownClassList'),
      start: (req) => ipcRenderer.invoke('scholar:ownClassStart', req),
      continue: (id) => ipcRenderer.invoke('scholar:ownClassContinue', id),
      remove: (id) => ipcRenderer.invoke('scholar:ownClassRemove', id),
      approve: (id) => ipcRenderer.invoke('scholar:ownClassApprove', id),
      redo: (id, note) => ipcRenderer.invoke('scholar:ownClassRedo', id, note)
    },
    // A made class on the same engine as a real class (packs/school/main/madeStudy.cjs, Kea 0.174).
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
    // Studying a made class by mastery (packs/school/main/mastery.cjs).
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
    readingStatus: () => ipcRenderer.invoke('scholar:readingStatus'),
    readingFlags: (code) => ipcRenderer.invoke('scholar:readingFlags', code),
    readingSettle: (code, flag, action, pick) => ipcRenderer.invoke('scholar:readingSettle', code, flag, action, pick),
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
    questionsFor: (req) => ipcRenderer.invoke('scholar:questionsFor', req),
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
  openLinks: {
    pending: () => ipcRenderer.invoke('scholar:pendingOpenLink'),
    onLink: (cb) => {
      const h = (_e, link) => cb(link);
      ipcRenderer.on('scholar:openLink', h);
      return () => ipcRenderer.removeListener('scholar:openLink', h);
    }
  }
});
