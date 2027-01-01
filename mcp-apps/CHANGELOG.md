# MCP Apps changelog

## [0.1.1]

Updated the standalone lockfile and dependency overrides for the MCP HTTP adapters and WebSocket library. The demos still use stdio. The npm lockfile now resolves `@modelcontextprotocol/express` 2.0.3, `@modelcontextprotocol/node` 2.1.3, `@modelcontextprotocol/server` 2.6.0, `@hono/node-server` 2.2.0 and `ws` 8.23.4.

To update from 0.1.0, replace the plugin files with the new ZIP, then run from the parent folder:

```sh
npm ci --prefix mcp-apps --workspaces=false --ignore-scripts
pi-roam apply
```

Pi Roam 1.12 can leave **needs install** on a changed manifest if dev dependencies were omitted. The full install above lets Apply verify the lockfile. For development in the monorepo, run the README's production-only install again after Apply so tests use the workspace's Pi Roam instead of a second local copy.
