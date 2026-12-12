import { CategoriesRpcs } from "#domain/rpcs/CategoriesRpcs"
import { runRpc } from "../runtime.ts"
import { Categories } from "../services/categories.ts"

export const CategoriesHandlers = CategoriesRpcs.toLayer({
  GetCategories: () => runRpc(Categories.use((s) => s.tree)),
  CreateStarterCategories: () => runRpc(Categories.use((s) => s.createStarterSet)),
  CreateCategoryGroup: (input) => runRpc(Categories.use((s) => s.createGroup(input))),
  UpdateCategoryGroup: ({ id, ...patch }) => runRpc(Categories.use((s) => s.updateGroup(id, patch))),
  DeleteCategoryGroup: ({ id, reassignTo }) => runRpc(Categories.use((s) => s.deleteGroup(id, reassignTo))),
  CreateCategory: (input) => runRpc(Categories.use((s) => s.create(input))),
  UpdateCategory: ({ id, ...patch }) => runRpc(Categories.use((s) => s.update(id, patch))),
  DeleteCategory: ({ id, reassignTo }) => runRpc(Categories.use((s) => s.remove(id, reassignTo))),
  ReorderCategories: ({ order }) => runRpc(Categories.use((s) => s.reorder(order))),
})
