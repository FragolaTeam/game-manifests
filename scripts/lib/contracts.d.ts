// Data contracts of the manifest pipeline. Types only (no runtime code); see docs/CONTRACTS.md.
// Check against the real manifests with:  tsc --noEmit --strict --resolveJsonModule scripts/lib/contracts.d.ts <checker>
// Sizes are strings, key order is stable (see docs/ARCHITECTURE.md section 1).

export interface FullItem { file_url: string; compressed_size: string; decompressed_size: string; file_hash: string; file_path: string; region_code: string; language?: string }
export interface DiffItem { file_url: string; compressed_size: string; decompressed_size: string; file_hash: string; file_path: string; diff_type: 'ldiff' | 'krdiff'; original_version: string; delete_files?: string[]; language?: string }

export interface VersionMetadata {
    versioned_name: string; version: string;
    download_mode: 'DOWNLOAD_MODE_CHUNK' | 'DOWNLOAD_MODE_RAW';
    game_hash: string; index_file: string; res_list_url: string;
    diff_list_url: { game: string; en_us: string; zh_cn: string; ja_jp: string; ko_kr: string };
}
/** Per-language assets; "" means "none". `game_icon` does not depend on the language. */
export interface LocalizedAssets { game_background: string; game_live_background: string; background_overlay: string }
export interface VersionAssets { game_icon: string; en: LocalizedAssets; es: LocalizedAssets }
export interface VersionEntry {
    metadata: VersionMetadata; assets: VersionAssets;
    game: { full: FullItem[]; diff: DiffItem[] };
    audio: { full: FullItem[]; diff: DiffItem[] };
}
/** A preload is a VersionEntry without `assets`; `{}` means "none published". */
export type Preload = Omit<VersionEntry, 'assets'> | Record<string, never>;

/** One file per game in the repository root, listed in repository.json. */
export interface Manifest {
    version: 1; display_name: string; biz: string; latest_version: string;
    game_versions: VersionEntry[];           // newest first, every old version kept
    extra?: { preload?: Preload; [k: string]: unknown };   // HoYoverse games only for `preload`
    [k: string]: unknown;                    // paths / assets / telemetry_hosts: preserved, never generated
}

/** What every generator script module exports (scripts/*.js are run by CI as `node <script> append`). */
export interface GeneratorModule {
    generateManifest(biz: string, opts?: { append?: boolean; existing?: Manifest | null; fetchState?: (biz: string) => Promise<unknown> }): Promise<Manifest>;
}
