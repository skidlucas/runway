import { Layer } from "effect"
import { AccountsRpcs } from "#domain/rpcs/AccountsRpcs"
import { AccountsHandlers } from "./rpcs/AccountsHandlers.ts"

/** Every RPC the browser can call, served at `POST /rpc`. */
export const AppRpcs = AccountsRpcs

export const AppHandlers = Layer.mergeAll(AccountsHandlers)
