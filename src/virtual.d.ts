/** 素材の束の一覧。vite.config.ts が作る。 */
declare module 'virtual:bundles' {
  export interface Bundle {
    /** 束のファイル名。開発サーバーでは束ねないので null。 */
    file: string | null
    /** はじめの画面より後で要る束。 */
    later: boolean
    /** 中身。public/ からの道、束の中での始まり、長さ（バイト）。 */
    items: [path: string, from: number, length: number][]
  }
  export const bundles: Bundle[]
}
