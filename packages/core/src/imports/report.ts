import { csvCell } from "../leads/leads";

/** One CSV line from cells, each made safe for a spreadsheet. */
export const csvLine = (cells: string[]): string => cells.map(csvCell).join(",");
