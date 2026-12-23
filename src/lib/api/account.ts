// The Kea account (one sign-in for Kea and KeaS), its profile picture and Kea Plus.

// ---------- The Kea Hub (one account for Kea and KeaS) ----------
/** Every Hub call resolves (never throws): ok + value, or the Hub's error with its status and extra data. */
export type HubResult<T> = { ok: true; value: T } | { ok: false; error: string; status: number | null; data: any };
export interface HubAccount {
  id: string;
  email: string;
  displayName: string;
  owner: boolean;
  emailVerified: boolean;
  verifiedBy: string | null;
  identityVerified: boolean;
  canHost: boolean;
  totpEnabled: boolean;
  /** Backup codes not used yet (a Hub without backup codes leaves it out). */
  backupCodesLeft?: number;
  /** Under 18 (by birth year): a parent's or guardian's sign-off comes before Kea's shared Claude. */
  birthYear?: number | null;
  minor?: boolean;
  parentSignOff?: HubParentSignOff;
  parentEmail?: string | null;
  /** How they show on class leaderboards (the default for every class). */
  leaderboard?: { show: 'name' | 'nickname' | 'hidden'; nickname: string | null };
  /** Supporter (set by Kea's creator as a thank-you): more storage and a badge, until a date. */
  supporter?: { active: boolean; until: number | null; since: number | null };
  /** The optional phone number, and who sees it. */
  phone?: { number: string | null; visibility: HubPhoneVisibility };
}
export type HubPhoneVisibility = 'nobody' | 'classes' | 'orgs' | 'both';
/** Who sees the phone number: people in organizations I join, and classmates. */
export interface HubPhoneShare {
  orgs: boolean;
  classmates: boolean;
}
/** The account's name and optional phone number (+15551234567), as GET /v1/me gives them. */
export interface HubProfile {
  name: string;
  phone: string | null;
  phoneShare: HubPhoneShare;
  queued?: boolean;
}
export interface HubProfilePatch {
  name?: string;
  phone?: string | null;
  phoneShare?: Partial<HubPhoneShare>;
}
/** A notice for this account from the Kea Hub (the owner changed something, an org was approved, a scan finished...). */
export interface HubNotification {
  id: number;
  kind: string;
  title: string;
  body: string;
  /** A line from Kea's creator, when they added one. */
  note: string | null;
  data: any;
  createdAt: number;
  readAt: number | null;
}
export interface HubNotifications {
  notifications: HubNotification[];
  unread: number;
}
export type HubParentSignOff = 'not_needed' | 'needed' | 'pending' | 'approved';
export interface HubConsent {
  minor: boolean;
  parentSignOff: HubParentSignOff;
  parentEmail: string | null;
  /** A link the parent opens (only right after asking). */
  link?: string | null;
  requests?: { id: string; parentEmail: string; status: 'pending' | 'approved' | 'declined' | 'revoked'; method: string | null; createdAt: number; expiresAt: number; decidedAt: number | null }[];
  googleOnWeb?: boolean;
}
export interface HubQuestionChapter {
  courseId: string;
  code: string;
  name: string;
  label: string;
  /** The date of the next test on it, if one is coming. */
  test: string | null;
}
/** A device signed in to this account (client: the app and version that signed in). */
export interface HubSession {
  id: string;
  client: string | null;
  createdAt: number;
  lastSeen: number;
  current: boolean;
  /** A phone signed in from a computer (the account server's devicePairing; an older one doesn't say). */
  paired?: boolean;
  device?: { name: string | null; model: string | null } | null;
}
/** A phone waiting to sign in with a code (POST /v1/pair/check). */
export interface HubPairing {
  device: { name: string | null; model: string | null; client: string | null };
  createdAt: number;
  expiresAt: number;
}
/** A code this computer shows for a phone to scan (POST /v1/pair/offer). */
export interface HubPairOffer {
  id: string;
  /** ABCD-EFGH. */
  code: string;
  /** kea://pair?o=… (the QR). */
  link: string;
  expiresAt: number;
  expiresIn: number;
  wait: number;
}
export interface HubTermsStatus {
  current: number;
  accepted: number | null;
  needsAgreement: boolean;
}
/**
 * Kea Plus as Kea last saw it (electron/core/account/plus.cjs). allowed: own AI may be used now. why: 'worker' | 'signedOut' |
 * 'owner' | 'unknown' (not heard from the server yet) | 'oldServer' / 'notSold' (the server doesn't sell Plus, or not
 * yet: own AI works as before) | 'active' | 'notActive'. serverHasPlus / available: null until the server answered for this account.
 */
export interface PlusState {
  signedIn: boolean;
  allowed: boolean;
  why: string;
  claudePlan: boolean;
  owner: boolean;
  serverHasPlus: boolean | null;
  available: boolean | null;
  price: string;
  active: boolean;
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'none' | 'owner';
  since: number | null;
  renews: number | null;
  endsAt: number | null;
  checkedAt: number | null;
  unreachable: boolean;
  problem: string;
  /** Waiting for a payment (checked every few seconds until `until`). */
  waiting: { startedAt: number; until: number } | null;
  /** How the last wait ended. */
  lastWait: 'active' | 'timeout' | 'cancelled' | null;
}
export interface PlusApi {
  /** What Kea kept (at once), or after asking the server (refresh). */
  status(a?: { refresh?: boolean }): Promise<HubResult<PlusState>>;
  /** Opens Stripe Checkout in the browser and waits for the payment; or says Plus is on already, or not sold yet. */
  checkout(): Promise<HubResult<{ opened?: boolean; already?: boolean; unavailable?: boolean; state: PlusState }>>;
  /** Opens Stripe's billing page (manage or cancel) in the browser. */
  portal(): Promise<HubResult<{ opened: boolean }>>;
  cancelWait(): Promise<HubResult<PlusState>>;
  onChanged(cb: (s: PlusState) => void): () => void;
  /** Payments setup, the owner's account only (Kea account feature plusRemote). Older copies of Kea's main lack these. */
  owner?(): Promise<HubResult<PlusOwnerResult>>;
  /** Saves or replaces the Stripe secret key on the Kea account server (kept encrypted there; Kea keeps nothing). */
  ownerKey?(a: { key: string }): Promise<HubResult<PlusOwnerResult>>;
  ownerSettings?(a: { checkout?: boolean; priceId?: string | null; quotaGb?: number }): Promise<HubResult<PlusOwnerResult>>;
  ownerWebhook?(a: Record<string, never>): Promise<HubResult<PlusOwnerResult>>;
  ownerForget?(a: Record<string, never>): Promise<HubResult<PlusOwnerResult>>;
  /** Signs in with Google again (in the browser), so payment changes work for 15 minutes (Kea account feature plusReauth). */
  ownerReauth?(): Promise<HubResult<{ ok: boolean }>>;
}
/** Kea Plus payments as the owner's Kea account server has them (never a key or secret: only whether one is saved). */
export interface PlusOwnerView {
  setUp: boolean;
  available: boolean;
  checkout: boolean;
  keySet: boolean;
  mode: 'test' | 'live' | null;
  stripeAccount: string | null;
  checkedAt: number | null;
  price: { text: string; id: string | null; found: string | null; override: string | null };
  webhook: { url: string | null; secretSet: boolean; auto: boolean; problem: string | null; lastEventAt: number | null; lastEventType: string | null };
  /** known: the server reports the manage page (Stripe's billing page) at all. */
  portal: { known: boolean; ready: boolean; isDefault: boolean; problem: string | null };
  quotaBytes: number | null;
  defaultQuotaBytes: number | null;
  counts: { active: number; all: number };
  members: { id: string; name: string | null; email: string | null; deleted: boolean; active: boolean; status: string; since: string | null; renews: string | null; endsAt: string | null }[];
}
/** reauth: the server asks for a recent Google sign-in instead of a two-step code (plusReauth); older servers lack it. */
export type PlusOwnerResult = { supported: false; tooOld?: boolean } | { supported: true; view: PlusOwnerView; reauth?: boolean };
export interface HubMe {
  account: HubAccount;
  /** The name and optional phone (the Kea account server; older servers keep them in account). */
  name?: string;
  phone?: string | null;
  phoneShare?: HubPhoneShare;
  progress: { level: number; xp: number; floor: number; next: number; today: number };
  terms: HubTermsStatus;
  /** over: using more than the limit (after it went down). Nothing is deleted; new files wait. */
  storage: { used: number; quota: number; over?: boolean; custom?: boolean; supporter?: boolean; standard?: number; supporterQuota?: number };
  notifications?: { unread: number; latest: number };
  /** Kea Plus (a server that sells it). */
  plus?: { active: boolean; status: string; renews?: number | string | null; endsAt?: number | string | null };
}
/**
 * The account on this computer, from its files alone (never the network):
 *   none: nobody signed in (everything on this computer works; Sign in with Google makes the account);
 *   offline: an email-only account from Kea 0.82 or older, not online yet;
 *   linked: linked to an online Kea account, signed in here without an online session; online: signed in online.
 */
export type KeaAccountState = 'none' | 'offline' | 'linked' | 'online';
export type KeaSignInProvider = 'google' | 'microsoft';
export interface HubStatus {
  url: string;
  state: KeaAccountState;
  /** The account signed in on this computer (null: nobody). */
  account: { id: string; email: string; name: string; linked: boolean; provider: string | null } | null;
  /** Accounts used on this computer before (to sign in again with one tap). */
  known: { email: string; name: string }[];
  /** Which of Continue with Google / Microsoft this copy of Kea is set up for. */
  providers: { google: boolean; microsoft: boolean };
  /** A Google or Microsoft sign-in waiting for the terms (a new account) or the owner's two-step code. */
  /** code: the owner's two-step code is next (otherwise the terms, for a new account). */
  pending?: { email: string; name: string | null; provider: KeaSignInProvider; code?: boolean } | null;
  onlineNote?: string | null;
  /** Whether the server has been checked yet since Kea started. */
  checked?: boolean;
  /** The address this copy of Kea came with. */
  defaultUrl?: string;
  /** An online session is kept here (online, even while the server can't be reached). */
  signedIn: boolean;
  reachable: boolean;
  me: HubMe | null;
  /**
   * The Kea account server moved to a new address. moved: Kea checked it (same signing key) and uses it now, the
   * person signs in online once there; unchecked: Kea couldn't check it and kept the old address (to: where it said it
   * went, reason: why). seen: the notice was shown.
   */
  moved?: { kind: 'moved' | 'unchecked'; from: string; to: string | null; reason: string | null; at: number; seen: boolean } | null;
  /** The name, phone and who sees it (what Kea last saw; queued: a change that waits for the server). */
  profile?: HubProfile | null;
  /** A change to the name or phone that waited, and the server refused. */
  profileNote?: string | null;
  /** The small "your name and phone" card is due (once, after the first sign-in on this computer). */
  askProfile?: boolean;
  /** What Kea last saw (shown while the Hub is offline). */
  cached: { id?: string; totpEnabled?: boolean; email: string; name: string; emailVerified: boolean; verifiedBy?: string | null; owner?: boolean; canHost?: boolean; leaderboard?: HubAccount['leaderboard'] | null; supporter?: HubAccount['supporter'] | null; progress?: HubMe['progress'] | null; terms: HubTermsStatus | null; at?: number } | null;
}
export interface TermsSection {
  id: string;
  title: string;
  body: string;
}
export interface HubTerms {
  terms: { version: number; label: string; title: string; summary: string; publishedAt: number; sections: TermsSection[] };
  versions: { version: number; label: string; publishedAt: number }[];
}
export interface HubTermsChanges {
  from: number | null;
  to: number;
  summary: string;
  added: TermsSection[];
  changed: { id: string; title: string; before: TermsSection; after: TermsSection }[];
  removed: { id: string; title: string }[];
}
type Agreement = { termsVersion: number; termsSections: string[] };
/** A shared-Claude scan reading this person's class site through this Kea right now (until: when Kea stops answering). */
export interface HubServing {
  id: string;
  since: number;
  until: number;
  calls: number;
}
export interface HubScanJob {
  id: string;
  kind: 'initial_scan' | 'update_scan' | 'more_questions';
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  course?: string;
  chapter?: string | null;
  createdAt: number;
  finishedAt: number | null;
  note: string | null;
  position?: number;
  etaMinutes?: number;
}
/**
 * What asking Kea's shared Claude gave. pending: the course section was started by someone else, and someone in it
 * has to let this person in first (or they type the section's code); declined: someone in it said no.
 */
export interface HubScanAnswer {
  status: 'queued' | 'joined' | 'shared' | 'pending' | 'declined';
  message?: string;
  job?: HubScanJob;
  delivered?: number;
  request?: HubSectionRequest;
  allowance: HubAllowance;
}
/** A request to join a course section: incoming ones carry the asker's name. */
export interface HubSectionRequest {
  id: string;
  course: string;
  label: string | null;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  createdAt: number;
  decidedAt: number | null;
  name?: string;
}
/** perDay / perWeek are null when Kea's creator lifted this person's limits (trusted). */
export type HubAllowance = { unlimited: true } | { today: number; perDay: number | null; week: number; perWeek: number | null; batchSize: number; trusted?: boolean; blocked?: boolean };
export interface HubSyncState {
  on: boolean;
  last: number | null;
  error: string | null;
  counts: { up: number; down: number; deleted: number; bytesUp: number; bytesDown: number } | null;
}
export interface HubApi {
  /** From this computer alone, at once. */
  local(): Promise<HubResult<HubStatus>>;
  /** After checking the server (a few seconds at most). */
  status(): Promise<HubResult<HubStatus>>;
  terms(): Promise<HubResult<HubTerms>>;
  /** The Hub's donation link, if its owner set one. */
  support(): Promise<HubResult<{ url: string | null; message: string | null }>>;
  /**
   * Settings → Feedback, to the Kea account server's owner (signed in only). 404: the server is too old for it; 429:
   * too many reports (data.until, when sending works again, for the per-minute pause).
   */
  feedback(a: { kind: 'bug' | 'idea' | 'other'; summary: string; details: string; info?: string; log?: string; context?: any }): Promise<HubResult<{ ok: true; id: string }>>;
  /** An anonymous problem report from Kea's AI (src/lib/problemReports.ts). Not sent when signed out or the server is too old. */
  aiReport?(a: { category: string; request: string; problem: string; place?: string; model?: string; via?: string; meta?: boolean; tools?: { name: string; error: string }[] }): Promise<HubResult<{ sent: boolean; why?: string }>>;
  openSupport(): Promise<HubResult<boolean>>;
  changes(): Promise<HubResult<HubTermsChanges>>;
  openTerms(since?: number): Promise<HubResult<void>>;
  /** Opens an account already on this computer again (no connection needed). Never makes one (404 data.noAccount). */
  openHere(a: { email: string }): Promise<HubResult<HubStatus>>;
  /** Sign in with Google or Microsoft: signs in, or (data.needsAccount) asks for the terms first. Waits for the server (data.unreachable). */
  oauthSignIn(a: { provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  /** Takes the account on this computer online with Google or Microsoft (the same email only). */
  link(a: { provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  /** Finishes the waiting sign-in: the terms for a new account, or the owner's two-step code. */
  continueSignIn(a: ({ age13: boolean; name?: string } & Agreement) | { code: string }): Promise<HubResult<HubStatus>>;
  cancelSignIn(): Promise<HubResult<HubStatus>>;
  accept(a: Agreement): Promise<HubResult<HubStatus>>;
  setName(name: string): Promise<HubResult<HubStatus>>;
  sessions(): Promise<HubResult<{ sessions: HubSession[] }>>;
  /** Signs out every other device, after a fresh Google or Microsoft sign-in with this account's email. */
  signOutOthers(a: { provider: KeaSignInProvider }): Promise<HubResult<{ signedOut: number }>>;
  /** Turns the owner's two-step sign-in off after a fresh Google sign-in (no code). Older copies of Kea's main lack it. */
  twoStepOff?(a: { provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  /** Sign in a phone: the account server can do it (devicePairing) and this computer is signed in online. */
  pairInfo(): Promise<HubResult<{ available: boolean }>>;
  /** Which phone is waiting with this code (typed, or a kea://pair link). */
  pairCheck(code: string): Promise<HubResult<{ pairing: HubPairing }>>;
  pairApprove(code: string): Promise<HubResult<{ approved: true; device: HubPairing['device'] }>>;
  pairDeny(code: string): Promise<HubResult<{ denied: true }>>;
  /** Kea 0.138 (feature pairOffer): this computer shows a code and its QR; the phone scans it; Approve here. */
  pairOfferInfo?(): Promise<HubResult<{ offer: boolean }>>;
  pairOffer?(): Promise<HubResult<HubPairOffer>>;
  pairOfferWait?(id: string, wait: number): Promise<HubResult<{ status: 'offered' | 'claimed' | 'done'; device?: HubPairing['device'] }>>;
  pairOfferDecide?(id: string, yes: boolean): Promise<HubResult<{ approved?: true; denied?: true }>>;
  pairOfferCancel?(id: string): Promise<HubResult<{ ok: true }>>;
  /** Signs out one phone signed in from a computer (HubSession.paired). */
  signOutDevice(id: string): Promise<HubResult<{ signedOut: true }>>;
  /** A kea://pair link Kea was opened with (the phone's QR scanned with the computer's camera), once. */
  pendingPair(): Promise<string | null>;
  onPairLink(cb: (link: string) => void): () => void;
  /** Saves everything the Hub keeps about this account as one JSON file; the path, or null when cancelled. */
  exportData(): Promise<HubResult<string | null>>;
  deleteAccount(a: { confirm: 'DELETE'; provider: KeaSignInProvider }): Promise<HubResult<HubStatus>>;
  logout(): Promise<HubResult<HubStatus>>;
  syncNow(): Promise<HubResult<HubSyncState>>;
  /** Ask Kea's shared Claude to set up this profile's classes (queued; runs through this Kea while it's open). */
  requestScan(): Promise<HubResult<HubScanAnswer>>;
  /** `serving`: this device's own scan jobs whose class-site reads it's answering right now. */
  scanJobs(): Promise<HubResult<{ jobs: HubScanJob[]; allowance: HubAllowance | null; paused?: boolean; serving?: HubServing[] }>>;
  /** Chapters (with a textbook) this profile can ask Kea's shared Claude for 25 more questions on. */
  questionChapters(): Promise<HubResult<HubQuestionChapter[]>>;
  /** One batch of new questions for a chapter; it arrives with a later sync. */
  requestQuestions(a: { courseId: string; chapter: string; joinCode?: string }): Promise<HubResult<HubScanAnswer>>;
  /** Requests to join course sections I'm in (to let in or say no to), and my own. */
  sectionRequests(): Promise<HubResult<{ incoming: HubSectionRequest[]; mine: HubSectionRequest[] }>>;
  sectionDecide(a: { id: string; approve: boolean }): Promise<HubResult<{ request: HubSectionRequest }>>;
  /** The join code of the section one of my courses is in (only for people in it); reset makes a new one. */
  sectionCode(a: { courseId: string; reset?: boolean }): Promise<HubResult<{ code: string; course: string }>>;
  /** Set once; under 18 then needs a parent's sign-off for Kea's shared Claude. */
  birthYear(year: number): Promise<HubResult<HubStatus>>;
  consent(): Promise<HubResult<HubConsent>>;
  consentRequest(parentEmail: string): Promise<HubResult<HubConsent>>;
  /** The parent signs in to Google here, as the email given. */
  consentGoogle(): Promise<HubResult<HubStatus>>;
  /** Only once a Hub answers there; moving to another Hub while signed in needs confirm (else 409, switchSignsOut). */
  setUrl(url: string, confirm?: boolean): Promise<HubResult<HubStatus>>;
  /** The notice that the Kea account server moved was seen (it isn't shown again). */
  movedSeen(): Promise<HubResult<HubStatus>>;
  /** This account's notifications (newest first). */
  notifications(): Promise<HubResult<HubNotifications>>;
  /** Marks some (ids) or all read. */
  notificationsRead(a: { ids?: number[]; all?: boolean }): Promise<HubResult<HubNotifications>>;
  /** Deletes some (ids), or every read one (all). */
  notificationsDelete(a: { ids?: number[]; all?: boolean }): Promise<HubResult<HubNotifications>>;
  /** New notifications arrived (the main process polls the Hub). */
  onNotifications(cb: (n: HubNotifications) => void): () => void;
  /** A Windows notification from the Hub was clicked: show the account page. */
  onOpenAccount(cb: () => void): () => void;
  /** The account changed by itself (a background online sign-in, the session ended, the server came back). */
  onChanged(cb: () => void): () => void;
  /**
   * The name, the optional phone number (null clears it) and who sees it (PATCH /v1/me). The server not answering:
   * the change waits on this computer and goes once it answers (profileQueued).
   */
  saveProfile(a: HubProfilePatch): Promise<HubResult<HubStatus & { profileQueued?: boolean }>>;
  /** The "your name and phone" card after the first sign-in was saved or skipped (it isn't shown again). */
  profileAsked(): Promise<HubResult<HubStatus>>;
}
export type AvatarCrop = { x: number; y: number; zoom: number; w: number; h: number };
/**
 * The Kea account signed in on this computer: its email and name, verified (the online account's email), and the
 * picture kept here.
 */
export interface KeaAccount {
  email: string;
  name: string;
  avatar: string | null;
  /** Where the picture sits in its circle (null: centred). */
  crop: AvatarCrop | null;
  verified: boolean;
  verifiedBy: string | null;
  /** Kea's creator. */
  owner: boolean;
}
export interface AccountApi {
  /** null when signed out of the Kea account. */
  get(): Promise<KeaAccount | null>;
  avatar(clear?: boolean): Promise<KeaAccount | null>;
  crop(c: AvatarCrop | null): Promise<KeaAccount | null>;
}

/** This module’s part of window.api. */
export interface AccountPart {
  account: AccountApi;
  hub: HubApi;
  /** Kea Plus (electron/core/account/plus.cjs): this account's Plus, paying and managing it in the browser (Stripe). */
  plus?: PlusApi;
}
