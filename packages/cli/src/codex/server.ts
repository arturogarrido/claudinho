import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createFooter, footerResource, RESOURCE_URI, type FooterOptions } from './footer';

/** Separate from the nine football tools: registering the footer is explicitly opt-in. */
export function buildFooterServer(options: FooterOptions) {
  const footer = createFooter(options);
  const server = new McpServer({ name: 'claudinho-footer', version: process.env.CLAUDINHO_VERSION ?? '0.0.0' });
  server.registerTool('football_footer', {
    title: options.demo ? 'Claudinho (DEMO)' : 'Claudinho',
    description: 'Football countdown and live score from the local Claudinho ambient line.',
    inputSchema: {}, outputSchema: { line: z.string() },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: !options.demo },
    _meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: RESOURCE_URI }] } },
  }, () => {
    const line = footer.read();
    return { content: [{ type: 'text' as const, text: line }], structuredContent: { line } };
  });
  server.registerResource('footer', RESOURCE_URI, { mimeType: 'application/json' }, () => footerResource(footer.read()));
  server.server.onclose = () => footer.close();
  return { server, footer };
}
