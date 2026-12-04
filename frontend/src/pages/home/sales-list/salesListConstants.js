export const SALES_FILTER_BUTTONS = [
  { id: "client", fieldName: "client", buttonLabel: "Cliente", optionsKey: "clients" },
  { id: "status", fieldName: "status", buttonLabel: "Estado", optionsKey: "statuses" },
  { id: "folio", fieldName: "folio", buttonLabel: "Folio", optionsKey: "folios" },
];

export const SALES_PAGE_SIZE_OPTIONS = [5, 10, 25, 50, 100];

export const DEFAULT_SALES_PAGE_SIZE = 5;

export const EMPTY_SALES_FILTERS = Object.freeze({ client: "", status: "", folio: "" });
