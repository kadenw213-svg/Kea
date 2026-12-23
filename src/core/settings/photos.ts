/**
 * Kea's photos (scripts/make-photo-backdrops.cjs; credits in public/backdrops/credits.json): five muted ones for dark
 * themes and, since 0.101, five bright daytime ones for light themes. "Keep one photo" picks by number in the set of
 * the theme in use.
 */
export const PHOTO_SETS = {
  dark: [
    { src: '/backdrops/photo-1.jpg', label: 'Lake Clearwater, New Zealand' },
    { src: '/backdrops/photo-2.jpg', label: 'Fog over Loch Tay, Scotland' },
    { src: '/backdrops/photo-3.jpg', label: 'Valley in fog, France' },
    { src: '/backdrops/photo-4.jpg', label: 'Driftwood at dusk, New Zealand' },
    { src: '/backdrops/photo-5.jpg', label: 'Breiðamerkurjökull glacier, Iceland' }
  ],
  light: [
    { src: '/backdrops/light-1.jpg', label: 'Winter in the Tatra Mountains, Poland' },
    { src: '/backdrops/light-2.jpg', label: 'Lac de Veret, France' },
    { src: '/backdrops/light-3.jpg', label: 'Second Beach, Washington' },
    { src: '/backdrops/light-4.jpg', label: 'Scheideggseeli, Switzerland' },
    { src: '/backdrops/light-5.jpg', label: 'Mont Blanc from Lac de Joux Plane, France' }
  ]
};
/** The photos for a dark or a light theme. */
export const photosFor = (dark: boolean) => PHOTO_SETS[dark ? 'dark' : 'light'].map((p) => p.src);
