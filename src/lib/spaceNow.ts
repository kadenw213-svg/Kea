// The picked space's folder, for code that mustn't load the spaces module (open.ts is bundled into tests with
// stubbed neighbours). src/lib/spaces.ts keeps it current. '' is Everything.
let dir = '';
export const spaceDirNow = () => dir;
export const setSpaceDirNow = (d: string) => {
  dir = d || '';
};
