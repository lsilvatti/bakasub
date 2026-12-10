export interface Extractor {
  /**
   * Extracts `archive` into `stagingDir` and returns the directory that should become
   * the artifact root (either `stagingDir` itself or a subdirectory).
   */
  extract(archive: string, stagingDir: string, signal?: AbortSignal): Promise<string>
}
