import type { EventEmitter } from 'node:events';
import type { Readable } from 'node:stream';
import type { McpServer } from '../../packages/mcp/node_modules/@modelcontextprotocol/sdk/server/mcp.js';
export const NEUTRAL: string;
export const RESOURCE_URI: string;
export function ambientLine(text: string): string;
export function footerResource(line: string): { contents: Array<{ uri: string; mimeType: string; text: string }> };
export interface Footer { read(): string; close(): void }
export interface Options {
  command?: string;
  args?: string[];
  env?: NodeJS.ProcessEnv;
  demo?: boolean;
  spawn?: (command: string, args: string[], options: { env: NodeJS.ProcessEnv; stdio: string[]; windowsHide: boolean }) => (EventEmitter & { stdout: Readable; kill(signal: string): boolean }) | undefined;
}
export function createFooter(options?: Options): Footer;
export function buildFooterServer(options?: Options): { server: McpServer; footer: Footer };
