declare module 'occt-import-js' {
  const init: (opts?: { locateFile?: (name: string) => string }) => Promise<{ ReadStepFile(data: Uint8Array, params: unknown): { success: boolean; meshes: never[] } }>
  export default init
}
declare module '*.wasm?url' { const url: string; export default url }
