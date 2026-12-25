# Connect an app

The address is always `https://twiggy-genie-mu-mocha.vercel.app/mcp`. The tools are listed in the [README](../README.md#the-mcp-server).

As a person, give the app one address, `https://twiggy-genie-mu-mocha.vercel.app/mcp`. It opens Twiggy in the browser, you continue with Google (or a password), and you say yes.

```bash
# Claude Code
claude mcp add --transport http --scope user twiggy https://twiggy-genie-mu-mocha.vercel.app/mcp
claude mcp login twiggy

# Codex (its app and editor extension share this)
codex mcp add twiggy --url https://twiggy-genie-mu-mocha.vercel.app/mcp
codex mcp login twiggy

# Gemini CLI, then /mcp auth twiggy inside it (Qwen Code: write qwen instead of gemini)
gemini mcp add --transport http --scope user twiggy https://twiggy-genie-mu-mocha.vercel.app/mcp
```

- **Claude**: Settings, Connectors, add a custom connector.
- **ChatGPT**: on the website, Plugins, Add, "Add custom MCP server", OAuth. A Free account had this choice on 25 December 2026. Your plan or an admin may have it switched off.
- **Cursor**, now called Grok Build: `{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-mu-mocha.vercel.app/mcp" } } }` in `.cursor/mcp.json`.
- **VS Code**: Command Palette, "MCP: Add Server", HTTP, and the address. With its default Copilot agent, version 1.151 starts servers only after the first chat message.
- **Antigravity**: add `"twiggy": { "serverUrl": "<address>" }` under `mcpServers` in `~/.gemini/config/mcp_config.json`. Then open Plugins, Installed, MCP Servers and press Authenticate. After the login, copy the code it shows into Antigravity within five minutes.
- **An app that only starts local programs**: `npx -y mcp-remote https://twiggy-genie-mu-mocha.vercel.app/mcp` as the command. It opens the same login page.
- **An agent with no MCP at all**: import [https://twiggy-genie-mu-mocha.vercel.app/openapi.json](https://twiggy-genie-mu-mocha.vercel.app/openapi.json) as an action or tool, with a token from your profile as the bearer key.

An agent that can neither use MCP nor call a web address cannot connect.

## What was tried with real programs

The whole sign-in was run with the real Claude Code 2.1.355. The Google step was run against a stand-in for Google in Chrome 159, in Firefox 161 (normal, private and strict) and in WebKit, the engine of Safari (normal and private), also with two tabs at once and with a link copied to another browser. These real programs signed in to a local copy: Codex 0.180.0-alpha.5.1, Gemini CLI 0.74.1, VS Code 1.151.1, the Cursor (Grok Build) agent 2026.12.23, Qwen Code 0.27.0 and mcp-remote 0.19.1. Codex and mcp-remote also ran a search there, and Gemini CLI, VS Code and Cursor loaded all 10 tools. Antigravity 2.43.1 signed in there too and loaded all 10 tools. ChatGPT, on a Free account, signed in to the live site through Google and ran a search. The Claude app was checked against its documentation and by tests that use its return address, not with the real program.

## How the sign-in works

This is OAuth 2.1 with PKCE and rotating refresh tokens. An app says who it is with a published identity document or by dynamic registration. A desktop app may use a link type of its own to come back, except the ones that run code or belong to the system. Clients that only read JSON get JSON instead of a stream, and the tool schemas avoid words that some AI providers refuse. `tests/connect.test.ts` runs it with the official MCP client library.

## With a test token

For scripts and graders:

```bash
# Claude Code
claude mcp add --transport http twiggy $URL/mcp --header "Authorization: Bearer $TOKEN"

# MCP Inspector
npx @modelcontextprotocol/inspector --cli $URL/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

Cursor, in `.cursor/mcp.json`:

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-mu-mocha.vercel.app/mcp", "headers": { "Authorization": "Bearer TOKEN" } } } }
```

Claude Desktop, in `claude_desktop_config.json`:

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-genie-mu-mocha.vercel.app/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer TOKEN" } } } }
```
