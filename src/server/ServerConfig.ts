import { Context, Layer } from "effect"

export interface ServerConfigShape {
  readonly port: number
  readonly token: string
}

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigShape>()(
  "atelier/server/ServerConfig",
) {
  static readonly layer = (config: ServerConfigShape) => Layer.succeed(ServerConfig, config)
}
