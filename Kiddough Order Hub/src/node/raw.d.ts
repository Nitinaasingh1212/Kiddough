// "?raw" imports (Vite and scripts/build-node.mjs) return the file's text.
declare module '*?raw' {
  const text: string;
  export default text;
}
