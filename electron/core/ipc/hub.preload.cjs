// Part of window.api, the page's side of Kea's IPC (scripts/preload.cjs joins every *.preload.cjs into electron/preload.cjs).
module.exports = ({ ipcRenderer }) => ({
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
  }
});
