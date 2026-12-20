/** React host for the missing-language Toast. Renders nothing when idle. */
import * as React from "react";
import { Toast } from "@deepseek-ai/dsh-client-ui-primitives/client";
import { buildLanguageOfferCopy, LANGUAGE_OFFER_HOLD_MS } from "./language-offer-copy.js";

export function LanguageOfferHost({ offerCenter, t }) {
  const offer = React.useSyncExternalStore(
    offerCenter.subscribe,
    offerCenter.getSnapshot,
    offerCenter.getSnapshot,
  );
  if (!offer) return null;
  const copy = buildLanguageOfferCopy(offer, t);
  return React.createElement(Toast, {
    key: offer.id,
    text: copy.text,
    holdMs: LANGUAGE_OFFER_HOLD_MS,
    actions: [
      {
        label: copy.accept,
        prefix: " ",
        onClick: () => offerCenter.accept(offer.id),
      },
      {
        label: copy.notNow,
        prefix: " · ",
        onClick: () => offerCenter.notNow(offer.id),
      },
      {
        label: copy.decline,
        prefix: " · ",
        onClick: () => offerCenter.decline(offer.id),
      },
    ],
    onDone: () => offerCenter.timeout(offer.id),
  });
}
