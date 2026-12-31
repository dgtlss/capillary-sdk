type CapillaryFilter = Record<string, string | number | {contains: string} |
  {greaterThan?: number; lessThan?: number}>;
interface CapillaryDatasetQuery {
  filter?: CapillaryFilter;
  sort?: string;
  direction?: "asc" | "desc";
  sum?: string;
  offset?: number;
  limit?: number;
}
interface CapillaryDatasetPage<Row> { total: number; rows: Row[]; sum: number }
interface CapillaryDataset<Row> {
  query(options?: CapillaryDatasetQuery): Promise<CapillaryDatasetPage<Row>>;
  queryJob?(query?: CapillaryDatasetQuery, options?: CapillaryComputeOptions): CapillaryTask<CapillaryDatasetPage<Row>>;
  filter(filter: CapillaryFilter): CapillaryDataset<Row>;
  sort(column: string, direction?: "asc" | "desc"): CapillaryDataset<Row>;
  range(offset: number, limit: number): Promise<Row[]>;
  sum(column: string): Promise<number>;
  count(): Promise<number>;
}
interface CapillaryDesktop {
  readonly dataset?: <Row = Record<string, number | string>>(name: string) => CapillaryDataset<Row>;
}
