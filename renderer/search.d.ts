interface CapillarySearchDocument {
  id: string;
  title?: string;
  text: string;
}

interface CapillarySearchOptions {
  fuzzy?: boolean;
  limit?: number;
}

interface CapillarySearchHit {
  id: string;
  title: string;
  score: number;
  highlights: {text: string; match: boolean}[];
}

interface CapillarySearch {
  /** Inserts or replaces documents by id. Returns the total document count. */
  index(documents: readonly CapillarySearchDocument[]): Promise<number>;
  /** Yields between batches. Completed batches survive cancellation. */
  update(documents: Iterable<CapillarySearchDocument> | AsyncIterable<CapillarySearchDocument>,
         options?: {batchSize?: number; signal?: AbortSignal}): Promise<number>;
  remove(id: string): Promise<boolean>;
  query(text: string, options?: CapillarySearchOptions): Promise<CapillarySearchHit[]>;
}

interface CapillaryDesktop {
  readonly search?: (name: string) => CapillarySearch;
}
