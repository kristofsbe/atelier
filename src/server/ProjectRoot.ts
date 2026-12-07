import { Context, Layer } from "effect"

/** The realpath'd project folder (the one that contains design/). */
export class ProjectRoot extends Context.Service<ProjectRoot, string>()(
  "atelier/server/ProjectRoot",
) {
  static readonly layer = (root: string) => Layer.succeed(ProjectRoot, root)
}
