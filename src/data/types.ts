import type { Rpc, RpcGroup } from "effect/rpc"
import type { AppRpcs } from "#domain/rpcs/AppRpcs"

type Rpcs = RpcGroup.Rpcs<typeof AppRpcs>

/** What an RPC answers, by its tag: the shape pages read from its query. */
export type Out<Tag extends Rpcs["_tag"]> = Rpc.Success<Rpc.ExtractTag<Rpcs, Tag>>
/** What an RPC takes, by its tag. */
export type In<Tag extends Rpcs["_tag"]> = Rpc.Payload<Rpc.ExtractTag<Rpcs, Tag>>

export type AccountItem = Out<"GetAccounts">[number]
export type CategoryGroup = Out<"GetCategories">[number]
export type CategoryItem = CategoryGroup["categories"][number]
export type PayeeName = Out<"GetPayeeNames">[number]
