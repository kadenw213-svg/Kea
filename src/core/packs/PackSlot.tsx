// A place in one of the core's screens where packs put a piece of their own (the hand-in button beside a document's
// toolbar, a card on Home). The core names the slot and hands over what it knows; it never names the pack. With no
// pack filling it, nothing is drawn.
import { Suspense } from 'react';
import { usePackHomeCards, usePackParts, usePackScreen } from './registry';
import { useTabs } from '../../store';
import { useEffect } from 'react';

export function PackSlot({ name, ...props }: { name: string } & Record<string, any>) {
  const parts = usePackParts(name);
  if (!parts.length) return null;
  return (
    <Suspense fallback={null}>
      {parts.map(({ key, Part }) => (
        <Part key={key} {...props} />
      ))}
    </Suspense>
  );
}

/** Whether any loaded pack fills a slot (to leave out the room around it). */
export const usePackSlotFilled = (name: string) => usePackParts(name).length > 0;

/** The loaded packs' cards for one of Home's slots. */
export function PackHomeCards({ slot, only, ...props }: { slot: string; only?: string } & Record<string, any>) {
  const cards = usePackHomeCards(slot, only);
  if (!cards.length) return null;
  return (
    <Suspense fallback={null}>
      {cards.map(({ key, Card }) => (
        <Card key={key} {...props} />
      ))}
    </Suspense>
  );
}

/** A tab whose kind is a pack's screen. When that pack isn't loaded (turned off), the tab closes. */
export function PackScreen({ tabId, kind }: { tabId: string; kind: string }) {
  const Screen = usePackScreen(kind);
  useEffect(() => {
    if (!Screen) useTabs.getState().closeTab(tabId);
  }, [Screen, tabId]);
  if (!Screen) return null;
  return (
    <Suspense
      fallback={
        <div className="center-fill">
          <div className="spinner" />
        </div>
      }
    >
      <Screen />
    </Suspense>
  );
}
