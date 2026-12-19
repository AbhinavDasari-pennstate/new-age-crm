// What a browser bundle may import: the age rule, the eligibility rule and the catalogue types. Nothing here touches Node,
// so a client component never pulls the crypto or the database adapters into the page.
export * from "./age";
export * from "./catalogue";
export * from "./eligibility";
export type { Notice, NoticeBody, Purpose } from "./notices";
