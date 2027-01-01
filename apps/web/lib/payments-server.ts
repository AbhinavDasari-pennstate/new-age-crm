import { paymentsConfigured } from "@newage/core/payments";
import type { MyPayments } from "./payments";

/** A page offers online payment only when the database says it is on and this server has a gateway. If only one does, it reads as off. */
export const onlineOpen = (v: MyPayments | null): boolean => !!v?.online && paymentsConfigured(process.env);
