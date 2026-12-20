/**
 * Renderer-side missing-language offer policy and state machine.
 *
 * Detection stays in the enhancer; this class owns offer eligibility, dedupe
 * keys, session snoozing, permanent decline delegation, one-at-a-time display,
 * and the optional silent auto-download path. It never touches image DOM.
 */
import { DETECTABLE_LANGUAGE_CODES, languageOfferDecisionKey } from "./language-detection.js";

function addDiagnostic(diagnostics, key, delta = 1) {
  if (!diagnostics || typeof diagnostics !== "object") return;
  const current = Number.isFinite(diagnostics[key]) ? diagnostics[key] : 0;
  diagnostics[key] = current + delta;
}

export class LanguageOfferCenter {
  constructor(options = {}) {
    this.store = options.store ?? null;
    this.catalog = options.catalog ?? this.store?.catalog ?? [];
    this.diagnostics = null;
    this.attachDiagnostics(options.diagnostics);
    this.snapshot = this.store?.getSnapshot?.() ?? {
      loaded: false,
      catalog: [],
      active: [],
      offerMissingLanguagePacks: true,
      autoDownloadDetected: false,
      declinedLanguageOffers: [],
      jobs: {},
    };
    this.listeners = new Set();
    this.decisions = new Set();
    this.sessionSnoozed = new Set();
    this.sessionHandled = new Set();
    this.queue = [];
    this.current = null;
    this.offerView = null;
    this.nextId = 1;
    this.disposed = false;
    this.lastError = null;
    this.getSnapshot = this.getSnapshot.bind(this);
    this.subscribe = this.subscribe.bind(this);
    this.unsubscribeStore = this.store?.subscribe?.((snapshot) => this.setSnapshot(snapshot)) ?? null;
  }

  attachDiagnostics(diagnostics) {
    this.diagnostics = diagnostics ?? null;
  }

  getSnapshot() {
    return this.offerView;
  }

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit() {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.offerView);
      } catch {
        // One UI listener must not stop the offer state machine.
      }
    }
  }

  entryFor(code) {
    const live = Array.isArray(this.snapshot?.catalog)
      ? this.snapshot.catalog.find((entry) => entry.code === code)
      : null;
    if (live) return live;
    return this.catalog.find((entry) => entry.code === code) ?? null;
  }

  offersEnabled() {
    return this.snapshot?.offerMissingLanguagePacks === true;
  }

  effectiveAuto() {
    return this.offersEnabled() && this.snapshot?.autoDownloadDetected === true;
  }

  baseEligible(code) {
    if (typeof code !== "string" || code === "") return false;
    const entry = this.entryFor(code);
    if (!entry || entry.bundled || entry.installed) return false;
    const live = Array.isArray(this.snapshot?.catalog)
      ? this.snapshot.catalog.find((candidate) => candidate.code === code)
      : null;
    if (!live || live.installed || live.bundled) return false;
    if (Array.isArray(this.snapshot?.active) && this.snapshot.active.includes(code)) return false;
    if (Array.isArray(this.snapshot?.declinedLanguageOffers) &&
      this.snapshot.declinedLanguageOffers.includes(code)) return false;
    const job = this.snapshot?.jobs?.[code];
    if (job) return false;
    return true;
  }

  isEligible(code) {
    return this.baseEligible(code) &&
      !this.sessionSnoozed.has(code) &&
      !this.sessionHandled.has(code);
  }

  /** Whether an OSD run could currently yield any offerable language. */
  shouldDetect() {
    if (this.disposed || !this.offersEnabled()) return false;
    return DETECTABLE_LANGUAGE_CODES.some((code) => this.isEligible(code));
  }

  buildView(offer) {
    return {
      id: offer.id,
      code: offer.code,
      displayName: offer.displayName,
      nativeName: offer.nativeName,
      bytes: offer.bytes,
      hash: offer.hash,
      languageFingerprint: offer.languageFingerprint,
      decisionKey: offer.decisionKey,
    };
  }

  setSnapshot(snapshot) {
    if (this.disposed) return;
    this.snapshot = snapshot ?? this.snapshot;
    if (!this.offersEnabled()) {
      this.withdrawForDisabled();
      return;
    }
    if (this.effectiveAuto() && this.current) {
      const offer = this.current;
      for (const key of offer.keys) this.decisions.add(key);
      this.sessionHandled.add(offer.code);
      this.current = null;
      this.offerView = null;
      addDiagnostic(this.diagnostics, "autoDownloadsStarted");
      this.emit();
      this.startStoreAction("autoDownload", offer.code);
    }
    this.queue = this.queue.filter((candidate) => this.isEligible(candidate.code));
    if (this.current && !this.isEligible(this.current.code)) {
      this.resolveCurrent("withdrawn");
    }
    this.pump();
  }

  withdrawForDisabled() {
    this.queue.length = 0;
    if (this.current) {
      this.resolveCurrent("withdrawn");
      return;
    }
    if (this.offerView !== null || this.current !== null) {
      this.current = null;
      this.offerView = null;
      this.emit();
    }
  }

  addToCurrentOrQueue(candidate) {
    if (this.current && this.current.code === candidate.code) {
      for (const key of candidate.keys) this.current.keys.add(key);
      return "coalesced";
    }
    const queued = this.queue.find((entry) => entry.code === candidate.code);
    if (queued) {
      for (const key of candidate.keys) queued.keys.add(key);
      return "coalesced";
    }
    if (this.current) {
      this.queue.push(candidate);
      return "queued";
    }
    this.queue.push(candidate);
    this.pump();
    return this.current?.code === candidate.code ? "shown" : "queued";
  }

  handleCandidate(candidate) {
    if (this.disposed) return "disposed";
    if (!this.offersEnabled()) return "disabled";
    const { code, hash, languageFingerprint } = candidate ?? {};
    if (typeof code !== "string" || typeof hash !== "string" || typeof languageFingerprint !== "string") {
      return "invalid";
    }
    if (!this.isEligible(code)) return "ineligible";
    const key = languageOfferDecisionKey({ hash, languageFingerprint, code });
    if (key === "" || this.decisions.has(key)) return "decided";
    const entry = this.entryFor(code);
    const offerCandidate = {
      code,
      hash,
      languageFingerprint,
      decisionKey: key,
      keys: new Set([key]),
      displayName: typeof candidate.displayName === "string" && candidate.displayName !== ""
        ? candidate.displayName
        : (entry?.displayName ?? code),
      nativeName: typeof candidate.nativeName === "string"
        ? candidate.nativeName
        : (entry?.nativeName ?? ""),
      bytes: Number.isFinite(Number(candidate.bytes))
        ? Number(candidate.bytes)
        : Number(entry?.bytes) || 0,
    };
    const coalesced = this.current?.code === code
      ? "coalesced"
      : this.queue.some((queued) => queued.code === code)
        ? "coalesced"
        : null;
    if (coalesced) return this.addToCurrentOrQueue(offerCandidate);

    if (this.effectiveAuto()) {
      this.decisions.add(key);
      this.sessionHandled.add(code);
      addDiagnostic(this.diagnostics, "autoDownloadsStarted");
      this.startStoreAction("autoDownload", code);
      return "auto";
    }
    return this.addToCurrentOrQueue(offerCandidate);
  }

  pump() {
    if (this.disposed) return;
    if (!this.offersEnabled()) {
      this.withdrawForDisabled();
      return;
    }
    if (this.current) return;
    while (this.queue.length > 0) {
      const candidate = this.queue.shift();
      if (!this.isEligible(candidate.code)) continue;
      const liveKeys = [...candidate.keys].filter((key) => !this.decisions.has(key));
      if (liveKeys.length === 0) continue;
      candidate.keys = new Set(liveKeys);
      if (this.effectiveAuto()) {
        const key = liveKeys[0];
        this.decisions.add(key);
        this.sessionHandled.add(candidate.code);
        addDiagnostic(this.diagnostics, "autoDownloadsStarted");
        this.startStoreAction("autoDownload", candidate.code);
        continue;
      }
      this.current = { ...candidate, id: this.nextId++ };
      this.offerView = this.buildView(this.current);
      addDiagnostic(this.diagnostics, "offersShown");
      this.emit();
      return;
    }
    if (this.offerView !== null || this.current !== null) {
      this.current = null;
      this.offerView = null;
      this.emit();
    }
  }

  startStoreAction(method, code) {
    this.lastError = null;
    try {
      const fn = this.store?.[method];
      if (typeof fn !== "function") throw new Error(`Language settings action unavailable: ${method}`);
      const result = fn.call(this.store, code);
      Promise.resolve(result).catch((error) => {
        addDiagnostic(this.diagnostics, "offerErrors");
        this.lastError = { code: error?.code ?? "ACTION_FAILED", message: error?.message ?? String(error) };
      });
    } catch (error) {
      addDiagnostic(this.diagnostics, "offerErrors");
      this.lastError = { code: error?.code ?? "ACTION_FAILED", message: error?.message ?? String(error) };
    }
  }

  resolveCurrent(reason) {
    if (!this.current) return false;
    const offer = this.current;
    for (const key of offer.keys) this.decisions.add(key);
    this.current = null;
    this.offerView = null;
    if (reason === "accepted") {
      this.sessionHandled.add(offer.code);
      addDiagnostic(this.diagnostics, "offersAccepted");
      this.emit();
      this.startStoreAction("acceptOffer", offer.code);
    } else if (reason === "not-now") {
      this.sessionSnoozed.add(offer.code);
      addDiagnostic(this.diagnostics, "offersSnoozed");
      this.emit();
    } else if (reason === "declined") {
      this.sessionSnoozed.add(offer.code);
      addDiagnostic(this.diagnostics, "offersDeclined");
      this.emit();
      this.startStoreAction("declineOffer", offer.code);
    } else {
      this.emit();
    }
    this.pump();
    return true;
  }

  accept(offerId) {
    if (!this.current || this.current.id !== offerId) return false;
    return this.resolveCurrent("accepted");
  }

  notNow(offerId) {
    if (!this.current || this.current.id !== offerId) return false;
    return this.resolveCurrent("not-now");
  }

  decline(offerId) {
    if (!this.current || this.current.id !== offerId) return false;
    return this.resolveCurrent("declined");
  }

  timeout(offerId) {
    if (!this.current || this.current.id !== offerId) return false;
    return this.resolveCurrent("timeout");
  }

  dispose() {
    this.disposed = true;
    this.queue.length = 0;
    this.current = null;
    this.offerView = null;
    this.listeners.clear();
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;
  }
}
