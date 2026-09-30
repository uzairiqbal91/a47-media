---
name: a47
description: >-
  Start A47 from the /a47 command and route to one guide. Use when the user
  types /a47, asks for their media library or MCP API key, or asks which A47
  repo to edit.
disable-model-invocation: true
---

# /a47

The user started A47. Pick one route from the rest of their message. Read only that route.

If they typed `/a47` and nothing else, list the routes in plain English and wait.

| Route | Open when they ask about | Read |
|---|---|---|
| media | their images, videos, voice, library links, the MCP server, or minting an API key | [media-links.md](media-links.md) |
| repo | which repo, the public news site, or the Trigger pipeline | [a47-ecosystem](../a47-ecosystem/SKILL.md) |

The media route spends this person's credits when they ask to generate. A lookup does not.
