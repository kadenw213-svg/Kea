import markSvg from './kea-mark.svg?raw';

/**
 * Kea's logo, "Wingbeat" (the owner's pick, 2026-12-22): three swept feathers, stacked like a wing at full stretch and
 * getting shorter toward the body; the last one is the orange underwing. Its colours follow the theme (`--logo-1/2/3`
 * in electron/themes.json). The app icon is drawn from build/logo.svg by scripts/make-icon.cjs.
 */
export function Logo({ size = 22, className = '' }: { size?: number; className?: string; bare?: boolean }) {
  return <span className={`kea-logo ${className}`} style={{ width: size, height: size }} aria-label="Kea" dangerouslySetInnerHTML={{ __html: markSvg }} />;
}
